//! A desktop tool window. Automatic display never takes focus from a game.
#[cfg(windows)]
mod native_frame;

use serde::{Deserialize, Serialize};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

#[derive(Serialize)]
pub struct Target {
    name: String,
    id: String,
    origin: [i32; 2],
}

#[cfg(any(windows, test))]
fn covers_display(client: [i32; 4], monitor: [i32; 4]) -> bool {
    client.iter().zip(monitor).all(|(a, b)| a.abs_diff(b) <= 2)
}

#[tauri::command]
pub fn overlay_target() -> Option<Target> {
    #[cfg(not(windows))]
    {
        None
    }
    #[cfg(windows)]
    {
        use windows::Win32::{
            Foundation::{POINT, RECT},
            Graphics::Gdi::{
                ClientToScreen, GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO,
                MonitorFromWindow,
            },
            UI::WindowsAndMessaging::*,
        };
        // SAFETY: all handles are borrowed, the rectangles and monitor info
        // live through the synchronous calls. Never inspect another process's memory.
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
            if !covers_display(
                [
                    origin.x,
                    origin.y,
                    origin.x + rect.right,
                    origin.y + rect.bottom,
                ],
                [m.left, m.top, m.right, m.bottom],
            ) {
                return None;
            }
            let name = crate::sessions::identity(pid)
                .map(|p| p.1)
                .unwrap_or_default();
            if name.eq_ignore_ascii_case("explorer.exe") {
                return None;
            }
            Some(Target {
                name,
                id: format!("{}-{}", pid, hwnd.0 as usize),
                origin: [m.left, m.top],
            })
        }
    }
}

#[derive(Deserialize)]
pub struct Panel {
    origin: Option<[i32; 2]>,
    width: u32,
    height: u32,
    scale: u32,
    corner: u8,
    automatic: bool,
}

impl Panel {
    fn placement(&self, origin: [i32; 2], bounds: [u32; 2], dpi: f64) -> ([i32; 2], [u32; 2], f64) {
        let margin = (16. * dpi).round() as u32;
        let width = self.width.clamp(160, 1000);
        let height = self.height.clamp(100, 820);
        let zoom = (self.scale.clamp(75, 150) as f64 / 100.)
            .min(bounds[0].saturating_sub(2 * margin) as f64 / (width as f64 * dpi))
            .min(bounds[1].saturating_sub(2 * margin) as f64 / (height as f64 * dpi))
            .max(0.25);
        let size = [width, height].map(|n| (n as f64 * dpi * zoom).ceil() as u32);
        let pos = std::array::from_fn(|i| {
            origin[i]
                + if self.corner & (1 << i) == 0 {
                    margin
                } else {
                    bounds[i].saturating_sub(size[i] + margin)
                } as i32
        });
        (pos, size, zoom)
    }
}

// A WebView can be transparent while its top-level HWND still has a
// rectangular backing surface. Keep a one-pixel allowance for CSS antialiasing.
#[cfg(windows)]
fn mask_corners(hwnd: windows::Win32::Foundation::HWND, radius: u32) -> bool {
    use windows::Win32::{
        Foundation::RECT,
        Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn},
        UI::WindowsAndMessaging::GetWindowRect,
    };
    let mut bounds = RECT::default();
    // SAFETY: the caller uses its own window on the UI thread. The OS owns
    // the region only after a successful SetWindowRgn, including on replacement.
    unsafe {
        if GetWindowRect(hwnd, &mut bounds).is_err() {
            return false;
        }
        let w = bounds.right - bounds.left;
        let h = bounds.bottom - bounds.top;
        if w < 2 || h < 2 {
            return false;
        }
        let diameter = (2 * radius.clamp(2, 128) as i32 - 2).min(w).min(h);
        let mask = CreateRoundRectRgn(0, 0, w + 1, h + 1, diameter, diameter);
        if !mask.is_invalid() {
            if SetWindowRgn(hwnd, Some(mask), true) != 0 {
                return true;
            }
            let _ = DeleteObject(mask.into());
        }
        // Never keep a stale, smaller region if allocation failed on resize.
        SetWindowRgn(hwnd, None, true);
        false
    }
}

#[tauri::command]
pub fn overlay_corners(window: tauri::Window, radius: u32) -> Result<(), String> {
    if window.label() != "mini" {
        return Err("fw.err_overlay".into());
    }
    #[cfg(windows)]
    {
        let handle = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        window
            .run_on_main_thread(move || {
                use windows::Win32::Foundation::HWND;
                mask_corners(HWND(handle as _), radius);
            })
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = radius;
    Ok(())
}

// Create lazily from an async command so WebView2 can process its UI messages.
#[tauri::command]
pub async fn overlay_window(
    app: tauri::AppHandle,
    panel: Option<Panel>,
    release: bool,
) -> Result<(), String> {
    let existing = app.get_webview_window("mini");
    let Some(panel) = panel else {
        if let Some(window) = existing {
            if release {
                window.destroy()
            } else {
                window.hide()
            }
            .map_err(|e| e.to_string())?;
        }
        return Ok(());
    };
    let monitor = panel
        .origin
        .and_then(|[x, y]| {
            app.monitor_from_point(f64::from(x) + 1., f64::from(y) + 1.)
                .ok()
                .flatten()
        })
        .or_else(|| {
            app.get_webview_window("main")
                .and_then(|w| w.current_monitor().ok().flatten())
        })
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or("fw.err_overlay")?;
    let (pos, size, zoom) = panel.placement(
        [monitor.position().x, monitor.position().y],
        [monitor.size().width, monitor.size().height],
        monitor.scale_factor(),
    );
    let window = match existing {
        Some(w) => {
            w.set_focusable(!panel.automatic)
                .map_err(|e| e.to_string())?;
            w
        }
        None => {
            let mini = WebviewWindowBuilder::new(&app, "mini", WebviewUrl::App("mini.html".into()))
                .title("Fadewire Mini")
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focused(false)
                .focusable(!panel.automatic)
                .visible(false)
                .resizable(false)
                .minimizable(false)
                .maximizable(false)
                .shadow(false)
                .transparent(true)
                .disable_drag_drop_handler()
                .build()
                .map_err(|e| e.to_string())?;
            #[cfg(windows)]
            if let Err(e) = native_frame::prepare(&mini).await {
                let _ = mini.destroy();
                return Err(e);
            }
            mini
        }
    };
    window
        .set_position(PhysicalPosition::new(pos[0], pos[1]))
        .map_err(|e| e.to_string())?;
    window
        .set_size(PhysicalSize::new(size[0], size[1]))
        .map_err(|e| e.to_string())?;
    window.set_zoom(zoom).map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[cfg(windows)]
    fn native_overlay_excludes_all_four_corners_after_resize() {
        use windows::{
            Win32::{Graphics::Gdi::*, UI::WindowsAndMessaging::*},
            core::w,
        };
        // SAFETY: a hidden test-only popup on this thread, without a WebView
        // or an audio device. The region returned by GetWindowRgn is a copy.
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_NOACTIVATE,
                w!("STATIC"),
                w!("Overlay test"),
                WS_POPUP,
                0,
                0,
                450,
                382,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let copy = windows_core::Owned::new(CreateRectRgn(0, 0, 0, 0));
            for (width, height, radius) in [
                (450, 382, 15),
                (210, 204, 10),
                (876, 136, 15),
                (844, 716, 28),
            ] {
                SetWindowPos(
                    hwnd,
                    None,
                    0,
                    0,
                    width,
                    height,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                )
                .unwrap();
                assert!(mask_corners(hwnd, radius));
                assert_eq!(GetWindowRgn(hwnd, *copy), COMPLEXREGION);
                for (x, y) in [
                    (0, 0),
                    (width - 1, 0),
                    (0, height - 1),
                    (width - 1, height - 1),
                ] {
                    assert!(!PtInRegion(*copy, x, y).as_bool());
                }
                for (x, y) in [
                    (width / 2, 0),
                    (0, height / 2),
                    (width - 1, height / 2),
                    (width / 2, height - 1),
                    (width / 2, height / 2),
                ] {
                    assert!(PtInRegion(*copy, x, y).as_bool());
                }
            }
            DestroyWindow(hwnd).unwrap();
        }
    }

    #[test]
    fn fullscreen_uses_client_area_on_the_foreground_monitor() {
        assert!(covers_display([-1920, 0, 0, 1080], [-1920, 0, 0, 1080]));
        assert!(!covers_display([0, 31, 1920, 1040], [0, 0, 1920, 1080]));
        assert!(!covers_display([10, 10, 1010, 570], [0, 0, 1920, 1080]));
    }
    #[test]
    fn fits_each_corner_on_scaled_secondary_display() {
        for corner in 0..4 {
            let p = Panel {
                origin: None,
                width: 820,
                height: 410,
                scale: 125,
                corner,
                automatic: false,
            };
            let ([x, y], [w, h], z) = p.placement([-1280, 0], [1280, 720], 1.5);
            assert!(x >= -1280 && y >= 0 && x + w as i32 <= 0 && y + h as i32 <= 720 && z <= 1.25);
            let ([x, y], [w, h], _) = p.placement([-2560, 0], [2560, 1440], 1.5);
            assert_eq!(
                x,
                if corner & 1 == 0 {
                    -2536
                } else {
                    -(w as i32) - 24
                }
            );
            assert_eq!(y, if corner & 2 == 0 { 24 } else { 1416 - h as i32 });
        }
    }
}
