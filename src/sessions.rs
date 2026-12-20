//! Windows session metadata and per-application controls for mixer tiles.
use serde::Serialize;

#[derive(Serialize)]
pub struct Session {
    // Hints only for choosing between sessions of the same executable.
    pub preferred: bool,
    pub communications: bool,
    pub active: bool,
    pub has_signal: bool,
    pub silenced: bool,
    pub volume: Option<u8>,
    pub muted: bool,
    pub app_id: String,
    pub endpoint: String,
    pub pid: u32,
    pub name: String,
}

// Group helper processes of the same executable without sending local paths
// to the webview. Persist only this opaque ID with the name, never a PID or full path.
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
#[cfg(windows)]
pub(crate) fn image_path(pid: u32) -> Option<String> {
    use windows::{
        Win32::{Foundation::CloseHandle, System::Threading::*},
        core::PWSTR,
    };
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
    String::from_utf16(&path[..len as usize]).ok()
}
#[cfg(windows)]
fn identity(pid: u32) -> Option<(String, String)> {
    image_path(pid).map(|path| executable_identity(&path))
}
#[cfg(not(windows))]
pub fn sessions() -> Result<Vec<Session>, String> {
    Err("fw.err_appPlatform".into())
}
#[cfg(windows)]
pub fn sessions() -> Result<Vec<Session>, String> {
    use windows::{
        Win32::{Media::Audio::*, System::Com::*},
        core::*,
    };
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
                    let level = session.cast::<ISimpleAudioVolume>().ok().and_then(|v| {
                        Some((v.GetMasterVolume().ok()?, v.GetMute().ok()?.as_bool()))
                    });
                    let silenced = active && level.is_some_and(|(v, m)| m || v <= 0.);
                    let volume = level.map(|(v, _)| (v.clamp(0., 1.) * 100.).round() as u8);
                    let muted = level.is_some_and(|(_, m)| m);
                    if let Some(existing) = list
                        .iter_mut()
                        .find(|x| x.pid == id && x.endpoint == endpoint)
                    {
                        if active && !existing.active {
                            existing.volume = volume;
                            existing.muted = muted;
                        } else if active == existing.active {
                            existing.volume = existing.volume.max(volume);
                            existing.muted &= muted;
                        }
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
                            volume,
                            muted,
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

// Only executable identities may authorize writes. A display label or an
// old PID can be reused by an unrelated process after a program exits.
#[cfg(any(test, windows))]
fn matches_app(key: &str, observed: Option<&str>) -> bool {
    key.starts_with("exe-") && observed == Some(key)
}

#[tauri::command]
pub async fn set_app_volume(
    app_id: String,
    endpoint: String,
    volume: Option<u8>,
    muted: Option<bool>,
) -> Result<(), String> {
    if volume.is_some_and(|v| v > 100) || (volume.is_none() && muted.is_none()) {
        return Err("fw.err_appVolume".into());
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || write(&app_id, &endpoint, volume, muted))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (app_id, endpoint);
        Err("fw.err_appPlatform".into())
    }
}

#[cfg(windows)]
fn write(key: &str, endpoint: &str, volume: Option<u8>, muted: Option<bool>) -> Result<(), String> {
    use windows::{
        Win32::{Media::Audio::*, System::Com::*},
        core::{HSTRING, Interface},
    };
    let (raw, _) = crate::endpoints::playback_target(endpoint)?;
    // The blocking pool may already have a different COM apartment.
    std::thread::scope(|scope| {
        scope
            .spawn(|| {
                // SAFETY: all interfaces are owned by this thread, and dropped
                // inside the closure before the matching CoUninitialize call.
                unsafe {
                    CoInitializeEx(None, COINIT_MULTITHREADED)
                        .ok()
                        .map_err(|e| e.to_string())?;
                    let result = (|| -> windows::core::Result<usize> {
                        let en: IMMDeviceEnumerator =
                            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                        let dev = en.GetDevice(&HSTRING::from(raw))?;
                        let mgr: IAudioSessionManager2 = dev.Activate(CLSCTX_ALL, None)?;
                        let sessions = mgr.GetSessionEnumerator()?;
                        let mut count = 0;
                        let mut keys = std::collections::HashMap::new();
                        for n in 0..sessions.GetCount()? {
                            let Ok(session) = sessions.GetSession(n) else {
                                continue;
                            };
                            let Ok(control) = session.cast::<IAudioSessionControl2>() else {
                                continue;
                            };
                            let Ok(pid) = control.GetProcessId() else {
                                continue;
                            };
                            if pid == 0
                                || pid == std::process::id()
                                || !session
                                    .GetState()
                                    .is_ok_and(|s| s != AudioSessionStateExpired)
                            {
                                continue;
                            }
                            let observed = keys
                                .entry(pid)
                                .or_insert_with(|| identity(pid).map(|p| p.0));
                            if !matches_app(key, observed.as_deref()) {
                                continue;
                            }
                            let audio = session.cast::<ISimpleAudioVolume>()?;
                            if let Some(value) = volume {
                                audio.SetMasterVolume(f32::from(value) / 100., std::ptr::null())?;
                            }
                            if let Some(value) = muted {
                                audio.SetMute(value, std::ptr::null())?;
                            }
                            count += 1;
                        }
                        Ok(count)
                    })();
                    CoUninitialize();
                    match result {
                        Ok(0) => Err("fw.err_appGone".to_string()),
                        Ok(_) => Ok(()),
                        Err(_) => Err("fw.err_appVolume".to_string()),
                    }
                }
            })
            .join()
            .map_err(|_| "fw.err_session".to_string())?
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn writes_require_the_same_resolved_executable() {
        assert!(matches_app("exe-a", Some("exe-a")));
        assert!(!matches_app("exe-a", Some("exe-b")));
        assert!(!matches_app("pid-1", Some("pid-1")));
        assert!(!matches_app("exe-a", None));
    }
    #[test]
    fn tile_identity_groups_processes_but_distinguishes_installations() {
        let (key, label) = executable_identity(r"C:\Apps\Browser.exe");
        assert_eq!(label, "Browser.exe");
        assert_eq!(key, executable_identity(r"c:\APPS\browser.exe").0);
        assert_ne!(key, executable_identity(r"C:\Other\Browser.exe").0);
        assert!(!key.contains("Apps"));
    }
}
