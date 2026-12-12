use crate::{bridge, dsp::*, spatial::Renderer};
use arc_swap::ArcSwap;
use cpal::{
    Device, SampleFormat, Stream, StreamConfig,
    traits::{DeviceTrait, HostTrait, StreamTrait},
};
use rtrb::{Consumer, Producer, RingBuffer};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
};

pub use crate::{
    endpoints::{Devices, enumerate as devices},
    routes::Routes,
};
use crate::{pads::Pads, routes::MicMode};
#[derive(Default)]
pub struct Engine {
    worker: Mutex<Option<Worker>>,
    active: Mutex<Option<Arc<Shared>>>,
}
struct Shared {
    mix: ArcSwap<Compiled>,
    clip: bridge::TestClip,
    waiting: Arc<AtomicU32>,
    peaks: [Vec<AtomicU32>; 2],
    mic: usize,
    has_mic: bool,
    missing: Vec<u32>,
    pads: Pads,
    direct: arc_swap::ArcSwapOption<crate::direct::Direct>,
    original: bool,
    failed: AtomicBool,
    drops: AtomicU32,
}
struct Compiled {
    filters: Vec<Filter>,
    gain: [Vec<f32>; 2],
    mic_off: bool,
}
impl Compiled {
    fn new(m: &Mix) -> Self {
        Self {
            mic_off: m.mic_off,
            filters: m.strips.iter().map(|s| Filter::new(*s, 48000.)).collect(),
            gain: std::array::from_fn(|b| (0..=m.strips.len()).map(|i| m.gain(b, i)).collect()),
        }
    }
}
#[derive(Serialize, Default)]
pub struct Status {
    peaks: [Vec<f32>; 2],
    missing: Vec<u32>,
    playing: bool,
    direct: bool,
    failed: bool,
    drops: u32,
    waiting: u32,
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
    let master_index = shared.mic + 1;
    let mut peaks = vec![0f32; (master_index + 1) * 2];
    let mut master = 0.;
    move |data: &mut [f32]| {
        let control = shared.mix.load();
        let levels = &control.gain[if bus == 2 { 0 } else { bus }];
        let volume = if bus == 2 { 1. } else { levels[master_index] };
        peaks.fill(0.);
        data.fill(0.);
        for t in &mut taps {
            let n = t.index;
            let target = if shared.original && n == shared.mic && bus == 0 && levels[n] > 0. {
                1.
            } else {
                levels[n]
            };
            let drift = (t.rx.slots() as f64 / t.target as f64 - 1.5).clamp(-1., 1.);
            let ratio = t.ratio * (1. + 0.0005 * drift);
            for frame in data.chunks_exact_mut(channels) {
                let x = t.next(ratio);
                t.gain = if target == 0. {
                    0.
                } else {
                    t.gain + (target - t.gain) * 0.008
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
            master = if volume == 0. {
                0.
            } else {
                master + (volume - master) * 0.008
            };
            let y = limiter.run([frame[0] * master, frame[1 % channels] * master]);
            if let Some(tx) = reference.as_mut() {
                let _ = tx.push(y);
            }
            for k in 0..2 {
                peaks[master_index * 2 + k] = peaks[master_index * 2 + k].max(y[k].abs());
                if k < channels {
                    frame[k] = y[k];
                }
            }
        }
        if bus == 2 {
            return;
        }
        for (meter, val) in shared.peaks[bus].iter().zip(peaks.iter().copied()) {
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
        let is_mic = self.i == self.shared.mic;
        let mut mic_peaks = [0.0f32; 2];
        let mut pad = self.shared.pads.reader();
        let link = self.shared.direct.load();
        if self.shared.original && is_mic {
            let Some(direct) = link.as_ref() else { return };
            if !direct.heartbeat() {
                self.shared.failed.store(true, Relaxed);
                return;
            }
        }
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
                let mut y = if is_mic && self.shared.original {
                    x
                } else {
                    self.proc.run(x, &control.filters[self.i])
                };
                if is_mic {
                    let s = if let Some(direct) = link.as_ref() {
                        direct.send(pad());
                        0.
                    } else {
                        pad()
                    };
                    for sample in &mut y {
                        *sample = if control.mic_off {
                            0.
                        } else {
                            (*sample + s).clamp(-1., 1.)
                        };
                    }
                    for k in 0..2 {
                        let gain = if self.shared.original {
                            1.
                        } else {
                            control.gain[0][self.i]
                        };
                        mic_peaks[k] = mic_peaks[k].max((y[k] * gain).abs());
                    }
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
        // Mic metering is independent of sidetone and of the stream destination.
        if is_mic {
            for (k, value) in mic_peaks.into_iter().enumerate() {
                self.shared.peaks[0][self.i * 2 + k].fetch_max(value.to_bits(), Relaxed);
            }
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
    pub fn start(&self, r: Routes, m: Mix) -> Response<crate::routes::Opened> {
        m.validate()?;
        let mut worker = self.worker.lock().map_err(err)?;
        if worker.is_some() {
            return Err("Сначала остановите звук".into());
        }
        let (reply, ready) = std::sync::mpsc::channel();
        let (stop, rx) = std::sync::mpsc::channel();
        // Streams stay on the owner thread, including destruction.
        let handle = std::thread::spawn(move || match Self::open(r, m) {
            Ok((shared, streams, opened)) => {
                let _ = reply.send(Ok((shared, opened)));
                let _ = rx.recv();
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
    fn open(r: Routes, m: Mix) -> Response<(Arc<Shared>, Streams, crate::routes::Opened)> {
        if r.channels.len() != m.strips.len() {
            return Err("Разное число каналов".into());
        }
        let inventory = devices()?;
        let plan = r.plan(&inventory)?;
        let original = r.mic_mode == MicMode::Original;
        if original && (r.microphone.is_empty() || r.echo) {
            return Err(
                "Выберите физический микрофон и отключите локальное эхоподавление для режима APO"
                    .into(),
            );
        }
        let opened = plan.snapshot(&r, &inventory);
        let groups = plan.sinks;
        let mut sources = vec![];
        for (i, name) in plan.sources {
            #[cfg(windows)]
            if name.starts_with("App · ") {
                sources.push((i, Source::Process(name), 48000, 2));
                continue;
            }
            let (id, cap) = (
                name.strip_prefix("In · ").ok_or("Недопустимый источник")?,
                true,
            );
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
            peaks: std::array::from_fn(|_| {
                (0..(plan.mic + 2) * 2).map(|_| AtomicU32::new(0)).collect()
            }),
            mic: plan.mic,
            has_mic: !r.microphone.is_empty(),
            missing: plan.missing,
            pads: Default::default(),
            direct: Default::default(),
            original,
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
        if r.echo && (echo.is_none() || r.microphone.is_empty()) {
            return Err("Для эхоподавления нужен микрофон In и общий выход".into());
        }
        for ((i, src, rate, count), tx) in sources.into_iter().zip(sinks) {
            let input = ChannelInput {
                i,
                tx,
                shared: shared.clone(),
                proc: Processor::default(),
                voice: (r.channels[i].denoise && !(original && i == plan.mic))
                    .then(crate::voice::Voice::new),
                echo: if i == plan.mic { echo.take() } else { None },
                renderer: Renderer::new(count as usize, r.channels[i].spatial, r.channels[i].angle),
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
        if original {
            let direct = crate::direct::Direct::connect(
                inventory
                    .capture_guids
                    .get(&r.microphone)
                    .ok_or("Windows не сообщила GUID микрофона. Проверьте драйвер устройства.")?,
                &m,
                r.channels[plan.mic].denoise,
            )?;
            shared.direct.store(Some(Arc::new(direct)));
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
    pub fn apply(&self, m: Mix) -> Response<()> {
        m.validate()?;
        if let Some(s) = self.active.lock().map_err(err)?.as_ref() {
            if m.strips.len() != s.mic + 1 {
                return Err("Перезапустите микшер после изменения каналов".into());
            }
            if m.mic_off || m.buses[0].muted[s.mic] {
                s.pads.stop();
            }
            if let Some(direct) = s.direct.load().as_ref() {
                direct.apply(&m);
            }
            s.mix.store(Arc::new(Compiled::new(&m)));
        }
        Ok(())
    }
    pub fn sound(&self, pcm: &[u8]) -> Response<()> {
        let active = self.active.lock().map_err(err)?;
        let s = active.as_ref().ok_or("Запустите микшер")?;
        if pcm.is_empty() {
            s.pads.stop();
            if let Some(direct) = s.direct.load().as_ref() {
                direct.clear();
            }
            return Ok(());
        }
        if !s.has_mic || s.mix.load().gain[0][s.mic] == 0. {
            return Err("Включите микрофон и проверьте его уровень".into());
        }
        s.pads.load(pcm)
    }
    pub fn clip(&self, start: bool) -> Response<Vec<u8>> {
        let guard = self.active.lock().map_err(err)?;
        let shared = guard.as_ref().ok_or("Запустите микшер")?;
        if !shared.has_mic {
            return Err("Микрофон не выбран".into());
        }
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
                s.peaks[b]
                    .iter()
                    .map(|x| f32::from_bits(x.swap(0, Relaxed)))
                    .collect()
            }),
            missing: s.missing.clone(),
            playing: s.pads.playing(),
            direct: s.original && s.direct.load().is_some(),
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
            peaks: std::array::from_fn(|_| (0..12).map(|_| AtomicU32::new(0)).collect()),
            mic: 4,
            has_mic: true,
            missing: vec![],
            pads: Default::default(),
            direct: Default::default(),
            original: false,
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
    fn pad_reaches_processed_mic_and_all_sinks() {
        let shared = state();
        let (tx, mut rx) = RingBuffer::new(16);
        let (tx2, mut rx2) = RingBuffer::new(16);
        let mut input = ChannelInput {
            i: 4,
            tx: vec![tx, tx2],
            shared: shared.clone(),
            proc: Processor::default(),
            voice: None,
            echo: None,
            renderer: Renderer::new(1, 0., 30),
            step: 1.,
            phase: 0.,
            last: [0.; 8],
        };
        shared.pads.load(&0.25f32.to_le_bytes()).unwrap();
        input.feed(&[0.], 1);
        assert_eq!(rx.pop().unwrap(), [0.25; 2]);
        assert_eq!(rx2.pop().unwrap(), [0.25; 2]);
        assert_eq!(f32::from_bits(shared.peaks[0][8].load(Relaxed)), 0.25);
        let mut m = crate::dsp::tests::mix();
        m.mic_off = true;
        shared.mix.store(Arc::new(Compiled::new(&m)));
        shared.pads.load(&0.25f32.to_le_bytes()).unwrap();
        input.feed(&[1.], 1);
        assert_eq!(rx.pop().unwrap(), [0.; 2]);
    }
    #[test]
    fn one_mic_feeds_virtual_mic_and_stream_without_sidetone() {
        let shared = state();
        let mut settings = crate::dsp::tests::mix();
        settings.buses[0].levels[4] = 0.5;
        settings.buses[0].levels[5] = 0.; // monitoring master must not mute the outbound mic
        settings.buses[1].levels[4] = 0.25;
        shared.mix.store(Arc::new(Compiled::new(&settings)));
        let (mic, receive) = RingBuffer::new(8192);
        let (obs, broadcast) = RingBuffer::new(8192);
        let mut source = ChannelInput {
            i: 4,
            tx: vec![mic, obs],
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
        shared.pads.load(&samples).unwrap();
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

#[cfg(all(test, windows))]
mod windows_checks {
    use super::*;
    #[test]
    #[ignore = "requires installed and signed FadewireBus, no physical endpoints used"]
    fn windows_virtual_devices_isolate_test_tones() {
        let devices = devices().unwrap();
        let game = &devices.sockets[&1];
        let mic = &devices.sockets[&crate::driver::MIC];
        assert!(!devices.outputs.contains(&game.render));
        assert!(!devices.inputs.contains(&mic.capture));
        let capture = |key: &str| {
            let (d, c) = find(key.strip_prefix("In · ").unwrap(), true).unwrap();
            assert_eq!(c.sample_rate, 48000);
            assert_eq!(c.channels, 2);
            let peak = Arc::new(AtomicU32::new(0));
            let out = peak.clone();
            let stream = d
                .build_input_stream(
                    &c,
                    move |x: &[f32], _| {
                        let max = x.iter().fold(0f32, |a, b| a.max(b.abs()));
                        out.fetch_max(max.to_bits(), Relaxed);
                    },
                    |err| panic!("{err}"),
                    None,
                )
                .unwrap();
            stream.play().unwrap();
            (stream, peak)
        };
        let (_game, rendered) = capture(&game.capture);
        let (_mic, leaked) = capture(&mic.capture);
        let (d, c) = find(&game.render, false).unwrap();
        let mut phase = 0f32;
        let tone = d
            .build_output_stream(
                &c,
                move |x: &mut [f32], _| {
                    for frame in x.chunks_exact_mut(2) {
                        frame.fill(0.03 * phase.sin());
                        phase += std::f32::consts::TAU / 48.;
                    }
                },
                |err| panic!("{err}"),
                None,
            )
            .unwrap();
        tone.play().unwrap();
        std::thread::sleep(std::time::Duration::from_secs(2));
        assert!(f32::from_bits(rendered.load(Relaxed)) > 0.001);
        assert!(f32::from_bits(leaked.load(Relaxed)) < 0.0001);
    }
}
