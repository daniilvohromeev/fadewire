//! 48 kHz speech cleanup. Microphones use mono, program strips keep independent ears.
use crate::dsp::Frame;
use nnnoiseless::DenoiseState;

const N: usize = DenoiseState::FRAME_SIZE;
struct Denoiser {
    model: Box<DenoiseState<'static>>,
    input: [f32; N],
    output: [f32; N],
    cursor: usize,
    enabled: bool,
    discard: bool,
    speech: f32,
}
impl Denoiser {
    pub fn new() -> Self {
        Self {
            model: DenoiseState::new(),
            input: [0.; N],
            output: [0.; N],
            cursor: 0,
            enabled: true,
            discard: false,
            speech: 0.,
        }
    }
    pub fn enable(&mut self, enabled: bool) {
        if self.enabled != enabled {
            self.enabled = enabled;
            self.cursor = 0;
            self.output.fill(0.);
            self.discard = true;
            self.speech = 0.;
        }
    }
    fn sample(&mut self, sample: f32) -> f32 {
        if !self.enabled {
            return sample;
        }
        let i = self.cursor;
        self.input[i] = (sample * 32768.).clamp(-32768., 32767.);
        let y = self.output[i] / 32768.;
        self.cursor += 1;
        if self.cursor == N {
            self.speech = self.model.process_frame(&mut self.output, &self.input);
            // The first RNNoise output overlaps the previous input block.
            if self.discard {
                self.output.fill(0.);
                self.discard = false;
            }
            self.cursor = 0;
        }
        y
    }
}
pub struct Voice {
    left: Denoiser,
    gain: f32,
    hold: usize,
    right: Option<Box<Denoiser>>,
}
impl Voice {
    pub fn new() -> Self {
        Self {
            left: Denoiser::new(),
            gain: 1.,
            hold: 0,
            right: None,
        }
    }
    pub fn stereo() -> Self {
        Self {
            left: Denoiser::new(),
            gain: 1.,
            hold: 0,
            right: Some(Box::new(Denoiser::new())),
        }
    }
    pub fn enable(&mut self, enabled: bool) {
        if !enabled {
            self.gain = 1.;
            self.hold = 0;
        }
        self.left.enable(enabled);
        if let Some(right) = &mut self.right {
            right.enable(enabled);
        }
    }
    fn follow_speech(&mut self, speech: f32) {
        // RNNoise has already attenuated background noise. Avoid applying
        // a second attenuation as soon as its voice probability dips.
        if speech >= 0.5 {
            self.hold = 18 * N;
        } else if self.hold > 0 {
            self.hold -= 1;
        }
        let target = if self.hold > 0 {
            1.
        } else {
            0.18 + 0.82 * ((speech - 0.10) / 0.40).clamp(0., 1.)
        };
        self.gain += (target - self.gain) * if target > self.gain { 0.012 } else { 0.00025 };
    }
    pub fn run(&mut self, frame: Frame) -> Frame {
        if !self.left.enabled {
            return frame;
        }
        // A shared soft floor suppresses steady noise without hard-gating
        // syllables or pulling the stereo image to one side.
        let speech = self
            .right
            .as_ref()
            .map_or(self.left.speech, |r| self.left.speech.max(r.speech));
        self.follow_speech(speech);
        if let Some(right) = &mut self.right {
            [
                self.left.sample(frame[0]) * self.gain,
                right.sample(frame[1]) * self.gain,
            ]
        } else {
            [self.left.sample((frame[0] + frame[1]) * 0.5) * self.gain; 2]
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn speech_tail_survives_short_vad_dips_without_bypassing_the_denoiser() {
        for mut voice in [Voice::new(), Voice::stereo()] {
            for _ in 0..4 * N {
                voice.follow_speech(0.9);
            }
            for _ in 0..16 * N {
                voice.follow_speech(0.01);
            }
            assert!(voice.gain > 0.99);
            for _ in 0..80 * N {
                voice.follow_speech(0.01);
            }
            assert!(voice.gain < 0.20);
            voice.enable(false);
            assert_eq!(voice.hold, 0);
            assert_eq!(voice.run([0.3, -0.1]), [0.3, -0.1]);
        }
    }
    #[test]
    fn speech_frames_are_finite_and_mono() {
        let mut v = Voice::new();
        for n in 0..(N * 10) {
            let stereo = v.run([(n as f32 * 0.04).sin() * 0.1, 0.]);
            assert_eq!(stereo[0], stereo[1]);
            assert!(stereo[0].is_finite());
            if n < N {
                assert_eq!(stereo, [0.; 2]);
            }
        }
    }
}

/// Normalized LMS filter for the *monitor* reference. A coarse delay is added
/// upstream; this short adaptive tail tracks the direct acoustic path.
#[derive(Default)]
pub struct Echo {
    weights: [[f32; 32]; 8],
    ring: [[f32; 32]; 8],
    head: usize,
    power: f32,
}
impl Echo {
    pub fn clean(&mut self, reference: f32, x: Frame) -> Frame {
        self.head = (self.head + 255) % 256;
        let buf = self.ring.as_flattened_mut();
        let old = buf[self.head];
        buf[self.head] = reference;
        self.power = (self.power + reference * reference - old * old).max(0.);
        let w = self.weights.as_flattened_mut();
        let mut predicted = 0.;
        for (i, c) in w.iter().enumerate() {
            predicted += c * buf[(self.head + i) % 256];
        }
        let residual = (x[0] + x[1]) * 0.5 - predicted;
        if self.power > 0.001 && residual.abs() < self.power.sqrt() * 0.5 {
            let rate = 0.16 * residual / (0.01 + self.power);
            for (i, c) in w.iter_mut().enumerate() {
                *c = (*c + rate * buf[(self.head + i) % 256]).clamp(-1., 1.);
            }
        }
        [x[0] - predicted, x[1] - predicted]
    }
}
#[cfg(test)]
mod echo_tests {
    use super::*;
    #[test]
    fn learns_delayed_echo() {
        let mut echo = Echo::default();
        let mut delay = [0.; 30];
        let mut err = 0.;
        let mut seed = 42u32;
        for i in 0..30000 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let x = (seed as i32 as f32) * 1e-10;
            let y = echo.clean(x, [delay[i % 30]; 2]);
            delay[i % 30] = 0.5 * x;
            if i >= 29000 {
                err += y[0] * y[0];
            }
        }
        assert!(err < 0.005, "{err}");
    }
}
