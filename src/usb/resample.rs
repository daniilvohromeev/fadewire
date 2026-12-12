//! Rate conversion at the USB boundary. Keep DSP, pads and voice processing
//! on their original clock. A 48 kHz port bypasses this code entirely.
use super::Handler;
use std::time::{Duration, Instant};

const MIX: u32 = 48000;
const PHASES: usize = 256;

struct Converter {
    src: u32,
    dst: u32,
    credit: u32,
    kernels: Vec<Vec<f32>>,
    history: Vec<[f32; 2]>,
    cursor: usize,
}
impl Converter {
    fn new(src: u32, dst: u32) -> Self {
        // Blackman-windowed sinc. Widen the filter when decimating so
        // ultrasonic input cannot fold into the audible band.
        let cutoff = 0.94 * (dst as f64 / src as f64).min(1.);
        let taps = 64 * src.div_ceil(dst) as usize;
        // An integer decimation ratio only ever touches phase zero.
        // Generate the exact reachable set for rational ratios when it fits.
        let (mut a, mut b) = (src, dst);
        while b != 0 {
            (a, b) = (b, a % b);
        }
        let phases = (dst / a) as usize;
        let count = if phases > PHASES { PHASES + 1 } else { phases };
        let kernels = (0..count)
            .map(|phase| {
                let center = (taps / 2) as f64 - phase as f64 / phases.min(PHASES) as f64;
                let mut kernel: Vec<f32> = (0..taps)
                    .map(|n| {
                        let x = std::f64::consts::PI * (n as f64 - center);
                        let window = 0.42
                            + 0.5 * (2. * x / taps as f64).cos()
                            + 0.08 * (4. * x / taps as f64).cos();
                        let sinc = if x == 0. {
                            cutoff
                        } else {
                            (cutoff * x).sin() / x
                        };
                        (sinc * window) as f32
                    })
                    .collect();
                let gain: f32 = kernel.iter().sum();
                for w in &mut kernel {
                    *w /= gain;
                }
                kernel
            })
            .collect();
        Self {
            src,
            dst,
            kernels,
            credit: 0,
            history: vec![[0.; 2]; taps * 2],
            cursor: 0,
        }
    }
    fn reset(&mut self) {
        self.credit = 0;
        self.history.fill([0.; 2]);
    }
    fn push(&mut self, frame: &[f32]) {
        let n = self.history.len() / 2;
        self.history[self.cursor] = [frame[0], frame[1]];
        self.history[self.cursor + n] = self.history[self.cursor];
        self.cursor = (self.cursor + 1) % n;
        self.credit += self.dst;
    }
    fn pull(&mut self, frame: &mut [f32]) {
        self.credit -= self.src;
        let phase = if self.kernels.len() == 1 {
            0
        } else {
            (self.credit as usize * self.kernels.len().min(PHASES) + self.dst as usize / 2)
                / self.dst as usize
        };
        let mut y = [0f32; 2];
        for (x, w) in self.history[self.cursor..].iter().zip(&self.kernels[phase]) {
            y[0] += x[0] * w;
            y[1] += x[1] * w;
        }
        frame.copy_from_slice(&y);
    }
    // Count using integers so fractional packets never accumulate clock error.
    fn inputs_for(&self, frames: usize) -> usize {
        (frames * self.src as usize)
            .saturating_sub(self.credit as usize)
            .div_ceil(self.dst as usize)
    }
}
pub(super) fn adapt(
    rate: u32,
    input_to_host: bool,
    mut callback: impl FnMut(&mut [f32]) + Send + 'static,
) -> Handler {
    if rate == MIX {
        return Box::new(callback);
    }
    let mut converter = if input_to_host {
        Converter::new(MIX, rate)
    } else {
        Converter::new(rate, MIX)
    };
    // Up to 256 full-speed packets per transfer. Fractional rates can
    // request ceil(rate / 1000) samples in every packet.
    let mut scratch = vec![0.; 2 * (256 * rate.div_ceil(1000) * MIX).div_ceil(rate) as usize + 2];
    let mut previous: Option<Instant> = None;
    Box::new(move |usb| {
        let now = Instant::now();
        if previous.is_some_and(|p| now.duration_since(p) > Duration::from_millis(100)) {
            converter.reset();
        }
        previous = Some(now);
        if input_to_host {
            let size = converter.inputs_for(usb.len() / 2) * 2;
            let data = &mut scratch[..size];
            data.fill(0.);
            if size > 0 {
                callback(data);
                if data.iter().all(|v| *v == 0.) {
                    converter.history.fill([0.; 2]);
                }
            }
            let mut source = data.chunks_exact(2);
            for frame in usb.chunks_exact_mut(2) {
                while converter.credit < converter.src {
                    converter.push(source.next().unwrap());
                }
                converter.pull(frame);
            }
        } else {
            let mut size = 0;
            for frame in usb.chunks_exact(2) {
                converter.push(frame);
                while converter.credit >= converter.src {
                    converter.pull(&mut scratch[size..size + 2]);
                    size += 2;
                }
            }
            if size > 0 {
                callback(&mut scratch[..size]);
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    #[test]
    fn integer_decimation_uses_one_filter() {
        assert_eq!(Converter::new(96000, 48000).kernels.len(), 1);
        assert_eq!(Converter::new(48000, 96000).kernels.len(), 2);
        assert_eq!(Converter::new(44100, 48000).kernels.len(), 160);
    }
    #[test]
    fn both_clocks_and_stereo_survive_fractional_packets() {
        for &rate in crate::usb::format::RATES {
            let seen = Arc::new(Mutex::new(Vec::new()));
            let frames = seen.clone();
            let mut playback = adapt(rate, false, move |pcm| {
                frames.lock().unwrap().extend_from_slice(pcm)
            });
            let mut capture = adapt(rate, true, |pcm| {
                for f in pcm.chunks_exact_mut(2) {
                    f.copy_from_slice(&[0.125, -0.75]);
                }
            });
            for i in 0..80 {
                let n = (i + 1) * rate / 1000 - i * rate / 1000;
                let mut wire = vec![0.; 2 * n as usize];
                capture(&mut wire);
                playback(&mut wire);
            }
            let pcm = seen.lock().unwrap();
            assert_eq!(pcm.len(), 80 * 48 * 2);
            for pair in pcm[pcm.len() - 960..].chunks_exact(2) {
                assert!(
                    (pair[0] - 0.125).abs() < 0.00001 && (pair[1] + 0.75).abs() < 0.00001,
                    "{rate}: {pair:?}"
                );
            }
        }
    }
    #[test]
    fn rejects_folded_ultrasonic_signal() {
        let mut down = adapt(96000, false, |pcm| {
            assert!(pcm[256..].iter().all(|x| x.abs() < 0.001));
        });
        let mut wave: Vec<_> = (0..960)
            .flat_map(|i| [(i as f32 * std::f32::consts::TAU / 3.).sin(); 2])
            .collect();
        down(&mut wave);
    }
}
