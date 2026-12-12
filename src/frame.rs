//! Keep Windows' own system menu, keyboard accelerators and window placement.
#[tauri::command]
pub fn system_menu(window: tauri::Window, at_cursor: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let handle = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        window
            .run_on_main_thread(move || show(handle, at_cursor))
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, at_cursor);
        Err("Системное меню доступно в Windows".into())
    }
}

#[cfg(windows)]
fn show(handle: isize, at_cursor: bool) {
    use windows::Win32::{
        Foundation::{HWND, LPARAM, POINT, WPARAM},
        Graphics::Gdi::ClientToScreen,
        UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::*},
    };
    let hwnd = HWND(handle as _);
    // SAFETY: this runs on the owning UI thread. The OS owns the borrowed menu.
    // Recheck the window because the command can outlive a close request.
    unsafe {
        if !IsWindow(Some(hwnd)).as_bool() {
            return;
        }
        let menu = GetSystemMenu(hwnd, false);
        if menu.is_invalid() {
            return;
        }
        let maximized = IsZoomed(hwnd).as_bool();
        for (command, enabled) in [
            (SC_RESTORE, maximized),
            (SC_MOVE, !maximized),
            (SC_SIZE, !maximized),
            (SC_MINIMIZE, true),
            (SC_MAXIMIZE, !maximized),
            (SC_CLOSE, true),
        ] {
            let flag = if enabled { MF_ENABLED } else { MF_GRAYED };
            let _ = EnableMenuItem(menu, command, MF_BYCOMMAND | flag);
        }
        let mut point = POINT::default();
        if at_cursor {
            if GetCursorPos(&mut point).is_err() {
                return;
            }
        } else {
            let dpi = GetDpiForWindow(hwnd) as i32;
            point.x = 8 * dpi / 96;
            point.y = 42 * dpi / 96;
            if !ClientToScreen(hwnd, &mut point).as_bool() {
                return;
            }
        }
        let command = TrackPopupMenu(
            menu,
            TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY,
            point.x,
            point.y,
            None,
            hwnd,
            None,
        )
        .0;
        if command != 0 {
            let _ = PostMessageW(
                Some(hwnd),
                WM_SYSCOMMAND,
                WPARAM(command as usize),
                LPARAM(0),
            );
        }
    }
}
