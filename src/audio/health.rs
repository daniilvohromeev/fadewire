//! Diagnostics are read on demand. The audio path only publishes counters.
//! No logging, allocation, device enumeration or locking in callbacks.
use super::{Engine, Response, err};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicU32, AtomicU64, Ordering::Relaxed},
};

struct Signal {
    start: std::time::Instant,
    last: AtomicU64,
}
impl Default for Signal {
    fn default() -> Self {
        Self {
            start: std::time::Instant::now(),
            last: 0.into(),
        }
    }
}
impl Signal {
    fn now(&self) -> u64 {
        1 + self.start.elapsed().as_millis() as u64
    }
    fn active(&self) -> bool {
        let last = self.last.load(Relaxed);
        last != 0 && self.now().saturating_sub(last) < 1500
    }
}
#[derive(Default)]
pub(super) struct Queue {
    signal: Signal,
    pub fill: AtomicU32,
    pub shortages: AtomicU32,
    pub restarts: AtomicU32,
}
impl Queue {
    pub fn mark_signal(&self) {
        self.signal.last.store(self.signal.now(), Relaxed);
    }
}
pub(super) struct Destination {
    pub bus: usize,
    pub name: String,
    pub rate: u32,
    pub channels: usize,
    pub taps: Vec<(usize, Arc<Queue>)>,
    pub max_us: AtomicU32,
    pub blocks: AtomicU32,
}
impl Destination {
    pub fn record(&self, elapsed: std::time::Duration) {
        self.max_us
            .fetch_max(elapsed.as_micros().min(u32::MAX as u128) as u32, Relaxed);
        self.blocks.fetch_add(1, Relaxed);
    }
    fn read(&self) -> OutputInfo {
        OutputInfo {
            bus: self.bus,
            name: self.name.clone(),
            rate: self.rate,
            channels: self.channels,
            max_us: self.max_us.load(Relaxed),
            blocks: self.blocks.load(Relaxed),
            queues: self
                .taps
                .iter()
                .map(|(index, q)| QueueInfo {
                    index: *index,
                    signal: q.signal.active(),
                    frames: q.fill.load(Relaxed),
                    shortages: q.shortages.load(Relaxed),
                    restarts: q.restarts.load(Relaxed),
                })
                .collect(),
        }
    }
}
#[derive(Default)]
pub(super) struct Health {
    pub outputs: Mutex<Vec<Arc<Destination>>>,
    pub mic_rate: Option<u32>,
}
#[derive(Serialize)]
struct QueueInfo {
    signal: bool,
    index: usize,
    frames: u32,
    shortages: u32,
    restarts: u32,
}
#[derive(Serialize)]
struct OutputInfo {
    bus: usize,
    name: String,
    rate: u32,
    channels: usize,
    max_us: u32,
    blocks: u32,
    queues: Vec<QueueInfo>,
}
#[derive(Serialize, Default)]
pub struct Diagnostics {
    usb: std::collections::BTreeMap<u32, crate::usb::Flow>,
    running: bool,
    failed: bool,
    drops: u32,
    mic_rate: Option<u32>,
    outputs: Vec<OutputInfo>,
    cpu_ms: Option<u64>,
    memory_bytes: Option<usize>,
}
impl Engine {
    pub fn diagnostics(&self) -> Response<Diagnostics> {
        let (cpu_ms, memory_bytes) = resources();
        let mut report = Diagnostics {
            usb: self.hub.flows(),
            cpu_ms,
            memory_bytes,
            ..Default::default()
        };
        let active = self.active.lock().map_err(err)?;
        if let Some(s) = active.as_ref() {
            report.running = true;
            report.failed = s.failed.load(Relaxed);
            report.drops = s.drops.load(Relaxed);
            report.mic_rate = s.health.mic_rate;
            report.outputs = s
                .health
                .outputs
                .lock()
                .map_err(err)?
                .iter()
                .map(|d| d.read())
                .collect();
        }
        Ok(report)
    }
}
#[cfg(not(windows))]
fn resources() -> (Option<u64>, Option<usize>) {
    (None, None)
}
#[cfg(windows)]
fn resources() -> (Option<u64>, Option<usize>) {
    use windows::Win32::{
        Foundation::FILETIME,
        System::{
            ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
            Threading::{GetCurrentProcess, GetProcessTimes},
        },
    };
    let mut created = FILETIME::default();
    let mut ended = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    let ticks = |time: FILETIME| ((time.dwHighDateTime as u64) << 32) | time.dwLowDateTime as u64;
    let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    let mut mem = PROCESS_MEMORY_COUNTERS {
        cb: size,
        ..Default::default()
    };
    // SAFETY: pseudo-handle for this process only. All buffers are initialized,
    // have the declared sizes and outlive their respective synchronous calls.
    unsafe {
        let handle = GetCurrentProcess();
        let cpu = GetProcessTimes(handle, &mut created, &mut ended, &mut kernel, &mut user)
            .ok()
            .map(|_| (ticks(kernel) + ticks(user)) / 10000);
        let bytes = GetProcessMemoryInfo(handle, &mut mem, size)
            .ok()
            .map(|_| mem.WorkingSetSize);
        (cpu, bytes)
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn idle_snapshot_does_not_invent_outputs() {
        let d = super::Engine::default().diagnostics().unwrap();
        assert!(!d.running && d.outputs.is_empty() && d.mic_rate.is_none());
        #[cfg(windows)]
        assert!(d.cpu_ms.is_some() && d.memory_bytes.unwrap() > 0);
    }
}
