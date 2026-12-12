#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod bridge;
mod control;
mod direct;
#[path = "../drivers/windows/src/mod.rs"]
mod driver;
mod dsp;
mod endpoints;
mod frame;
#[cfg(windows)]
mod notifications;
mod pads;
#[cfg(windows)]
mod policy;
#[cfg(windows)]
mod process;
mod routes;
mod sessions;
mod spatial;
mod voice;

use audio::{Engine, Routes};
use dsp::Mix;
use tauri::{Emitter, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[tauri::command]
async fn devices() -> Result<audio::Devices, String> {
    tauri::async_runtime::spawn_blocking(audio::devices)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn start(
    engine: State<'_, Engine>,
    routes: Routes,
    mix: Mix,
) -> Result<crate::routes::Opened, String> {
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
    tauri::async_runtime::spawn_blocking(move || sessions::sessions(pid, volume, muted))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn route_app(pid: u32, name: String, device: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        policy::route(pid, name, device)
    }
    #[cfg(not(windows))]
    {
        let _ = (pid, name, device);
        Err("Доступно только в Windows 11".into())
    }
}
#[tauri::command]
fn sound_settings() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("ms-settings:sound")
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("Только Windows".into())
    }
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
#[tauri::command]
fn pad(engine: State<'_, Engine>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(pcm) => engine.sound(pcm),
        _ => Err("Ожидается PCM".into()),
    }
}
#[tauri::command]
fn obs_url() -> String {
    bridge::url()
}
#[tauri::command]
fn clip(engine: State<'_, Engine>, start: bool) -> Result<tauri::ipc::Response, String> {
    engine.clip(start).map(tauri::ipc::Response::new)
}
fn main() {
    #[cfg(windows)]
    if std::env::args().nth(1).as_deref() == Some("--fadewire-apo") {
        std::process::exit(if driver::provision_effect().is_ok() {
            0
        } else {
            1
        });
    }
    #[cfg(windows)]
    if let Some(action) = std::env::args().nth(1)
        && matches!(action.as_str(), "--fadewire-install" | "--fadewire-remove")
    {
        std::process::exit(
            if driver::provision(action == "--fadewire-install", std::env::args().nth(2)).is_ok() {
                0
            } else {
                1
            },
        );
    }
    tauri::Builder::default()
        .plugin(
            tauri_plugin_snap_layout::init()
                .button_id("win-maximize")
                .build(),
        )
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Engine::default())
        .manage(control::Midi::default())
        .setup(|app| {
            #[cfg(windows)]
            notifications::watch(app);
            control::tray(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            devices,
            frame::system_menu,
            driver::driver_info,
            driver::driver_delay,
            driver::driver_change,
            driver::install_effect,
            clip,
            pad,
            obs_url,
            control::midi,
            control::midi_ports,
            control::hide_window,
            start,
            stop,
            apply,
            validate,
            status,
            apps,
            system_mixer,
            sound_settings,
            route_app,
            shortcuts
        ])
        .run(tauri::generate_context!())
        .expect("Fadewire startup failed");
}
