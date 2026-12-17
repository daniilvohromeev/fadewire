//! A full-speed USB frame spans 1 ms. The host can queue several transfers
//! or wait for our reply before submitting another. Both must keep the same clock.
use std::time::{Duration, Instant};

#[derive(Default)]
pub(crate) struct Cadence {
    // The sample clock must not drift just because one host request was
    // delayed. Keep the ideal clock separate from actual reply deadlines.
    ideal: Option<Instant>,
    due: Option<Instant>,
}

impl Cadence {
    pub fn reserve(&mut self, now: Instant, packets: usize) -> Instant {
        let span = Duration::from_millis(packets as u64);
        let (ideal, due) = match (self.ideal, self.due) {
            (Some(clock), Some(last))
                if now.saturating_duration_since(clock) < Duration::from_millis(100) =>
            {
                let next = clock + span;
                // Recover a short stall over multiple transfers. Do not
                // collapse queued packets into one catch-up burst.
                (next, next.max(last.max(now) + span / 2))
            }
            _ => {
                let next = now.max(self.due.unwrap_or(now)) + span;
                (next, next)
            }
        };
        self.ideal = Some(ideal);
        self.due = Some(due);
        due
    }
    pub fn truncate(&mut self, last: Option<Instant>) {
        self.ideal = last;
        self.due = last;
    }
}

#[cfg(windows)]
pub(crate) struct AudioScheduling {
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
    fn short_scheduling_stalls_do_not_permanently_move_the_usb_clock() {
        let start = Instant::now();
        let mut clock = Cadence::default();
        let mut due = clock.reserve(start, 10);
        for i in 1..1200 {
            let at = due
                + if i % 40 == 10 {
                    Duration::from_millis(16)
                } else {
                    Duration::from_micros(450)
                };
            due = clock.reserve(at, 10);
            assert!(due >= at + Duration::from_millis(5));
        }
        let drift = due.duration_since(start).abs_diff(Duration::from_secs(12));
        eprintln!("USB drift after 30 stalls: {drift:?}");
        assert_eq!(drift, Duration::ZERO);
    }
    #[test]
    fn queued_catchup_remains_spaced_and_long_gaps_rebase() {
        let mut clock = Cadence::default();
        let start = Instant::now();
        let due = clock.reserve(start, 10);
        let delayed = due + Duration::from_millis(37);
        let mut last = delayed;
        for _ in 0..10 {
            let next = clock.reserve(delayed, 10);
            assert!(next >= last + Duration::from_millis(5));
            last = next;
        }
        assert_eq!(last.duration_since(start), Duration::from_millis(110));
        let restart = last + Duration::from_millis(120);
        assert_eq!(
            clock.reserve(restart, 10),
            restart + Duration::from_millis(10)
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
