use crate::{bridge, dsp::*, spatial::Renderer};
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
    labels: std::collections::BTreeMap<String, String>,
}
#[derive(Deserialize, Clone, Default)]
pub struct Routes {
    inputs: [String; 5],
    denoise: [bool; 5],
    extra: [Vec<String>; 5],
    spatial: [f32; 5],
    angle: [i32; 5],
    mic_out: String,
    echo: bool,
    echo_delay: u32,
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
    clip: bridge::TestClip,
    waiting: Arc<AtomicU32>,
    peaks: [[AtomicU32; 12]; 2],
    failed: AtomicBool,
    drops: AtomicU32,
}
struct Compiled {
    filters: [Filter; 5],
    gain: [[f32; 6]; 2],
    mic_off: bool,
}
impl Compiled {
    fn new(m: &Mix) -> Self {
        Self {
            mic_off: m.mic_off,
            filters: std::array::from_fn(|i| Filter::new(m.strips[i], 48000.)),
            gain: std::array::from_fn(|b| std::array::from_fn(|i| m.gain(b, i))),
        }
    }
}
#[derive(Serialize, Default)]
pub struct Status {
    peaks: [[f32; 12]; 2],
    failed: bool,
    drops: u32,
    waiting: u32,
}
type Response<T> = Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}

pub fn devices() -> Response<Devices> {
    let host = cpal::default_host();
    let mut result = Devices::default();
    for capture in [true, false] {
        let list = if capture {
            host.input_devices()
        } else {
            host.output_devices()
        }
        .map_err(err)?;
        for d in list {
            let (Ok(id), Ok(desc)) = (d.id(), d.description()) else {
                continue;
            };
            let id = id.to_string();
            // The WASAPI description is often just "Speakers". Its extended
            // friendly name distinguishes the adapter and virtual cable.
            let name = desc
                .extended()
                .first()
                .map(String::as_str)
                .unwrap_or(desc.name());
            if !capture {
                result.labels.insert(id.clone(), name.into());
                result.outputs.push(id.clone());
            }
            if capture || cfg!(windows) {
                let kind = if capture { "In" } else { "Loop" };
                let key = format!("{kind} · {id}");
                result
                    .labels
                    .insert(key.clone(), format!("{kind} · {name}"));
                result.inputs.push(key);
            }
        }
    }
    #[cfg(windows)]
    if let Ok(apps) = crate::sessions::capture_sources() {
        for (name, _) in apps {
            if !result.inputs.contains(&name) {
                result.inputs.push(name);
            }
        }
    }
    result.default_output = host
        .default_output_device()
        .and_then(|d| d.id().ok())
        .map(|x| x.to_string())
        .unwrap_or_default();
    Ok(result)
}
fn find(name: &str, capture: bool) -> Response<(Device, StreamConfig)> {
    let host = cpal::default_host();
    let dev = name
        .parse()
        .ok()
        .and_then(|id| host.device_by_id(&id))
        .ok_or_else(|| "Устройство недоступно. Проверьте маршруты".to_string())?;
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
        let mut seen = std::collections::HashSet::new();
        for i in 0..5 {
            if self.extra[i].len() > 7
                || self.extra[i].iter().any(|n| !n.starts_with("App · "))
                || (!self.extra[i].is_empty() && !self.inputs[i].starts_with("App · "))
            {
                return Err("Для группы выберите программы App".into());
            }
            for n in std::iter::once(&self.inputs[i]).chain(&self.extra[i]) {
                if !n.is_empty() && !seen.insert(n) {
                    return Err("Источник уже назначен".into());
                }
            }
            if !(0.0..=1.).contains(&self.spatial[i])
                || !(15..=75).contains(&self.angle[i]) && self.spatial[i] > 0.
            {
                return Err("Проверьте параметры пространства".into());
            }
        }
        if self.echo_delay > 200 {
            return Err("Задержка эха до 200 мс".into());
        }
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
        if !self.mic_out.is_empty() {
            if self.inputs[4].is_empty()
                || self.mic_out == bridge::ENDPOINT
                || groups.iter().any(|g| g.1 == self.mic_out)
                || self
                    .inputs
                    .iter()
                    .any(|x| x.strip_prefix("Loop · ") == Some(&self.mic_out))
            {
                return Err(
                    "Для обработанного микрофона выберите свой вход и отдельный выход".into(),
                );
            }
            groups.push((2, self.mic_out.clone(), vec![4]));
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
    fn new(index: usize, rx: Consumer<Frame>, ratio: f64, target: usize) -> Self {
        Self {
            index,
            rx,
            ratio,
            target,
            phase: 0.,
            a: [0.; 2],
            b: [0.; 2],
            ready: false,
            gain: 0.,
        }
    }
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
fn mixer(
    channels: usize,
    bus: usize,
    mut taps: Vec<Tap>,
    shared: Arc<Shared>,
    mut reference: Option<Producer<Frame>>,
) -> impl FnMut(&mut [f32]) + Send + 'static {
    let mut limiter = Limiter::default();
    let mut master = 0.;
    move |data: &mut [f32]| {
        let control = shared.mix.load();
        let levels = if bus == 2 {
            let mut gains = [1.; 6];
            if control.mic_off {
                gains[4] = 0.;
            }
            gains
        } else {
            control.gain[bus]
        };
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
            if let Some(tx) = reference.as_mut() {
                let _ = tx.push(y);
            }
            for k in 0..2 {
                peaks[10 + k] = peaks[10 + k].max(y[k].abs());
                if k < channels {
                    frame[k] = y[k];
                }
            }
        }
        if bus == 2 {
            return;
        }
        for (meter, val) in shared.peaks[bus].iter().zip(peaks) {
            meter.fetch_max(val.to_bits(), Relaxed);
        }
    }
}
struct ChannelInput {
    i: usize,
    tx: Vec<Producer<Frame>>,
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
        for frame in data.chunks_exact(channels) {
            while self.phase < 1. {
                for j in 0..channels_used {
                    input[j] = self.last[j] + (frame[j] - self.last[j]) * self.phase as f32;
                }
                self.phase += self.step;
                let mut x = self.renderer.run(&input[..channels_used]);
                if let Some((filter, ref_tap)) = &mut self.echo {
                    let reference = ref_tap.next(ref_tap.ratio);
                    x = filter.clean((reference[0] + reference[1]) * 0.5, x);
                }
                if let Some(v) = &mut self.voice {
                    x = v.run(x);
                }
                let y = self.proc.run(x, &control.filters[self.i]);
                if self.i == 4 {
                    self.shared.clip.push(if control.mic_off {
                        0.
                    } else {
                        (y[0] + y[1]) * 0.5
                    });
                }
                for sink in &mut self.tx {
                    if sink.push(y).is_err() {
                        self.shared.drops.fetch_add(1, Relaxed);
                    }
                }
            }
            self.last[..channels_used].copy_from_slice(&frame[..channels_used]);
            self.phase -= 1.;
        }
    }
    fn connect(mut self, dev: Device, config: StreamConfig) -> Response<Stream> {
        let channels = config.channels as usize;
        let error = self.shared.clone();
        dev.build_input_stream(
            &config,
            move |data: &[f32], _| self.feed(data, channels),
            move |_| error.failed.store(true, Relaxed),
            None,
        )
        .map_err(err)
    }
}
enum Source {
    Device(Device, StreamConfig),
    #[cfg(windows)]
    Process(String),
}
#[derive(Default)]
struct Streams {
    audio: Vec<Stream>,
    tasks: Vec<bridge::Task>,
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
        let mut sources = vec![];
        for (i, name) in r.inputs.iter().enumerate() {
            if name.is_empty() {
                continue;
            }
            #[cfg(windows)]
            if name.starts_with("App · ") {
                for n in std::iter::once(name).chain(&r.extra[i]) {
                    sources.push((i, Source::Process(n.clone()), 48000, 2));
                }
                continue;
            }
            let (id, cap) = if let Some(n) = name.strip_prefix("Loop · ") {
                (n, false)
            } else {
                (name.trim_start_matches("In · "), true)
            };
            let (d, c) = find(id, cap)?;
            let (rate, count) = (c.sample_rate, c.channels);
            if !matches!(count, 1 | 2 | 4 | 6 | 8) {
                return Err("Нужен формат моно, стерео, квадро, 5.1 или 7.1".into());
            }
            sources.push((i, Source::Device(d, c), rate, count));
        }
        let shared = Arc::new(Shared {
            mix: ArcSwap::from_pointee(Compiled::new(&m)),
            clip: Default::default(),
            waiting: Default::default(),
            peaks: Default::default(),
            failed: false.into(),
            drops: 0.into(),
        });
        let mut sinks: Vec<Vec<Producer<Frame>>> = (0..sources.len()).map(|_| vec![]).collect();
        let mut streams = Streams::default();
        let mut echo = None;
        for (bus, name, indices) in groups {
            let dev = if bus == 1 && name == bridge::ENDPOINT {
                None
            } else {
                Some(find(&name, false)?)
            };
            let (channels, rate) = dev
                .as_ref()
                .map(|(_, c)| (c.channels as usize, c.sample_rate))
                .unwrap_or((2, 48000));
            let mut taps = vec![];
            for (j, (i, _, _, _)) in sources.iter().enumerate() {
                if indices.contains(i) {
                    let (tx, rx) = RingBuffer::new(8192);
                    sinks[j].push(tx);
                    taps.push(Tap::new(*i, rx, 48000. / rate as f64, 480));
                }
            }
            let reference = if bus == 0 && name == r.monitor && r.echo {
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
            let mut render = mixer(channels, bus, taps, shared.clone(), reference);
            if let Some((d, c)) = dev {
                let error = shared.clone();
                streams.audio.push(
                    d.build_output_stream(
                        &c,
                        move |data: &mut [f32], _| render(data),
                        move |_| error.failed.store(true, Relaxed),
                        None,
                    )
                    .map_err(err)?,
                );
            } else {
                streams.tasks.push(bridge::listen(render)?);
            }
        }
        if r.echo && (echo.is_none() || !r.inputs[4].starts_with("In · ")) {
            return Err("Для эхоподавления нужен микрофон In и общий выход".into());
        }
        for ((i, src, rate, count), tx) in sources.into_iter().zip(sinks) {
            let input = ChannelInput {
                i,
                tx,
                shared: shared.clone(),
                proc: Processor::default(),
                voice: r.denoise[i].then(crate::voice::Voice::new),
                echo: if i == 4 { echo.take() } else { None },
                renderer: Renderer::new(count as usize, r.spatial[i], r.angle[i]),
                step: rate as f64 / 48000.,
                phase: 0.,
                last: [0.; 8],
            };
            match src {
                Source::Device(d, c) => streams.audio.push(input.connect(d, c)?),
                #[cfg(windows)]
                Source::Process(name) => {
                    let mut input = input;
                    streams.tasks.push(crate::process::watch(
                        name,
                        move |frames| input.feed(frames.as_flattened(), 2),
                        shared.waiting.clone(),
                    ));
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
            s.mix.store(Arc::new(Compiled::new(&m)));
        }
        Ok(())
    }
    pub fn clip(&self, start: bool) -> Response<Vec<u8>> {
        let guard = self.active.lock().map_err(err)?;
        let shared = guard.as_ref().ok_or("Запустите микшер")?;
        if start {
            shared.clip.begin();
            return Ok(vec![]);
        }
        Ok(shared.clip.take().unwrap_or_default())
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
            waiting: s.waiting.load(Relaxed),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn state() -> Arc<Shared> {
        Arc::new(Shared {
            mix: ArcSwap::from_pointee(Compiled::new(&crate::dsp::tests::mix())),
            clip: Default::default(),
            waiting: Default::default(),
            peaks: Default::default(),
            failed: false.into(),
            drops: 0.into(),
        })
    }
    #[test]
    fn grouped_apps_are_summed_and_mic_respects_global_mute() {
        let shared = state();
        let tap = |level: f32, index| {
            let (mut tx, rx) = RingBuffer::new(4096);
            for _ in 0..4000 {
                tx.push([level; 2]).unwrap();
            }
            Tap::new(index, rx, 1., 480)
        };
        let mut audio = [0.; 4096];
        mixer(2, 1, vec![tap(0.1, 2), tap(0.3, 2)], shared.clone(), None)(&mut audio);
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
    fn resampling_before_voice() {
        for rate in [32000, 44100, 48000, 96000] {
            let (tx, rx) = RingBuffer::new(5000);
            let mut input = ChannelInput {
                i: 4,
                tx: vec![tx],
                shared: state(),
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
    fn duplicate_group_and_mic_routes_rejected() {
        let mut r = Routes {
            monitor: "A".into(),
            stream: bridge::ENDPOINT.into(),
            ..Default::default()
        };
        r.inputs[0] = "App · first".into();
        r.extra[0].push("App · second".into());
        r.inputs[1] = "App · second".into();
        assert!(r.groups().is_err());
        r.inputs[1].clear();
        r.mic_out = "Mic".into();
        assert!(r.groups().is_err());
        r.inputs[4] = "In · USB".into();
        assert_eq!(r.groups().unwrap().len(), 3);
        r.mic_out = "A".into();
        assert!(r.groups().is_err());
    }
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
