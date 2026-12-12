//! Per-user login preference. Only a fixed executable and known flags can be registered.
use serde::{Deserialize, Serialize};
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Off,
    Tray,
    Audio,
}

#[cfg(any(windows, test))]
fn command(exe: &str, mode: Mode) -> Result<Option<String>, String> {
    let flag = match mode {
        Mode::Off => return Ok(None),
        Mode::Tray => "--autostart",
        Mode::Audio => "--autostart-audio",
    };
    let value = format!(r#""{exe}" {flag}"#);
    if exe.is_empty() || exe.contains(['"', '\0']) || value.encode_utf16().count() > 260 {
        return Err("Путь к Fadewire не подходит для автозапуска Windows".into());
    }
    Ok(Some(value))
}

#[cfg(windows)]
fn preference(mode: Option<Mode>) -> Result<Mode, String> {
    use std::io::ErrorKind;
    use winreg::{
        RegKey,
        enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE},
    };
    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "Fadewire";
    let error = |e: std::io::Error| format!("Автозапуск Windows — {e}");
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let exe = std::env::current_exe().map_err(error)?;
    let exe = exe.to_str().ok_or("Не удалось прочитать путь к Fadewire")?;
    if let Some(next) = mode {
        if let Some(value) = command(exe, next)? {
            let (key, _) = root
                .create_subkey_with_flags(RUN, KEY_SET_VALUE)
                .map_err(error)?;
            key.set_value(NAME, &value).map_err(error)?;
        } else {
            match root
                .open_subkey_with_flags(RUN, KEY_SET_VALUE)
                .and_then(|key| key.delete_value(NAME))
            {
                Ok(()) => (),
                Err(e) if e.kind() == ErrorKind::NotFound => (),
                Err(e) => return Err(error(e)),
            }
        }
    }
    let saved: String = match root
        .open_subkey_with_flags(RUN, KEY_QUERY_VALUE)
        .and_then(|key| key.get_value(NAME))
    {
        Ok(value) => value,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Mode::Off),
        Err(e) => return Err(error(e)),
    };
    for choice in [Mode::Tray, Mode::Audio] {
        if command(exe, choice)?.as_deref() == Some(saved.as_str()) {
            return Ok(choice);
        }
    }
    Ok(Mode::Off)
}

#[tauri::command]
pub fn startup_mode(mode: Option<Mode>) -> Result<Mode, String> {
    #[cfg(windows)]
    {
        preference(mode)
    }
    #[cfg(not(windows))]
    {
        let _ = mode;
        Err("Автозапуск доступен только в Windows".into())
    }
}

#[cfg(windows)]
pub fn launch() -> Mode {
    let requested = match std::env::args_os()
        .nth(1)
        .as_deref()
        .and_then(|x| x.to_str())
    {
        Some("--autostart") => Mode::Tray,
        Some("--autostart-audio") => Mode::Audio,
        _ => return Mode::Off,
    };
    if preference(None).ok() == Some(requested) {
        requested
    } else {
        Mode::Off
    }
}

#[tauri::command]
pub fn launch_mode(mode: tauri::State<'_, Mode>) -> Mode {
    *mode
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_register_the_selected_login_behavior() {
        let path = r"C:\Users\Имя пользователя\Fadewire.exe";
        assert_eq!(command(path, Mode::Off).unwrap(), None);
        assert_eq!(
            command(path, Mode::Tray).unwrap(),
            Some(format!("\"{path}\" --autostart"))
        );
        assert_eq!(
            command(path, Mode::Audio).unwrap(),
            Some(format!("\"{path}\" --autostart-audio"))
        );
        assert!(command("bad\"name", Mode::Tray).is_err());
        assert!(command(&"Д".repeat(260), Mode::Audio).is_err());
        assert!(serde_json::from_str::<Mode>("\"other\"").is_err());
    }
}
