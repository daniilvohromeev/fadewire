//! Single-direction, full-speed USB Audio Class 1.0 functions. Descriptor
//! layout informed by Virtual Cables (BSD-2-Clause, see licenses/).
use super::{Format, PID_BASE, VID, capture, label};
const STALL: i32 = -32;
pub struct Device {
    slot: u32,
    pub format: Format,
    pub active: bool,
    configured: bool,
    muted: bool,
    volume: i16,
}
impl Device {
    pub fn new(slot: u32, format: Format) -> Self {
        Self {
            slot,
            format,
            configured: false,
            active: false,
            muted: false,
            volume: 0,
        }
    }
    pub fn gain(&self) -> f32 {
        if self.muted {
            0.
        } else {
            10_f32.powf(self.volume as f32 / 5120.)
        }
    }
    pub fn address(&self) -> u8 {
        if capture(self.slot) { 0x81 } else { 1 }
    }
    fn descriptor(&self, kind: u8, index: u8) -> Option<Vec<u8>> {
        let product = PID_BASE + self.slot as u16;
        match (kind, index) {
            (1, 0) => Some(vec![
                18,
                1,
                0x10,
                1,
                0,
                0,
                0,
                64,
                VID as u8,
                (VID >> 8) as u8,
                product as u8,
                (product >> 8) as u8,
                0,
                1,
                1,
                2,
                3,
                1,
            ]),
            (2, 0) => {
                let input = capture(self.slot);
                let encoding = self.format.encoding;
                let rate = self.format.rate.to_le_bytes();
                let packet = (self.format.packet() as u16).to_le_bytes();
                let mut d = vec![
                    9,
                    2,
                    0,
                    0,
                    2,
                    1,
                    0,
                    0x80,
                    25,
                    9,
                    4,
                    0,
                    0,
                    0,
                    1,
                    1,
                    0,
                    0,
                    9,
                    0x24,
                    1,
                    0,
                    1,
                    40,
                    0,
                    1,
                    1,
                    // Two terminal nodes connected via a master mute/volume feature unit.
                    12,
                    0x24,
                    2,
                    1,
                    1,
                    if input { 2 } else { 1 },
                    0,
                    2,
                    3,
                    0,
                    0,
                    2,
                    10,
                    0x24,
                    6,
                    2,
                    1,
                    1,
                    3,
                    0,
                    0,
                    0,
                    9,
                    0x24,
                    3,
                    3,
                    1,
                    if input { 1 } else { 3 },
                    0,
                    2,
                    2,
                    9,
                    4,
                    1,
                    0,
                    0,
                    1,
                    2,
                    0,
                    0,
                    9,
                    4,
                    1,
                    1,
                    1,
                    1,
                    2,
                    0,
                    0,
                    7,
                    0x24,
                    1,
                    if input { 3 } else { 1 },
                    1,
                    encoding.tag(),
                    0,
                    11,
                    0x24,
                    2,
                    1,
                    2,
                    encoding.bytes() as u8,
                    (8 * encoding.bytes()) as u8,
                    1,
                    rate[0],
                    rate[1],
                    rate[2],
                    9,
                    5,
                    self.address(),
                    if input { 13 } else { 9 },
                    packet[0],
                    packet[1],
                    1,
                    0,
                    0,
                    7,
                    0x25,
                    1,
                    0,
                    0,
                    0,
                    0,
                ];
                d[2] = d.len() as u8;
                Some(d)
            }
            (3, 0) => Some(vec![4, 3, 9, 4]),
            (3, 1..=3) => {
                let text = match index {
                    1 => "Fadewire".to_string(),
                    2 => label(self.slot),
                    _ => format!("FWIRE{:04}", self.slot),
                };
                let mut data = vec![0, 3];
                data.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
                data[0] = data.len() as u8;
                Some(data)
            }
            _ => None,
        }
    }
    pub fn control(&mut self, setup: &[u8], payload: &[u8]) -> Result<Vec<u8>, i32> {
        let kind = setup[0];
        let request = setup[1];
        let value = u16::from_le_bytes([setup[2], setup[3]]);
        let index = u16::from_le_bytes([setup[4], setup[5]]);
        let len = u16::from_le_bytes([setup[6], setup[7]]) as usize;
        let mut data = match (kind, request) {
            (0x80, 6) => self.descriptor(setup[3], setup[2]).ok_or(STALL)?,
            (0x80..=0x82, 0) | (0x82, 12) => vec![0, 0],
            (0..=2, 1 | 3) | (0, 5) => vec![],
            (0, 9) if value <= 1 => {
                self.configured = value == 1;
                self.active = false;
                vec![]
            }
            (0x80, 8) => vec![self.configured as u8],
            (1, 11) if self.configured && index <= 1 && value <= index => {
                if index == 1 {
                    self.active = value == 1;
                }
                vec![]
            }
            (0x81, 10) if index <= 1 => vec![u8::from(index == 1 && self.active)],
            (0xa2, 0x81..=0x83) if index == self.address() as u16 && setup[3] == 1 => {
                self.format.rate.to_le_bytes()[..3].to_vec()
            }
            (0xa2, 0x84) => vec![1, 0, 0],
            (0x22, 1)
                if index == self.address() as u16
                    && value == 0x100
                    && payload == &self.format.rate.to_le_bytes()[..3] =>
            {
                vec![]
            }
            (0x21 | 0xa1, _) if index == 0x200 => match (value, request) {
                (0x100, 1) if !payload.is_empty() => {
                    self.muted = payload[0] != 0;
                    vec![]
                }
                (0x100, 0x81) => vec![self.muted as u8],
                (0x200, 1) if payload.len() == 2 => {
                    self.volume = i16::from_le_bytes([payload[0], payload[1]]).clamp(-60 * 256, 0);
                    vec![]
                }
                (0x200, 0x81..=0x84) => match request {
                    0x81 => self.volume,
                    0x82 => -60 * 256,
                    0x83 => 0,
                    _ => 256,
                }
                .to_le_bytes()
                .to_vec(),
                _ => return Err(STALL),
            },
            _ => return Err(STALL),
        };
        data.truncate(len);
        Ok(data)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn descriptors_match_packet_rate_and_encoding() {
        use crate::usb::format::{Encoding::*, RATES};
        for slot in [1, 5, 6] {
            for encoding in [Pcm8, Pcm16, Pcm24, Pcm32, Float32] {
                for &rate in RATES {
                    let f = Format { rate, encoding };
                    if !f.valid() {
                        continue;
                    }
                    let mut d = Device::new(slot, f);
                    let config = d.descriptor(2, 0).unwrap();
                    let n = config.len();
                    assert_eq!(config[n - 29], encoding.tag());
                    assert_eq!(config[n - 22], encoding.bytes() as u8);
                    assert_eq!(config[n - 21], (encoding.bytes() * 8) as u8);
                    assert_eq!(&config[n - 19..n - 16], &rate.to_le_bytes()[..3]);
                    assert_eq!(&config[n - 12..n - 10], &(f.packet() as u16).to_le_bytes());
                    let addr = d.address();
                    let actual = d.control(&[0xa2, 0x81, 0, 1, addr, 0, 3, 0], &[]).unwrap();
                    assert_eq!(actual, &rate.to_le_bytes()[..3]);
                    assert!(
                        d.control(&[0x22, 1, 0, 1, addr, 0, 3, 0], &[1, 0, 0])
                            .is_err()
                    );
                }
            }
        }
    }
    #[test]
    fn simplex_endpoints() {
        for slot in [1, 2, 3, 4, 5, 6, 7, 30] {
            let d = Device::new(slot, Format::default());
            let config = d.descriptor(2, 0).unwrap();
            assert_eq!(config.len(), config[2] as usize);
            let mut off = 0;
            let mut eps = vec![];
            while off < config.len() {
                let size = config[off] as usize;
                assert!(size >= 2 && off + size <= config.len());
                if config[off + 1] == 5 {
                    eps.push(config[off + 2]);
                }
                off += size;
            }
            assert_eq!(eps, [if slot == 5 || slot == 6 { 0x81 } else { 1 }]);
            assert_eq!(config[5], 1);
            assert!(d.descriptor(3, 3).is_some());
        }
    }
}
