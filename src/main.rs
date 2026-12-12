#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod bridge;
mod control;
mod dsp;
mod endpoints;
mod frame;
#[cfg(windows)]
mod notifications;
mod pads;
#[cfg(windows)]
mod policy;
mod usb;

mod routes;
mod sessions;
mod spatial;
mod startup;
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
async fn apps() -> Result<Vec<sessions::Session>, String> {
    tauri::async_runtime::spawn_blocking(sessions::sessions)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn route_app(pid: u32, name: String, device: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || policy::route(pid, name, device))
            .await
            .map_err(|e| e.to_string())?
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
#[tauri::command]
async fn connect_channels(
    engine: State<'_, Engine>,
    slots: Vec<u32>,
) -> Result<audio::Devices, String> {
    let hub = engine.hub.clone();
    tauri::async_runtime::spawn_blocking(move || {
        hub.sync(&slots)?;
        let until = std::time::Instant::now() + std::time::Duration::from_secs(8);
        loop {
            let list = audio::devices()?;
            if slots.iter().all(|i| list.sockets.contains_key(i))
                || std::time::Instant::now() >= until
            {
                return Ok(list);
            }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
fn main() {
    let context = tauri::generate_context!();
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let (context, builder, launch) = {
        let mut context = context;
        let launch = startup::launch();
        if launch != startup::Mode::Off {
            for window in &mut context.config_mut().app.windows {
                if window.label == "main" {
                    window.visible = false;
                }
            }
        }
        let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            if !matches!(
                argv.get(1).map(String::as_str),
                Some("--autostart" | "--autostart-audio")
            ) {
                control::show_window(app.clone());
            }
        }));
        (context, builder, launch)
    };
    #[cfg(not(windows))]
    let launch = startup::Mode::Off;
    builder
        .manage(launch)
        .on_window_event(|window, event| {
            if window.label() == "main"
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
                && window.hide().is_ok()
            {
                api.prevent_close();
            }
        })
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
            connect_channels,
            clip,
            pad,
            obs_url,
            control::midi,
            control::midi_ports,
            control::hide_window,
            control::show_window,
            startup::startup_mode,
            startup::launch_mode,
            start,
            stop,
            apply,
            validate,
            status,
            apps,
            sound_settings,
            route_app,
            shortcuts
        ])
        .run(context)
        .expect("Fadewire startup failed");
}
