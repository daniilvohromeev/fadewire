use midir::{MidiInput, MidiInputConnection};
use std::sync::Mutex;
use tauri::{
    Emitter, Manager,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

#[derive(Default)]
pub struct Midi(Mutex<Option<MidiInputConnection<()>>>);
#[tauri::command]
pub async fn midi_ports() -> Result<Vec<String>, String> {
    let input = MidiInput::new("Fadewire").map_err(|e| e.to_string())?;
    Ok(input
        .ports()
        .iter()
        .filter_map(|p| input.port_name(p).ok())
        .collect())
}
#[tauri::command]
pub async fn midi(
    app: tauri::AppHandle,
    state: tauri::State<'_, Midi>,
    name: String,
) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|e| e.to_string())?;
    *slot = None;
    if name.is_empty() {
        return Ok(());
    }
    let input = MidiInput::new("Fadewire").map_err(|e| e.to_string())?;
    let port = input
        .ports()
        .into_iter()
        .find(|p| input.port_name(p).ok().as_ref() == Some(&name))
        .ok_or("MIDI-контроллер недоступен")?;
    *slot = Some(
        input
            .connect(
                &port,
                "Fadewire",
                move |_, bytes, _| {
                    if let [status, cc, value] = bytes
                        && status & 0xf0 == 0xb0
                    {
                        let _ = app.emit("midi-cc", [*cc, *value]);
                    }
                },
                (),
            )
            .map_err(|e| e.to_string())?,
    );
    Ok(())
}
#[tauri::command]
pub fn hide_window(window: tauri::Window) -> Result<(), String> {
    window.hide().map_err(|e| e.to_string())
}
#[tauri::command]
pub fn show_window(app: tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn tray(app: &mut tauri::App) -> tauri::Result<()> {
    let item = |id: &str, name: &str| MenuItem::with_id(app, id, name, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("show", "Открыть Fadewire")?,
            &item("mic", "Микрофон · вкл/выкл")?,
            &item("monitor", "Приложения в наушниках · вкл/выкл")?,
            &item("stream", "Приложения в эфире · вкл/выкл (без микрофона)")?,
            &item("exit", "Выйти")?,
        ],
    )?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("Fadewire")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|icon, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show_window(icon.app_handle().clone());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| {
        let action = match event.id.as_ref() {
            "show" => {
                show_window(app.clone());
                return;
            }
            "exit" => {
                crate::updates::exit(app.clone());
                return;
            }
            "mic" => 0,
            "monitor" => 1,
            "stream" => 2,
            _ => return,
        };
        let _ = app.emit("shortcut", action);
    })
    .build(app)?;
    Ok(())
}
