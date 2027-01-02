mod hardware;
mod spectrum;
use hardware::{Callback, Hardware};
pub mod health;
use crate::{bridge, dsp::*, spatial::Renderer};
use arc_swap::ArcSwap;
use cpal::{
    Device, SampleFormat, StreamConfig,
    traits::{DeviceTrait, HostTrait},
};
#[cfg(windows)]
use cpal::{Stream, traits::StreamTrait};
use rtrb::{Consumer, Producer, RingBuffer};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::Relaxed},
};

pub use crate::{
    endpoints::{Devices, enumerate as devices},
    routes::Routes,
};
use crate::{
    pads::{self, Pads},
    usb,
};
#[derive(Default)]
pub struct Engine {
    pub hub: Arc<usb::Hub>,
    worker: Mutex<Option<Worker>>,
    active: Mutex<Option<Arc<Shared>>>,
}
struct Shared {
    listening: AtomicBool,
    epoch: std::time::Instant,
    hold_until: AtomicU64,
    health: health::Health,
    mix: ArcSwap<Compiled>,
    clip: bridge::TestClip,

    peaks: [Vec<AtomicU32>; 2],
    master_peaks: [[AtomicU32; 2]; 2],
    spectrum: spectrum::Tap,
    mic: usize,
    has_mic: bool,
    echo_reference: bool,

    pads: Pads,
    monitor_rate: AtomicU32,
    has_stream: bool,

    failed: Arc<AtomicBool>,
    drops: AtomicU32,
}
// Update processing independently of the stream/device topology.
#[derive(serde::Deserialize, Default)]
pub struct Processing {
    channels: Vec<ChannelFx>,
    echo: bool,
    echo_delay: u32,
}
#[derive(serde::Deserialize)]
struct ChannelFx {
    slot: u32,
    denoise: bool,
    spatial: f32,
    angle: i32,
}
impl From<&Routes> for Processing {
    fn from(r: &Routes) -> Self {
        Self {
            channels: r
                .channels
                .iter()
                .map(|c| ChannelFx {
                    slot: c.slot,
                    denoise: c.denoise,
                    spatial: c.spatial,
                    angle: c.angle,
                })
                .collect(),
            echo: r.echo,
            echo_delay: r.echo_delay,
        }
    }
}
impl Processing {
    fn check(&self, current: &Self, has_reference: bool) -> Response<()> {
        if self.channels.len() != current.channels.len()
            || self
                .channels
                .iter()
                .zip(&current.channels)
                .any(|(a, b)| a.slot != b.slot)
        {
            return Err("fw.err_channelsChanged".into());
        }
        if self.echo_delay > 200
            || self
                .channels
                .iter()
                .any(|c| !(0.0..=1.).contains(&c.spatial) || !(15..=75).contains(&c.angle))
        {
            return Err("fw.err_fx".into());
        }
        if self.echo && !has_reference {
            return Err("fw.err_echoDevices".into());
        }
        Ok(())
    }
}
#[derive(Clone)]
struct Compiled {
    duck: Option<Arc<DuckCurve>>,
    processing: Arc<Processing>,
    filters: Arc<[Filter]>,
    weights: Arc<[Vec<f32>; 2]>,
    gain: [Vec<f32>; 2],
    mic_off: bool,
}
struct DuckCurve {
    threshold: f32,
    gain: f32,
    release_ms: u32,
    slots: Vec<u32>,
    buses: [bool; 2],
}
impl Compiled {
    fn new(m: &Mix) -> Self {
        let weights = Arc::new(std::array::from_fn(|b| m.gain_weights(b)));
        Self {
            duck: m
                .duck
                .as_ref()
                .filter(|d| d.enabled && !m.mic_off)
                .map(|d| {
                    Arc::new(DuckCurve {
                        threshold: 10f32.powf(d.threshold / 20.),
                        gain: 10f32.powf(-d.depth / 20.),
                        release_ms: d.release,
                        slots: d.slots.clone(),
                        buses: d.buses,
                    })
                }),
            mic_off: m.mic_off,
            processing: Arc::default(),
            filters: m.strips.iter().map(|s| Filter::new(*s, 48000.)).collect(),
            gain: std::array::from_fn(|b| {
                weights[b]
                    .iter()
                    .zip(&m.buses[b].levels)
                    .map(|(w, x)| w * x)
                    .collect()
            }),
            weights,
        }
    }
}
#[derive(Serialize, Default)]
pub struct Status {
    ducking: bool,
    peaks: [Vec<f32>; 2],
    master_peaks: [Frame; 2],
    #[serde(skip_serializing_if = "Option::is_none")]
    spectrum: Option<spectrum::Reading>,

    playing: bool,
    pad_id: u32,
    pad_progress: f32,

    failed: bool,
    drops: u32,
}
type Response<T> = Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}

fn find(name: &str, capture: bool) -> Response<(Device, StreamConfig)> {
    let host = cpal::default_host();
    let dev = name
        .parse()
        .ok()
        .and_then(|id| host.device_by_id(&id))
        .ok_or_else(|| "fw.err_unavailable".to_string())?;
    let c = if capture {
        dev.default_input_config()
    } else {
        dev.default_output_config()
    }
    .map_err(|error| match error {
        cpal::DefaultStreamConfigError::StreamTypeNotSupported => "fw.err_streamFormat".into(),
        other => err(other),
    })?;
    if c.sample_format() != SampleFormat::F32 || c.channels() == 0 {
        return Err(format!("fw.err_floatRequired|{name}"));
    }
    Ok((dev, c.config()))
}

// Called on a control thread only, after validating this is one of our
// render terminals. Keep the stream alive through the Windows preference
// write. Zeroes never register as signal or change the Windows volume.
#[cfg(windows)]
pub fn warm_playback(id: &str) -> Response<(Stream, u32)> {
    let (dev, config) = find(id, false)?;
    let stream = dev
        .build_output_stream(&config, |block: &mut [f32], _| block.fill(0.), |_| {}, None)
        .map_err(err)?;
    stream.play().map_err(err)?;
    Ok((stream, config.sample_rate))
}

// The USB transport, hardware and OBS can have different periods and clocks.
// Keep one extra 10 ms source block, plus interpolation lookahead. Only the
// mixer uses this policy: the echo reference has its own explicit delay.
const QUEUE_FRAMES: usize = 16384;
const RESERVE: usize = 480;
const MAX_EXTRA: usize = 3 * RESERVE;
const TAIL: usize = 96;
const STALE_FRAMES: usize = 48000 / 10;
struct Tap {
    preview: bool,
    duck_gain: f32,
    index: usize,
    rx: Consumer<Frame>,
    ratio: f64,
    phase: f64,
    a: Frame,
    b: Frame,
    ready: bool,
    target: usize,
    extra: usize,
    rendered: usize,
    idle: usize,
    gain: f32,
    fill_error: f64,
    waiting: usize,
    last_fill: usize,
    stats: Arc<health::Queue>,
    primed: bool,
}
impl Tap {
    fn new(index: usize, rx: Consumer<Frame>, ratio: f64, target: usize) -> Self {
        Self {
            preview: false,
            duck_gain: 1.,
            index,
            rx,
            ratio,
            target,
            extra: 0,
            rendered: 0,
            idle: 0,
            phase: 0.,
            a: [0.; 2],
            b: [0.; 2],
            ready: false,
            gain: 0.,
            fill_error: 0.,
            waiting: 0,
            last_fill: 0,
            stats: Default::default(),
            primed: false,
        }
    }
    fn set_extra(&mut self, frames: usize) {
        let max = self.rx.buffer().capacity().saturating_sub(2 * self.target) / RESERVE * RESERVE;
        self.extra = frames.min(MAX_EXTRA).min(max);
        self.stats.extra_frames.store(self.extra as u32, Relaxed);
    }
    fn reset(&mut self) {
        self.ready = false;
        self.rendered = 0;
        self.gain = 0.;
        self.fill_error = 0.;
        self.waiting = 0;
        self.last_fill = 0;
    }
    fn prime(&mut self) {
        // Only this consumer removes frames. Both callers check for >= 2.
        if self.primed {
            self.stats.restarts.fetch_add(1, Relaxed);
        }
        self.primed = true;
        self.a = self.rx.pop().unwrap();
        self.b = self.rx.pop().unwrap();
        self.phase = 0.;
        self.ready = true;
    }
    // Snapshot once per callback. Never start, starve and restart in the
    // middle of a hardware block just because the producer ran concurrently.
    fn prepare(&mut self, frames: usize) -> Option<(f64, usize)> {
        if frames == 0 {
            return None;
        }
        let needed = (frames as f64 * self.ratio).ceil() as usize;
        let fill = self.rx.slots();
        self.stats.mark_read(fill);
        if !self.ready {
            // Let short sounds finish even if no further USB requests arrive.
            self.waiting = if fill == self.last_fill && fill > 0 {
                self.waiting.saturating_add(needed)
            } else {
                0
            };
            self.last_fill = fill;
            let prefill = (needed.max(self.target) + self.target + self.extra + 2)
                .min(self.rx.buffer().capacity());
            if fill < 2 || (fill < prefill && self.waiting < 2 * self.target) {
                return None;
            }
            self.prime();
        }
        // Ignore packet-sized fluctuations. Correct only a sustained clock
        // mismatch, and leave an exactly matched 48 kHz stream untouched.
        let error = fill as f64 - (needed + 2 * self.target + self.extra) as f64;
        let alpha = (needed as f64 / 24000.).min(1.);
        self.fill_error += alpha * (error - self.fill_error);
        let excess = (self.fill_error.abs() - self.target as f64 / 2.).max(0.);
        let adjust = self.fill_error.signum() * (excess / 480000.).min(0.002);
        let ratio = self.ratio * (1. + adjust);
        let available = ((self.rx.slots() as f64 + 1. - self.phase) / ratio).ceil() as usize;
        Some((ratio, available))
    }
    fn next(&mut self, ratio: f64) -> Frame {
        if !self.ready {
            if self.rx.slots() < self.target.max(2) {
                return [0.; 2];
            }
            self.prime();
        }
        while self.phase >= 1. {
            let Ok(x) = self.rx.pop() else {
                self.ready = false;
                return [0.; 2];
            };
            self.a = self.b;
            self.b = x;
            self.phase -= 1.;
        }
        let x =
            std::array::from_fn(|ch| self.a[ch] + (self.b[ch] - self.a[ch]) * self.phase as f32);
        self.phase += ratio;
        x
    }
}
#[cfg(test)]
fn mixer(
    channels: usize,
    bus: usize,
    taps: Vec<Tap>,
    shared: Arc<Shared>,
    reference: Option<Producer<Frame>>,
) -> impl FnMut(&mut [f32]) + Send + 'static {
    output_mixer(channels, bus, taps, shared, reference, 0)
}
// Every device has its own post-fader mix. Max across sinks avoids
// double-counting mirrored channels. Mic and pads bypass the master.
fn program_peaks(data: &[f32], channels: usize, meters: &[AtomicU32; 2]) {
    let mut peak = [0_f32; 2];
    for frame in data.chunks_exact(channels) {
        peak[0] = peak[0].max(frame[0].abs());
        peak[1] = peak[1].max(frame[1 % channels].abs());
    }
    for (out, level) in meters.iter().zip(peak) {
        out.fetch_max(level.to_bits(), Relaxed);
    }
}

fn output_mixer(
    channels: usize,
    bus: usize,
    mut taps: Vec<Tap>,
    shared: Arc<Shared>,
    mut reference: Option<Producer<Frame>>,
    monitor_rate: u32,
) -> impl FnMut(&mut [f32]) + Send + 'static {
    let mut limiter = Limiter::default();
    let mut peaks = vec![0f32; (shared.mic + 1) * 2];
    let mut previous = None::<std::time::Instant>;
    move |data: &mut [f32]| {
        let control = shared.mix.load();
        // Preview is another consumer of the broadcast sources, not a second
        // read from the USB client. It replaces personal playback temporarily.
        let listening = bus == 0 && shared.listening.load(Relaxed);
        let side = usize::from(bus == 1 || listening);
        let levels = &control.gain[side];
        let speaking = control.duck.is_some()
            && shared.epoch.elapsed().as_millis() < shared.hold_until.load(Relaxed) as u128;
        // USB capture only pulls when a client is listening. Discard history
        // after a gap so a new call cannot hear buffered speech from a previous one.
        if bus == 2 || bus == 1 {
            let now = std::time::Instant::now();
            if previous
                .is_some_and(|p| now.duration_since(p) > std::time::Duration::from_millis(100))
                || previous.is_none() && taps.iter().any(|t| t.rx.slots() > STALE_FRAMES)
            {
                for t in &mut taps {
                    if let Ok(stale) = t.rx.read_chunk(t.rx.slots()) {
                        stale.commit_all();
                    }
                    t.set_extra(0);
                    t.idle = 0;
                    t.reset();
                    t.primed = false;
                }
            }
            previous = Some(now);
        }
        peaks.fill(0.);
        data.fill(0.);
        let frames = data.len() / channels;
        // The graph builder orders program sources first and the mic last.
        let mut measure = bus != 2;
        for t in &mut taps {
            let n = t.index;
            if measure && n == shared.mic {
                program_peaks(data, channels, &shared.master_peaks[side]);
                measure = false;
            }
            if t.preview && !listening {
                if t.ready || t.rx.slots() > 0 {
                    if let Ok(stale) = t.rx.read_chunk(t.rx.slots()) {
                        stale.commit_all();
                    }
                    t.reset();
                    t.primed = false;
                }
                continue;
            }
            // Continue draining personal queues while monitoring. A return to
            // the personal mix must not play stale audio.
            let target = if listening && !t.preview {
                0.
            } else {
                levels[n]
            };
            let duck = control.duck.as_ref().filter(|d| {
                n != shared.mic
                    && d.buses[side]
                    && control
                        .processing
                        .channels
                        .get(n)
                        .is_some_and(|c| d.slots.contains(&c.slot))
            });
            let reduction = if speaking {
                duck.map_or(1., |d| d.gain)
            } else {
                1.
            };
            let ramp_ms = if reduction < t.duck_gain {
                16.
            } else {
                duck.map_or(16., |d| d.release_ms as f32)
            };
            let span = duck.map_or(1., |d| 1. - d.gain);
            let step = (span * t.ratio as f32 / (48. * ramp_ms)).min(1.);
            // Protect both Mic and the voice sent to Stream/OBS before
            // the first late callback. Program strips keep their fast start.
            let voice = n == shared.mic;
            if voice && t.extra == 0 {
                t.set_extra(RESERVE);
            }
            if !t.ready && t.rx.slots() == 0 {
                t.idle = t
                    .idle
                    .saturating_add((frames as f64 * t.ratio).ceil() as usize);
                if t.idle >= STALE_FRAMES && t.extra > 0 {
                    t.set_extra(if voice { RESERVE } else { 0 });
                }
            } else {
                t.idle = 0;
            }
            let Some((ratio, available)) = t.prepare(frames) else {
                continue;
            };
            let fade = (TAIL as f64 / ratio).ceil() as usize;
            for (j, frame) in data.chunks_exact_mut(channels).take(available).enumerate() {
                let x = t.next(ratio);
                if t.duck_gain != reduction {
                    t.duck_gain += (reduction - t.duck_gain).clamp(-step, step);
                }
                t.gain = if target == 0. {
                    0.
                } else {
                    t.gain + (target - t.gain) * 0.008
                };
                // On an actual interruption, taper the last 2 ms of real
                // samples and re-prime on a block boundary instead of clicking.
                let left = available - j - 1;
                if left < fade {
                    t.gain = t.gain.min(target * left as f32 / fade as f32);
                }
                for k in 0..2 {
                    let sample = x[k] * t.gain * t.duck_gain;
                    peaks[2 * n + k] = peaks[2 * n + k].max(sample.abs());
                    if channels == 1 {
                        frame[0] += sample * 0.5;
                    } else {
                        frame[k] += sample;
                    }
                }
            }
            // Post-fader signal for this source and this destination only.
            if peaks[2 * n].max(peaks[2 * n + 1]) > 0.00001 {
                t.stats.mark_signal();
            }
            if available < frames {
                t.stats.shortages.fetch_add(1, Relaxed);
            }
            t.rendered = t
                .rendered
                .saturating_add((frames.min(available) as f64 * ratio).round() as usize);
            if available <= frames {
                // A short notification ending normally should not penalize
                // the next one. Sustained sources learn their own reserve.
                if voice || t.rendered >= 6 * RESERVE {
                    t.set_extra(t.extra + RESERVE);
                }
                t.reset();
            }
        }
        if measure {
            program_peaks(data, channels, &shared.master_peaks[side]);
        }
        if monitor_rate != 0 && bus == 0 {
            shared.pads.monitor(data, channels, monitor_rate, listening);
        }
        for frame in data.chunks_exact_mut(channels) {
            // The UI scales the individual gains. Never multiply a second time.
            let y = limiter.run([frame[0], frame[1 % channels]]);
            if control.processing.echo
                && let Some(tx) = reference.as_mut()
            {
                let _ = tx.push(y);
            }
            let count = channels.min(2);
            frame[..count].copy_from_slice(&y[..count]);
        }
        if bus == 2 {
            return;
        }
        for (meter, val) in shared.peaks[side].iter().zip(peaks.iter().copied()) {
            meter.fetch_max(val.to_bits(), Relaxed);
        }
    }
}
struct Sink {
    queue: Producer<Frame>,
    stats: Arc<health::Queue>,
    missed: u32,
    on_demand: bool,
    preview: bool,
    broadcast: bool,
}
impl Sink {
    fn send(&mut self, frame: Frame) {
        if self.queue.push(frame).is_err() {
            self.missed += 1;
        }
    }
    fn finish(&mut self, drops: &AtomicU32) {
        // Count per block, not per sample. A stopped capture endpoint
        // does not pull data and must not inflate active overflow counters.
        let missed = std::mem::take(&mut self.missed);
        if missed > 0 && (!self.on_demand || self.stats.reading()) {
            self.stats.drops.fetch_add(missed, Relaxed);
            drops.fetch_add(missed, Relaxed);
        }
    }
}
struct ChannelInput {
    i: usize,
    spectrum: spectrum::Feed,
    tx: Vec<Sink>,
    shared: Arc<Shared>,
    proc: Processor,
    voice: Option<crate::voice::Voice>,
    echo: Option<(Box<crate::voice::Echo>, Tap)>,
    renderer: Renderer,
    step: f64,
    phase: f64,
    last: [f32; 8],
}
impl ChannelInput {
    fn feed(&mut self, data: &[f32], channels: usize) {
        let control = self.shared.mix.load();
        let channels_used = channels.min(8);
        let mut input = [0.; 8];
        let is_mic = self.i == self.shared.mic;
        let processing = &control.processing;
        if let Some(fx) = processing.channels.get(self.i) {
            if let Some(voice) = &mut self.voice {
                voice.enable(fx.denoise);
            }
            if !is_mic {
                self.renderer.configure(fx.spatial, fx.angle);
            }
        }
        if let Some((filter, tap)) = &mut self.echo {
            let target = if processing.echo {
                (processing.echo_delay as f64 * 48. * tap.ratio)
                    .round()
                    .clamp(2., 64000.) as usize
            } else {
                0
            };
            if tap.target != target {
                tap.reset();
                tap.target = target;
                for _ in 0..tap.rx.slots() {
                    let _ = tap.rx.pop();
                }
                **filter = crate::voice::Echo::default();
            }
        }
        let preview = self.shared.listening.load(Relaxed);
        let mut voice_peak = 0f32;
        let mut mic_peaks = [0.0f32; 2];
        let mut spectrum = if is_mic && control.mic_off {
            None
        } else {
            self.spectrum.writer(&self.shared.spectrum)
        };
        let mut pad = self.shared.pads.reader();
        for frame in data.chunks_exact(channels) {
            while self.phase < 1. {
                for j in 0..channels_used {
                    input[j] = self.last[j] + (frame[j] - self.last[j]) * self.phase as f32;
                }
                self.phase += self.step;
                if !is_mic && let Some(v) = &mut self.voice {
                    let dry = [input[0], input[1]];
                    input[..2].copy_from_slice(&v.run(dry));
                }
                let mut x = self.renderer.run(&input[..channels_used]);
                if processing.echo
                    && let Some((filter, ref_tap)) = &mut self.echo
                {
                    let reference = ref_tap.next(ref_tap.ratio);
                    x = filter.clean((reference[0] + reference[1]) * 0.5, x);
                }
                if is_mic && let Some(v) = &mut self.voice {
                    x = v.run(x);
                }
                let mut y = self.proc.run(x, &control.filters[self.i]);
                // One pre-send measurement per source, after the real 48 kHz
                // processors. Pad playback is never part of the mic spectrum.
                if let Some(write) = &mut spectrum {
                    write(y);
                }
                let mut stream_frame = y;
                if is_mic {
                    // Detect the processed mic before the soundboard and faders.
                    voice_peak = voice_peak.max(y[0].abs()).max(y[1].abs());
                    let [chat, stream] = pad();
                    stream_frame = y.map(|sample| {
                        if control.mic_off {
                            0.
                        } else {
                            (sample + stream).clamp(-1., 1.)
                        }
                    });
                    for sample in &mut y {
                        *sample = if control.mic_off {
                            0.
                        } else {
                            (*sample + chat).clamp(-1., 1.)
                        };
                    }
                    for k in 0..2 {
                        let gain = control.gain[0][self.i];
                        mic_peaks[k] = mic_peaks[k].max((y[k] * gain).abs());
                    }
                    self.shared.clip.push(if control.mic_off {
                        0.
                    } else {
                        (y[0] + y[1]) * 0.5
                    });
                }
                for sink in &mut self.tx {
                    if sink.preview && !preview {
                        continue;
                    }
                    // Also gate at ingestion. Unmuting must never reveal samples
                    // captured while this channel was excluded from the stream.
                    let frame = if sink.broadcast && control.gain[1][self.i] == 0. {
                        [0.; 2]
                    } else if sink.broadcast {
                        stream_frame
                    } else {
                        y
                    };
                    sink.send(frame);
                }
            }
            self.last[..channels_used].copy_from_slice(&frame[..channels_used]);
            self.phase -= 1.;
        }
        for sink in &mut self.tx {
            sink.finish(&self.shared.drops);
        }
        // Mic metering is independent of sidetone and of the stream destination.
        if is_mic {
            if control
                .duck
                .as_ref()
                .is_some_and(|d| voice_peak >= d.threshold)
            {
                self.shared.hold_until.store(
                    self.shared.epoch.elapsed().as_millis() as u64 + 240,
                    Relaxed,
                );
            }
            for (k, value) in mic_peaks.into_iter().enumerate() {
                self.shared.peaks[0][self.i * 2 + k].fetch_max(value.to_bits(), Relaxed);
            }
        }
    }
    fn connect(mut self, mut dev: Hardware) -> Response<Hardware> {
        let channels = dev.channels as usize;
        let rate = dev.rate as u64;
        let mut previous = None::<(std::time::Instant, u64)>;
        dev.bind(Callback::Input(Box::new(move |data| {
            let start = std::time::Instant::now();
            let period = (data.len() / channels) as u64 * 1_000_000 / rate;
            let gap = previous
                .replace((start, period))
                .map(|(last, expected)| (start.duration_since(last).as_micros() as u64, expected));
            self.feed(data, channels);
            self.shared
                .health
                .mic
                .record(start.elapsed().as_micros() as u64, period, gap);
        })))?;
        Ok(dev)
    }
}
#[derive(Default)]
struct Streams {
    links: Vec<usb::Link>,
    audio: Vec<Hardware>,
    tasks: Vec<bridge::Task>,
}
struct Worker {
    stop: std::sync::mpsc::Sender<()>,
    handle: std::thread::JoinHandle<()>,
}
impl Shared {
    fn pad_routes(&self, control: &Compiled) -> u8 {
        let mut flags = pads::LOCAL;
        if self.has_mic && !control.mic_off {
            if control.gain[0][self.mic] > 0. {
                flags |= pads::CHAT;
            }
            if self.has_stream && control.gain[1][self.mic] > 0. {
                flags |= pads::STREAM;
            }
        }
        flags
    }
}
impl Engine {
    pub fn start(&self, r: Routes, m: Mix) -> Response<crate::routes::Opened> {
        m.validate()?;
        let mut worker = self.worker.lock().map_err(err)?;
        if worker.is_some() {
            return Err("fw.err_stop".into());
        }
        let (reply, ready) = std::sync::mpsc::channel();
        let (stop, rx) = std::sync::mpsc::channel();
        // Streams stay on the owner thread, including destruction.
        let hub = self.hub.clone();
        let handle = std::thread::spawn(move || match Self::open(r, m, hub) {
            Ok((shared, streams, opened)) => {
                let health = shared.clone();
                let _ = reply.send(Ok((shared, opened)));
                while let Err(std::sync::mpsc::RecvTimeoutError::Timeout) =
                    rx.recv_timeout(std::time::Duration::from_millis(250))
                {
                    if streams.links.iter().any(|link| !link.connected()) {
                        health.failed.store(true, Relaxed);
                        break;
                    }
                }
                drop(streams);
            }
            Err(e) => {
                let _ = reply.send(Err(e));
            }
        });
        let (started, opened) = ready.recv().map_err(err)??;
        *self.active.lock().map_err(err)? = Some(started);
        *worker = Some(Worker { stop, handle });
        Ok(opened)
    }
    fn open(
        r: Routes,
        m: Mix,
        hub: Arc<usb::Hub>,
    ) -> Response<(Arc<Shared>, Streams, crate::routes::Opened)> {
        if r.channels.len() != m.strips.len() {
            return Err("fw.err_count".into());
        }
        let inventory = devices()?;
        let plan = r.plan(&inventory)?;
        let failed = Arc::new(AtomicBool::new(false));
        let label = |id: &str| {
            inventory
                .labels
                .get(id)
                .map(String::as_str)
                .unwrap_or("Windows Audio")
        };
        let opened = plan.opened;
        let groups = plan.sinks;
        let mut sources = vec![];
        for (i, c) in r.channels.iter().enumerate() {
            if i == plan.mic {
                if r.microphone.is_empty() {
                    continue;
                }
                let d = Hardware::open(
                    r.microphone.strip_prefix("In · ").ok_or("fw.err_mic")?,
                    true,
                    label(&r.microphone),
                    failed.clone(),
                )?;
                let (rate, count) = (d.rate, d.channels);
                sources.push((i, Some(d), rate, count));
            } else {
                debug_assert!(!usb::capture(c.slot));
                sources.push((i, None, 48000, 2));
            }
        }
        let shared = Arc::new(Shared {
            listening: false.into(),
            epoch: std::time::Instant::now(),
            hold_until: 0.into(),
            health: health::Health {
                mic_rate: sources
                    .iter()
                    .find(|(i, _, _, _)| *i == plan.mic)
                    .map(|x| x.2),
                ..Default::default()
            },
            mix: ArcSwap::from_pointee(Compiled {
                processing: Arc::new(Processing::from(&r)),
                ..Compiled::new(&m)
            }),
            echo_reference: !r.microphone.is_empty()
                && groups
                    .iter()
                    .any(|(bus, name, _)| *bus == 0 && name == &r.monitor),
            clip: Default::default(),

            master_peaks: Default::default(),
            spectrum: Default::default(),
            peaks: std::array::from_fn(|_| {
                (0..(plan.mic + 1) * 2).map(|_| AtomicU32::new(0)).collect()
            }),
            mic: plan.mic,
            has_mic: !r.microphone.is_empty(),

            pads: Default::default(),
            monitor_rate: 0.into(),
            has_stream: !r.stream.is_empty(),

            failed: failed.clone(),
            drops: 0.into(),
        });
        let mut sinks: Vec<Vec<Sink>> = (0..sources.len()).map(|_| vec![]).collect();
        let mut streams = Streams::default();
        let mut echo = None;
        for (bus, name, indices) in groups {
            let dev = if bus == 0 {
                Some(Hardware::open(&name, false, label(&name), failed.clone())?)
            } else {
                None
            };
            let (channels, rate) = dev
                .as_ref()
                .map(|c| (c.channels as usize, c.rate))
                .unwrap_or((2, 48000));
            let mut taps = vec![];
            for (j, (i, _, _, _)) in sources.iter().enumerate() {
                for preview in [false, true] {
                    let connected = if preview {
                        bus == 0 && name == r.monitor && shared.has_stream
                    } else {
                        indices.contains(i)
                    };
                    if !connected {
                        continue;
                    }
                    let (tx, rx) = RingBuffer::new(QUEUE_FRAMES);
                    let mut tap = Tap::new(*i, rx, 48000. / rate as f64, RESERVE);
                    tap.preview = preview;
                    sinks[j].push(Sink {
                        queue: tx,
                        stats: tap.stats.clone(),
                        missed: 0,
                        on_demand: bus != 0 && name != bridge::ENDPOINT,
                        preview,
                        broadcast: preview || bus == 1,
                    });
                    taps.push(tap);
                }
            }
            let reference = if bus == 0 && name == r.monitor && !r.microphone.is_empty() {
                let (tx, rx) = RingBuffer::new(65536);
                echo = Some((
                    Box::default(),
                    Tap::new(
                        0,
                        rx,
                        rate as f64 / 48000.,
                        ((r.echo_delay as usize * rate as usize) / 1000).clamp(2, 64000),
                    ),
                ));
                Some(tx)
            } else {
                None
            };
            let output = Arc::new(health::Destination {
                bus,
                name: name.clone(),
                rate,
                channels,
                taps: taps
                    .iter()
                    .filter(|t| !t.preview)
                    .map(|t| (t.index, t.stats.clone()))
                    .collect(),
                max_us: 0.into(),
                blocks: 0.into(),
            });
            shared
                .health
                .outputs
                .lock()
                .map_err(err)?
                .push(output.clone());
            let monitor_rate = if bus == 0 && name == r.monitor {
                shared.monitor_rate.store(rate, Relaxed);
                rate
            } else {
                0
            };
            let mut mix_output =
                output_mixer(channels, bus, taps, shared.clone(), reference, monitor_rate);
            let render = move |block: &mut [f32]| {
                let start = std::time::Instant::now();
                mix_output(block);
                output.record(start.elapsed());
            };
            if let Some(mut d) = dev {
                if d.exact() {
                    shared.health.exact_outputs.fetch_add(1, Relaxed);
                }
                d.bind(Callback::Output(Box::new(render)))?;
                streams.audio.push(d);
            } else if bus == 1 && name == bridge::ENDPOINT {
                streams.tasks.push(bridge::listen(render)?);
            } else {
                streams
                    .links
                    .push(hub.bind(if bus == 2 { usb::MIC } else { usb::STREAM }, render)?);
            }
        }
        if r.echo && (echo.is_none() || r.microphone.is_empty()) {
            return Err("fw.err_echoInput".into());
        }
        for ((i, src, rate, count), tx) in sources.into_iter().zip(sinks) {
            let input = ChannelInput {
                spectrum: shared.spectrum.attach(r.channels[i].slot),
                i,
                tx,
                shared: shared.clone(),
                proc: Processor::default(),
                // Allocate the speech model before the callback starts.
                voice: Some(if i == plan.mic {
                    crate::voice::Voice::new()
                } else {
                    crate::voice::Voice::stereo()
                }),
                echo: if i == plan.mic { echo.take() } else { None },
                renderer: Renderer::new(count as usize, r.channels[i].spatial, r.channels[i].angle),
                step: rate as f64 / 48000.,
                phase: 0.,
                last: [0.; 8],
            };
            if let Some(d) = src {
                shared.health.exact_input.store(d.exact(), Relaxed);
                streams.audio.push(input.connect(d)?);
            } else {
                let mut input = input;
                streams
                    .links
                    .push(hub.bind(r.channels[i].slot, move |pcm| input.feed(pcm, 2))?);
            }
        }
        for s in &mut streams.audio {
            s.play()?;
        }
        Ok((shared, streams, opened))
    }
    pub fn stop(&self) -> Response<()> {
        let mut guard = self.worker.lock().map_err(err)?;
        if let Some(worker) = guard.take() {
            let _ = worker.stop.send(());
            let _ = worker.handle.join();
        }
        *self.active.lock().map_err(err)? = None;
        Ok(())
    }
    pub fn apply(&self, m: Mix, processing: Processing) -> Response<()> {
        m.validate()?;
        if let Some(s) = self.active.lock().map_err(err)?.as_ref() {
            if m.strips.len() != s.mic + 1 {
                return Err("fw.err_restart".into());
            }
            processing.check(&s.mix.load().processing, s.echo_reference)?;
            let next = Compiled {
                processing: Arc::new(processing),
                ..Compiled::new(&m)
            };
            s.pads.restrict(s.pad_routes(&next));
            s.mix.store(Arc::new(next));
            if m.mic_off {
                s.spectrum.suspend(usb::MIC);
            }
        }
        Ok(())
    }
    // One publication for a linked pair or a master gesture. Reuse the
    // filter coefficients and the mute/solo/balance weights, including at zero.
    pub fn levels(&self, changes: &[(usize, usize, u32, f32)]) -> Response<()> {
        let active = self.active.lock().map_err(err)?;
        let Some(s) = active.as_ref() else {
            return Ok(());
        };
        let current = s.mix.load();
        if changes.is_empty() || changes.len() > 2 * (s.mic + 1) {
            return Err("fw.err_mix".into());
        }
        let mut next = (**current).clone();
        for &(bus, index, slot, level) in changes {
            if bus > 1
                || !(0.0..=1.0).contains(&level)
                || next
                    .processing
                    .channels
                    .get(index)
                    .is_none_or(|c| c.slot != slot)
            {
                return Err("fw.err_channelsChanged".into());
            }
            next.gain[bus][index] = level * next.weights[bus][index];
        }
        s.pads.restrict(s.pad_routes(&next));
        s.mix.store(Arc::new(next));
        Ok(())
    }
    pub fn listen_stream(&self, enabled: bool) -> Response<()> {
        let active = self.active.lock().map_err(err)?;
        let s = active.as_ref().ok_or("fw.err_startMixer")?;
        if enabled && (!s.has_stream || s.monitor_rate.load(Relaxed) == 0) {
            return Err("fw.err_listenOutput".into());
        }
        s.listening.store(enabled, Relaxed);
        Ok(())
    }
    pub fn sound(&self, pcm: &[u8]) -> Response<()> {
        let active = self.active.lock().map_err(err)?;
        let s = active.as_ref().ok_or("fw.err_startMixer")?;
        if pcm.is_empty() {
            s.pads.stop();

            return Ok(());
        }
        s.pads.load(
            pcm,
            s.monitor_rate.load(Relaxed),
            s.pad_routes(&s.mix.load()),
        )
    }
    pub fn pad_control(&self, id: u32, local: u8, remote: u8, paused: bool) -> Response<()> {
        let active = self.active.lock().map_err(err)?;
        let s = active.as_ref().ok_or("fw.err_startMixer")?;
        s.pads.adjust(id, local, remote, paused)
    }
    pub fn clip(&self, start: bool) -> Response<Vec<u8>> {
        let guard = self.active.lock().map_err(err)?;
        let shared = guard.as_ref().ok_or("fw.err_startMixer")?;
        if !shared.has_mic {
            return Err("fw.err_missingMic".into());
        }
        if start {
            shared.clip.begin();
            return Ok(vec![]);
        }
        Ok(shared.clip.take().unwrap_or_default())
    }
    pub fn status(&self, meters: bool, spectrum_slot: Option<u32>) -> Response<Status> {
        // Only clone the graph handle under the control lock. The FFT runs
        // on the async command worker, never on a sound-device callback.
        let active = self.active.lock().map_err(err)?.clone();
        let Some(s) = active else {
            return Ok(Status::default());
        };
        let (pad_id, pad_progress) = s.pads.status();
        Ok(Status {
            ducking: s.mix.load().duck.is_some()
                && s.epoch.elapsed().as_millis() < s.hold_until.load(Relaxed) as u128,
            spectrum: s.spectrum.read(spectrum_slot.filter(|&slot| {
                meters && (slot != usb::MIC || (s.has_mic && !s.mix.load().mic_off))
            })),
            master_peaks: std::array::from_fn(|bus| {
                std::array::from_fn(|k| {
                    let peak = s.master_peaks[bus][k].swap(0, Relaxed);
                    if meters { f32::from_bits(peak) } else { 0. }
                })
            }),
            peaks: std::array::from_fn(|b| {
                if !meters {
                    for peak in &s.peaks[b] {
                        peak.store(0, Relaxed);
                    }
                    return Vec::new();
                }
                s.peaks[b]
                    .iter()
                    .map(|x| f32::from_bits(x.swap(0, Relaxed)))
                    .collect()
            }),

            playing: pad_progress < 1.,
            pad_id,
            pad_progress,

            failed: s.failed.load(Relaxed),
            drops: s.drops.load(Relaxed),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn state() -> Arc<Shared> {
        Arc::new(Shared {
            listening: false.into(),
            epoch: std::time::Instant::now(),
            hold_until: 0.into(),
            health: Default::default(),
            mix: ArcSwap::from_pointee(Compiled::new(&crate::dsp::tests::mix())),
            clip: Default::default(),

            master_peaks: Default::default(),
            spectrum: Default::default(),
            peaks: std::array::from_fn(|_| (0..12).map(|_| AtomicU32::new(0)).collect()),
            mic: 4,
            has_mic: true,
            echo_reference: true,

            pads: Default::default(),
            monitor_rate: 48000.into(),
            has_stream: true,

            failed: Arc::new(false.into()),
            drops: 0.into(),
        })
    }
    #[test]
    fn independent_strips_sum_once_and_mic_respects_global_mute() {
        let shared = state();
        let tap = |level: f32, index| {
            let (mut tx, rx) = RingBuffer::new(4096);
            for _ in 0..4000 {
                tx.push([level; 2]).unwrap();
            }
            Tap::new(index, rx, 1., 480)
        };
        let mut audio = [0.; 4096];
        mixer(2, 1, vec![tap(0.1, 2), tap(0.3, 1)], shared.clone(), None)(&mut audio);
        assert!((audio[4000] - 0.4).abs() < 0.001);
        let mut mic = mixer(2, 2, vec![tap(0.2, 4)], shared.clone(), None);
        mic(&mut audio);
        assert!(audio[4000] > 0.19);
        let mut settings = crate::dsp::tests::mix();
        settings.mic_off = true;
        shared.mix.store(Arc::new(Compiled::new(&settings)));
        mic(&mut audio);
        assert!(audio.iter().all(|v| *v == 0.));
    }
    #[test]
    fn excluded_program_never_enters_broadcast_queue() {
        let shared = state();
        let mut settings = crate::dsp::tests::mix();
        settings.buses[1].muted[0] = true;
        shared.mix.store(Arc::new(Compiled::new(&settings)));
        let (personal, mut phones) = RingBuffer::new(2048);
        let (stream, mut audience) = RingBuffer::new(2048);
        let mut input = ChannelInput {
            spectrum: shared.spectrum.attach(1),
            i: 0,
            tx: vec![
                Sink {
                    stats: Default::default(),
                    missed: 0,
                    queue: personal,
                    on_demand: false,
                    preview: false,
                    broadcast: false,
                },
                Sink {
                    stats: Default::default(),
                    missed: 0,
                    queue: stream,
                    on_demand: true,
                    preview: false,
                    broadcast: true,
                },
            ],
            shared: shared.clone(),
            proc: Processor::default(),
            voice: None,
            echo: None,
            renderer: Renderer::new(2, 0., 30),
            step: 1.,
            phase: 0.,
            last: [0.; 8],
        };
        input.feed(&[0.4; 1920], 2);
        settings.buses[1].muted[0] = false;
        settings.buses[0].muted[0] = true;
        shared.mix.store(Arc::new(Compiled::new(&settings)));
        input.feed(&[0.2; 1920], 2);
        assert!((0..960).any(|_| phones.pop().unwrap()[0] > 0.3));
        for _ in 0..960 {
            assert_eq!(audience.pop().unwrap(), [0.; 2]);
        }
        assert!((0..960).any(|_| audience.pop().unwrap()[0] > 0.15));
        assert_eq!(shared.mix.load().gain[0][0], 0.);
    }
    #[test]
    fn resampling_before_voice() {
        for rate in [32000, 44100, 48000, 96000] {
            let (tx, rx) = RingBuffer::new(5000);
            let shared = state();
            let mut input = ChannelInput {
                spectrum: shared.spectrum.attach(5),
                i: 4,
                tx: vec![Sink {
                    stats: Default::default(),
                    missed: 0,
                    queue: tx,
                    on_demand: false,
                    preview: false,
                    broadcast: false,
                }],
                shared,
                proc: Processor::default(),
                voice: Some(crate::voice::Voice::new()),
                echo: None,
                renderer: Renderer::new(1, 0., 30),
                step: rate as f64 / 48000.,
                phase: 0.,
                last: [0.; 8],
            };
            input.feed(&vec![0.1; rate / 10], 1);
            assert!(rx.slots().abs_diff(4800) <= 1);
        }
    }
    #[test]
    fn pad_reaches_processed_mic_and_all_sinks() {
        let shared = state();
        let (tx, mut rx) = RingBuffer::new(16);
        let (tx2, mut rx2) = RingBuffer::new(16);
        let mut input = ChannelInput {
            spectrum: shared.spectrum.attach(5),
            i: 4,
            tx: vec![tx, tx2]
                .into_iter()
                .enumerate()
                .map(|(index, queue)| Sink {
                    stats: Default::default(),
                    missed: 0,
                    queue,
                    on_demand: false,
                    preview: false,
                    broadcast: index == 1,
                })
                .collect(),
            shared: shared.clone(),
            proc: Processor::default(),
            voice: None,
            echo: None,
            renderer: Renderer::new(1, 0., 30),
            step: 1.,
            phase: 0.,
            last: [0.; 8],
        };
        shared
            .pads
            .load(&pads::packet(6, &0.25f32.to_le_bytes()), 48000, 7)
            .unwrap();
        input.feed(&[0.], 1);
        assert_eq!(rx.pop().unwrap(), [0.25; 2]);
        assert_eq!(rx2.pop().unwrap(), [0.25; 2]);
        assert_eq!(f32::from_bits(shared.peaks[0][8].load(Relaxed)), 0.25);
        // Local-only playback must never be copied into either uplink.
        for mask in 1..=7 {
            shared
                .pads
                .load(&pads::packet(mask, &0.25f32.to_le_bytes()), 48000, 7)
                .unwrap();
            let mut monitor = [0.; 2];
            let mut other = [0.; 2];
            output_mixer(2, 0, vec![], shared.clone(), None, 0)(&mut other);
            output_mixer(2, 0, vec![], shared.clone(), None, 48000)(&mut monitor);
            input.feed(&[0.], 1);
            assert_eq!(other, [0.; 2]);
            assert_eq!(
                monitor,
                [if mask & pads::LOCAL != 0 { 0.25 } else { 0. }; 2]
            );
            assert_eq!(
                rx.pop().unwrap(),
                [if mask & pads::CHAT != 0 { 0.25 } else { 0. }; 2]
            );
            assert_eq!(
                rx2.pop().unwrap(),
                [if mask & pads::STREAM != 0 { 0.25 } else { 0. }; 2]
            );
        }
        let mut m = crate::dsp::tests::mix();
        m.mic_off = true;
        shared.mix.store(Arc::new(Compiled::new(&m)));
        assert_eq!(shared.pad_routes(&shared.mix.load()), pads::LOCAL);
        shared
            .pads
            .load(&pads::packet(6, &0.25f32.to_le_bytes()), 48000, 7)
            .unwrap();
        input.feed(&[1.], 1);
        assert_eq!(rx.pop().unwrap(), [0.; 2]);
    }
    #[test]
    fn one_mic_feeds_virtual_mic_and_stream_without_sidetone() {
        let shared = state();
        let mut settings = crate::dsp::tests::mix();
        settings.buses[0].levels[4] = 0.5;

        settings.buses[1].levels[4] = 0.25;
        shared.mix.store(Arc::new(Compiled::new(&settings)));
        let (mic, receive) = RingBuffer::new(8192);
        let (obs, broadcast) = RingBuffer::new(8192);
        let mut source = ChannelInput {
            spectrum: shared.spectrum.attach(5),
            i: 4,
            tx: vec![mic, obs]
                .into_iter()
                .enumerate()
                .map(|(i, queue)| Sink {
                    stats: Default::default(),
                    missed: 0,
                    queue,
                    on_demand: true,
                    preview: false,
                    broadcast: i == 1,
                })
                .collect(),
            proc: Processor::default(),
            voice: None,
            echo: None,
            renderer: Renderer::new(1, 0., 30),
            step: 1.,
            phase: 0.,
            last: [0.; 8],
            shared: shared.clone(),
        };
        let mut direct = mixer(
            2,
            2,
            vec![Tap::new(4, receive, 1., 480)],
            shared.clone(),
            None,
        );
        let mut stream = mixer(
            2,
            1,
            vec![Tap::new(4, broadcast, 1., 480)],
            shared.clone(),
            None,
        );
        let samples: Vec<_> = (0..4800).flat_map(|_| 0.1f32.to_le_bytes()).collect();
        shared
            .pads
            .load(&pads::packet(6, &samples), 48000, 7)
            .unwrap();
        source.feed(&[0.3; 4800], 1);
        let mut out = [0.; 4096];
        direct(&mut out);
        assert!((out[4000] - 0.2).abs() < 0.001);
        stream(&mut out);
        assert!((out[4000] - 0.1).abs() < 0.001);
        settings.mic_off = true;
        shared.mix.store(Arc::new(Compiled::new(&settings)));
        direct(&mut out);
        assert!(out.iter().all(|v| *v == 0.));
        stream(&mut out);
        assert!(out.iter().all(|v| *v == 0.));
    }
    #[test]
    fn idle_mic_drops_no_hardware_frames_and_discards_history() {
        let shared = state();
        let (queue, rx) = RingBuffer::new(8192);
        let mut sink = Sink {
            stats: Default::default(),
            missed: 0,
            queue,
            on_demand: true,
            preview: false,
            broadcast: false,
        };
        for _ in 0..9600 {
            sink.send([0.75; 2]);
            sink.finish(&shared.drops);
        }
        assert_eq!(shared.drops.load(Relaxed), 0);
        let mut read = mixer(2, 2, vec![Tap::new(4, rx, 1., 480)], shared, None);
        let mut out = [1.; 960];
        read(&mut out);
        assert!(out.iter().all(|&s| s == 0.));
    }
    #[test]
    fn resample() {
        let (mut tx, rx) = RingBuffer::new(8);
        for n in 0..4 {
            tx.push([n as f32; 2]).unwrap();
        }
        let mut t = Tap::new(0, rx, 0.5, 3);
        for n in 0..6 {
            assert_eq!(t.next(0.5), [n as f32 * 0.5; 2]);
        }
        assert_eq!(t.next(0.5), [0.; 2]);
    }
    // Exercise the same 10 ms handoff for a USB game, a physical microphone
    // and a broadcast sink. The sine is deliberately nonzero at block edges.
    #[test]
    fn continuous_tone_across_equal_blocks() {
        for (bus, channel) in [(0, 0), (2, 4), (1, 0)] {
            let (mut tx, rx) = RingBuffer::new(8192);
            let mut render = mixer(
                2,
                bus,
                vec![Tap::new(channel, rx, 1., RESERVE)],
                state(),
                None,
            );
            let mut out = [0f32; 960];
            let mut missing = 0;
            let mut worst = 0f32;
            let mut last = 0f32;
            for k in 0..110 {
                for j in 0..480 {
                    let v = 0.25
                        * (std::f64::consts::TAU * 1000. * ((k * 480 + j) as f64) / 48000.).cos()
                            as f32;
                    tx.push([v, -v]).unwrap();
                }
                render(&mut out);
                for frame in out.chunks_exact(2) {
                    if k >= 10 {
                        worst = worst.max((frame[0] - last).abs());
                        if frame[0].abs() < 0.00001 && last.abs() > 0.1 {
                            missing += 1;
                        }
                        assert_eq!(frame[0], -frame[1]);
                    }
                    last = frame[0];
                }
            }
            eprintln!("bus {bus}: {missing} unexpected zero steps/s, peak step {worst:.5}");
            assert!((0.031..0.035).contains(&worst) && missing == 0);
        }
    }
    #[test]
    fn delayed_usb_and_wasapi_callbacks() {
        let mut errors = 0;
        for (bus, channel) in [(0, 0), (2, 4), (1, 0)] {
            let (mut tx, rx) = RingBuffer::new(8192);
            let mut render = mixer(
                2,
                bus,
                vec![Tap::new(channel, rx, 1., RESERVE)],
                state(),
                None,
            );
            let mut out = [0f32; 960];
            let mut gaps = 0;
            let mut worst = 0f32;
            let mut last = 0f32;
            let mut sent = 0;
            for k in 0..600 {
                // A 10 ms block sometimes finishes after the next output request.
                let chunks = match k % 11 {
                    4 => 0,
                    5 => 2,
                    _ => 1,
                };
                for _ in 0..chunks * 480 {
                    let v =
                        0.25 * (std::f64::consts::TAU * 997. * sent as f64 / 48000.).cos() as f32;
                    tx.push([v, -v]).unwrap();
                    sent += 1;
                }
                render(&mut out);
                if k >= 5 {
                    let rms = (out.iter().map(|v| v * v).sum::<f32>() / out.len() as f32).sqrt();
                    assert!(
                        (0.17..0.185).contains(&rms),
                        "bus {bus}, block {k}, RMS {rms}"
                    );
                }
                for frame in out.chunks_exact(2) {
                    if k >= 4 {
                        let step = (frame[0] - last).abs();
                        worst = worst.max(step);
                        if step > 0.04 {
                            gaps += 1;
                        }
                    }
                    last = frame[0];
                }
            }
            eprintln!("bus {bus}: {gaps} discontinuities, peak step {worst:.5}");
            errors += gaps;
        }
        assert_eq!(errors, 0);
    }
    #[test]
    fn speech_tail_delayed_bursts_on_all_paths() {
        let mut total = 0;
        // An uninterrupted source, four late 10ms deliveries followed by
        // a catch-up burst, including the mic as heard by an OBS consumer.
        for (bus, channel) in [(0, 0), (0, 1), (1, 0), (1, 4), (2, 4)] {
            let (mut tx, rx) = RingBuffer::new(QUEUE_FRAMES);
            let tap = Tap::new(channel, rx, 1., RESERVE);
            let stats = tap.stats.clone();
            let mut render = mixer(2, bus, vec![tap], state(), None);
            let mut out = [0.; 960];
            let mut gaps = 0;
            for k in 0..1200 {
                let blocks = match k % 40 {
                    10..=13 => 0,
                    14 => 5,
                    _ => 1,
                };
                for _ in 0..blocks * 480 {
                    tx.push([0.125; 2]).unwrap();
                }
                render(&mut out);
                if k >= 160 && out.iter().any(|x| *x < 0.12) {
                    gaps += 1;
                }
            }
            eprintln!(
                "burst bus {bus}, channel {channel}: {gaps} affected blocks after warmup, {} short, {} restarts",
                stats.shortages.load(Relaxed),
                stats.restarts.load(Relaxed)
            );
            assert!(stats.shortages.load(Relaxed) <= 3);
            assert!(stats.restarts.load(Relaxed) <= 3);
            assert!(stats.extra_frames.load(Relaxed) as usize <= MAX_EXTRA);
            total += gaps;
        }
        assert_eq!(total, 0);
    }
    #[test]
    fn quiet_endings_survive_the_filtered_and_bypassed_mic_and_stream() {
        for gate in [-80., -36.] {
            let shared = state();
            let mut config = crate::dsp::tests::mix();
            config.strips[4].gate = gate;
            shared.mix.store(Arc::new(Compiled {
                processing: Arc::new(fx(false, 0., 30)),
                ..Compiled::new(&config)
            }));
            let mut sends = vec![];
            let mut outputs = vec![];
            for bus in [2, 1] {
                let (queue, rx) = RingBuffer::new(QUEUE_FRAMES);
                let tap = Tap::new(4, rx, 1., RESERVE);
                sends.push(Sink {
                    queue,
                    stats: tap.stats.clone(),
                    missed: 0,
                    on_demand: true,
                    preview: false,
                    broadcast: bus == 1,
                });
                outputs.push(mixer(2, bus, vec![tap], shared.clone(), None));
            }
            let mut source = ChannelInput {
                spectrum: shared.spectrum.attach(5),
                i: 4,
                shared: shared.clone(),
                tx: sends,
                proc: Processor::default(),
                voice: Some(crate::voice::Voice::new()),
                echo: None,
                renderer: Renderer::new(1, 0., 30),
                step: 1.,
                phase: 0.,
                last: [0.; 8],
            };
            for block in 0..50 {
                let mut samples = [0.; 480];
                let level = if block < 15 { 0.028 } else { 0.003 };
                for (i, s) in samples.iter_mut().enumerate() {
                    *s = level * (std::f32::consts::TAU * 200. * i as f32 / 48000.).sin();
                }
                if block == 40 {
                    config.mic_off = true;
                    shared.mix.store(Arc::new(Compiled::new(&config)));
                }
                source.feed(&samples, 1);
                for render in &mut outputs {
                    let mut out = [0.; 960];
                    render(&mut out);
                    if (34..40).contains(&block) {
                        let peak = out.iter().fold(0f32, |p, x| p.max(x.abs()));
                        assert!(
                            peak > 0.0027 && peak <= 0.00301,
                            "{gate} dB block {block}: {peak}"
                        );
                    }
                    if block >= 40 {
                        assert!(out.iter().all(|v| *v == 0.));
                    }
                }
            }
        }
    }

    #[test]
    fn discord_mic_recovers_from_repeated_two_period_capture_delays() {
        let (mut tx, rx) = RingBuffer::new(QUEUE_FRAMES);
        let tap = Tap::new(4, rx, 1., RESERVE);
        let stats = tap.stats.clone();
        let mut render = mixer(2, 2, vec![tap], state(), None);
        let mut out = [0.; 960];
        let mut gaps = 0;
        for k in 0..1200 {
            let blocks = match k % 40 {
                10 | 11 => 0,
                12 => 3,
                _ => 1,
            };
            for _ in 0..blocks * 480 {
                tx.push([0.25; 2]).unwrap();
            }
            render(&mut out);
            if k >= 40 && out.iter().any(|x| *x < 0.24) {
                gaps += 1;
            }
        }
        let shortages = stats.shortages.load(Relaxed);
        let restarts = stats.restarts.load(Relaxed);
        eprintln!(
            "mic jitter: {gaps} affected blocks after warmup, {shortages} short, {restarts} restarts"
        );
        assert_eq!(gaps, 0);
        assert!(shortages <= 1 && restarts <= 1);
        assert_eq!(stats.extra_frames.load(Relaxed), 480);
    }
    #[test]
    fn only_a_reading_capture_queue_counts_overflow_and_the_mic_reserve_is_bounded() {
        let shared = state();
        let (tx, rx) = RingBuffer::new(2048);
        let tap = Tap::new(4, rx, 1., RESERVE);
        let stats = tap.stats.clone();
        let mut sink = Sink {
            queue: tx,
            stats: stats.clone(),
            missed: 0,
            on_demand: true,
            preview: false,
            broadcast: false,
        };
        for _ in 0..2200 {
            sink.send([0.; 2]);
        }
        sink.finish(&shared.drops);
        assert_eq!(shared.drops.load(Relaxed), 0);
        let mut render = mixer(2, 2, vec![tap], shared.clone(), None);
        let mut output = [0.; 960];
        render(&mut output);
        let free = sink.queue.slots();
        for _ in 0..free + 7 {
            sink.send([0.25; 2]);
        }
        sink.finish(&shared.drops);
        assert_eq!(shared.drops.load(Relaxed), 7);
        assert_eq!(stats.drops.load(Relaxed), 7);
        for _ in 0..4 {
            while sink.queue.slots() > 0 {
                sink.send([0.25; 2]);
            }
            for _ in 0..6 {
                render(&mut output);
            }
        }
        assert_eq!(stats.extra_frames.load(Relaxed), 960);
        assert_eq!(stats.peak_frames.load(Relaxed), 2048);
    }

    #[test]
    fn separate_clocks_preserve_tone_and_silence() {
        for (src_rate, dst_rate) in [
            (44100, 48000),
            (48000, 44100),
            (96000, 48000),
            (48000, 96000),
        ] {
            let shared = state();
            let (queue, rx) = RingBuffer::new(QUEUE_FRAMES);
            let mut input = ChannelInput {
                spectrum: shared.spectrum.attach(1),
                i: 0,
                tx: vec![Sink {
                    stats: Default::default(),
                    missed: 0,
                    queue,
                    on_demand: false,
                    preview: false,
                    broadcast: false,
                }],
                shared: shared.clone(),
                proc: Processor::default(),
                voice: None,
                echo: None,
                renderer: Renderer::new(2, 0., 30),
                step: src_rate as f64 / 48000.,
                phase: 0.,
                last: [0.; 8],
            };
            let mut render = mixer(
                2,
                0,
                vec![Tap::new(0, rx, 48000. / dst_rate as f64, RESERVE)],
                shared.clone(),
                None,
            );
            let mut out = vec![0f32; 2 * dst_rate / 100];
            let mut source = vec![0f32; 2 * src_rate / 100];
            let mut last = 0f32;
            for k in 0..160 {
                for (j, pair) in source.chunks_exact_mut(2).enumerate() {
                    let t = (k * src_rate / 100 + j) as f64 / src_rate as f64;
                    pair[0] = if (10..130).contains(&k) {
                        (0.25 * (std::f64::consts::TAU * 997. * t).sin()) as f32
                    } else {
                        0.
                    };
                    pair[1] = -pair[0];
                }
                input.feed(&source, 2);
                render(&mut out);
                if !(10..=140).contains(&k) {
                    assert!(out.iter().all(|v| *v == 0.));
                }
                if (20..125).contains(&k) {
                    let mut sum = 0.;
                    for pair in out.chunks_exact(2) {
                        if k > 20 {
                            assert!((pair[0] - last).abs() < 0.04);
                        }
                        last = pair[0];
                        assert_eq!(pair[0], -pair[1]);
                        sum += pair[0] * pair[0];
                    }
                    let rms = (sum / (out.len() / 2) as f32).sqrt();
                    assert!(
                        (0.17..0.185).contains(&rms),
                        "{src_rate}->{dst_rate}: {rms}"
                    );
                }
            }
            assert_eq!(shared.drops.load(Relaxed), 0);
        }
    }

    #[test]
    fn starvation_releases_smoothly_and_short_clips_finish() {
        let (mut tx, rx) = RingBuffer::new(QUEUE_FRAMES);
        let mut render = mixer(2, 0, vec![Tap::new(0, rx, 1., RESERVE)], state(), None);
        let mut out = [0f32; 960];
        let mut last = 0f32;
        // A 60 ms tone, a long pause, and a 5 ms notification.
        let mut resumed = false;
        for k in 0..30 {
            for _ in 0..match k {
                0..=5 => 480,
                20 => 240,
                _ => 0,
            } {
                tx.push([0.3; 2]).unwrap();
            }
            render(&mut out);
            if k == 4 {
                assert!(out[900] > 0.29);
            }
            if k > 20 && out.iter().any(|v| *v > 0.05) {
                resumed = true;
            }
            if (10..20).contains(&k) || k > 25 {
                assert!(out.iter().all(|v| *v == 0.));
            }
            for frame in out.chunks_exact(2) {
                assert!(
                    (frame[0] - last).abs() < 0.004,
                    "step from {last} to {} in {k}",
                    frame[0]
                );
                last = frame[0];
            }
        }
        assert!(resumed);
    }
    fn fx(denoise: bool, spatial: f32, angle: i32) -> Processing {
        Processing {
            channels: (1..=5)
                .map(|slot| ChannelFx {
                    slot,
                    denoise,
                    spatial,
                    angle,
                })
                .collect(),
            echo: false,
            echo_delay: 35,
        }
    }

    fn live_channel(i: usize) -> (Engine, ChannelInput, Consumer<Frame>) {
        let engine = Engine::default();
        let m = crate::dsp::tests::mix();
        let shared = state();
        shared.mix.store(Arc::new(Compiled {
            processing: Arc::new(fx(false, 0., 30)),
            ..Compiled::new(&m)
        }));
        *engine.active.lock().unwrap() = Some(shared.clone());
        let (queue, rx) = RingBuffer::new(32768);
        let source = ChannelInput {
            spectrum: shared.spectrum.attach(i as u32 + 1),
            i,
            shared,
            proc: Processor::default(),
            voice: Some(if i == 4 {
                crate::voice::Voice::new()
            } else {
                crate::voice::Voice::stereo()
            }),
            echo: None,
            renderer: Renderer::new(2, 0., 30),
            step: 1.,
            phase: 0.,
            last: [0.; 8],
            tx: vec![Sink {
                stats: Default::default(),
                missed: 0,
                queue,
                on_demand: false,
                preview: false,
                broadcast: false,
            }],
        };
        (engine, source, rx)
    }
    #[test]
    fn eq_spectrum_follows_real_filters_and_ignores_fader_level() {
        let (engine, mut input, _rx) = live_channel(0);
        let tone: Vec<f32> = (0..8192)
            .flat_map(|i| {
                let x = 0.1 * (std::f32::consts::TAU * 1000. * i as f32 / 48000.).sin();
                [x, -x]
            })
            .collect();
        let measure = |input: &mut ChannelInput| {
            input.feed(&tone, 2);
            let bins = engine.status(true, Some(1)).unwrap().spectrum.unwrap().bins;
            assert_eq!(bins.len(), 44);
            bins[24]
        };
        assert!(engine.status(true, Some(1)).unwrap().spectrum.is_some());
        let flat = measure(&mut input);
        let mut mix = crate::dsp::tests::mix();
        mix.strips[0].bands[0].db = 6.;
        engine.apply(mix.clone(), fx(false, 0., 30)).unwrap();
        let boost = measure(&mut input);
        let measured = (boost - flat) * 73.;
        assert!((measured - 6.).abs() < 0.1, "{measured} dB");
        engine.levels(&[(0, 0, 1, 0.), (1, 0, 1, 0.)]).unwrap();
        assert!((measure(&mut input) - boost).abs() < 0.002);
        mix.strips[0].eq = false;
        engine.apply(mix, fx(false, 0., 30)).unwrap();
        assert!((measure(&mut input) - flat).abs() < 0.002);
        assert!(engine.status(false, Some(1)).unwrap().spectrum.is_none());
        assert!(engine.status(true, None).unwrap().spectrum.is_none());
    }

    #[test]
    fn globally_muted_mic_cannot_supply_inspector_data() {
        let (engine, mut input, _rx) = live_channel(4);
        let mut settings = crate::dsp::tests::mix();
        assert!(
            engine
                .status(true, Some(usb::MIC))
                .unwrap()
                .spectrum
                .is_some()
        );
        input.feed(&vec![0.31; 16384], 2);
        settings.mic_off = true;
        engine.apply(settings.clone(), fx(false, 0., 30)).unwrap();
        assert!(
            engine
                .status(true, Some(usb::MIC))
                .unwrap()
                .spectrum
                .is_none()
        );
        input.feed(&vec![0.76; 16384], 2);
        settings.mic_off = false;
        engine.apply(settings, fx(false, 0., 30)).unwrap();
        let bins = engine
            .status(true, Some(usb::MIC))
            .unwrap()
            .spectrum
            .unwrap()
            .bins;
        assert!(bins.iter().all(|v| *v == 0.));
    }

    #[test]
    fn muting_between_polls_cannot_leave_pre_mute_spectrum_in_the_window() {
        let (engine, mut input, _rx) = live_channel(4);
        let mut settings = crate::dsp::tests::mix();
        let _ = engine.status(true, Some(usb::MIC)).unwrap();
        input.feed(&vec![0.3; 16384], 2);
        settings.mic_off = true;
        engine.apply(settings.clone(), fx(false, 0., 30)).unwrap();
        settings.mic_off = false;
        engine.apply(settings, fx(false, 0., 30)).unwrap();
        let bins = engine
            .status(true, Some(usb::MIC))
            .unwrap()
            .spectrum
            .unwrap()
            .bins;
        assert!(bins.iter().all(|v| *v == 0.));
    }

    #[test]
    fn full_analyser_queue_cannot_change_program_audio_or_increment_output_drops() {
        let (engine, mut active, mut a) = live_channel(0);
        let (_baseline, mut idle, mut b) = live_channel(0);
        let _ = engine.status(true, Some(1)).unwrap();
        for j in 0..32 {
            let input: Vec<_> = (0..480)
                .flat_map(|i| {
                    let x = ((j * 480 + i) as f32 * 0.045).sin() * 0.16;
                    [x, x * 0.4]
                })
                .collect();
            active.feed(&input, 2);
            idle.feed(&input, 2);
            assert_eq!(a.slots(), b.slots());
            while let Ok(x) = a.pop() {
                assert_eq!(x, b.pop().unwrap())
            }
        }
        assert_eq!(active.shared.drops.load(Relaxed), 0);
    }

    #[test]
    fn master_meters_report_stereo_sum_without_adding_mic_or_mirrored_sinks() {
        let shared = state();
        let engine = Engine::default();
        *engine.active.lock().unwrap() = Some(shared.clone());
        let source = |x: Frame, index| {
            let (mut tx, rx) = RingBuffer::new(4096);
            for _ in 0..4000 {
                tx.push(x).unwrap();
            }
            Tap::new(index, rx, 1., 480)
        };
        let mut audio = [0.; 4096];
        for _ in 0..2 {
            let taps = vec![
                source([0.1, 0.2], 0),
                source([0.2, 0.25], 1),
                source([0.32, 0.32], 4),
            ];
            mixer(2, 1, taps, shared.clone(), None)(&mut audio);
        }
        let status = engine.status(true, None).unwrap();
        assert!(audio[4000] > 0.6);
        assert!((status.master_peaks[1][0] - 0.3).abs() < 0.001);
        assert!((status.master_peaks[1][1] - 0.45).abs() < 0.001);
        assert_eq!(status.master_peaks[0], [0.; 2]);
        assert_eq!(
            engine.status(true, None).unwrap().master_peaks,
            [[0.; 2]; 2]
        );
        mixer(2, 0, vec![source([0.1, 0.2], 0)], shared, None)(&mut audio);
        assert_eq!(
            engine.status(false, None).unwrap().master_peaks,
            [[0.; 2]; 2]
        );
        assert_eq!(
            engine.status(true, None).unwrap().master_peaks,
            [[0.; 2]; 2]
        );
    }

    #[test]
    fn ducking_only_reduces_selected_sources_and_releases() {
        let (engine, mut mic, _) = live_channel(4);
        let shared = mic.shared.clone();
        let mut m = crate::dsp::tests::mix();
        m.duck = Some(Duck {
            enabled: true,
            threshold: -30.,
            depth: 12.,
            release: 100,
            slots: vec![1],
            buses: [true, false],
        });
        engine.apply(m.clone(), fx(false, 0., 30)).unwrap();
        let mut senders = vec![];
        let mut renderers = vec![];
        for (bus, n) in [(0, 0), (0, 1), (1, 0), (2, 4)] {
            let (tx, rx) = RingBuffer::new(32768);
            senders.push(tx);
            renderers.push(mixer(
                2,
                bus,
                vec![Tap::new(n, rx, 1., RESERVE)],
                shared.clone(),
                None,
            ));
        }
        let block = |v: f32| [v; 960];
        let mut run = || {
            let mut end = vec![];
            for (tx, render) in senders.iter_mut().zip(renderers.iter_mut()) {
                let mut out = block(0.);
                for _ in 0..480 {
                    tx.push([0.25; 2]).unwrap();
                }
                render(&mut out);
                end.push(out[959]);
            }
            end
        };
        mic.feed(&block(0.001), 2);
        assert!(!engine.status(false, None).unwrap().ducking);
        for _ in 0..8 {
            run();
        }
        let before = run();
        mic.feed(&block(0.1), 2);
        assert!(engine.status(false, None).unwrap().ducking);
        for _ in 0..3 {
            run();
        }
        let after = run();
        assert!((after[0] - 0.063).abs() < 0.003);
        for i in 1..4 {
            assert!((before[i] - after[i]).abs() < 0.001);
        }
        shared.hold_until.store(0, Relaxed);
        for _ in 0..12 {
            run();
        }
        assert!((run()[0] - before[0]).abs() < 0.001);
        m.mic_off = true;
        engine.apply(m.clone(), fx(false, 0., 30)).unwrap();
        mic.feed(&block(0.4), 2);
        assert!(!engine.status(false, None).unwrap().ducking);
        m.duck.as_mut().unwrap().slots = vec![5];
        assert!(m.validate().is_err());
    }
    #[test]
    fn stream_preview_replaces_personal_without_altering_capture() {
        let engine = Engine::default();
        let shared = state();
        *engine.active.lock().unwrap() = Some(shared.clone());
        let mut m = crate::dsp::tests::mix();
        m.buses[1].levels[0] = 0.5;
        shared.mix.store(Arc::new(Compiled::new(&m)));
        let mut senders = vec![];
        let mut taps = vec![];
        for preview in [false, true, false] {
            let (tx, rx) = RingBuffer::new(8192);
            let mut tap = Tap::new(0, rx, 1., RESERVE);
            tap.preview = preview;
            taps.push(tap);
            senders.push(tx);
        }
        let mut stream = mixer(2, 1, vec![taps.pop().unwrap()], shared.clone(), None);
        let mut monitor = output_mixer(2, 0, taps, shared.clone(), None, 48000);
        for listen in [false, true, false] {
            engine.listen_stream(listen).unwrap();
            let mut a = [0.; 960];
            let mut b = [0.; 960];
            for _ in 0..8 {
                for (i, tx) in senders.iter_mut().enumerate() {
                    if i == 1 && !listen {
                        continue;
                    }
                    for _ in 0..480 {
                        tx.push([if i == 0 { 0.4 } else { 0.2 }; 2]).unwrap();
                    }
                }
                monitor(&mut a);
                stream(&mut b);
            }
            assert!((a[959] - if listen { 0.1 } else { 0.4 }).abs() < 0.001);
            assert!((b[959] - 0.1).abs() < 0.001);
        }
    }

    #[test]
    fn reports_shortage_and_reprime_independently_of_overflow() {
        let engine = Engine::default();
        let shared = state();
        *engine.active.lock().unwrap() = Some(shared.clone());
        let (mut tx, rx) = RingBuffer::new(4096);
        let t = Tap::new(0, rx, 1., RESERVE);
        let output = Arc::new(health::Destination {
            bus: 0,
            name: "Test".into(),
            rate: 48000,
            channels: 2,
            taps: vec![(0, t.stats.clone())],
            max_us: 0.into(),
            blocks: 0.into(),
        });
        shared.health.outputs.lock().unwrap().push(output.clone());
        let mut audio = mixer(2, 0, vec![t], shared, None);
        let mut block = [0.; 960];
        audio(&mut block);
        assert_eq!(output.taps[0].1.shortages.load(Relaxed), 0);
        for _ in 0..2 {
            for _ in 0..1100 {
                tx.push([0.03; 2]).unwrap();
            }
            for _ in 0..3 {
                audio(&mut block);
                output.record(std::time::Duration::from_micros(81));
            }
        }
        let d = serde_json::to_value(engine.diagnostics().unwrap()).unwrap();
        let o = &d["outputs"][0];
        assert_eq!(d["drops"], 0);
        assert_eq!(o["blocks"], 6);
        assert_eq!(o["max_us"], 81);
        assert_eq!(o["queues"][0]["shortages"], 2);
        assert_eq!(o["queues"][0]["signal"], true);
        assert_eq!(o["queues"][0]["restarts"], 1);
    }
    #[test]
    fn level_updates_reuse_filters_and_preserve_mix_rules() {
        let (engine, source, _) = live_channel(0);
        let mut m = crate::dsp::tests::mix();
        m.buses[0].balance = 0.25;
        m.buses[0].levels[0] = 0.;
        m.buses[1].muted[0] = true;
        m.buses[0].solo[0] = true;
        m.mic_off = true;
        engine.apply(m, fx(false, 0., 30)).unwrap();
        let before = source.shared.mix.load_full();
        engine
            .levels(&[(0, 0, 1, 0.8), (1, 0, 1, 0.9), (0, 1, 2, 1.), (0, 4, 5, 1.)])
            .unwrap();
        let after = source.shared.mix.load_full();
        assert!(Arc::ptr_eq(&before.filters, &after.filters));
        assert!(Arc::ptr_eq(&before.processing, &after.processing));
        assert_eq!(after.gain[0], vec![0.6, 0., 0., 0., 0.]);
        assert_eq!(after.gain[1][0], 0.);
        for bad in [
            (0, 0, 2, 1.),
            (2, 0, 1, 0.),
            (0, 9, 10, 1.),
            (0, 0, 1, f32::NAN),
            (1, 0, 1, 1.1),
        ] {
            assert!(engine.levels(&[(0, 0, 1, 0.), bad]).is_err());
            assert!(Arc::ptr_eq(&after, &source.shared.mix.load_full()));
        }
    }
    #[test]
    fn spatial_changes_between_blocks_without_reopening_streams() {
        let (engine, mut source, mut rx) = live_channel(0);
        let mut impulse = vec![0.; 2048];
        impulse[1024] = 0.5;
        let mut sample = |processing| {
            engine.apply(crate::dsp::tests::mix(), processing).unwrap();
            source.feed(&impulse, 2);
            (0..1024).map(|_| rx.pop().unwrap()).collect::<Vec<_>>()
        };
        let dry = sample(fx(false, 0., 30));
        let near = sample(fx(false, 1., 15));
        let far = sample(fx(false, 1., 75));
        assert!(dry.iter().all(|v| v[1] == 0.));
        assert!(near.iter().any(|v| v[1].abs() > 0.001));
        assert!(
            near.iter()
                .zip(&far)
                .any(|(a, b)| (a[0] - b[0]).abs() > 0.01)
        );
        assert_eq!(dry, sample(fx(false, 0., 75)));
        assert!(
            engine
                .apply(crate::dsp::tests::mix(), fx(false, 1.1, 30))
                .is_err()
        );
    }
    #[test]
    fn live_noise_reduction_attenuates_stationary_noise_and_bypasses() {
        let (engine, mut source, mut rx) = live_channel(4);
        let mut seed = 12345678u32;
        let noise: Vec<f32> = (0..24000)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                seed as i32 as f32 * 0.02 / i32::MAX as f32
            })
            .collect();
        let mut energy = |enabled| {
            engine
                .apply(crate::dsp::tests::mix(), fx(enabled, 0., 30))
                .unwrap();
            source.feed(&noise, 1);
            (0..noise.len())
                .map(|_| rx.pop().unwrap()[0].powi(2))
                .skip(12000)
                .sum::<f32>()
        };
        let dry = energy(false);
        let mut wet = 0.;
        for _ in 0..6 {
            wet = energy(true);
            eprintln!("Noise energy: dry {dry}, processed {wet}");
        }
        assert!(dry > 0.1 && wet < dry * 0.5, "dry {dry}, wet {wet}");
        assert_eq!(energy(false), dry);
    }
    #[test]
    fn live_echo_delay_follows_the_reference_clock() {
        let (engine, mut source, _) = live_channel(4);
        let (_tx, rx) = RingBuffer::new(65536);
        source.echo = Some((Box::default(), Tap::new(0, rx, 44100. / 48000., 0)));
        for (echo, ms, expected) in [(true, 100, 4410), (true, 20, 882), (false, 20, 0)] {
            engine
                .apply(
                    crate::dsp::tests::mix(),
                    Processing {
                        echo,
                        echo_delay: ms,
                        ..fx(false, 0., 30)
                    },
                )
                .unwrap();
            source.feed(&[0.; 12], 1);
            assert_eq!(source.echo.as_ref().unwrap().1.target, expected);
        }
    }
}
