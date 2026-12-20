//! Foreground detection and ordering of our own desktop overlay. The watcher
//! runs independently of WebView timers, which may be throttled in the tray.
use super::{Target, Watch, covers_display};
use std::sync::{Mutex, mpsc};
use std::time::Duration;
use tauri::{Emitter, Manager};
use windows::{
    Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::{
            ClientToScreen, GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO,
            MonitorFromWindow,
        },
        System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize},
        UI::{
            Shell::{
                QUNS_RUNNING_D3D_FULL_SCREEN, SHOP_FILEPATH, SHObjectProperties,
                SHQueryUserNotificationState,
            },
            WindowsAndMessaging::*,
        },
    },
    core::{HSTRING, PCWSTR},
};

// Only the native process sees the path. The Properties button cannot supply a
// filename, launch a program or change compatibility flags.
static LAST_EXE: Mutex<Option<(String, String)>> = Mutex::new(None);

fn disabled(path: &str) -> bool {
    use winreg::{
        RegKey,
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE},
    };
    [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE].iter().any(|root| {
        RegKey::predef(*root)
            .open_subkey_with_flags(
                r"Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers",
                KEY_QUERY_VALUE,
            )
            .and_then(|k| k.get_value::<String, _>(path))
            .is_ok_and(|flags| {
                flags
                    .split_whitespace()
                    .any(|s| s.eq_ignore_ascii_case("DISABLEDXMAXIMIZEDWINDOWEDMODE"))
            })
    })
}

pub(super) fn properties(owner: isize, id: &str) -> Result<(), String> {
    let file = LAST_EXE
        .lock()
        .ok()
        .and_then(|last| {
            last.as_ref()
                .filter(|(token, _)| token == id)
                .map(|(_, file)| file.clone())
        })
        .ok_or("fw.err_gameProperties")?;
    let path = HSTRING::from(file);
    // SAFETY: the dialog is opened only on explicit request, in a fresh STA.
    // The path comes from the previous foreground executable, never from JS.
    std::thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|_| "fw.err_gameProperties")?;
        let ok = SHObjectProperties(Some(HWND(owner as _)), SHOP_FILEPATH, &path, PCWSTR::null());
        CoUninitialize();
        ok.as_bool().then_some(()).ok_or("fw.err_gameProperties")
    })
    .join()
    .map_err(|_| "fw.err_gameProperties")?
    .map_err(String::from)
}

pub(super) struct Game {
    pub target: Target,
    hwnd: isize,
    pid: u32,
}

pub(super) fn foreground(previous: Option<&Game>) -> Option<Game> {
    // SAFETY: foreground HWND and monitor are borrowed. All out parameters
    // are stack locals and every fallible query is checked before use.
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_invalid()
            || hwnd == GetShellWindow()
            || hwnd == GetDesktopWindow()
            || !IsWindowVisible(hwnd).as_bool()
            || IsIconic(hwnd).as_bool()
        {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return None;
        }
        let mut rect = RECT::default();
        let mut origin = POINT::default();
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetClientRect(hwnd, &mut rect).ok()?;
        if !ClientToScreen(hwnd, &mut origin).as_bool()
            || !GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info)
                .as_bool()
        {
            return None;
        }
        let m = info.rcMonitor;
        let display = [m.left, m.top, m.right, m.bottom];
        let client = [
            origin.x,
            origin.y,
            origin.x + rect.right,
            origin.y + rect.bottom,
        ];
        // Windows sometimes reports an exclusive D3D application at a
        // lower render resolution than the physical monitor.
        let exclusive = SHQueryUserNotificationState().ok() == Some(QUNS_RUNNING_D3D_FULL_SCREEN);
        // Some borderless renderers letterbox their client or retain invisible
        // resize borders. Do not treat a maximized captioned app as a game.
        if !covers_display(client, display) {
            let mut outer = RECT::default();
            if GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_CAPTION.0 != 0
                || GetWindowRect(hwnd, &mut outer).is_err()
                || !exclusive
                    && !covers_display([outer.left, outer.top, outer.right, outer.bottom], display)
            {
                return None;
            }
        }
        let handle = hwnd.0 as isize;
        let mut target = if let Some(cached) = previous.filter(|g| g.hwnd == handle && g.pid == pid)
        {
            cached.target.clone()
        } else {
            let path = crate::sessions::image_path(pid);
            let name = path
                .as_deref()
                .and_then(|s| s.rsplit('\\').next())
                .unwrap_or_default()
                .to_owned();
            if name.eq_ignore_ascii_case("explorer.exe") {
                return None;
            }
            let id = format!("{pid}-{handle}");
            let optimization_disabled = path.as_deref().is_some_and(disabled);
            let properties = path
                .filter(|s| {
                    s.as_bytes().get(1..3) == Some(b":\\")
                        && s.to_ascii_lowercase().ends_with(".exe")
                })
                .is_some_and(|p| {
                    LAST_EXE.lock().is_ok_and(|mut last| {
                        *last = Some((id.clone(), p));
                        true
                    })
                });
            Target {
                name,
                id,
                origin: [0; 2],
                extent: [0; 2],
                exclusive: false,
                optimization_disabled,
                properties,
            }
        };
        target.origin = [m.left, m.top];
        target.extent = [m.right - m.left, m.bottom - m.top];
        // Positive hint only. Absence of the flag doesn't prove compositing.
        target.exclusive = exclusive;
        Some(Game {
            target,
            hwnd: handle,
            pid,
        })
    }
}

fn behind(panel: HWND, game: HWND) -> bool {
    // The foreground game can also be topmost. Check relative z-order rather
    // than repeatedly raising the panel over unrelated notifications.
    unsafe {
        if GetWindowLongW(panel, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 == 0 {
            return true;
        }
        if GetWindowLongW(game, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 == 0 {
            return false;
        }
        let mut current = panel;
        for _ in 0..64 {
            let Ok(prev) = GetWindow(current, GW_HWNDPREV) else {
                break;
            };
            if prev == game {
                return true;
            }
            current = prev;
        }
    }
    false
}

fn raise_panel(panel: HWND) -> windows::core::Result<()> {
    // SAFETY: only changes the z-order of the owned mini HWND, without
    // activation or resetting its position after the user dragged it.
    unsafe {
        SetWindowPos(
            panel,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        )
    }
}

pub(super) fn raise(window: &tauri::WebviewWindow, game: Option<isize>) -> Result<(), String> {
    let mini = window.clone();
    window
        .run_on_main_thread(move || {
            let Ok(raw) = mini.hwnd() else { return };
            let panel = HWND(raw.0);
            // SAFETY: reacquire the handle on the owner thread. A queued check
            // after dismissal or Alt+Tab must not reopen or promote the window.
            unsafe {
                if !IsWindowVisible(panel).as_bool() {
                    return;
                }
                if let Some(id) = game {
                    let hwnd = HWND(id as _);
                    if GetForegroundWindow() != hwnd || !behind(panel, hwnd) {
                        return;
                    }
                }
            }
            if let Err(e) = raise_panel(panel) {
                eprintln!("Fadewire Mini: {e}");
            }
        })
        .map_err(|e| e.to_string())
}

pub(super) fn watch(app: tauri::AppHandle, watch: &Watch, enabled: bool) -> Result<bool, String> {
    let mut slot = watch.cancel.lock().map_err(|_| "fw.err_overlay")?;
    if !enabled {
        slot.take();
        return Ok(true);
    }
    if slot.is_some() {
        return Ok(true);
    }
    let (cancel, rx) = mpsc::channel::<()>();
    std::thread::Builder::new()
        .name("fullscreen-overlay".into())
        .spawn(move || {
            let mut previous: Option<Game> = None;
            let mut first = true;
            loop {
                let next = foreground(previous.as_ref());
                let target = next.as_ref().map(|g| &g.target);
                if first || target != previous.as_ref().map(|g| &g.target) {
                    if app.emit_to("main", "overlay-foreground", target).is_err() {
                        break;
                    }
                    first = false;
                }
                if let Some(g) = &next
                    && let Some(w) = app.get_webview_window("mini")
                {
                    let _ = raise(&w, Some(g.hwnd));
                }
                previous = next;
                if rx.recv_timeout(Duration::from_millis(650))
                    != Err(mpsc::RecvTimeoutError::Timeout)
                {
                    break;
                }
            }
        })
        .map_err(|_| "fw.err_overlay")?;
    *slot = Some(cancel);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::w;

    #[test]
    fn recovers_order_between_topmost_windows_without_moving_or_activating_panel() {
        // SAFETY: two test-owned, hidden popups on the same thread. Neither
        // window accepts focus and the test does not touch any running game.
        unsafe {
            let popup = || {
                CreateWindowExW(
                    WS_EX_NOACTIVATE,
                    w!("STATIC"),
                    w!("Overlay test"),
                    WS_POPUP,
                    44,
                    62,
                    450,
                    382,
                    None,
                    None,
                    None,
                    None,
                )
                .unwrap()
            };
            let game = popup();
            let panel = popup();
            let mut initial = RECT::default();
            GetWindowRect(panel, &mut initial).unwrap();
            raise_panel(panel).unwrap();
            raise_panel(game).unwrap();
            assert!(behind(panel, game));
            raise_panel(panel).unwrap();
            assert!(!behind(panel, game));
            assert!(behind(game, panel));
            assert_ne!(GetForegroundWindow(), panel);
            assert!(!IsWindowVisible(panel).as_bool());
            let mut after = RECT::default();
            GetWindowRect(panel, &mut after).unwrap();
            assert_eq!(initial, after);
            DestroyWindow(panel).unwrap();
            DestroyWindow(game).unwrap();
        }
    }
}
