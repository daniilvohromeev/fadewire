//! A full-speed USB frame spans 1 ms. The host can queue several transfers
//! or wait for our reply before submitting another. Both must keep the same clock.
use std::time::{Duration, Instant};

#[derive(Default)]
pub(super) struct Cadence(Option<Instant>);

impl Cadence {
    pub fn reserve(&mut self, now: Instant, packets: usize) -> Instant {
        let span = Duration::from_millis(packets as u64);
        // Keep the previous deadline even if the queue was briefly empty.
        // Rebase after a real pause instead of emitting a burst of old packets.
        let tolerance = span.clamp(Duration::from_millis(3), Duration::from_millis(20));
        let base = self
            .0
            .filter(|&due| now.saturating_duration_since(due) < tolerance)
            .unwrap_or(now);
        let due = base + span;
        self.0 = Some(due);
        due
    }
    pub fn truncate(&mut self, last: Option<Instant>) {
        self.0 = last;
    }
}

#[cfg(windows)]
pub(super) struct AudioScheduling {
    task: Option<windows::Win32::Foundation::HANDLE>,
    timer: bool,
}
#[cfg(windows)]
impl AudioScheduling {
    pub fn enter() -> Self {
        use windows::{
            Win32::{Media::timeBeginPeriod, System::Threading::AvSetMmThreadCharacteristicsW},
            core::w,
        };
        let mut index = 0;
        // SAFETY: index and task name remain valid for the synchronous call.
        // Both requests are best effort and are paired with cleanup on this thread.
        unsafe {
            Self {
                task: AvSetMmThreadCharacteristicsW(w!("Audio"), &mut index).ok(),
                timer: timeBeginPeriod(1) == 0,
            }
        }
    }
}
#[cfg(windows)]
impl Drop for AudioScheduling {
    fn drop(&mut self) {
        use windows::Win32::{
            Media::timeEndPeriod, System::Threading::AvRevertMmThreadCharacteristics,
        };
        // SAFETY: only release successful requests on the original USB worker.
        unsafe {
            if self.timer {
                let _ = timeEndPeriod(1);
            }
            if let Some(task) = self.task.take() {
                let _ = AvRevertMmThreadCharacteristics(task);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn short_delays_do_not_accumulate_and_idle_restarts() {
        let mut clock = Cadence::default();
        let start = Instant::now();
        let mut due = clock.reserve(start, 10);
        for n in 2..=100 {
            due = clock.reserve(due + Duration::from_micros(450), 10);
            assert_eq!(due, start + Duration::from_millis(n * 10));
        }
        let restart = due + Duration::from_secs(2);
        assert_eq!(
            clock.reserve(restart, 8),
            restart + Duration::from_millis(8)
        );
    }
    #[test]
    fn queued_transfers_are_consecutive_and_cancellable() {
        let mut clock = Cadence::default();
        let now = Instant::now();
        let first = clock.reserve(now, 10);
        assert_eq!(clock.reserve(now, 8), first + Duration::from_millis(8));
        clock.truncate(Some(first));
        assert_eq!(clock.reserve(now, 2), first + Duration::from_millis(2));
    }
}
