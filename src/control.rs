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
        .ok_or("fw.err_midiMissing")?;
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
    window.hide().map_err(|e| e.to_string())?;
    let _ = window.emit("tray-hidden", true);
    Ok(())
}
#[tauri::command]
pub fn show_window(app: tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.emit("tray-hidden", false);
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn tray_menu(app: &tauri::AppHandle, english: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, ru: &str, en: &str| {
        MenuItem::with_id(app, id, if english { en } else { ru }, true, None::<&str>)
    };
    Menu::with_items(
        app,
        &[
            &item("show", "Открыть Fadewire", "Open Fadewire")?,
            &item(
                "mic",
                "Включить или выключить микрофон",
                "Toggle microphone",
            )?,
            &item(
                "monitor",
                "Включить или выключить звук приложений в наушниках",
                "Toggle headphone apps",
            )?,
            &item(
                "stream",
                "Включить или выключить звук приложений в эфире",
                "Toggle stream apps (excluding microphone)",
            )?,
            &item("exit", "Выйти", "Exit")?,
        ],
    )
}

#[tauri::command]
pub fn tray_language(app: tauri::AppHandle, english: bool) -> Result<(), String> {
    let menu = tray_menu(&app, english).map_err(|e| e.to_string())?;
    if let Some(tray) = app.tray_by_id("mixer") {
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn interface_zoom(window: tauri::WebviewWindow, percent: u16) -> Result<(), String> {
    if !matches!(percent, 90 | 100 | 110 | 125 | 150) {
        return Err("fw.err_range".into());
    }
    let zoom = percent as f64 / 100.;
    window
        .set_min_size(Some(tauri::LogicalSize::new(
            (480. * zoom).ceil(),
            (400. * zoom).ceil(),
        )))
        .map_err(|e| e.to_string())?;
    window.set_zoom(zoom).map_err(|e| e.to_string())
}

pub fn tray(app: &mut tauri::App) -> tauri::Result<()> {
    let menu = tray_menu(app.handle(), false)?;
    let mut tray = TrayIconBuilder::with_id("mixer")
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
