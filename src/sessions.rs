//! Read session metadata for channel tiles. Windows owns session volume.
use serde::Serialize;

#[derive(Serialize)]
pub struct Session {
    pub active: bool,
    pub endpoint: String,
    pub pid: u32,
    pub name: String,
}
#[cfg(not(windows))]
pub fn sessions() -> Result<Vec<Session>, String> {
    Err("Управление приложениями доступно в Windows".into())
}
#[cfg(windows)]
pub fn sessions() -> Result<Vec<Session>, String> {
    use windows::{
        Win32::{
            Foundation::CloseHandle,
            Media::Audio::*,
            System::{Com::*, Threading::*},
        },
        core::*,
    };
    fn label(pid: u32) -> Option<String> {
        let mut path = [0u16; 1024];
        let mut len = path.len() as u32;
        // SAFETY: the handle is closed exactly once, and the buffer spans len UTF-16 units.
        unsafe {
            let proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let result = QueryFullProcessImageNameW(
                proc,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut len,
            );
            let _ = CloseHandle(proc);
            result.ok()?;
        }
        let path = String::from_utf16_lossy(&path[..len as usize]);
        Some(path.rsplit('\\').next()?.to_string())
    }
    // SAFETY: each call executes on a dedicated thread, and all interfaces
    // are dropped within the COM apartment before CoUninitialize.
    std::thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let result = (|| -> windows::core::Result<Vec<Session>> {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let devices = en.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
            let mut list = Vec::<Session>::new();
            for index in 0..devices.GetCount()? {
                let Ok(dev) = devices.Item(index) else {
                    continue;
                };
                let Ok(raw) = dev.GetId().and_then(crate::endpoints::take_id) else {
                    continue;
                };
                let endpoint = cpal::DeviceId(cpal::platform::HostId::Wasapi, raw).to_string();
                let Ok(manager) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                    continue;
                };
                let Ok(all) = manager.GetSessionEnumerator() else {
                    continue;
                };
                let Ok(count) = all.GetCount() else {
                    continue;
                };
                for n in 0..count {
                    let Ok(session) = all.GetSession(n) else {
                        continue;
                    };
                    let Ok(control) = session.cast::<IAudioSessionControl2>() else {
                        continue;
                    };
                    let Ok(id) = control.GetProcessId() else {
                        continue;
                    };
                    if id == 0 || id == std::process::id() {
                        continue;
                    }
                    let Ok(state) = session.GetState() else {
                        continue;
                    };
                    if state == AudioSessionStateExpired {
                        continue;
                    }
                    let active = state == AudioSessionStateActive;
                    if let Some(existing) = list
                        .iter_mut()
                        .find(|x| x.pid == id && x.endpoint == endpoint)
                    {
                        existing.active |= active;
                    } else {
                        list.push(Session {
                            pid: id,
                            endpoint: endpoint.clone(),
                            active,
                            name: label(id).unwrap_or_else(|| format!("PID {id}")),
                        });
                    }
                }
            }
            list.sort_by_key(|s| (s.name.to_lowercase(), !s.active, s.pid));
            Ok(list)
        })();
        CoUninitialize();
        result.map_err(|e| e.to_string())
    })
    .join()
    .map_err(|_| "Ошибка аудиосеанса".to_string())?
}
