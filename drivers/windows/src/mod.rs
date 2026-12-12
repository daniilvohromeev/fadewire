//! Built directly into the desktop executable. No daemon or separate manager.
#[cfg(any(test, windows))]
#[cfg_attr(not(windows), allow(dead_code))]
mod protocol;
#[cfg(windows)]
mod win;

#[cfg(windows)]
const LABELS: [&str; 8] = [
    "Game", "Chat", "Media", "Aux", "Mic", "Stream", "Extra A", "Extra B",
];
const SYS: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewirebus.sys"));
const INF: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewirebus.inf"));
const CAT: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewirebus.cat"));

fn verified() -> bool {
    cfg!(windows) && !CAT.is_empty() && !INF.is_empty() && SYS.starts_with(b"MZ")
}

#[derive(serde::Serialize)]
pub struct DriverInfo {
    embedded: bool,
    verified: bool,
    devices: Vec<(u32, String)>,
    diagnostics: String,
}
#[tauri::command]
pub async fn driver_info() -> Result<DriverInfo, String> {
    let mut status = DriverInfo {
        embedded: std::hint::black_box(SYS).starts_with(b"MZ"),
        verified: verified(),
        devices: vec![],
        diagnostics: String::new(),
    };
    #[cfg(windows)]
    {
        status.diagnostics = win::diagnose().unwrap_or_else(|e| e);
        for d in win::devices()? {
            match d.status {
                Ok(s) => status.devices.push((s.cable_id, s.line())),
                Err(e) => status
                    .diagnostics
                    .push_str(&format!("\n{} — {}", d.path, e)),
            }
        }
    }
    #[cfg(not(windows))]
    {
        status.diagnostics = "Управление устройствами доступно в Windows".into();
    }
    Ok(status)
}

#[tauri::command]
pub async fn driver_change(install: bool) -> Result<String, String> {
    if install && !verified() {
        return Err("Пакет без проверенной подписи Microsoft".into());
    }
    #[cfg(windows)]
    {
        win::elevated(install)
    }
    #[cfg(not(windows))]
    {
        Err("Только Windows".into())
    }
}
#[tauri::command]
pub fn driver_delay(id: u32, frames: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        win::delay(id, frames)
    }
    #[cfg(not(windows))]
    {
        let _ = (id, frames);
        Err("Только Windows".into())
    }
}
#[cfg(windows)]
pub fn provision(install: bool) -> Result<(), String> {
    if install {
        if !verified() {
            return Err("Driver signing required".into());
        }
        // No path or command is supplied by the WebView. Windows SetupAPI
        // checks the catalog again when staging the embedded package.
        let nonce = getrandom::u64().map_err(|e| e.to_string())?;
        let root = std::env::temp_dir().join(format!("Fadewire-{nonce:016x}"));
        std::fs::create_dir(&root).map_err(|e| e.to_string())?;
        let files = [
            ("fadewirebus.inf", INF),
            ("fadewirebus.sys", SYS),
            ("fadewirebus.cat", CAT),
        ];
        let stage = (|| {
            for (file, bytes) in files {
                std::fs::write(root.join(file), bytes).map_err(|e| e.to_string())?;
            }
            win::stage(root.join("fadewirebus.inf").to_str().ok_or("Driver path")?)
        })();
        for (file, _) in files {
            let _ = std::fs::remove_file(root.join(file));
        }
        let _ = std::fs::remove_dir(root);
        stage?;
    }
    let present = win::devices()?
        .into_iter()
        .map(|d| d.status.map(|s| s.cable_id))
        .collect::<Result<Vec<_>, _>>()?;
    let mut created = Vec::new();
    for id in 1..=6 {
        if install && !present.contains(&id) {
            if let Err(e) = win::add(id) {
                for new in created.iter().rev() {
                    let _ = win::remove(*new);
                }
                return Err(e);
            }
            created.push(id);
        } else if !install && present.contains(&id) {
            win::remove(id)?;
        }
    }
    Ok(())
}
