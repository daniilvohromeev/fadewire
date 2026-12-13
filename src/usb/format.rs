//! USB Audio Class 1.0 Type I stereo PCM. Each attached slot has one
//! immutable format. The mixer itself always receives 48 kHz stereo f32.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Encoding {
    Pcm8,
    Pcm16,
    Pcm24,
    // Same 24 significant bits, left-aligned in a four-byte UAC1 subframe.
    Pcm24In32,
    Pcm32,
    Float32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Format {
    pub encoding: Encoding,
    pub rate: u32,
}

pub const MAX_PACKET: usize = 1023;
pub const RATES: &[u32] = &[
    8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000, 176400, 192000,
];
impl Default for Format {
    fn default() -> Self {
        Self {
            encoding: Encoding::Pcm16,
            rate: 48000,
        }
    }
}
impl Format {
    pub fn alternate_playback(self, slot: u32) -> Option<Self> {
        if super::capture(slot) {
            return None;
        }
        self.alternate_pcm24()
    }
    pub fn alternate_pcm24(self) -> Option<Self> {
        let encoding = match self.encoding {
            Encoding::Pcm24 => Encoding::Pcm24In32,
            Encoding::Pcm24In32 => Encoding::Pcm24,
            _ => return None,
        };
        Some(Self {
            encoding,
            rate: self.rate,
        })
    }
    pub fn valid(self) -> bool {
        RATES.contains(&self.rate) && self.packet() <= MAX_PACKET
    }
    pub fn packet(self) -> usize {
        self.rate.div_ceil(1000) as usize * self.frame()
    }
    pub fn frame(self) -> usize {
        2 * self.encoding.bytes()
    }
    // Fractional rates need a variable number of whole stereo frames.
    // Carry the remainder across URBs and advance only on completed packets.
    pub fn capture_len(self, remainder: &mut u32) -> usize {
        let clock = *remainder + self.rate;
        *remainder = clock % 1000;
        (clock / 1000) as usize * self.frame()
    }
}
impl Encoding {
    pub fn precision(self) -> u8 {
        if self == Self::Pcm24In32 {
            24
        } else {
            (self.bytes() * 8) as u8
        }
    }
    pub fn bytes(self) -> usize {
        match self {
            Self::Pcm8 => 1,
            Self::Pcm16 => 2,
            Self::Pcm24 => 3,
            Self::Pcm24In32 | Self::Pcm32 | Self::Float32 => 4,
        }
    }
    pub fn tag(self) -> u8 {
        match self {
            Self::Pcm8 => 2,    // unsigned PCM8
            Self::Float32 => 3, // IEEE_FLOAT
            _ => 1,             // signed PCM
        }
    }
    pub fn decode(self, b: &[u8]) -> f32 {
        match self {
            Self::Pcm8 => (b[0] as f32 - 128.) / 128.,
            Self::Pcm16 => i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.,
            Self::Pcm24 => i32::from_le_bytes([0, b[0], b[1], b[2]]) as f32 / 2147483648.,
            Self::Pcm24In32 => Self::Pcm24.decode(&b[1..4]),
            Self::Pcm32 => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2147483648.,
            Self::Float32 => {
                let v = f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
                if v.is_finite() { v.clamp(-1., 1.) } else { 0. }
            }
        }
    }
    pub fn encode(self, v: f32, out: &mut [u8]) {
        let v = if v.is_finite() { v.clamp(-1., 1.) } else { 0. };
        match self {
            Self::Pcm8 => out[0] = (v * 128. + 128.).round() as u8,
            Self::Pcm16 => out.copy_from_slice(&((v * 32768.).round() as i16).to_le_bytes()),
            Self::Pcm24 => {
                let x = ((v * 8388608.).round() as i32).min(8388607);
                out.copy_from_slice(&x.to_le_bytes()[..3]);
            }
            Self::Pcm24In32 => {
                out[0] = 0;
                Self::Pcm24.encode(v, &mut out[1..4]);
            }
            Self::Pcm32 => out.copy_from_slice(&((v * 2147483648.).round() as i32).to_le_bytes()),
            Self::Float32 => out.copy_from_slice(&v.to_le_bytes()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Encoding::*, *};
    #[test]
    fn integer_precision_and_silence() {
        for encoding in [Pcm8, Pcm16, Pcm24, Pcm24In32, Pcm32, Float32] {
            let mut b = [0; 4];
            let out = &mut b[..encoding.bytes()];
            for sample in [-1., -0.5, 0., 0.25, 0.75] {
                encoding.encode(sample, out);
                assert_eq!(encoding.decode(out), sample);
            }
            encoding.encode(2., out);
            assert!(encoding.decode(out) > 0.99);
            encoding.encode(f32::NAN, out);
            assert_eq!(encoding.decode(out), 0.);
        }
        for b in [
            [1, 0, 0],
            [255, 255, 255],
            [0, 0, 128],
            [255, 255, 127],
            [151, 242, 196],
        ] {
            let mut out = [0; 3];
            Pcm24.encode(Pcm24.decode(&b), &mut out);
            assert_eq!(b, out);
            let mut wide = [255; 4];
            Pcm24In32.encode(Pcm24.decode(&b), &mut wide);
            assert_eq!(wide, [0, b[0], b[1], b[2]]);
            assert_eq!(Pcm24In32.decode(&wide), Pcm24.decode(&b));
        }
        assert_eq!(Float32.decode(&f32::INFINITY.to_le_bytes()), 0.);
    }
    #[test]
    fn rates_and_packet_budget() {
        assert!(
            !Format {
                rate: 0,
                ..Format::default()
            }
            .valid()
        );
        for encoding in [Pcm8, Pcm16, Pcm24, Pcm24In32, Pcm32, Float32] {
            for &rate in RATES {
                let f = Format { rate, encoding };
                assert_eq!(f.valid(), rate <= 96000 || encoding.bytes() <= 2);
                let mut remainder = 0;
                let total: usize = (0..1000)
                    .map(|_| {
                        let bytes = f.capture_len(&mut remainder);
                        assert!(bytes <= f.packet());
                        bytes
                    })
                    .sum();
                assert_eq!(total, rate as usize * f.frame());
                assert_eq!(remainder, 0);
            }
        }
    }
}
