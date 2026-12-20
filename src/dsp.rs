//! Stereo signal path. Configuration is validated and compiled away from the audio thread.
use serde::{Deserialize, Serialize};
use std::f32::consts::TAU;

pub type Frame = [f32; 2];

#[derive(Clone, Copy, Deserialize, Serialize, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Shape {
    Peak,
    LowShelf,
    HighShelf,
    LowPass,
    HighPass,
}
#[derive(Clone, Copy, Deserialize, Serialize, Debug)]
pub struct Band {
    pub shape: Shape,
    pub hz: f32,
    pub db: f32,
    pub q: f32,
}
#[derive(Clone, Copy, Deserialize, Serialize, Debug)]
pub struct Strip {
    pub bands: [Band; 10],
    pub eq: bool,
    pub gate: f32,
    pub compression: f32,
    pub width: f32,
    pub pan: f32,
    pub trim: f32,
    pub crossfeed: f32,
    pub normalize: f32,
}
#[derive(Clone, Deserialize, Serialize, Debug)]
pub struct Bus {
    pub levels: Vec<f32>,
    pub muted: Vec<bool>,
    pub solo: Vec<bool>,
    pub balance: f32,
}
#[derive(Clone, Deserialize, Serialize, Debug)]
pub struct Duck {
    pub enabled: bool,
    pub threshold: f32,
    pub depth: f32,
    pub release: u32,
    pub slots: Vec<u32>,
    pub buses: [bool; 2],
}
#[derive(Clone, Deserialize, Serialize, Debug)]
pub struct Mix {
    pub duck: Option<Duck>,
    pub chat: Option<usize>,
    pub strips: Vec<Strip>,
    pub buses: [Bus; 2],
    pub mic_off: bool,
}

impl Mix {
    pub fn validate(&self) -> Result<(), String> {
        fn check(x: f32, lo: f32, hi: f32) -> Result<(), String> {
            if (lo..=hi).contains(&x) {
                Ok(())
            } else {
                Err("fw.err_range".into())
            }
        }
        if let Some(d) = &self.duck {
            check(d.threshold, -60., -10.)?;
            check(d.depth, 1., 30.)?;
            if !(100..=2000).contains(&d.release)
                || d.slots.len() > 255
                || d.slots
                    .iter()
                    .any(|id| !(1..=255).contains(id) || matches!(id, 5 | 6))
            {
                return Err("fw.err_range".into());
            }
        }
        let n = self.strips.len();
        if n < 2
            || n > crate::usb::MAX_SLOT as usize
            || self.chat.is_some_and(|c| c == 0 || c >= n - 1)
        {
            return Err("fw.err_channelSet".into());
        }
        for b in &self.buses {
            if b.levels.len() != n || b.muted.len() != n || b.solo.len() != n {
                return Err("fw.err_mix".into());
            }
            check(b.balance, -1., 1.)?;
            for &x in &b.levels {
                check(x, 0., 1.)?;
            }
        }
        for s in &self.strips {
            check(s.gate, -80., 0.)?;
            check(s.compression, 0., 1.)?;
            check(s.width, 0., 2.)?;
            check(s.pan, -1., 1.)?;
            check(s.trim, -18., 12.)?;
            check(s.crossfeed, 0., 1.)?;
            check(s.normalize, 0., 1.)?;
            for b in s.bands {
                check(b.hz, 20., 20000.)?;
                check(b.db, -12., 12.)?;
                check(b.q, 0.2, 12.)?;
            }
        }
        Ok(())
    }
    pub fn gain_weights(&self, bus: usize) -> Vec<f32> {
        let b = &self.buses[bus];
        let mic = self.strips.len() - 1;
        let solo = b.solo[..mic].contains(&true);
        (0..=mic)
            .map(|i| {
                if b.muted[i] || (i == mic && self.mic_off) || (i != mic && !b.solo[i] && solo) {
                    return 0.;
                }
                match i {
                    0 if self.chat.is_some() => 1. - b.balance.max(0.),
                    v if self.chat == Some(v) => 1. + b.balance.min(0.),
                    _ => 1.,
                }
            })
            .collect()
    }
    #[cfg(test)]
    pub fn gain(&self, bus: usize, i: usize) -> f32 {
        self.gain_weights(bus)[i] * self.buses[bus].levels[i]
    }
}

fn linear(db: f32) -> f32 {
    10f32.powf(db / 20.)
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Peak([f32; 5]);
impl Peak {
    fn new(b: Band, rate: f32) -> Self {
        let a = linear(b.db * 0.5);
        let w = TAU * (b.hz / rate).min(0.475);
        let alpha = w.sin() / (2. * b.q);
        let c = w.cos();
        let k = 2. * a.sqrt() * alpha;
        let plus = a + 1.;
        let minus = a - 1.;
        let [b0, b1, b2, a0, a1, a2] = match b.shape {
            Shape::Peak => [
                1. + alpha * a,
                -2. * c,
                1. - alpha * a,
                1. + alpha / a,
                -2. * c,
                1. - alpha / a,
            ],
            Shape::LowPass => [
                (1. - c) * 0.5,
                1. - c,
                (1. - c) * 0.5,
                1. + alpha,
                -2. * c,
                1. - alpha,
            ],
            Shape::HighPass => [
                (1. + c) * 0.5,
                -1. - c,
                (1. + c) * 0.5,
                1. + alpha,
                -2. * c,
                1. - alpha,
            ],
            Shape::LowShelf => [
                a * (plus - minus * c + k),
                2. * a * (minus - plus * c),
                a * (plus - minus * c - k),
                plus + minus * c + k,
                -2. * (minus + plus * c),
                plus + minus * c - k,
            ],
            Shape::HighShelf => [
                a * (plus + minus * c + k),
                -2. * a * (minus + plus * c),
                a * (plus + minus * c - k),
                plus - minus * c + k,
                2. * (minus - plus * c),
                plus - minus * c - k,
            ],
        };
        Self([b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0])
    }
}
#[derive(Clone, Copy)]
pub struct Filter {
    bands: [Option<Peak>; 10],
    gate: f32,
    hold_frames: u32,
    ratio: f32,
    width: f32,
    lr: Frame,
    attack: f32,
    release: f32,
    delay: usize,
    crossfeed: f32,
    pole: f32,
    normalize: f32,
    average: f32,
}
impl Filter {
    pub fn new(s: Strip, rate: f32) -> Self {
        let g = linear(s.trim);
        Self {
            bands: s.bands.map(|b| {
                (s.eq && (b.db != 0. || matches!(b.shape, Shape::LowPass | Shape::HighPass)))
                    .then(|| Peak::new(b, rate))
            }),
            gate: if s.gate <= -80. { 0. } else { linear(s.gate) },
            hold_frames: (rate * 0.18).round() as u32,
            ratio: 0.85 * s.compression,
            width: s.width,
            delay: ((rate * 0.00032).round() as usize).clamp(1, 63),
            crossfeed: s.crossfeed * 0.46,
            pole: 1. - (-TAU * 1250. / rate).exp(),
            normalize: s.normalize,
            average: 1. - (-1. / (rate * 0.4)).exp(),
            lr: [g * (1. - s.pan.max(0.)), g * (1. + s.pan.min(0.))],
            attack: 1. - (-1. / (rate * 0.003)).exp(),
            release: 1. - (-1. / (rate * 0.12)).exp(),
        }
    }
}

#[derive(Default)]
pub struct Processor {
    delay: [[Frame; 2]; 10],
    envelope: f32,
    open: f32,
    hold: u32,
    energy: f32,
    correction: f32,
    spatial: Spatial,
}
struct Spatial {
    buf: [Frame; 64],
    pos: usize,
    low: Frame,
}
impl Default for Spatial {
    fn default() -> Self {
        Self {
            buf: [[0.; 2]; 64],
            pos: 0,
            low: [0.; 2],
        }
    }
}
impl Spatial {
    // Delayed, low-passed opposite ear for hard-panned headphone sources.
    fn process(&mut self, x: Frame, f: &Filter) -> Frame {
        let delayed = self.buf[(self.pos + 64 - f.delay) % 64];
        self.buf[self.pos] = x;
        self.pos = (self.pos + 1) % 64;
        for (lp, v) in self.low.iter_mut().zip(delayed) {
            *lp += f.pole * (v - *lp);
        }
        std::array::from_fn(|i| (x[i] + f.crossfeed * self.low[1 - i]) / (1. + f.crossfeed))
    }
}
impl Processor {
    #[inline]
    pub fn run(&mut self, mut x: Frame, f: &Filter) -> Frame {
        for (z, band) in self.delay.iter_mut().zip(f.bands.iter()) {
            let Some(Peak([b0, b1, b2, a1, a2])) = *band else {
                *z = [[0.; 2]; 2];
                continue;
            };
            for (v, d) in x.iter_mut().zip(z) {
                let out = b0 * *v + d[0];
                d[0] = b1 * *v - a1 * out + d[1];
                d[1] = b2 * *v - a2 * out;
                *v = out;
            }
        }
        let x = if f.crossfeed > 0. {
            self.spatial.process(x, f)
        } else {
            x
        };
        let peak = x[0].abs().max(x[1].abs());
        self.envelope += (peak - self.envelope)
            * if peak > self.envelope {
                f.attack
            } else {
                f.release
            };
        // Quiet consonants can fall below the gate well before speech ends.
        // Hold gain only after the threshold was crossed. No delayed audio
        // is stored here and output/mic mutes still take effect immediately.
        if f.gate == 0. {
            self.open = 1.;
            self.hold = 0;
        } else if self.envelope >= f.gate || self.hold > 0 {
            self.hold = if self.envelope >= f.gate {
                f.hold_frames
            } else {
                self.hold - 1
            };
            self.open += (1. - self.open) * f.attack;
        } else if self.envelope < f.gate * 0.75 {
            self.open *= 1. - f.release;
        }
        let gain = if self.envelope > 0.25 && f.ratio > 0. {
            self.open * (0.25 / self.envelope).powf(f.ratio)
        } else {
            self.open
        };
        let mut gain = gain;
        if f.normalize > 0. {
            self.energy += f.average * (peak * peak - self.energy);
            let target = if self.energy < 0.0001 {
                1.
            } else {
                (0.126 / self.energy.sqrt()).clamp(0.25, 2.)
            };
            self.correction += (target - 1. - self.correction) * f.average;
            gain *= 1. + f.normalize * self.correction;
        }
        let m = (x[0] + x[1]) * 0.5;
        let s = (x[0] - x[1]) * 0.5 * f.width;
        [(m + s) * f.lr[0] * gain, (m - s) * f.lr[1] * gain]
    }
}

/// Linked limiter with immediate attack and a slow return to unity.
#[derive(Default)]
pub struct Limiter(f32);
impl Limiter {
    pub fn run(&mut self, mut x: Frame) -> Frame {
        let peak = x[0].abs().max(x[1].abs());
        self.0 = (self.0 * 0.9998).max(peak).max(0.98);
        for v in &mut x {
            *v *= 0.98 / self.0;
        }
        x
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    fn strip() -> Strip {
        Strip {
            eq: true,
            bands: [Band {
                hz: 1000.,
                db: 0.,
                q: 1.,
                shape: Shape::Peak,
            }; 10],
            gate: -80.,
            compression: 0.,
            width: 1.,
            pan: 0.,
            trim: 0.,
            crossfeed: 0.,
            normalize: 0.,
        }
    }
    pub(crate) fn mix() -> Mix {
        Mix {
            chat: Some(1),
            strips: vec![strip(); 5],
            mic_off: false,
            duck: None,
            buses: std::array::from_fn(|_| Bus {
                levels: vec![1.; 5],
                muted: vec![false; 5],
                solo: vec![false; 5],
                balance: 0.,
            }),
        }
    }
    #[test]
    fn mix_isolation() {
        let mut m = mix();
        m.buses[0].balance = 1.;
        m.buses[1].muted[1] = true;
        assert_eq!(
            [m.gain(0, 0), m.gain(0, 1), m.gain(1, 0), m.gain(1, 1)],
            [0., 1., 1., 0.]
        );
        m.buses[1].solo[2] = true;
        assert_eq!(m.gain(1, 0), 0.);

        m.mic_off = true;
        assert_eq!(m.gain(0, 4), 0.);
    }
    #[test]
    fn solo_is_restricted_to_programs_on_both_buses() {
        let mut m = mix();
        for bus in 0..2 {
            m.buses[bus].solo[4] = true;
            assert_eq!(m.gain(bus, 1), 1.);
            m.buses[bus].solo[0] = true;
            m.buses[bus].solo[4] = false;
            assert_eq!(m.gain(bus, 0), 1.);
            assert_eq!(m.gain(bus, 1), 0.);
            assert_eq!(m.gain(bus, 4), 1.);
            m.buses[bus].muted[4] = true;
            assert_eq!(m.gain(bus, 4), 0.);
            m.buses[bus].muted[4] = false;
        }
        m.mic_off = true;
        assert_eq!([m.gain(0, 4), m.gain(1, 4)], [0., 0.]);
    }

    #[test]
    fn master_has_no_strip_and_mic_never_becomes_chat() {
        let mut m = mix();
        m.strips.truncate(2);
        m.chat = None;
        for b in &mut m.buses {
            b.levels.truncate(2);
            b.muted.truncate(2);
            b.solo.truncate(2);
            b.balance = -1.;
        }
        assert!(m.validate().is_ok());
        m.buses[0].levels = vec![0.4, 0.2];
        assert_eq!(m.gain(0, 0), 0.4);
        assert_eq!(m.gain(0, 1), 0.2);
        m.buses[1].muted.pop();
        assert!(m.validate().is_err());
    }
    #[test]
    fn rejects_bad_config() {
        let mut m = mix();
        assert!(m.validate().is_ok());
        m.strips[2].bands[6].q = 0.;
        assert!(m.validate().is_err());
    }
    #[test]
    fn flat_is_transparent() {
        let mut p = Processor::default();
        assert_eq!(
            p.run([0.25, -0.5], &Filter::new(strip(), 48000.)),
            [0.25, -0.5]
        );
    }
    #[test]
    fn center_gain() {
        let mut s = strip();
        s.bands[0].db = 6.;
        let f = Filter::new(s, 48000.);
        let mut p = Processor::default();
        let mut peak = 0f32;
        for i in 0..4800 {
            let y = p.run([(TAU * i as f32 / 48.).sin(); 2], &f);
            if i > 2400 {
                peak = peak.max(y[0]);
            }
        }
        assert!((peak - linear(6.)).abs() < 0.005);
    }
    #[test]
    fn speech_tail_survives_gate_but_stationary_noise_closes() {
        let mut s = strip();
        s.gate = -36.;
        let f = Filter::new(s, 48000.);
        let mut p = Processor::default();
        for _ in 0..4800 {
            p.run([0.025; 2], &f);
        }
        // A 220 ms quiet syllable after a louder vowel.
        let mut ratio = 0.;
        for _ in 0..10560 {
            ratio = p.run([0.003; 2], &f)[0] / 0.003;
        }
        eprintln!("quiet tail retained at 220 ms: {:.1}%", ratio * 100.);
        assert!(ratio > 0.95);
        for _ in 0..48000 {
            p.run([0.003; 2], &f);
        }
        assert!(p.run([0.003; 2], &f)[0] < 0.00001);
    }
    #[test]
    fn dynamics() {
        let mut s = strip();
        s.gate = -40.;
        s.compression = 1.;
        let f = Filter::new(s, 48000.);
        let mut p = Processor::default();
        assert_eq!(p.run([0.001; 2], &f), [0.; 2]);
        for _ in 0..5000 {
            p.run([1.; 2], &f);
        }
        assert!(p.run([1.; 2], &f)[0] < 0.4);
    }
    #[test]
    fn headphone_delay_and_leveling() {
        let mut s = strip();
        s.normalize = 1.;
        s.crossfeed = 1.;
        let f = Filter::new(s, 48000.);
        let mut p = Processor::default();
        assert_eq!(p.run([1., 0.], &f)[1], 0.);
        for _ in 0..96000 {
            p.run([1., 0.], &f);
        }
        let out = p.run([1., 0.], &f);
        assert!(out[1] > 0. && out[1] < out[0] && out[0] < 0.3);
    }
    #[test]
    fn cut_and_shelf_responses() {
        for (shape, db, expected) in [
            (Shape::HighPass, 0., 0.),
            (Shape::LowPass, 0., 1.),
            (Shape::LowShelf, 6., linear(6.)),
            (Shape::HighShelf, 6., 1.),
        ] {
            let mut s = strip();
            s.bands[0].shape = shape;
            s.bands[0].db = db;
            let f = Filter::new(s, 48000.);
            let mut p = Processor::default();
            for _ in 0..4096 {
                p.run([1.; 2], &f);
            }
            assert!((p.run([1.; 2], &f)[0] - expected).abs() < 0.001);
        }
    }
    #[test]
    fn overload() {
        let mut l = Limiter::default();
        assert_eq!(l.run([8., -4.]), [0.98, -0.49]);
    }
    #[test]
    #[ignore = "run with --release --ignored --nocapture"]
    fn bench_five_channels() {
        let mut s = strip();
        for (i, b) in s.bands.iter_mut().enumerate() {
            b.hz = 31.25 * 2f32.powi(i as i32);
            b.db = if i % 2 == 0 { 3. } else { -3. };
        }
        s.compression = 0.7;
        s.gate = -60.;
        let f = Filter::new(s, 48000.);
        let mut p: [Processor; 5] = Default::default();
        let start = std::time::Instant::now();
        for i in 0..480000 {
            let x = [(i as f32 * 0.1).sin(); 2];
            for proc in &mut p {
                std::hint::black_box(proc.run(x, &f));
            }
        }
        println!(
            "10s, 5 stereo channels, 50 filters + dynamics: {:?}",
            start.elapsed()
        );
    }
}
