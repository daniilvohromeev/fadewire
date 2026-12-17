//! Diagnostics are read on demand. The audio path only publishes counters.
//! No logging, allocation, device enumeration or locking in callbacks.
use super::{Engine, Response, err};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::Relaxed},
};

pub(super) struct Signal {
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
        self.recent(1500)
    }
    fn recent(&self, ms: u64) -> bool {
        let last = self.last.load(Relaxed);
        last != 0 && self.now().saturating_sub(last) < ms
    }
}
#[derive(Default)]
pub(super) struct Queue {
    signal: Signal,
    read: Signal,
    pub drops: AtomicU32,
    pub peak_frames: AtomicU32,
    pub extra_frames: AtomicU32,
    pub fill: AtomicU32,
    pub shortages: AtomicU32,
    pub restarts: AtomicU32,
}
impl Queue {
    pub fn mark_read(&self, frames: usize) {
        self.read.last.store(self.read.now(), Relaxed);
        self.fill.store(frames as u32, Relaxed);
        self.peak_frames.fetch_max(frames as u32, Relaxed);
    }
    pub fn reading(&self) -> bool {
        self.read.recent(100)
    }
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
                    frames: if q.reading() { q.fill.load(Relaxed) } else { 0 },
                    drops: q.drops.load(Relaxed),
                    peak_frames: q.peak_frames.load(Relaxed),
                    extra_frames: q.extra_frames.load(Relaxed),
                    reading: q.reading(),
                    shortages: q.shortages.load(Relaxed),
                    restarts: q.restarts.load(Relaxed),
                })
                .collect(),
        }
    }
}
#[derive(Default)]
pub(super) struct MicTiming {
    peak_us: AtomicU32,
    peak_gap_us: AtomicU32,
    late: AtomicU32,
    over_budget: AtomicU32,
    blocks: AtomicU32,
}
impl MicTiming {
    pub fn record(&self, elapsed_us: u64, period_us: u64, gap: Option<(u64, u64)>) {
        self.blocks.fetch_add(1, Relaxed);
        self.peak_us
            .fetch_max(elapsed_us.min(u32::MAX as u64) as u32, Relaxed);
        if period_us > 0 && elapsed_us > period_us {
            self.over_budget.fetch_add(1, Relaxed);
        }
        if let Some((actual, expected)) = gap {
            self.peak_gap_us
                .fetch_max(actual.min(u32::MAX as u64) as u32, Relaxed);
            // Wall clock callback gaps are scheduling evidence. They are
            // not a count of lost samples or a WASAPI discontinuity flag.
            if expected > 0 && actual > expected + expected.max(5000) {
                self.late.fetch_add(1, Relaxed);
            }
        }
    }
    fn snapshot(&self) -> MicInfo {
        MicInfo {
            blocks: self.blocks.load(Relaxed),
            peak_us: self.peak_us.load(Relaxed),
            peak_gap_us: self.peak_gap_us.load(Relaxed),
            late: self.late.load(Relaxed),
            over_budget: self.over_budget.load(Relaxed),
        }
    }
}
#[derive(Serialize)]
struct MicInfo {
    blocks: u32,
    peak_us: u32,
    peak_gap_us: u32,
    late: u32,
    over_budget: u32,
}
#[derive(Default)]
pub(super) struct Health {
    pub(super) clock: Signal,
    pub mic: MicTiming,
    pub exact_input: AtomicBool,
    pub exact_outputs: AtomicU32,
    pub outputs: Mutex<Vec<Arc<Destination>>>,
    pub mic_rate: Option<u32>,
}
#[derive(Serialize)]
struct QueueInfo {
    signal: bool,
    index: usize,
    frames: u32,
    peak_frames: u32,
    extra_frames: u32,
    drops: u32,
    reading: bool,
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
    mic_timing: Option<MicInfo>,
    elapsed_ms: u64,
    exact_input: bool,
    exact_outputs: u32,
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
            report.exact_input = s.health.exact_input.load(Relaxed);
            report.exact_outputs = s.health.exact_outputs.load(Relaxed);
            report.elapsed_ms = s.health.clock.now() - 1;
            report.mic_timing = report.mic_rate.map(|_| s.health.mic.snapshot());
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
    fn slow_mic_processing_and_input_delivery_are_separate_counters() {
        let timing = super::MicTiming::default();
        timing.record(200, 10000, None);
        timing.record(12500, 10000, Some((10500, 10000)));
        timing.record(220, 10000, Some((30000, 10000)));
        let snapshot = timing.snapshot();
        assert_eq!(
            (snapshot.blocks, snapshot.late, snapshot.over_budget),
            (3, 1, 1)
        );
        assert_eq!((snapshot.peak_us, snapshot.peak_gap_us), (12500, 30000));
    }
    #[test]
    fn idle_snapshot_does_not_invent_outputs() {
        let d = super::Engine::default().diagnostics().unwrap();
        assert!(!d.running && d.outputs.is_empty() && d.mic_rate.is_none());
        #[cfg(windows)]
        assert!(d.cpu_ms.is_some() && d.memory_bytes.unwrap() > 0);
    }
}
