//! A separate, non-activating desktop tool window. No hooks into games.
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
        Some(w) => w,
        None => WebviewWindowBuilder::new(&app, "mini", WebviewUrl::App("mini.html".into()))
            .title("Fadewire Mini")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            .resizable(false)
            .shadow(false)
            .transparent(true)
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| e.to_string())?,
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
