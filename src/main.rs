#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod dsp;
#[cfg(windows)]
mod process;
mod sessions;
mod voice;

use audio::{Engine, Routes};
use dsp::Mix;
use tauri::{Emitter, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[tauri::command]
async fn devices() -> Result<audio::Devices, String> {
    audio::devices()
}
#[tauri::command]
async fn start(engine: State<'_, Engine>, routes: Routes, mix: Mix) -> Result<(), String> {
    engine.start(routes, mix)
}
#[tauri::command]
async fn stop(engine: State<'_, Engine>) -> Result<(), String> {
    engine.stop()
}
#[tauri::command]
fn validate(mix: Mix) -> Result<(), String> {
    mix.validate()
}
#[tauri::command]
fn apply(engine: State<'_, Engine>, mix: Mix) -> Result<(), String> {
    engine.apply(mix)
}
#[tauri::command]
fn status(engine: State<'_, Engine>) -> Result<audio::Status, String> {
    engine.status()
}
#[tauri::command]
async fn apps(
    pid: Option<u32>,
    volume: Option<f32>,
    muted: Option<bool>,
) -> Result<Vec<sessions::Session>, String> {
    sessions::sessions(pid, volume, muted)
}
#[tauri::command]
fn system_mixer() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("ms-settings:apps-volume")
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Системный микшер доступен в Windows".into())
    }
}
#[tauri::command]
fn shortcuts(app: tauri::AppHandle, keys: Vec<String>) -> Result<(), String> {
    let manager = app.global_shortcut();
    manager.unregister_all().map_err(|e| e.to_string())?;
    for (id, key) in keys.iter().enumerate() {
        if key.is_empty() {
            continue;
        }
        if let Err(e) = manager.on_shortcut(key.as_str(), move |app, _, event| {
            if event.state == ShortcutState::Pressed {
                let _ = app.emit("shortcut", id);
            }
        }) {
            let _ = manager.unregister_all();
            return Err(format!("Не удалось назначить {key} — {e}"));
        }
    }
    Ok(())
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Engine::default())
        .invoke_handler(tauri::generate_handler![
            devices,
            start,
            stop,
            apply,
            validate,
            status,
            apps,
            system_mixer,
            shortcuts
        ])
        .run(tauri::generate_context!())
        .expect("Fadewire startup failed");
}
