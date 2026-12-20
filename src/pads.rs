//! One immutable mono clip. The physical monitor and processed microphone
//! run on independent clocks. Only the latter can feed chat or the stream.
use arc_swap::ArcSwapOption;
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering::Relaxed},
};

pub const LOCAL: u8 = 1;
pub const CHAT: u8 = 2;
pub const STREAM: u8 = 4;

struct Clip {
    samples: Box<[f32]>,
    id: u32,
    routes: u8,
    cursor: AtomicUsize,
    monitor: AtomicUsize,
    monitor_frames: usize,
    paused: AtomicBool,
    gains: AtomicU32,
}

#[derive(Default)]
pub struct Pads(ArcSwapOption<Clip>);

fn gains(local: u8, remote: u8) -> Result<u32, String> {
    if local > 100 || remote > 100 {
        return Err("fw.err_invalidClip".into());
    }
    Ok(u32::from(local) | (u32::from(remote) << 8))
}

impl Pads {
    // Header: nonzero request id (LE), destination mask, two gains, version.
    pub fn load(&self, packet: &[u8], rate: u32, allowed: u8) -> Result<(), String> {
        let (header, pcm) = packet.split_at_checked(8).ok_or("fw.err_invalidClip")?;
        let id = u32::from_le_bytes(header[..4].try_into().unwrap());
        let routes = header[4];
        if id == 0
            || header[7] != 1
            || routes == 0
            || routes & !7 != 0
            || pcm.is_empty()
            || !pcm.len().is_multiple_of(4)
            || pcm.len() > 48000 * 4 * 60
        {
            return Err("fw.err_invalidClip".into());
        }
        if routes & LOCAL != 0 && rate == 0 {
            return Err("fw.err_padMonitor".into());
        }
        if routes & !allowed != 0 {
            return Err("fw.err_padRoute".into());
        }
        let mut samples = Vec::with_capacity(pcm.len() / 4);
        for bytes in pcm.chunks_exact(4) {
            let sample = f32::from_le_bytes(bytes.try_into().unwrap());
            if !sample.is_finite() {
                return Err("fw.err_corrupt".into());
            }
            samples.push(sample.clamp(-1., 1.));
        }
        let frames = (samples.len() * rate as usize).div_ceil(48000);
        self.0.store(Some(Arc::new(Clip {
            id,
            routes,
            samples: samples.into_boxed_slice(),
            cursor: 0.into(),
            monitor: 0.into(),
            monitor_frames: frames,
            paused: false.into(),
            gains: gains(header[5], header[6])?.into(),
        })));
        Ok(())
    }
    pub fn adjust(&self, id: u32, local: u8, remote: u8, paused: bool) -> Result<(), String> {
        if let Some(c) = self.0.load().as_ref().filter(|c| c.id == id) {
            c.gains.store(gains(local, remote)?, Relaxed);
            c.paused.store(paused, Relaxed);
        }
        Ok(())
    }
    pub fn stop(&self) {
        self.0.store(None)
    }
    pub fn restrict(&self, allowed: u8) {
        if self
            .0
            .load()
            .as_ref()
            .is_some_and(|c| c.routes & !allowed != 0)
        {
            self.stop()
        }
    }
    pub fn status(&self) -> (u32, f32) {
        let current = self.0.load();
        let Some(c) = current.as_ref() else {
            return (0, 1.);
        };
        let mut progress = 1f32;
        if c.routes & LOCAL != 0 {
            progress = progress.min(c.monitor.load(Relaxed) as f32 / c.monitor_frames as f32);
        }
        if c.routes & (CHAT | STREAM) != 0 {
            progress = progress.min(c.cursor.load(Relaxed) as f32 / c.samples.len() as f32);
        }
        (c.id, progress)
    }
    // Called on exactly one physical output, before the limiter and echo reference.
    pub fn monitor(&self, data: &mut [f32], channels: usize, rate: u32, preview: bool) {
        let current = self.0.load();
        let Some(c) = current.as_ref() else { return };
        if c.routes & LOCAL == 0 || c.paused.load(Relaxed) {
            return;
        }
        let mut pos = c.monitor.load(Relaxed);
        if pos >= c.monitor_frames {
            return;
        }
        if preview {
            // The audience copy already includes the stream send. Advance the
            // private cursor without adding it a second time on the monitor.
            c.monitor
                .store((pos + data.len() / channels).min(c.monitor_frames), Relaxed);
            return;
        }
        let gain = (c.gains.load(Relaxed) & 255) as f32 / 100.;
        for frame in data.chunks_exact_mut(channels).take(c.monitor_frames - pos) {
            let x = pos as f64 * 48000. / rate as f64;
            let index = x as usize;
            let a = c.samples[index];
            let b = c.samples.get(index + 1).copied().unwrap_or(0.);
            let y = (a + (b - a) * x.fract() as f32) * gain;
            for v in frame.iter_mut().take(2) {
                *v += y;
            }
            pos += 1;
        }
        c.monitor.store(pos, Relaxed);
    }
    pub fn reader(&self) -> impl FnMut() -> [f32; 2] + '_ {
        let current = self.0.load();
        let gains = current.as_ref().map_or([0.; 2], |c| {
            let g = (c.gains.load(Relaxed) >> 8) as f32 / 100.;
            [
                if c.routes & CHAT != 0 { g } else { 0. },
                if c.routes & STREAM != 0 { g } else { 0. },
            ]
        });
        let enabled = current
            .as_ref()
            .is_some_and(|c| c.routes & (CHAT | STREAM) != 0 && !c.paused.load(Relaxed));
        move || {
            if !enabled {
                return [0.; 2];
            }
            let c = current.as_ref().unwrap();
            let i = c.cursor.load(Relaxed);
            let Some(&v) = c.samples.get(i) else {
                return [0.; 2];
            };
            c.cursor.store(i + 1, Relaxed);
            [v * gains[0], v * gains[1]]
        }
    }
}

#[cfg(test)]
pub fn packet(mask: u8, pcm: &[u8]) -> Vec<u8> {
    let mut packet = vec![1, 0, 0, 0, mask, 100, 100, 1];
    packet.extend_from_slice(pcm);
    packet
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_destination_combination_is_isolated() {
        let p = Pads::default();
        for mask in 1..=7 {
            p.load(&packet(mask, &0.5f32.to_le_bytes()), 48000, 7)
                .unwrap();
            let mut out = [0.; 2];
            p.monitor(&mut out, 2, 48000, false);
            assert_eq!(out, [if mask & LOCAL != 0 { 0.5 } else { 0. }; 2]);
            let sent = p.reader()();
            assert_eq!(
                sent,
                [
                    if mask & CHAT != 0 { 0.5 } else { 0. },
                    if mask & STREAM != 0 { 0.5 } else { 0. }
                ]
            );
            assert_eq!(p.status(), (1, 1.));
        }
    }
    #[test]
    fn pause_resume_rate_gain_and_mute() {
        let p = Pads::default();
        let pcm = 0.5f32.to_le_bytes().repeat(480);
        p.load(&packet(7, &pcm), 44100, 7).unwrap();
        p.adjust(1, 50, 25, true).unwrap();
        let mut out = [0.; 441];
        p.monitor(&mut out, 1, 44100, false);
        assert_eq!(p.reader()(), [0.; 2]);
        assert_eq!(p.status(), (1, 0.));
        p.adjust(1, 50, 25, false).unwrap();
        p.monitor(&mut out, 1, 44100, false);
        assert_eq!(out, [0.25; 441]);
        assert_eq!(p.reader()(), [0.125; 2]);
        p.restrict(LOCAL);
        assert_eq!(p.status(), (0, 1.));
        p.load(&packet(LOCAL, &pcm), 44100, LOCAL).unwrap();
        p.restrict(LOCAL);
        assert_eq!(p.status(), (1, 0.));
        assert!(p.load(&packet(7, &pcm), 44100, LOCAL).is_err());
        assert!(p.load(&packet(0, &pcm), 44100, 7).is_err());
        assert!(
            p.load(&packet(1, &f32::NAN.to_le_bytes()), 44100, 7)
                .is_err()
        );
        assert!(p.load(&[0; 3], 44100, 7).is_err());
    }
}
