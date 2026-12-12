//! Built directly into the desktop executable. No daemon or separate manager.
#[cfg(any(test, windows))]
#[cfg_attr(not(windows), allow(dead_code))]
mod protocol;
#[cfg(windows)]
mod win;

pub const MAX_SLOT: u32 = 9999;
pub const MIC: u32 = 5;
pub const STREAM: u32 = 6;
#[cfg(windows)]
pub fn slot_name(id: u32) -> String {
    match id {
        1 => "Game".into(),
        2 => "Chat".into(),
        3 => "Media".into(),
        4 => "Aux".into(),
        MIC => "Mic".into(),
        STREAM => "Stream".into(),
        n => format!("Mix {n}"),
    }
}
fn plan(slots: &[u32]) -> Result<Vec<u32>, String> {
    let mut ids = std::collections::BTreeSet::new();
    for &id in slots {
        if !(1..=MAX_SLOT).contains(&id) || !ids.insert(id) {
            return Err("Проверьте номера виртуальных устройств".into());
        }
    }
    if ids.is_empty() {
        return Err("Не выбраны виртуальные устройства".into());
    }
    Ok(ids.into_iter().collect())
}
const SYS: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewirebus.sys"));
const INF: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewirebus.inf"));
const CAT: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewirebus.cat"));

fn verified() -> bool {
    cfg!(windows) && !CAT.is_empty() && !INF.is_empty() && SYS.starts_with(b"MZ")
}

#[derive(serde::Serialize)]
pub struct DriverInfo {
    embedded: bool,
    apo_embedded: bool,
    apo_verified: bool,
    verified: bool,
    devices: Vec<(u32, String)>,
    diagnostics: String,
}
#[tauri::command]
pub async fn driver_info() -> Result<DriverInfo, String> {
    let mut status = DriverInfo {
        embedded: std::hint::black_box(SYS).starts_with(b"MZ"),
        verified: verified(),
        apo_embedded: std::hint::black_box(APO_DLL).starts_with(b"MZ"),
        apo_verified: apo_verified(),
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
pub async fn driver_change(install: bool, slots: Vec<u32>) -> Result<String, String> {
    let _slots = plan(&slots)?;
    if install && !verified() {
        return Err("Пакет без проверенной подписи Microsoft".into());
    }
    #[cfg(windows)]
    {
        win::elevated(install, &_slots)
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
pub fn provision(install: bool, raw: Option<String>) -> Result<(), String> {
    let ids = raw
        .ok_or("Missing device list")?
        .split(',')
        .map(|s| s.parse::<u32>().map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    let ids = plan(&ids)?;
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
    for id in ids {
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

const APO_DLL: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewire_mic.dll"));
const APO_CAT: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/fadewire_mic.cat"));
const CAP_CAT: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/capture.cat"));
fn apo_verified() -> bool {
    cfg!(windows) && !APO_CAT.is_empty() && !CAP_CAT.is_empty() && APO_DLL.starts_with(b"MZ")
}
#[tauri::command]
pub async fn install_effect() -> Result<String, String> {
    if !apo_verified() {
        return Err("Нет подписанного пакета для микрофона".into());
    }
    #[cfg(windows)]
    {
        win::elevated(true, &[])
    }
    #[cfg(not(windows))]
    {
        Err("Только Windows".into())
    }
}
#[cfg(windows)]
pub fn provision_effect() -> Result<(), String> {
    if !apo_verified() {
        return Err("Effect signing required".into());
    }
    let files = [
        ("fadewire_mic.dll", APO_DLL),
        ("fadewire_mic.cat", APO_CAT),
        ("capture.cat", CAP_CAT),
        (
            "fadewire_mic.inf",
            include_bytes!(concat!(env!("OUT_DIR"), "/fadewire_mic.inf")) as &[u8],
        ),
        (
            "capture.inf",
            include_bytes!(concat!(env!("OUT_DIR"), "/capture.inf")) as &[u8],
        ),
    ];
    let nonce = getrandom::u64().map_err(|e| e.to_string())?;
    let root = std::env::temp_dir().join(format!("FadewireMic-{nonce:016x}"));
    std::fs::create_dir(&root).map_err(|e| e.to_string())?;
    let result = (|| {
        for (file, bytes) in files {
            std::fs::write(root.join(file), bytes).map_err(|e| e.to_string())?;
        }
        win::bind_effect(&root.join("fadewire_mic.inf"))?;
        win::bind_effect(&root.join("capture.inf"))
    })();
    for (file, _) in files {
        let _ = std::fs::remove_file(root.join(file));
    }
    let _ = std::fs::remove_dir(root);
    result
}
#[cfg(test)]
mod tests {
    #[test]
    fn slots_are_explicit_and_stable() {
        assert_eq!(super::plan(&[5, 1]).unwrap(), vec![1, 5]);
        assert_eq!(super::plan(&[33, 777, 6, 2]).unwrap(), vec![2, 6, 33, 777]);
        assert!(super::plan(&[0]).is_err());
        assert!(super::plan(&[4, 4]).is_err());
        assert!(super::plan(&[10000]).is_err());
    }
}
