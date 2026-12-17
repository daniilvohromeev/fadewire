//! Fallback for drivers which reject a reconstructed WAVEFORMATEXTENSIBLE.
//! Keep GetMixFormat's descriptor intact, including its channel mask, subtype
//! and valid bits. No device policy writes or loopback streams here.
use super::{Arc, AtomicBool, Callback, Relaxed, Response, mpsc};
use crate::{endpoints::wave::DeviceFormat, usb::Encoding};
use std::thread;
use windows::{
    Win32::{
        Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
        Media::Audio::*,
        System::{
            Com::*,
            Threading::{CreateEventW, WaitForSingleObject},
        },
    },
    core::{HSTRING, PCWSTR},
};

fn describe(e: windows::core::Error) -> String {
    format!("WASAPI 0x{:08X}", e.code().0)
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: created only after successful initialization on this worker.
        unsafe { CoUninitialize() };
    }
}
struct Event(HANDLE);
impl Drop for Event {
    fn drop(&mut self) {
        // SAFETY: auto-reset event owned solely by this worker.
        let _ = unsafe { CloseHandle(self.0) };
    }
}
struct MixFormat(*mut WAVEFORMATEX);
impl Drop for MixFormat {
    fn drop(&mut self) {
        // SAFETY: GetMixFormat allocated this descriptor with the COM allocator.
        unsafe { CoTaskMemFree(Some(self.0.cast())) };
    }
}

enum Service {
    Capture(IAudioCaptureClient),
    Render(IAudioRenderClient),
}
struct Session {
    service: Service,
    client: IAudioClient,
    event: Event,
    rate: u32,
    channels: u16,
    encoding: Encoding,
    capacity: u32,
    samples: Vec<f32>,
}
impl Session {
    fn open(id: &str, capture: bool) -> Response<Self> {
        let id = id.parse::<cpal::DeviceId>().map_err(super::err)?;
        if id.0 != cpal::platform::HostId::Wasapi {
            return Err("fw.err_unavailable".into());
        }
        // SAFETY: all interfaces and handles are created, used and released
        // on this COM worker. The ID came from the validated physical plan.
        unsafe {
            let en: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(describe)?;
            let dev = en.GetDevice(&HSTRING::from(id.1)).map_err(describe)?;
            let endpoint: IMMEndpoint = windows::core::Interface::cast(&dev).map_err(describe)?;
            let direction = endpoint.GetDataFlow().map_err(describe)?;
            if direction != if capture { eCapture } else { eRender } {
                return Err("fw.err_unavailable".into());
            }
            let event = Event(CreateEventW(None, false, false, PCWSTR::null()).map_err(describe)?);
            let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).map_err(describe)?;
            let fmt = MixFormat(client.GetMixFormat().map_err(describe)?);
            if fmt.0.is_null() {
                return Err("fw.err_streamFormat".into());
            }
            let len = std::mem::size_of::<WAVEFORMATEX>() + (*fmt.0).cbSize as usize;
            let info = DeviceFormat::parse(std::slice::from_raw_parts(fmt.0.cast(), len))
                .ok_or("fw.err_streamFormat")?;
            let encoding = super::encoding(info).ok_or("fw.err_streamFormat")?;
            if capture && !matches!(info.channels, 1 | 2 | 4 | 6 | 8) {
                return Err("fw.err_micFormat".into());
            }
            client
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                    0,
                    0,
                    fmt.0,
                    None,
                )
                .map_err(describe)?;
            client.SetEventHandle(event.0).map_err(describe)?;
            let capacity = client.GetBufferSize().map_err(describe)?;
            let count = capacity as usize * info.channels as usize;
            if !(1..=4_194_304).contains(&count) {
                return Err("fw.err_streamFormat".into());
            }
            let service = if capture {
                Service::Capture(client.GetService().map_err(describe)?)
            } else {
                let output: IAudioRenderClient = client.GetService().map_err(describe)?;
                output.GetBuffer(capacity).map_err(describe)?;
                output
                    .ReleaseBuffer(capacity, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)
                    .map_err(describe)?;
                Service::Render(output)
            };
            Ok(Self {
                service,
                client,
                event,
                rate: info.rate,
                channels: info.channels,
                encoding,
                capacity,
                samples: vec![0.; count],
            })
        }
    }

    fn pump(&mut self, mut callback: Callback, stop: &AtomicBool) -> Response<()> {
        let _priority = crate::usb::AudioScheduling::enter();
        let stride = self.encoding.bytes();
        let channels = self.channels as usize;
        while !stop.load(Relaxed) {
            // SAFETY: the session owns its event until after the client is dropped.
            match unsafe { WaitForSingleObject(self.event.0, 40) } {
                WAIT_OBJECT_0 => (),
                WAIT_TIMEOUT => continue,
                _ => return Err("fw.err_streamFormat".into()),
            }
            // SAFETY: each successful nonempty GetBuffer is paired with
            // ReleaseBuffer. Slices stay inside the client buffer lifetime.
            // Copy via bytes, avoiding alignment assumptions about PCM24.
            unsafe {
                match (&self.service, &mut callback) {
                    (Service::Capture(input), Callback::Input(feed)) => {
                        while !stop.load(Relaxed)
                            && input.GetNextPacketSize().map_err(describe)? > 0
                        {
                            let (mut ptr, mut n, mut flags) = (std::ptr::null_mut(), 0, 0);
                            input
                                .GetBuffer(&mut ptr, &mut n, &mut flags, None, None)
                                .map_err(describe)?;
                            if n == 0 {
                                break;
                            }
                            let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                            if n > self.capacity || (!silent && ptr.is_null()) {
                                let _ = input.ReleaseBuffer(n);
                                return Err("fw.err_streamFormat".into());
                            }
                            let samples = &mut self.samples[..n as usize * channels];
                            if silent {
                                samples.fill(0.);
                            } else {
                                let bytes = std::slice::from_raw_parts(ptr, samples.len() * stride);
                                for (v, b) in samples.iter_mut().zip(bytes.chunks_exact(stride)) {
                                    *v = self.encoding.decode(b);
                                }
                            }
                            input.ReleaseBuffer(n).map_err(describe)?;
                            feed(samples);
                        }
                    }
                    (Service::Render(output), Callback::Output(render)) => {
                        let n = self
                            .capacity
                            .saturating_sub(self.client.GetCurrentPadding().map_err(describe)?);
                        if n == 0 {
                            continue;
                        }
                        let samples = &mut self.samples[..n as usize * channels];
                        render(samples);
                        let ptr = output.GetBuffer(n).map_err(describe)?;
                        if ptr.is_null() {
                            let _ = output.ReleaseBuffer(n, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32);
                            return Err("fw.err_streamFormat".into());
                        }
                        let bytes = std::slice::from_raw_parts_mut(ptr, samples.len() * stride);
                        for (v, b) in samples.iter().zip(bytes.chunks_exact_mut(stride)) {
                            self.encoding.encode(*v, b);
                        }
                        output.ReleaseBuffer(n, 0).map_err(describe)?;
                    }
                    _ => return Err("fw.err_streamFormat".into()),
                }
            }
        }
        Ok(())
    }
}

pub(super) struct Worker {
    start: Option<mpsc::Sender<()>>,
    ready: mpsc::Receiver<Response<(u32, u16)>>,
    stop: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}
impl Worker {
    pub fn start(&mut self) -> Response<()> {
        self.start
            .take()
            .ok_or("fw.err_streamFormat")?
            .send(())
            .map_err(super::err)?;
        self.ready.recv().map_err(super::err)??;
        Ok(())
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
        self.start.take();
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

pub(super) fn prepare(
    id: &str,
    capture: bool,
    callbacks: mpsc::Receiver<Callback>,
    failed: Arc<AtomicBool>,
) -> Response<(Worker, u32, u16)> {
    let id = id.to_owned();
    let (tx, ready) = mpsc::channel();
    let (start, begin) = mpsc::channel();
    let stop = Arc::new(AtomicBool::new(false));
    let quit = stop.clone();
    let handle = thread::Builder::new()
        .name("wasapi-mix".into())
        .spawn(move || {
            let run = || -> Response<()> {
                // SAFETY: this new thread owns the COM apartment and all interfaces.
                unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }
                    .ok()
                    .map_err(describe)?;
                let _apartment = Apartment;
                let mut session = Session::open(&id, capture)?;
                let spec = (session.rate, session.channels);
                if tx.send(Ok(spec)).is_err() || begin.recv().is_err() {
                    return Ok(());
                }
                let callback = callbacks.recv().map_err(super::err)?;
                // SAFETY: the client is initialized and its event and service
                // are ready. Start is acknowledged before the graph is published.
                unsafe { session.client.Start() }.map_err(describe)?;
                let result = if tx.send(Ok(spec)).is_ok() {
                    session.pump(callback, &quit)
                } else {
                    Ok(())
                };
                let _ = unsafe { session.client.Stop() };
                result
            };
            if let Err(e) = run() {
                failed.store(true, Relaxed);
                let _ = tx.send(Err(e));
            }
        })
        .map_err(super::err)?;
    let worker = Worker {
        start: Some(start),
        ready,
        stop,
        handle: Some(handle),
    };
    let (rate, channels) = worker.ready.recv().map_err(super::err)??;
    Ok((worker, rate, channels))
}

#[test]
fn failed_open_returns_an_error_without_waiting_for_a_callback() {
    let id = cpal::DeviceId(
        cpal::platform::HostId::Wasapi,
        "{0.0.0.00000000}.{00000000-0000-0000-0000-000000000000}".into(),
    );
    let (_sender, receiver) = mpsc::sync_channel(1);
    let failed = Arc::new(AtomicBool::new(false));
    assert!(prepare(&id.to_string(), false, receiver, failed.clone()).is_err());
    assert!(failed.load(Relaxed));
}
