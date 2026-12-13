//! No audio leaves the callback. Publish only that packets and nonzero
//! samples have recently crossed the virtual endpoint in its own direction.
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::time::Instant;

pub(super) struct Activity {
    start: Instant,
    packet: AtomicU64,
    signal: AtomicU64,
    muted: AtomicBool,
}
#[derive(Serialize)]
pub struct Flow {
    pub(super) packets: bool,
    signal: bool,
    muted: bool,
}

impl Activity {
    pub fn new() -> Self {
        Self {
            start: Instant::now(),
            packet: 0.into(),
            signal: 0.into(),
            muted: false.into(),
        }
    }
    fn now(&self) -> u64 {
        1 + self.start.elapsed().as_millis() as u64
    }
    pub fn record(&self, pcm: &[f32], gain: f32) {
        if pcm.is_empty() {
            return;
        }
        let time = self.now();
        self.muted.store(gain == 0., Relaxed);
        if gain > 0. && pcm.iter().any(|x| x.abs() * gain > 0.00001) {
            self.signal.store(time, Relaxed);
        }
        self.packet.store(time, Relaxed);
    }
    pub fn flow(&self) -> Flow {
        self.at(self.now())
    }
    fn at(&self, time: u64) -> Flow {
        let recent = |t: u64| t != 0 && time.saturating_sub(t) < 1500;
        let packets = recent(self.packet.load(Relaxed));
        let muted = packets && self.muted.load(Relaxed);
        Flow {
            packets,
            muted,
            signal: packets && !muted && recent(self.signal.load(Relaxed)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_reader_silence_mute_and_expiry() {
        let a = Activity::new();
        assert!(!a.flow().packets);
        a.record(&[0., 0.], 1.);
        assert!(a.flow().packets && !a.flow().signal);
        a.record(&[0.1, 0.], 1.);
        assert!(a.flow().signal);
        a.record(&[0.1, 0.], 0.);
        assert!(a.flow().muted && !a.flow().signal);
        let later = a.at(a.now() + 1600);
        assert!(!later.packets && !later.signal && !later.muted);
    }
}
