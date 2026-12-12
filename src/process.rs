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
