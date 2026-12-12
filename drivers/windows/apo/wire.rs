//! Shared representation between Fadewire and an endpoint effect. Only DSP
//! parameters and user-supplied pads travel here, never captured microphone PCM.
use crate::dsp::{Band, Filter, Frame, Processor, Shape, Strip};
use std::sync::atomic::{
    AtomicU32, AtomicU64,
    Ordering::{Acquire, Relaxed, Release, SeqCst},
};

const N: usize = 16384;
pub const MAGIC: u32 = 0x4657_0001;
const PARAMS: usize = 49;
const TTL: u64 = 1000;

#[repr(C)]
pub struct Wire {
    pub version: AtomicU32,
    pub rate: AtomicU32,
    pub alive: AtomicU64,
    pub lease: AtomicU64,
    pub owner: AtomicU64,
    pub acknowledged: AtomicU64,
    sequence: AtomicU32,
    params: [AtomicU32; PARAMS],
    write: AtomicU32,
    read: AtomicU32,
    reset: AtomicU32,
    audio: [AtomicU32; N],
}
impl Wire {
    pub fn configure(&self, s: Strip, gain: f32, denoise: bool) {
        let mut words = [0; PARAMS];
        for (i, b) in s.bands.iter().enumerate() {
            let shape = match b.shape {
                Shape::Peak => 0,
                Shape::LowShelf => 1,
                Shape::HighShelf => 2,
                Shape::HighPass => 3,
                Shape::LowPass => 4,
            };
            words[4 * i..4 * i + 4].copy_from_slice(&[
                shape,
                b.hz.to_bits(),
                b.db.to_bits(),
                b.q.to_bits(),
            ]);
        }
        words[40..].copy_from_slice(&[
            s.eq as u32,
            s.gate.to_bits(),
            s.compression.to_bits(),
            s.width.to_bits(),
            s.pan.to_bits(),
            s.trim.to_bits(),
            s.normalize.to_bits(),
            gain.to_bits(),
            denoise as u32,
        ]);
        let sequence = self.sequence.load(Relaxed) & !1;
        self.sequence.store(sequence.wrapping_add(1), SeqCst);
        for (dest, val) in self.params.iter().zip(words) {
            dest.store(val, SeqCst);
        }
        self.sequence.store(sequence.wrapping_add(2), SeqCst);
    }
    pub fn send(&self, sample: f32) {
        let w = self.write.load(Relaxed);
        if w.wrapping_sub(self.read.load(Acquire)) >= N as u32 {
            return;
        }
        self.audio[w as usize % N].store(sample.to_bits(), Relaxed);
        self.write.store(w.wrapping_add(1), Release);
    }
    pub fn clear(&self) {
        self.reset.fetch_add(1, Release);
    }
    fn pop(&self) -> f32 {
        let r = self.read.load(Relaxed);
        if r == self.write.load(Acquire) {
            return 0.;
        }
        let v = f32::from_bits(self.audio[r as usize % N].load(Relaxed));
        self.read.store(r.wrapping_add(1), Release);
        if v.is_finite() { v.clamp(-1., 1.) } else { 0. }
    }
}
fn number(x: u32, min: f32, max: f32) -> f32 {
    let f = f32::from_bits(x);
    if f.is_finite() {
        f.clamp(min, max)
    } else {
        min
    }
}
pub struct Effect {
    sequence: u32,
    reset: u32,
    token: u64,
    proc: Processor,
    filter: Option<Filter>,
    gain: f32,
    voice: crate::voice::Voice,
    denoise: bool,
}
impl Effect {
    pub fn new() -> Self {
        Self {
            sequence: 0,
            reset: 0,
            token: 0,
            proc: Processor::default(),
            filter: None,
            gain: 0.,
            voice: crate::voice::Voice::new(),
            denoise: false,
        }
    }
    /// Snapshot once per callback. Never spin on an interrupted desktop writer.
    pub fn begin(&mut self, w: &Wire, now: u64) -> bool {
        w.alive.store(now, Release);
        let token = w.owner.load(Acquire);
        if token == 0
            || w.version.load(Acquire) != MAGIC
            || now.abs_diff(w.lease.load(Acquire)) > TTL
        {
            w.acknowledged.store(0, Release);
            self.token = 0;
            return false;
        }
        let seq = w.sequence.load(SeqCst);
        if self.token != token || seq != self.sequence {
            if seq & 1 != 0 {
                return self.token == token && self.filter.is_some();
            }
            let p: [u32; PARAMS] = std::array::from_fn(|i| w.params[i].load(SeqCst));
            if w.sequence.load(SeqCst) != seq {
                return self.token == token && self.filter.is_some();
            }
            let s = Strip {
                bands: std::array::from_fn(|i| Band {
                    shape: match p[4 * i] {
                        1 => Shape::LowShelf,
                        2 => Shape::HighShelf,
                        3 => Shape::HighPass,
                        4 => Shape::LowPass,
                        _ => Shape::Peak,
                    },
                    hz: number(p[4 * i + 1], 20., 20000.),
                    db: number(p[4 * i + 2], -12., 12.),
                    q: number(p[4 * i + 3], 0.2, 12.),
                }),
                eq: p[40] != 0,
                gate: number(p[41], -80., 0.),
                compression: number(p[42], 0., 1.),
                width: number(p[43], 0., 2.),
                pan: number(p[44], -1., 1.),
                trim: number(p[45], -18., 12.),
                normalize: number(p[46], 0., 1.),
                crossfeed: 0.,
            };
            self.gain = number(p[47], 0., 1.);
            self.filter = Some(Filter::new(s, 48000.));
            self.denoise = p[48] != 0;
            self.sequence = seq;
            if self.token != token {
                self.proc = Processor::default();
            }
            self.token = token;
        }
        let rev = w.reset.load(Acquire);
        if self.reset != rev {
            w.read.store(w.write.load(Acquire), Release);
            self.reset = rev;
        }
        w.acknowledged.store(token, Release);
        true
    }
    pub fn process(&mut self, w: &Wire, x: Frame) -> Frame {
        let Some(f) = &self.filter else { return x };
        let voice = if self.denoise { self.voice.run(x) } else { x };
        let pad = w.pop();
        self.proc
            .run(voice, f)
            .map(|v| ((v + pad) * self.gain).clamp(-1., 1.))
    }
}
pub fn endpoint_key(id: &str) -> Option<String> {
    let id = id
        .trim_matches('\0')
        .trim_end_matches('}')
        .rsplit('{')
        .next()?;
    if id.len() != 36
        || !id.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
    {
        return None;
    }
    Some(format!(
        "Global\\Fadewire.Mic.v1.{}",
        id.to_ascii_lowercase()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn physical_effect_passthrough_lease_volume_and_pad() {
        // All fields are fixed width atomics. Zero is their empty wire state.
        let w: Box<Wire> = unsafe { Box::new_zeroed().assume_init() };
        w.version.store(MAGIC, Release);
        w.owner.store(2, Release);
        w.lease.store(100, Release);
        let mut fx = Effect::new();
        let strip = crate::dsp::tests::mix().strips[0];
        w.configure(strip, 0.5, false);
        assert!(fx.begin(&w, 150));
        w.send(0.25);
        assert_eq!(fx.process(&w, [0.25; 2]), [0.25; 2]);
        assert_eq!(fx.process(&w, [0.25; 2]), [0.125; 2]);
        w.configure(strip, 0., false);
        assert!(fx.begin(&w, 300));
        w.send(0.5);
        assert_eq!(fx.process(&w, [0.5; 2]), [0.; 2]);
        assert!(!fx.begin(&w, 2000));
        assert_eq!(w.acknowledged.load(Acquire), 0);
    }
    #[test]
    fn device_scope_is_canonical() {
        assert_eq!(
            endpoint_key("Wasapi:{0.0.1.00000000}.{aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee}"),
            endpoint_key("{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}")
        );
        assert!(endpoint_key("unknown").is_none());
    }
}
