//! Optional post-processing, pre-fader metering for the open inspector.
//! Input callbacks have one preallocated SPSC producer apiece. The status
//! consumer alone owns the rolling window, FFT plan and display buckets.
use crate::dsp::Frame;
use rtrb::{Consumer, Producer, RingBuffer};
use rustfft::{Fft, FftPlanner, num_complex::Complex32};
use serde::Serialize;
use std::{
    collections::HashMap,
    f32::consts::TAU,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

const SIZE: usize = 8192;
const BARS: usize = 44;
const RATE: f32 = 48_000.;
const LEASE: Duration = Duration::from_millis(250);
const SILENCE: Duration = Duration::from_millis(150);

#[derive(Serialize)]
pub(super) struct Reading {
    pub slot: u32,
    pub bins: Vec<f32>,
}

#[derive(Clone, Copy)]
struct Sample {
    generation: u32,
    frame: Frame,
}

pub(super) struct Feed {
    slot: u32,
    tx: Producer<Sample>,
}

impl Feed {
    // Check once per input block. Dropping a visual frame under load must
    // never block an output, change its samples or increment audio drops.
    pub fn writer(&mut self, tap: &Tap) -> Option<impl FnMut(Frame) + '_> {
        let request = tap.active.load(Ordering::Acquire);
        if request == 0
            || request as u32 != self.slot
            || tap.epoch.elapsed().as_millis() as u64 >= tap.until.load(Ordering::Relaxed)
        {
            return None;
        }
        let generation = (request >> 32) as u32;
        Some(move |frame| {
            let _ = self.tx.push(Sample { generation, frame });
        })
    }
}

pub(super) struct Tap {
    epoch: Instant,
    active: AtomicU64,
    until: AtomicU64,
    reader: Mutex<Reader>,
}

impl Default for Tap {
    fn default() -> Self {
        Self {
            epoch: Instant::now(),
            active: AtomicU64::default(),
            until: AtomicU64::default(),
            reader: Mutex::default(),
        }
    }
}

#[derive(Default)]
struct Reader {
    inputs: HashMap<u32, Consumer<Sample>>,
    selected: Option<u32>,
    generation: u32,
    last_poll: Option<Instant>,
    last_signal: Option<Instant>,
    analyser: Option<Analyser>,
}

impl Tap {
    /// Called only during graph construction, before starting this input.
    pub fn attach(&self, slot: u32) -> Feed {
        let (tx, rx) = RingBuffer::new(SIZE);
        self.reader
            .lock()
            .expect("new spectrum tap")
            .inputs
            .insert(slot, rx);
        Feed { slot, tx }
    }

    /// Revoke a live request even across a fast mute/unmute between two
    /// status polls. Do not wait on the analyser from the control path.
    pub fn suspend(&self, slot: u32) {
        let _ = self
            .active
            .fetch_update(Ordering::AcqRel, Ordering::Acquire, |tag| {
                (tag as u32 == slot).then_some(0)
            });
    }

    pub fn read(&self, requested: Option<u32>) -> Option<Reading> {
        let mut reader = self.reader.lock().ok()?;
        let now = Instant::now();
        let wanted = requested.filter(|id| reader.inputs.contains_key(id));
        if reader.selected != wanted
            || (wanted.is_some() && self.active.load(Ordering::Acquire) == 0)
            || reader
                .last_poll
                .is_some_and(|last| now.duration_since(last) >= LEASE)
        {
            self.active.store(0, Ordering::Release);
            // Old in-flight blocks carry their original generation, even if
            // the operator switches away and back within one audio buffer.
            if let Some(old) = reader.selected
                && let Some(input) = reader.inputs.get_mut(&old)
            {
                discard(input);
            }
            if let Some(fft) = reader.analyser.as_mut() {
                fft.clear();
            }
            reader.selected = wanted;
            reader.generation = reader.generation.wrapping_add(1);
            reader.last_signal = None;
            if let Some(slot) = wanted {
                discard(reader.inputs.get_mut(&slot)?);
            }
        }
        reader.last_poll = wanted.map(|_| now);
        let slot = wanted?;
        let tag = (u64::from(reader.generation) << 32) | u64::from(slot);
        self.until.store(
            (self.epoch.elapsed() + LEASE).as_millis() as u64,
            Ordering::Relaxed,
        );
        self.active.store(tag, Ordering::Release);
        let Reader {
            inputs,
            generation,
            analyser,
            last_signal,
            ..
        } = &mut *reader;
        let rx = inputs.get_mut(&slot)?;
        let fft = analyser.get_or_insert_with(Analyser::new);
        let mut added = false;
        // Bound each poll to the backlog observed at entry.
        for _ in 0..rx.slots() {
            if let Ok(sample) = rx.pop()
                && sample.generation == *generation
            {
                fft.push(sample.frame);
                added = true;
            }
        }
        if added {
            *last_signal = Some(now);
            fft.transform();
        } else if last_signal.is_some_and(|time| now.duration_since(time) >= SILENCE) {
            fft.clear();
            *last_signal = None;
        }
        Some(Reading {
            slot,
            bins: fft.bins.to_vec(),
        })
    }
}

fn discard(rx: &mut Consumer<Sample>) {
    if let Ok(chunk) = rx.read_chunk(rx.slots()) {
        chunk.commit_all();
    }
}

struct Analyser {
    history: Vec<Complex32>,
    cursor: usize,
    window: Vec<f32>,
    plan: Arc<dyn Fft<f32>>,
    scratch: Vec<Complex32>,
    transform: Vec<Complex32>,
    edges: [f32; BARS + 1],
    bins: [f32; BARS],
}

impl Analyser {
    fn new() -> Self {
        let plan = FftPlanner::new().plan_fft_forward(SIZE);
        let edges = std::array::from_fn(|i| {
            20. * 1000_f32.powf(i as f32 / BARS as f32) * SIZE as f32 / RATE
        });
        Self {
            history: vec![Complex32::default(); SIZE],
            cursor: 0,
            window: (0..SIZE)
                .map(|j| 0.5 - 0.5 * (TAU * j as f32 / (SIZE - 1) as f32).cos())
                .collect(),
            scratch: vec![Complex32::default(); plan.get_inplace_scratch_len()],
            plan,
            transform: vec![Complex32::default(); SIZE],
            edges,
            bins: [0.; BARS],
        }
    }

    fn clear(&mut self) {
        self.history.fill(Complex32::default());
        self.transform.fill(Complex32::default());
        self.scratch.fill(Complex32::default());
        self.cursor = 0;
        self.bins.fill(0.);
    }

    fn push(&mut self, [l, r]: Frame) {
        self.history[self.cursor] = if l.is_finite() && r.is_finite() {
            Complex32::new(l, r)
        } else {
            Complex32::default()
        };
        self.cursor = (self.cursor + 1) % SIZE;
    }

    fn transform(&mut self) {
        for (i, dst) in self.transform.iter_mut().enumerate() {
            *dst = self.history[(self.cursor + i) % SIZE] * self.window[i];
        }
        self.plan
            .process_with_scratch(&mut self.transform, &mut self.scratch);
        // Pack L and R into a single complex FFT. Combining conjugate bins
        // sums channel powers instead of dropping phase-opposed stereo.
        let power = |i: usize| {
            (self.transform[i].norm_sqr() + self.transform[SIZE - i].norm_sqr())
                * (4. / (SIZE * SIZE) as f32)
        };
        for (out, bounds) in self.bins.iter_mut().zip(self.edges.windows(2)) {
            let (lo, hi) = (bounds[0], bounds[1]);
            let mut energy = 0.;
            for i in lo.floor() as usize..=hi.ceil() as usize {
                let x = i as f32;
                let weight = (hi.min(x + 0.5) - lo.max(x - 0.5)).max(0.);
                energy += power(i) * weight;
            }
            // Normalized display height, not a second gain/dB axis.
            let db = 10. * (1e-14 + energy / (hi - lo).clamp(0.5, 1.5)).log10();
            *out = if db.is_finite() {
                ((db + 77.) / 73.).clamp(0., 1.)
            } else {
                0.
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(hz: f32, i: usize, right: f32) -> Frame {
        let v = 0.18 * (TAU * hz * i as f32 / RATE).sin();
        [v, v * right]
    }
    fn dominant(bins: &[f32]) -> usize {
        bins.iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap()
            .0
    }

    #[test]
    fn log_bands_preserve_the_position_of_the_tone_and_antiphase_stereo() {
        let mut a = Analyser::new();
        for hz in [55., 100., 250., 500., 1000., 2000., 4500., 10_000., 16_000.] {
            let expected = ((hz / 20_f32).log10() / 3. * BARS as f32).floor() as usize;
            for right in [1., -1., 0.] {
                a.clear();
                for i in 0..SIZE {
                    a.push(tone(hz, i, right));
                }
                a.transform();
                assert!(a.bins.iter().all(|v| (0.0..=1.0).contains(v)));
                assert!(
                    dominant(&a.bins).abs_diff(expected) <= 1,
                    "{hz} Hz, R={right}"
                );
                assert!(a.bins[dominant(&a.bins)] > 0.66);
            }
        }
        for i in 0..SIZE {
            a.push([0., tone(4500., i, 1.)[0]])
        }
        a.transform();
        assert_eq!(dominant(&a.bins), 34);
    }

    #[test]
    fn silence_and_nonfinite_samples_clear_the_entire_window() {
        let mut a = Analyser::new();
        for i in 0..SIZE {
            a.push(tone(1000., i, 1.))
        }
        a.transform();
        assert!(a.bins.iter().any(|b| *b > 0.));
        for _ in 0..SIZE / 2 {
            a.push([f32::NAN, f32::INFINITY]);
            a.push([0.; 2]);
        }
        a.transform();
        assert_eq!(a.bins, [0.; BARS]);
    }

    #[test]
    fn selection_is_slot_scoped_and_never_replays_an_inflight_old_block() {
        let tap = Tap::default();
        let mut first = tap.attach(3);
        let mut second = tap.attach(9);
        assert!(first.writer(&tap).is_none());
        assert!(tap.read(Some(10)).is_none());
        assert_eq!(tap.read(Some(3)).unwrap().bins, vec![0.; BARS]);
        assert!(second.writer(&tap).is_none());
        let mut old = first.writer(&tap).unwrap();
        for i in 0..SIZE {
            old(tone(1000., i, 1.))
        }
        let measured = tap.read(Some(3)).unwrap();
        assert_eq!(measured.slot, 3);
        assert_eq!(dominant(&measured.bins), 24);
        assert_eq!(tap.read(Some(9)).unwrap().bins, vec![0.; BARS]);
        assert!(second.writer(&tap).is_some());
        assert_eq!(tap.read(Some(3)).unwrap().bins, vec![0.; BARS]);
        for i in 0..SIZE {
            old(tone(500., i, 1.))
        }
        assert_eq!(tap.read(Some(3)).unwrap().bins, vec![0.; BARS]);
        assert!(tap.read(None).is_none());
        assert!(second.writer(&tap).is_none());
    }

    #[test]
    fn inactive_inspector_expires_and_queue_is_bounded() {
        let tap = Tap::default();
        let mut feed = tap.attach(1);
        let _ = tap.read(Some(1));
        {
            let mut write = feed.writer(&tap).unwrap();
            for i in 0..3 * SIZE {
                write(tone(1000., i, 1.))
            }
        }
        assert_eq!(feed.tx.slots(), 0);
        let reading = tap.read(Some(1)).unwrap();
        assert_eq!(dominant(&reading.bins), 24);
        assert_eq!(feed.tx.slots(), SIZE);
        tap.reader.lock().unwrap().last_signal = Some(Instant::now() - SILENCE);
        assert_eq!(tap.read(Some(1)).unwrap().bins, vec![0.; BARS]);
        tap.until.store(0, Ordering::Relaxed);
        assert!(feed.writer(&tap).is_none());
        tap.reader.lock().unwrap().last_poll = Some(Instant::now() - LEASE);
        assert_eq!(tap.read(Some(1)).unwrap().bins, vec![0.; BARS]);
        assert!(feed.writer(&tap).is_some());
    }
}
