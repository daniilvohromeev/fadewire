//! Read session metadata for channel tiles. Windows owns session volume.
use serde::Serialize;

#[derive(Serialize)]
pub struct Session {
    // Hints only for choosing between sessions of the same executable.
    pub preferred: bool,
    pub communications: bool,
    pub active: bool,
    pub has_signal: bool,
    pub silenced: bool,
    pub app_id: String,
    pub endpoint: String,
    pub pid: u32,
    pub name: String,
}

// Group helper processes of the same executable without sending local paths
// to the webview. This opaque ID is used only for the current app session.
#[cfg(any(windows, test))]
fn executable_identity(path: &str) -> (String, String) {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hash = DefaultHasher::new();
    path.to_lowercase().hash(&mut hash);
    (
        format!("exe-{:016x}", hash.finish()),
        path.rsplit('\\').next().unwrap_or(path).to_owned(),
    )
}
#[cfg(not(windows))]
pub fn sessions() -> Result<Vec<Session>, String> {
    Err("fw.err_appPlatform".into())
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
    fn identity(pid: u32) -> Option<(String, String)> {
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
        Some(executable_identity(&path))
    }
    // SAFETY: each call executes on a dedicated thread, and all interfaces
    // are dropped within the COM apartment before CoUninitialize.
    std::thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let result = (|| -> windows::core::Result<Vec<Session>> {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let communications = en
                .GetDefaultAudioEndpoint(eRender, eCommunications)
                .and_then(|d| d.GetId())
                .and_then(crate::endpoints::take_id)
                .ok();
            let devices = en.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
            let mut list = Vec::<Session>::new();
            let mut identities = std::collections::HashMap::new();
            for index in 0..devices.GetCount()? {
                let Ok(dev) = devices.Item(index) else {
                    continue;
                };
                let Ok(raw) = dev.GetId().and_then(crate::endpoints::take_id) else {
                    continue;
                };
                let voice = communications.as_deref() == Some(&raw);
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
                    // A client may keep several silent outputs open. A failed
                    // meter query must not hide a valid session.
                    let has_signal = active
                        && session
                            .cast::<Endpoints::IAudioMeterInformation>()
                            .and_then(|meter| meter.GetPeakValue())
                            .is_ok_and(|peak| peak > 0.00001);
                    let silenced = active
                        && session.cast::<ISimpleAudioVolume>().is_ok_and(|vol| {
                            vol.GetMute().is_ok_and(|muted| muted.as_bool())
                                || vol.GetMasterVolume().is_ok_and(|volume| volume <= 0.)
                        });
                    if let Some(existing) = list
                        .iter_mut()
                        .find(|x| x.pid == id && x.endpoint == endpoint)
                    {
                        if active {
                            existing.silenced = (!existing.active || existing.silenced) && silenced;
                        }
                        existing.active |= active;
                        existing.has_signal |= has_signal;
                    } else {
                        let (app_id, name) = identities.entry(id).or_insert_with(|| {
                            identity(id)
                                .unwrap_or_else(|| (format!("pid-{id}"), format!("PID {id}")))
                        });
                        list.push(Session {
                            preferred: false,
                            communications: voice,
                            pid: id,
                            endpoint: endpoint.clone(),
                            active,
                            name: name.clone(),
                            app_id: app_id.clone(),
                            has_signal,
                            silenced,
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
    .map_err(|_| "fw.err_session".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tile_identity_groups_processes_but_distinguishes_installations() {
        let (key, label) = executable_identity(r"C:\Apps\Browser.exe");
        assert_eq!(label, "Browser.exe");
        assert_eq!(key, executable_identity(r"c:\APPS\browser.exe").0);
        assert_ne!(key, executable_identity(r"C:\Other\Browser.exe").0);
        assert!(!key.contains("Apps"));
    }
}
