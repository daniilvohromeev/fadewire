//! Windows channel order -> binaural stereo using measured MIT KEMAR responses.
//! Bill Gardner & Keith Martin (1994), MIT Media Laboratory. See assets/NOTICE.txt.
use crate::dsp::Frame;
const N: usize = 144;
const DATA: &[u8; 37 * 2 * N * 4] = include_bytes!("../assets/kemar.bin");

fn kernel(azimuth: i32, ear: usize) -> [f32; N] {
    let id = azimuth.unsigned_abs() as usize / 5;
    let side = if azimuth < 0 { 1 - ear } else { ear };
    std::array::from_fn(|i| {
        let p = ((id * 2 + side) * N + i) * 4;
        f32::from_le_bytes(DATA[p..p + 4].try_into().unwrap())
    })
}

pub struct Renderer {
    ir: Box<[[[f32; N]; 2]; 8]>,
    history: Box<[[f32; N * 2]; 8]>,
    head: usize,
    amount: f32,
    target: f32,
    angle: i32,
}
impl Renderer {
    pub fn new(channels: usize, amount: f32, angle: i32) -> Self {
        let mut angles = [-angle, angle, 0, 0, -145, 145, -90, 90];
        if channels == 6 {
            angles[4] = -110;
            angles[5] = 110;
        }
        if channels == 4 {
            angles[2] = -135;
            angles[3] = 135;
        }
        if channels == 1 {
            angles[0] = 0;
        }
        Self {
            ir: Box::new(angles.map(|a| [kernel(a, 0), kernel(a, 1)])),
            history: Box::new([[0.; N * 2]; 8]),
            head: 0,
            amount,
            target: amount,
            angle,
        }
    }
    // Called at block boundaries. Reuse the preallocated impulse responses.
    pub fn configure(&mut self, amount: f32, angle: i32) {
        self.target = amount;
        if self.angle != angle {
            self.angle = angle;
            for (dst, az) in self.ir[..2].iter_mut().zip([-angle, angle]) {
                *dst = [kernel(az, 0), kernel(az, 1)];
            }
        }
    }
    pub fn run(&mut self, frame: &[f32]) -> Frame {
        let direct = downmix(frame);
        if self.target != self.amount {
            self.amount += (self.target - self.amount).clamp(-1. / 240., 1. / 240.);
            if (self.target - self.amount).abs() < 0.00001 {
                self.amount = self.target;
            }
            if self.amount == 0. {
                self.history.fill([0.; N * 2]);
            }
        }
        if self.amount == 0. {
            return direct;
        }
        self.head = (self.head + N - 1) % N;
        let mut y = [0.; 2];
        for (i, &sample) in frame.iter().take(8).enumerate() {
            let history = &mut self.history[i];
            let value = if i == 3 && frame.len() >= 6 {
                sample * 0.35
            } else {
                sample
            };
            history[self.head] = value;
            history[self.head + N] = value;
            let block = &history[self.head..self.head + N];
            for (dst, taps) in y.iter_mut().zip(&self.ir[i]) {
                let mut sum = [0.; 8];
                for (a, b) in block.chunks_exact(8).zip(taps.chunks_exact(8)) {
                    for k in 0..8 {
                        sum[k] += a[k] * b[k];
                    }
                }
                *dst += sum.iter().sum::<f32>();
            }
        }
        let gain = if frame.len() > 2 { 0.5 } else { 0.9 };
        std::array::from_fn(|k| direct[k] * (1. - self.amount) + self.amount * y[k] * gain)
    }
}
pub fn downmix(x: &[f32]) -> Frame {
    match x {
        [m] => [*m; 2],
        [l, r] => [*l, *r],
        [l, r, bl, br] => [l + 0.707 * bl, r + 0.707 * br],
        [l, r, c, tail @ ..] => {
            let center = c * 0.707 + tail.first().unwrap_or(&0.) * 0.35;
            [
                l + center + 0.707 * (tail.get(1).unwrap_or(&0.) + tail.get(3).unwrap_or(&0.)),
                r + center + 0.707 * (tail.get(2).unwrap_or(&0.) + tail.get(4).unwrap_or(&0.)),
            ]
        }
        _ => [0.; 2],
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_speakers_and_symmetry() {
        let mut powers = vec![];
        for ch in 0..8 {
            let mut r = Renderer::new(8, 1., 30);
            let mut energy = [0.; 2];
            for n in 0..N {
                let mut x = [0.; 8];
                if n == 0 {
                    x[ch] = 1.;
                }
                let y = r.run(&x);
                for k in 0..2 {
                    energy[k] += y[k] * y[k];
                }
            }
            assert!(energy.iter().all(|v| *v > 0.001));
            powers.push(energy);
        }
        assert!(powers[0][0] > powers[0][1]);
        assert_eq!(powers[0][0], powers[1][1]);
        assert_ne!(powers[4], powers[6]);
        assert_eq!(downmix(&[0., 0., 1., 0., 0., 0.]), [0.707; 2]);
    }
}
