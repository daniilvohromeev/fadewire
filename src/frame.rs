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
        Err("fw.err_systemMenu".into())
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

// Tao sets ICON_SMALL for Window::set_icon. Windows also uses ICON_BIG for
// the running taskbar button and Alt+Tab. Keep a separate owned copy.
#[cfg(windows)]
fn sync_large_icon(handle: isize) {
    use std::cell::RefCell;
    use windows::Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        UI::WindowsAndMessaging::*,
    };
    use windows_core::Owned;

    thread_local! {
        static LARGE: RefCell<Option<Owned<HICON>>> = const { RefCell::new(None) };
    }
    let hwnd = HWND(handle as _);
    // SAFETY: this runs on the sole main window's UI thread after set_icon.
    // The small icon belongs to Tao. Only destroy our copy after replacing it.
    unsafe {
        if !IsWindow(Some(hwnd)).as_bool() {
            return;
        }
        let small = SendMessageW(hwnd, WM_GETICON, Some(WPARAM(ICON_SMALL as usize)), None);
        if small.0 == 0 {
            return;
        }
        if let Ok(copy) = CopyIcon(HICON(small.0 as _)) {
            SendMessageW(
                hwnd,
                WM_SETICON,
                Some(WPARAM(ICON_BIG as usize)),
                Some(LPARAM(copy.0 as isize)),
            );
            LARGE.replace(Some(Owned::new(copy)));
        }
    }
}

#[tauri::command]
pub fn ribbon_icon(window: tauri::Window, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    use tauri::Manager;
    let tauri::ipc::InvokeBody::Raw(rgba) = request.body() else {
        return Err("fw.err_range".into());
    };
    if window.label() != "main" || rgba.len() != 64 * 64 * 4 {
        return Err("fw.err_range".into());
    }
    let icon = tauri::image::Image::new(rgba, 64, 64);
    window.set_icon(icon.clone()).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        let handle = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        window
            .run_on_main_thread(move || sync_large_icon(handle))
            .map_err(|e| e.to_string())?;
    }
    if let Some(tray) = window.app_handle().tray_by_id("mixer") {
        tray.set_icon(Some(icon)).map_err(|e| e.to_string())?;
    }
    Ok(())
}
