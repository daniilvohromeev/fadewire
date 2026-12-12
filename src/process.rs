//! Windows application loopback. The original process keeps its normal playback.
use crate::dsp::Frame;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering::Relaxed},
    mpsc,
};
use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat};

pub struct Capture {
    quit: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}
impl Drop for Capture {
    fn drop(&mut self) {
        self.quit.store(true, Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}
impl Capture {
    pub fn open(
        pid: u32,
        mut feed: impl FnMut(&[Frame]) + Send + 'static,
        fail: impl FnOnce() + Send + 'static,
    ) -> Result<Self, String> {
        let (ready, rx) = mpsc::channel();
        let quit = Arc::new(AtomicBool::new(false));
        let flag = quit.clone();
        let handle = std::thread::spawn(move || {
            if let Err(e) = wasapi::initialize_mta().ok() {
                let _ = ready.send(Err(e.to_string()));
                return;
            }
            let result = (|| -> Result<(), Box<dyn std::error::Error>> {
                let mut client = AudioClient::new_application_loopback_client(pid, true)?;
                let fmt = WaveFormat::new(32, 32, SampleType::Float, 48000, 2, None);
                client.initialize_client(
                    &fmt,
                    Direction::Capture,
                    StreamMode::EventsShared {
                        autoconvert: true,
                        buffer_duration_hns: 0,
                    },
                    None,
                )?;
                let wake = client.set_get_eventhandle()?;
                let capture = client.get_audiocaptureclient()?;
                let mut bytes = vec![0u8; 8192 * 8];
                let mut block = vec![[0.; 2]; 8192];
                client.start_stream()?;
                let _ = ready.send(Ok(()));
                while !flag.load(Relaxed) {
                    let _ = wake.wait_for_event(50);
                    while !flag.load(Relaxed) && capture.get_next_packet_size()?.unwrap_or(0) > 0 {
                        let (n, _) = capture.read_from_device(&mut bytes)?;
                        if n == 0 {
                            break;
                        }
                        let frames = &mut block[..n as usize];
                        for (out, x) in frames.iter_mut().zip(bytes.chunks_exact(8)) {
                            *out = [
                                f32::from_le_bytes(x[..4].try_into()?),
                                f32::from_le_bytes(x[4..].try_into()?),
                            ];
                        }
                        feed(frames);
                    }
                }
                client.stop_stream()?;
                Ok(())
            })();
            // SAFETY: all COM interfaces above have dropped on their owning thread.
            unsafe {
                wasapi::deinitialize();
            }
            if let Err(e) = result {
                let _ = ready.send(Err(format!("Захват приложения недоступен — {e}")));
                fail();
            }
        });
        let capture = Self {
            quit,
            handle: Some(handle),
        };
        rx.recv().map_err(|e| e.to_string())??;
        Ok(capture)
    }
}

/// Keep the same producer queues while the executable vanishes and returns.
/// The capture closure is reused only after the previous capture thread exits.
pub fn watch(
    name: String,
    feed: impl FnMut(&[Frame]) + Send + 'static,
    waiting: Arc<std::sync::atomic::AtomicU32>,
) -> crate::bridge::Task {
    crate::bridge::Task::spawn(move |quit| {
        let (tx, rx) = mpsc::channel();
        let owner = Arc::new(std::sync::Mutex::new(feed));
        let mut bound = None;
        let mut capture = None;
        let mut missing = false;
        while !quit.load(Relaxed) {
            let pid = crate::sessions::capture_sources()
                .unwrap_or_default()
                .into_iter()
                .find(|(n, _)| n == &name)
                .map(|(_, pid)| pid);
            if pid != bound || rx.try_recv().is_ok() {
                drop(capture.take());
                bound = None;
                if let Some(pid) = pid {
                    let error = tx.clone();
                    let input = owner.clone();
                    if let Ok(c) = Capture::open(
                        pid,
                        move |frames| {
                            // Only the active capture owns the feed. A reconnect always joins
                            // the old thread first, so this try_lock never waits.
                            if let Ok(mut f) = input.try_lock() {
                                f(frames);
                            }
                        },
                        move || {
                            let _ = error.send(());
                        },
                    ) {
                        bound = Some(pid);
                        capture = Some(c);
                    }
                }
            }
            if bound.is_none() != missing {
                missing = !missing;
                if missing {
                    waiting.fetch_add(1, Relaxed);
                } else {
                    waiting.fetch_sub(1, Relaxed);
                }
            }
            for _ in 0..40 {
                if quit.load(Relaxed) {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
        }
        if missing {
            waiting.fetch_sub(1, Relaxed);
        }
    })
}
