#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod bridge;
mod control;
mod dsp;
mod endpoints;
mod frame;
#[cfg(windows)]
mod notifications;
mod overlay;
mod pad_links;
mod pads;
#[cfg(windows)]
mod policy;
mod updates;
mod usb;

mod routes;
mod routing;
mod sessions;
mod spatial;
mod startup;
mod voice;

use audio::{Engine, Routes};
use dsp::Mix;
use tauri::{Emitter, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[tauri::command]
async fn devices(engine: State<'_, Engine>) -> Result<audio::Devices, String> {
    let hub = engine.hub.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut list = audio::devices()?;
        list.formats = hub.formats()?;
        Ok(list)
    })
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
fn apply(engine: State<'_, Engine>, mix: Mix, processing: audio::Processing) -> Result<(), String> {
    engine.apply(mix, processing)
}
#[tauri::command]
fn levels(engine: State<'_, Engine>, changes: Vec<(usize, usize, u32, f32)>) -> Result<(), String> {
    engine.levels(&changes)
}
#[tauri::command]
fn listen_stream(engine: State<'_, Engine>, enabled: bool) -> Result<(), String> {
    engine.listen_stream(enabled)
}
#[tauri::command]
fn diagnostics(engine: State<'_, Engine>) -> Result<audio::health::Diagnostics, String> {
    engine.diagnostics()
}
#[tauri::command]
async fn status(
    engine: State<'_, Engine>,
    meters: bool,
    spectrum_slot: Option<u32>,
) -> Result<audio::Status, String> {
    engine.status(meters, spectrum_slot)
}
#[tauri::command]
async fn apps() -> Result<Vec<sessions::Session>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let rows = sessions::sessions()?;
        #[cfg(windows)]
        let rows = {
            let mut rows = rows;
            policy::mark_preferred(&mut rows);
            rows
        };
        Ok(rows)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn route_app(
    engine: State<'_, Engine>,
    app_id: String,
    name: String,
    device: String,
    legacy: Option<Vec<String>>,
    remembered: Option<Vec<String>>,
) -> Result<routing::Receipt, String> {
    #[cfg(windows)]
    {
        let hub = engine.hub.clone();
        tauri::async_runtime::spawn_blocking(move || {
            policy::route(app_id, name, device, hub, legacy, remembered)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (app_id, name, device, engine, legacy, remembered);
        Err("fw.err_windows11".into())
    }
}
#[tauri::command]
async fn undo_route(ticket: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || policy::undo(ticket))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = ticket;
        Err("fw.err_windows11".into())
    }
}
#[tauri::command]
fn volume_settings() -> Result<(), String> {
    open_audio_settings("ms-settings:apps-volume")
}
#[tauri::command]
fn sound_settings() -> Result<(), String> {
    open_audio_settings("ms-settings:sound")
}
fn open_audio_settings(uri: &str) -> Result<(), String> {
    #[cfg(not(windows))]
    let _ = uri;
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg(uri)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("fw.err_platform".into())
    }
}
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri_plugin_global_shortcut::Shortcut;

#[derive(Default)]
struct Bindings(Arc<Mutex<HashMap<Shortcut, usize>>>);

fn parse_bindings(keys: &[String]) -> Result<HashMap<Shortcut, usize>, String> {
    let mut bindings = HashMap::new();
    for (action, text) in keys.iter().enumerate() {
        if text.is_empty() {
            continue;
        }
        let key = text
            .parse::<Shortcut>()
            .map_err(|_| format!("fw.err_invalidKey|{text}"))?;
        if bindings.insert(key, action).is_some() {
            return Err(format!("fw.err_duplicate|{text}"));
        }
    }
    Ok(bindings)
}

#[tauri::command]
fn shortcuts(
    app: tauri::AppHandle,
    bindings: State<'_, Bindings>,
    keys: Vec<String>,
) -> Result<(), String> {
    let next = parse_bindings(&keys)?;
    let manager = app.global_shortcut();
    let mut current = bindings.0.lock().map_err(|e| e.to_string())?;
    // Register the new combinations first. A conflict with another Windows
    // app must leave all previously working keys intact.
    let mut added = Vec::new();
    for (&key, &action) in &next {
        if current.contains_key(&key) {
            continue;
        }
        let map = Arc::clone(&bindings.0);
        if let Err(e) = manager.on_shortcut(key, move |app, key, event| {
            if event.state == ShortcutState::Pressed {
                let action = map.try_lock().ok().and_then(|m| m.get(key).copied());
                if let Some(id) = action {
                    let _ = app.emit("shortcut", id);
                }
            }
        }) {
            for new in added {
                let _ = manager.unregister(new);
            }
            return Err(format!("fw.err_bind|{}|{e}", keys[action]));
        }
        added.push(key);
    }
    let removed: Vec<_> = current
        .keys()
        .filter(|k| !next.contains_key(*k))
        .copied()
        .collect();
    for key in removed {
        if let Err(e) = manager.unregister(key) {
            for new in added {
                let _ = manager.unregister(new);
            }
            return Err(format!("fw.err_unbind|{e}"));
        }
        current.remove(&key);
    }
    *current = next;
    Ok(())
}

#[tauri::command]
fn pad(engine: State<'_, Engine>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(pcm) => engine.sound(pcm),
        _ => Err("fw.err_pcm".into()),
    }
}
#[tauri::command]
fn pad_control(
    engine: State<'_, Engine>,
    id: u32,
    local: u8,
    remote: u8,
    paused: bool,
) -> Result<(), String> {
    engine.pad_control(id, local, remote, paused)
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
async fn retune_channel(
    app: tauri::AppHandle,
    engine: State<'_, Engine>,
    slot: u32,
    format: usb::Format,
) -> Result<usb::Retuned, String> {
    let hub = engine.hub.clone();
    tauri::async_runtime::spawn_blocking(move || {
        hub.retune(slot, format, || {
            let _ = app.emit("format-rollback", slot);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn connect_channels(
    engine: State<'_, Engine>,
    slots: Vec<u32>,
    formats: Vec<usb::Format>,
    repair: Option<Vec<u32>>,
) -> Result<audio::Devices, String> {
    let hub = engine.hub.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let check = hub.sync(&slots, &formats, repair.as_deref().unwrap_or_default())?;
        let until = std::time::Instant::now() + std::time::Duration::from_secs(8);
        loop {
            let mut list = audio::devices()?;
            list.formats = hub.formats()?;
            if slots
                .iter()
                .all(|i| list.sockets.contains_key(i) && list.formats.contains_key(i))
                || std::time::Instant::now() >= until
            {
                return hub.verify_new_playback(list, &check);
            }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
fn main() {
    let context = tauri::generate_context!();
    let inbox = pad_links::Inbox::default();
    inbox.accept(std::env::args_os().map(|arg| arg.to_string_lossy().into_owned()));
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
            use tauri::Manager;
            let autostart = matches!(
                argv.get(1).map(String::as_str),
                Some("--autostart" | "--autostart-audio")
            );
            if app.state::<pad_links::Inbox>().accept(argv.into_iter()) {
                let _ = app.emit_to("main", "pad-links", ());
            }
            if !autostart {
                control::show_window(app.clone());
            }
        }));
        (context, builder, launch)
    };
    #[cfg(not(windows))]
    let launch = startup::Mode::Off;
    builder
        .manage(launch)
        .manage(inbox)
        .on_window_event(|window, event| {
            if window.label() == "main"
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
                && window.hide().is_ok()
            {
                let _ = window.emit("tray-hidden", true);
                api.prevent_close();
            }
        })
        .plugin(
            tauri_plugin_snap_layout::init()
                .button_id("win-maximize")
                .build(),
        )
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(overlay::Watch::default())
        .manage(Engine::default())
        .manage(updates::Updater::default())
        .manage(Bindings::default())
        .manage(control::Midi::default())
        .setup(|app| {
            #[cfg(windows)]
            notifications::watch(app);
            updates::cleanup(app.handle());
            control::tray(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            devices,
            frame::system_menu,
            overlay::overlay_target,
            overlay::watch_overlay,
            overlay::overlay_properties,
            overlay::overlay_window,
            overlay::overlay_corners,
            listen_stream,
            frame::ribbon_icon,
            connect_channels,
            retune_channel,
            clip,
            pad,
            pad_control,
            pad_links::take_pad_links,
            pad_links::describe_pad_link,
            pad_links::fetch_pad_link,
            pad_links::pad_link_settings,
            obs_url,
            control::midi,
            control::midi_ports,
            control::hide_window,
            control::show_window,
            control::tray_language,
            control::interface_zoom,
            startup::startup_mode,
            startup::launch_mode,
            updates::update_policy,
            updates::check_update,
            updates::download_update,
            updates::install_update,
            start,
            stop,
            apply,
            levels,
            validate,
            status,
            diagnostics,
            apps,
            sessions::set_app_volume,
            sound_settings,
            volume_settings,
            route_app,
            undo_route,
            shortcuts
        ])
        .run(context)
        .expect("Fadewire startup failed");
}

#[cfg(test)]
mod binding_tests {
    use super::*;
    #[test]
    fn captured_keys_keep_action_indices_and_reject_duplicates() {
        let keys = [
            "",
            "Ctrl+Alt+M",
            "F8",
            "Shift+F9",
            "Ctrl+ArrowUp",
            "NumpadAdd",
        ]
        .map(String::from);
        let bindings = parse_bindings(&keys).unwrap();
        assert_eq!(
            bindings[&"Control+Alt+KeyM".parse::<Shortcut>().unwrap()],
            1
        );
        assert_eq!(bindings[&"F8".parse::<Shortcut>().unwrap()], 2);
        assert!(parse_bindings(&["Ctrl+M".into(), "Control+KeyM".into()]).is_err());
        assert!(parse_bindings(&["Ctrl+".into()]).is_err());
    }
}
