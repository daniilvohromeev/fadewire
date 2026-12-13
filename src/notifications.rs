//! Translate Core Audio notifications into a single debounced UI invalidation.
//! A callback never touches the WebView, the audio graph or the COM enumerator.
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering::Relaxed},
    mpsc::{RecvTimeoutError, SyncSender, sync_channel},
};
use std::time::Duration;
use tauri::{Emitter, Manager};
use windows::{
    Win32::{Foundation::PROPERTYKEY, Media::Audio::*, System::Com::*},
    core::{PCWSTR, Result, implement},
};

#[implement(IMMNotificationClient)]
struct Changes(SyncSender<()>);

impl Changes_Impl {
    fn signal(&self) -> Result<()> {
        let _ = self.0.try_send(());
        Ok(())
    }
}
impl IMMNotificationClient_Impl for Changes_Impl {
    fn OnDeviceStateChanged(&self, _: &PCWSTR, _: DEVICE_STATE) -> Result<()> {
        self.signal()
    }
    fn OnDeviceAdded(&self, _: &PCWSTR) -> Result<()> {
        self.signal()
    }
    fn OnDeviceRemoved(&self, _: &PCWSTR) -> Result<()> {
        self.signal()
    }
    fn OnDefaultDeviceChanged(&self, _: EDataFlow, _: ERole, _: &PCWSTR) -> Result<()> {
        self.signal()
    }
    fn OnPropertyValueChanged(&self, _: &PCWSTR, key: &PROPERTYKEY) -> Result<()> {
        use windows::Win32::Devices::FunctionDiscovery::{
            PKEY_Device_FriendlyName, PKEY_DeviceInterface_FriendlyName,
        };
        if *key == PKEY_Device_FriendlyName
            || *key == PKEY_DeviceInterface_FriendlyName
            || *key == PKEY_AudioEngine_DeviceFormat
        {
            self.signal()?;
        }
        Ok(())
    }
}

pub fn watch(app: &tauri::App) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (wake, events) = sync_channel(1);
    let stopped = Arc::new(AtomicBool::new(false));
    let quit = stopped.clone();
    let notify = wake.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            quit.store(true, Relaxed);
            let _ = notify.try_send(());
        }
    });
    let _ = std::thread::Builder::new()
        .name("endpoint-notifications".into())
        .spawn(move || {
            // SAFETY: the enumerator and callback live in this apartment. Unregister
            // before dropping either COM interface and uninitialize on this thread.
            unsafe {
                if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
                    return;
                }
                let result = (|| -> Result<()> {
                    let en: IMMDeviceEnumerator =
                        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                    let changes: IMMNotificationClient = Changes(wake).into();
                    en.RegisterEndpointNotificationCallback(&changes)?;
                    while events.recv().is_ok() && !stopped.load(Relaxed) {
                        // Wait for the paired render and capture sides to settle.
                        for _ in 0..8 {
                            if stopped.load(Relaxed)
                                || matches!(
                                    events.recv_timeout(Duration::from_millis(225)),
                                    Err(RecvTimeoutError::Timeout)
                                )
                            {
                                break;
                            }
                        }
                        if !stopped.load(Relaxed) {
                            let _ = window.emit("endpoints-changed", ());
                        }
                    }
                    en.UnregisterEndpointNotificationCallback(&changes)
                })();
                CoUninitialize();
                if let Err(e) = result {
                    eprintln!("Audio notifications unavailable: {e}");
                }
            }
        });
}
