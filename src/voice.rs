//! Optional 48 kHz mono speech cleanup, before EQ and the split into buses.
use crate::dsp::Frame;
use nnnoiseless::DenoiseState;

const N: usize = DenoiseState::FRAME_SIZE;
pub struct Voice {
    model: Box<DenoiseState<'static>>,
    input: [f32; N],
    output: [f32; N],
    cursor: usize,
}
impl Voice {
    pub fn new() -> Self {
        Self {
            model: DenoiseState::new(),
            input: [0.; N],
            output: [0.; N],
            cursor: 0,
        }
    }
    pub fn run(&mut self, frame: Frame) -> Frame {
        let i = self.cursor;
        self.input[i] = ((frame[0] + frame[1]) * 16384.).clamp(-32768., 32767.);
        let y = self.output[i] / 32768.;
        self.cursor += 1;
        if self.cursor == N {
            self.model.process_frame(&mut self.output, &self.input);
            self.cursor = 0;
        }
        [y; 2]
    }
}
#[cfg(test)]
mod tests {
    use super::*;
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
