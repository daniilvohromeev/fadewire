//! The WebView decodes user-selected clips offline. The audio thread only
//! reads immutable mono samples at 48 kHz, with one active voice per mic.
use arc_swap::ArcSwapOption;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering::Relaxed},
};

struct Clip {
    samples: Box<[f32]>,
    cursor: AtomicUsize,
}
#[derive(Default)]
pub struct Pads(ArcSwapOption<Clip>);
impl Pads {
    pub fn load(&self, pcm: &[u8]) -> Result<(), String> {
        if pcm.is_empty() || !pcm.len().is_multiple_of(4) || pcm.len() > 48000 * 4 * 60 {
            return Err("Выберите непустой звук до 60 секунд".into());
        }
        let mut samples = Vec::with_capacity(pcm.len() / 4);
        for bytes in pcm.chunks_exact(4) {
            let sample = f32::from_le_bytes(bytes.try_into().unwrap());
            if !sample.is_finite() {
                return Err("Повреждённые аудиоданные".into());
            }
            samples.push(sample.clamp(-1., 1.));
        }
        self.0.store(Some(Arc::new(Clip {
            samples: samples.into_boxed_slice(),
            cursor: 0.into(),
        })));
        Ok(())
    }
    pub fn stop(&self) {
        self.0.store(None);
    }
    pub fn playing(&self) -> bool {
        self.0
            .load()
            .as_ref()
            .is_some_and(|s| s.cursor.load(Relaxed) < s.samples.len())
    }
    pub fn reader(&self) -> impl FnMut() -> f32 + '_ {
        let current = self.0.load();
        move || {
            let Some(clip) = current.as_ref() else {
                return 0.;
            };
            let i = clip.cursor.load(Relaxed);
            let Some(&v) = clip.samples.get(i) else {
                return 0.;
            };
            clip.cursor.store(i + 1, Relaxed);
            v
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finite_clip_interrupt_and_stop() {
        let p = Pads::default();
        assert!(p.load(&f32::NAN.to_le_bytes()).is_err());
        assert!(p.load(&[0; 3]).is_err());
        p.load(&0.25f32.to_le_bytes()).unwrap();
        assert_eq!(p.reader()(), 0.25);
        assert!(!p.playing());
        assert_eq!(p.reader()(), 0.);
        p.load(&0.5f32.to_le_bytes()).unwrap();
        assert!(p.playing());
        p.stop();
        assert!(!p.playing());
    }
}
