//! Keep the transparent mini window free of Win32 caption painting.
//! Tao's undecorated top-level windows still carry WS_CAPTION, and Tao
//! rebuilds the native styles when it changes visibility or focusability.
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::*,
    },
};

fn frameless(index: WINDOW_LONG_PTR_INDEX, bits: u32) -> u32 {
    match index {
        // OVERLAPPEDWINDOW includes the caption, frame, system menu and both boxes.
        GWL_STYLE => (bits & !WS_OVERLAPPEDWINDOW.0) | WS_POPUP.0,
        GWL_EXSTYLE => {
            bits & !(WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_DLGMODALFRAME | WS_EX_STATICEDGE).0
        }
        _ => bits,
    }
}

unsafe extern "system" fn mini_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    // SAFETY: this procedure is installed only on the owned top-level mini
    // window. WM_STYLECHANGING supplies a writable STYLESTRUCT for this call.
    unsafe {
        match msg {
            WM_STYLECHANGING if lparam.0 != 0 => {
                let index = WINDOW_LONG_PTR_INDEX(wparam.0 as i32);
                let update = &mut *(lparam.0 as *mut STYLESTRUCT);
                update.styleNew = frameless(index, update.styleNew);
            }
            // Preserve Tao's focus bookkeeping but skip DefWindowProc's
            // active/inactive frame repaint behind the translucent WebView.
            WM_NCACTIVATE => return DefSubclassProc(hwnd, msg, wparam, LPARAM(-1)),
            WM_NCPAINT => return LRESULT(0),
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(mini_proc), id);
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }
}

fn install(hwnd: HWND) -> bool {
    // SAFETY: called on the window's owning thread before first show.
    // No user data is retained. The subclass removes itself on destruction.
    unsafe {
        if !SetWindowSubclass(hwnd, Some(mini_proc), 1, 0).as_bool() {
            return false;
        }
        for index in [GWL_STYLE, GWL_EXSTYLE] {
            let old = GetWindowLongW(hwnd, index) as u32;
            let new = frameless(index, old);
            if old != new {
                SetWindowLongW(hwnd, index, new as i32);
            }
        }
        SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE,
        )
        .is_ok()
    }
}

// Wait for installation before Tauri's first show, so even the first
// translucent frame cannot reveal the window manager's title bar.
pub(super) async fn prepare(window: &tauri::WebviewWindow) -> Result<(), String> {
    let (done, mut ready) = tauri::async_runtime::channel(1);
    let mini = window.clone();
    window
        .run_on_main_thread(move || {
            let installed = mini.hwnd().is_ok_and(|hwnd| install(HWND(hwnd.0)));
            let _ = done.try_send(installed);
        })
        .map_err(|e| e.to_string())?;
    if ready.recv().await == Some(true) {
        Ok(())
    } else {
        Err("fw.err_overlay".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::{Win32::Foundation::RECT, core::w};

    #[test]
    fn native_caption_cannot_return_after_style_focus_or_region_changes() {
        // SAFETY: this test owns a hidden popup for the duration of this call.
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_WINDOWEDGE,
                w!("STATIC"),
                w!("Fadewire Mini"),
                WS_OVERLAPPEDWINDOW | WS_CLIPSIBLINGS,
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
            assert_ne!(GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_CAPTION.0, 0);
            assert!(install(hwnd));
            for automatic in [false, true, false] {
                // Replay the style writes Tao issues, including its standard caption.
                let focus = if automatic { WS_EX_NOACTIVATE.0 } else { 0 };
                SetWindowLongW(
                    hwnd,
                    GWL_STYLE,
                    (WS_OVERLAPPEDWINDOW | WS_CLIPSIBLINGS).0 as i32,
                );
                SetWindowLongW(hwnd, GWL_EXSTYLE, (WS_EX_WINDOWEDGE.0 | focus) as i32);
                SetWindowPos(
                    hwnd,
                    None,
                    0,
                    0,
                    450,
                    382,
                    SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOZORDER,
                )
                .unwrap();
                assert!(super::super::mask_corners(hwnd, 15));
                for active in [1, 0] {
                    SendMessageW(hwnd, WM_NCACTIVATE, Some(WPARAM(active)), None);
                    SendMessageW(hwnd, WM_NCPAINT, Some(WPARAM(1)), None);
                    let style = WINDOW_STYLE(GetWindowLongW(hwnd, GWL_STYLE) as u32);
                    let extended = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
                    assert_eq!(style.0 & WS_OVERLAPPEDWINDOW.0, 0);
                    assert!(style.contains(WS_POPUP | WS_CLIPSIBLINGS));
                    assert_eq!(extended & WS_EX_WINDOWEDGE.0, 0);
                    assert_eq!(extended & WS_EX_NOACTIVATE.0, focus);
                    let mut area = RECT::default();
                    GetClientRect(hwnd, &mut area).unwrap();
                    assert_eq!((area.right, area.bottom), (450, 382));
                }
            }
            DestroyWindow(hwnd).unwrap();
        }
    }
}
