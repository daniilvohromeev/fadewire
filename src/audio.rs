use crate::dsp::*;
use arc_swap::ArcSwap;
use cpal::{
    Device, SampleFormat, Stream, StreamConfig,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use rtrb::{Consumer, Producer, RingBuffer};
use serde::{Deserialize, Serialize};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
};

#[derive(Serialize, Default)]
pub struct Devices {
    inputs: Vec<String>,
    outputs: Vec<String>,
    default_output: String,
}
#[derive(Deserialize, Clone, Default)]
pub struct Routes {
    inputs: [String; 5],
    denoise: [bool; 5],
    monitor: String,
    stream: String,
    overrides: [String; 5],
}
#[derive(Default)]
pub struct Engine {
    worker: Mutex<Option<Worker>>,
    active: Mutex<Option<Arc<Shared>>>,
}
struct Shared {
    mix: ArcSwap<Compiled>,
    rates: [f32; 5],
    peaks: [[AtomicU32; 12]; 2],
    failed: AtomicBool,
    drops: AtomicU32,
}
struct Compiled {
    filters: [Filter; 5],
    gain: [[f32; 6]; 2],
}
impl Compiled {
    fn new(m: &Mix, rates: [f32; 5]) -> Self {
        Self {
            filters: std::array::from_fn(|i| Filter::new(m.strips[i], rates[i])),
            gain: std::array::from_fn(|b| std::array::from_fn(|i| m.gain(b, i))),
        }
    }
}
#[derive(Serialize, Default)]
pub struct Status {
    peaks: [[f32; 12]; 2],
    failed: bool,
    drops: u32,
}
type Response<T> = Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}

pub fn devices() -> Response<Devices> {
    let host = cpal::default_host();
    let mut inputs: Vec<_> = host
        .input_devices()
        .map_err(err)?
        .filter_map(|d| d.name().ok())
        .map(|n| format!("In · {n}"))
        .collect();
    let outputs: Vec<_> = host
        .output_devices()
        .map_err(err)?
        .filter_map(|d| d.name().ok())
        .collect();
    if cfg!(windows) {
        inputs.extend(outputs.iter().map(|n| format!("Loop · {n}")));
    }
    #[cfg(windows)]
    if let Ok(apps) = crate::sessions::capture_sources() {
        inputs.extend(apps.into_iter().map(|(name, _)| name));
    }
    let default_output = host
        .default_output_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();
    Ok(Devices {
        inputs,
        outputs,
        default_output,
    })
}

fn find(name: &str, capture: bool) -> Response<(Device, StreamConfig)> {
    let host = cpal::default_host();
    let all = if capture {
        host.input_devices()
    } else {
        host.output_devices()
    }
    .map_err(err)?;
    let mut found = all.filter(|d| d.name().as_deref() == Ok(name));
    let dev = found
        .next()
        .ok_or_else(|| format!("Устройство недоступно — {name}"))?;
    if found.next().is_some() {
        return Err(format!(
            "Переименуйте одинаковые устройства в Windows — {name}"
        ));
    }
    let c = if capture {
        dev.default_input_config()
    } else {
        dev.default_output_config()
    }
    .map_err(err)?;
    if c.sample_format() != SampleFormat::F32 || c.channels() == 0 {
        return Err(format!(
            "Выберите устройство с микшированием Float32 — {name}"
        ));
    }
    Ok((dev, c.config()))
}

impl Routes {
    fn output(&self, i: usize) -> &str {
        if self.overrides[i].is_empty() {
            &self.monitor
        } else {
            &self.overrides[i]
        }
    }
    fn groups(&self) -> Response<Vec<(usize, String, Vec<usize>)>> {
        let mut groups: Vec<(usize, String, Vec<usize>)> = vec![];
        for (i, input) in self.inputs.iter().enumerate() {
            if input.is_empty() {
                continue;
            }
            if self.inputs[..i].contains(input) {
                return Err("Источник уже назначен другому каналу".into());
            }
            let name = self.output(i);
            if name.is_empty() {
                return Err("Выберите выход для мониторинга".into());
            }
            if name == self.stream {
                return Err("Выберите разные выходы для себя и стрима".into());
            }
            for (bus, n) in [name, &self.stream].into_iter().enumerate() {
                if n.is_empty() {
                    continue;
                }
                if self
                    .inputs
                    .iter()
                    .any(|x| x.strip_prefix("Loop · ") == Some(n))
                {
                    return Err(format!("Петля сигнала — смените выход {n}"));
                }
                if let Some(g) = groups.iter_mut().find(|g| g.1 == n) {
                    g.2.push(i);
                } else {
                    groups.push((bus, n.to_string(), vec![i]));
                }
            }
        }
        if groups.is_empty() {
            return Err("Назначьте хотя бы один источник".into());
        }
        Ok(groups)
    }
}

// One consumer per output clock. Linear interpolation handles different sample
// rates. Small feedback around the desired queue depth absorbs clock drift.
struct Tap {
    index: usize,
    rx: Consumer<Frame>,
    ratio: f64,
    phase: f64,
    a: Frame,
    b: Frame,
    ready: bool,
    target: usize,
    gain: f32,
}
impl Tap {
    fn next(&mut self, ratio: f64) -> Frame {
        if !self.ready {
            if self.rx.slots() < self.target {
                return [0.; 2];
            }
            self.a = self.rx.pop().unwrap();
            self.b = self.rx.pop().unwrap();
            self.phase = 0.;
            self.ready = true;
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
fn output(
    dev: Device,
    config: StreamConfig,
    bus: usize,
    mut taps: Vec<Tap>,
    shared: Arc<Shared>,
) -> Response<Stream> {
    let channels = config.channels as usize;
    let mut limiter = Limiter::default();
    let error = shared.clone();
    let mut master = 0.;
    dev.build_output_stream(
        &config,
        move |data: &mut [f32], _| {
            let control = shared.mix.load();
            let levels = control.gain[bus];
            let mut peaks = [0f32; 12];
            data.fill(0.);
            for t in &mut taps {
                let n = t.index;
                let drift = (t.rx.slots() as f64 / t.target as f64 - 1.5).clamp(-1., 1.);
                let ratio = t.ratio * (1. + 0.0005 * drift);
                for frame in data.chunks_exact_mut(channels) {
                    let x = t.next(ratio);
                    t.gain = if levels[n] == 0. {
                        0.
                    } else {
                        t.gain + (levels[n] - t.gain) * 0.008
                    };
                    for k in 0..2 {
                        let sample = x[k] * t.gain;
                        peaks[2 * n + k] = peaks[2 * n + k].max(sample.abs());
                        if channels == 1 {
                            frame[0] += sample * 0.5;
                        } else {
                            frame[k] += sample;
                        }
                    }
                }
            }
            for frame in data.chunks_exact_mut(channels) {
                master = if levels[MASTER] == 0. {
                    0.
                } else {
                    master + (levels[MASTER] - master) * 0.008
                };
                let y = limiter.run([frame[0] * master, frame[1 % channels] * master]);
                for k in 0..2 {
                    peaks[10 + k] = peaks[10 + k].max(y[k].abs());
                    if k < channels {
                        frame[k] = y[k];
                    }
                }
            }
            for (meter, val) in shared.peaks[bus].iter().zip(peaks) {
                meter.fetch_max(val.to_bits(), Relaxed);
            }
        },
        move |_| error.failed.store(true, Relaxed),
        None,
    )
    .map_err(err)
}
struct ChannelInput {
    i: usize,
    tx: Vec<Producer<Frame>>,
    shared: Arc<Shared>,
    proc: Processor,
    voice: Option<crate::voice::Voice>,
}
impl ChannelInput {
    fn feed(&mut self, frames: impl Iterator<Item = Frame>) {
        let control = self.shared.mix.load();
        for mut frame in frames {
            if let Some(v) = &mut self.voice {
                frame = v.run(frame);
            }
            let x = self.proc.run(frame, &control.filters[self.i]);
            for sink in &mut self.tx {
                if sink.push(x).is_err() {
                    self.shared.drops.fetch_add(1, Relaxed);
                }
            }
        }
    }
    fn connect(mut self, dev: Device, config: StreamConfig) -> Response<Stream> {
        let channels = config.channels as usize;
        let error = self.shared.clone();
        dev.build_input_stream(
            &config,
            move |data: &[f32], _| {
                self.feed(
                    data.chunks_exact(channels)
                        .map(|frame| [frame[0], frame[1 % channels]]),
                )
            },
            move |_| error.failed.store(true, Relaxed),
            None,
        )
        .map_err(err)
    }
}
enum Source {
    Device(Device, StreamConfig),
    #[cfg(windows)]
    Process(u32),
}
#[derive(Default)]
struct Streams {
    audio: Vec<Stream>,
    #[cfg(windows)]
    apps: Vec<crate::process::Capture>,
}
struct Worker {
    stop: std::sync::mpsc::Sender<()>,
    handle: std::thread::JoinHandle<()>,
}
impl Engine {
    pub fn start(&self, r: Routes, m: Mix) -> Response<()> {
        m.validate()?;
        let mut worker = self.worker.lock().map_err(err)?;
        if worker.is_some() {
            return Err("Сначала остановите звук".into());
        }
        let (reply, ready) = std::sync::mpsc::channel();
        let (stop, rx) = std::sync::mpsc::channel();
        // Streams stay on the owner thread, including destruction.
        let handle = std::thread::spawn(move || match Self::open(r, m) {
            Ok((shared, streams)) => {
                let _ = reply.send(Ok(shared));
                let _ = rx.recv();
                drop(streams);
            }
            Err(e) => {
                let _ = reply.send(Err(e));
            }
        });
        *self.active.lock().map_err(err)? = Some(ready.recv().map_err(err)??);
        *worker = Some(Worker { stop, handle });
        Ok(())
    }
    fn open(r: Routes, m: Mix) -> Response<(Arc<Shared>, Streams)> {
        let groups = r.groups()?;
        let mut rates = [48000.; 5];
        let mut sources = vec![];
        for (i, name) in r.inputs.iter().enumerate() {
            if name.is_empty() {
                continue;
            }
            #[cfg(windows)]
            if name.starts_with("App · ") {
                let (_, pid) = crate::sessions::capture_sources()?
                    .into_iter()
                    .find(|(n, _)| n == name)
                    .ok_or_else(|| {
                        format!("Запустите приложение и выберите источник заново — {name}")
                    })?;
                sources.push((i, Source::Process(pid)));
                continue;
            }
            let (id, cap) = if let Some(n) = name.strip_prefix("Loop · ") {
                (n, false)
            } else {
                (name.trim_start_matches("In · "), true)
            };
            let (d, c) = find(id, cap)?;
            rates[i] = c.sample_rate.0 as f32;
            if r.denoise[i] && rates[i] != 48000. {
                return Err(format!("Для шумоподавления установите 48 кГц — {name}"));
            }
            sources.push((i, Source::Device(d, c)));
        }
        let shared = Arc::new(Shared {
            mix: ArcSwap::from_pointee(Compiled::new(&m, rates)),
            rates,
            peaks: Default::default(),
            failed: false.into(),
            drops: 0.into(),
        });
        let mut sinks: [Vec<Producer<Frame>>; 5] = Default::default();
        let mut streams = Streams::default();
        for (bus, name, indices) in groups {
            let (d, c) = find(&name, false)?;
            let mut taps = vec![];
            for i in indices {
                let (tx, rx) = RingBuffer::new(8192);
                sinks[i].push(tx);
                taps.push(Tap {
                    index: i,
                    rx,
                    ratio: rates[i] as f64 / c.sample_rate.0 as f64,
                    phase: 0.,
                    a: [0.; 2],
                    b: [0.; 2],
                    ready: false,
                    target: (rates[i] as usize / 100).clamp(2, 4096),
                    gain: 0.,
                });
            }
            streams.audio.push(output(d, c, bus, taps, shared.clone())?);
        }
        for (i, src) in sources {
            let input = ChannelInput {
                i,
                tx: std::mem::take(&mut sinks[i]),
                shared: shared.clone(),
                proc: Processor::default(),
                voice: r.denoise[i].then(crate::voice::Voice::new),
            };
            match src {
                Source::Device(d, c) => streams.audio.push(input.connect(d, c)?),
                #[cfg(windows)]
                Source::Process(pid) => {
                    let mut input = input;
                    let error = shared.clone();
                    streams.apps.push(crate::process::Capture::open(
                        pid,
                        move |frames| input.feed(frames.iter().copied()),
                        move || error.failed.store(true, Relaxed),
                    )?);
                }
            }
        }
        for s in &streams.audio {
            s.play().map_err(err)?;
        }
        Ok((shared, streams))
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
    pub fn apply(&self, m: Mix) -> Response<()> {
        m.validate()?;
        if let Some(s) = self.active.lock().map_err(err)?.as_ref() {
            s.mix.store(Arc::new(Compiled::new(&m, s.rates)));
        }
        Ok(())
    }
    pub fn status(&self) -> Response<Status> {
        let active = self.active.lock().map_err(err)?;
        let Some(s) = active.as_ref() else {
            return Ok(Status::default());
        };
        Ok(Status {
            peaks: std::array::from_fn(|b| {
                std::array::from_fn(|i| f32::from_bits(s.peaks[b][i].swap(0, Relaxed)))
            }),
            failed: s.failed.load(Relaxed),
            drops: s.drops.load(Relaxed),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_feedback() {
        let mut r = Routes {
            monitor: "Phones".into(),
            ..Default::default()
        };
        assert!(r.groups().is_err());
        r.inputs[0] = "Loop · Phones".into();
        assert!(r.groups().is_err());
        r.monitor = "DAC".into();
        r.stream = "Broadcast".into();
        r.inputs[1] = "In · Cable".into();
        assert_eq!(r.groups().unwrap().len(), 2);
        r.overrides[1] = "Desk".into();
        assert_eq!(r.groups().unwrap().len(), 3);
        r.overrides[1] = "Broadcast".into();
        assert!(r.groups().is_err());
    }
    #[test]
    fn resample() {
        let (mut tx, rx) = RingBuffer::new(8);
        for n in 0..4 {
            tx.push([n as f32; 2]).unwrap();
        }
        let mut t = Tap {
            index: 0,
            rx,
            ratio: 0.5,
            phase: 0.,
            a: [0.; 2],
            b: [0.; 2],
            ready: false,
            target: 3,
            gain: 0.,
        };
        for n in 0..6 {
            assert_eq!(t.next(0.5), [n as f32 * 0.5; 2]);
        }
        assert_eq!(t.next(0.5), [0.; 2]);
    }
}
