//! Keep hardware choices separate from the two ends of each WaveRT transport.
use crate::driver;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Default, Serialize, Clone, Debug)]
pub struct Pair {
    pub render: String,
    pub capture: String,
}
#[derive(Default, Serialize, Debug)]
pub struct Devices {
    pub outputs: Vec<String>,
    pub inputs: Vec<String>,
    pub labels: BTreeMap<String, String>,
    pub sockets: BTreeMap<u32, Pair>,
    pub default_output: String,
    pub default_input: String,
    pub system_default: String,
    pub programs: Vec<String>,
}

fn slot_from_path(path: &str) -> Option<u32> {
    let id = path.to_ascii_uppercase().replace('\\', "#");
    let digits = id.split_once("ROOT#FADEWIREBUS#")?.1.split('#').next()?;
    let n = digits.parse().ok()?;
    (1..=driver::MAX_SLOT).contains(&n).then_some(n)
}
fn slot_from_label(label: &str) -> Option<u32> {
    let label = label.to_lowercase();
    let part = label.rsplit_once("fadewire ")?.1.split(')').next()?.trim();
    if let Some(n) = part
        .strip_prefix("mix ")
        .and_then(|s| s.parse::<u32>().ok())
    {
        return (7..=driver::MAX_SLOT).contains(&n).then_some(n);
    }
    (1..=6).find(|n| driver::slot_name(*n).to_lowercase() == part)
}
fn virtual_source(name: &str, path: &str) -> bool {
    let key = format!("{name} {path}").to_lowercase();
    [
        "fadewire",
        "virtual",
        "виртуаль",
        "vb-audio",
        "voicemeeter",
        "cable input",
        "cable output",
        "sonar",
        "blackhole",
        "loopback",
        "stereo mix",
        "стерео микшер",
        "root#media#",
        "root#vbaudio",
        "steam streaming",
        "ndi audio",
        "obs-audio",
        "soundflower",
        "ocean-audio",
    ]
    .iter()
    .any(|k| key.contains(k))
}
impl Devices {
    fn insert(&mut self, capture: bool, key: String, name: &str, path: &str, software: bool) {
        let key = if capture { format!("In · {key}") } else { key };
        self.labels.insert(key.clone(), name.into());
        if let Some(id) = slot_from_path(path).or_else(|| slot_from_label(name)) {
            let slot = self.sockets.entry(id).or_default();
            if capture {
                slot.capture = key
            } else {
                slot.render = key
            }
        } else if !software && !virtual_source(name, path) {
            if capture {
                self.inputs.push(key)
            } else {
                self.outputs.push(key)
            }
        }
    }
}
pub fn enumerate() -> Result<Devices, String> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    let mut result = Devices::default();
    #[cfg(windows)]
    let paths = windows_paths().unwrap_or_default();
    for capture in [true, false] {
        let list = if capture {
            host.input_devices()
        } else {
            host.output_devices()
        }
        .map_err(|e| e.to_string())?;
        for d in list {
            let (Ok(id), Ok(desc)) = (d.id(), d.description()) else {
                continue;
            };
            let name = desc
                .extended()
                .first()
                .map(String::as_str)
                .unwrap_or(desc.name());
            #[cfg(windows)]
            let path = paths.get(&id.1).map(String::as_str).unwrap_or_default();
            #[cfg(not(windows))]
            let path = "";
            let software = matches!(
                desc.interface_type(),
                cpal::InterfaceType::Virtual | cpal::InterfaceType::Aggregate
            );
            result.insert(capture, id.to_string(), name, path, software);
        }
    }
    result.system_default = host
        .default_output_device()
        .and_then(|d| d.id().ok())
        .map(|x| x.to_string())
        .unwrap_or_default();
    if result.outputs.contains(&result.system_default) {
        result.default_output = result.system_default.clone();
    }
    let mic = host
        .default_input_device()
        .and_then(|d| d.id().ok())
        .map(|id| format!("In · {id}"))
        .unwrap_or_default();
    if result.inputs.contains(&mic) {
        result.default_input = mic;
    }
    Ok(result)
}
#[cfg(windows)]
pub fn take_id(ptr: windows::core::PWSTR) -> windows::core::Result<String> {
    // SAFETY: IMMDevice::GetId and IConnector::GetDeviceIdConnectedTo return
    // owned, null-terminated COM strings, including on conversion failure.
    unsafe {
        let result = ptr.to_string();
        windows::Win32::System::Com::CoTaskMemFree(Some(ptr.0.cast()));
        Ok(result?)
    }
}

#[cfg(windows)]
fn windows_paths() -> windows::core::Result<BTreeMap<String, String>> {
    use windows::Win32::{Media::Audio::*, System::Com::*};
    // CPAL and COM initialization are per-thread. Scope the topology walk to
    // its own apartment and release the interfaces before uninitialization.
    std::thread::spawn(|| unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let result = (|| {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let devices = en.EnumAudioEndpoints(eAll, DEVICE_STATE_ACTIVE)?;
            let mut paths = BTreeMap::new();
            for index in 0..devices.GetCount()? {
                let Ok(dev) = devices.Item(index) else {
                    continue;
                };
                let Ok(id) = dev.GetId().and_then(take_id) else {
                    continue;
                };
                let Ok(topo) = dev.Activate::<IDeviceTopology>(CLSCTX_ALL, None) else {
                    continue;
                };
                if let Ok(path) = topo
                    .GetConnector(0)
                    .and_then(|c| c.GetDeviceIdConnectedTo())
                    .and_then(take_id)
                {
                    paths.insert(id, path);
                }
            }
            Ok(paths)
        })();
        CoUninitialize();
        result
    })
    .join()
    .unwrap_or_else(|_| Ok(BTreeMap::new()))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separates_virtual_pairs_from_hardware() {
        let mut d = Devices::default();
        d.insert(
            false,
            "V".into(),
            "Игры",
            r"\\?\ROOT#FADEWIREBUS#0017#{audio}",
            false,
        );
        d.insert(
            true,
            "I".into(),
            "Custom name",
            r"ROOT\FADEWIREBUS\0017",
            true,
        );
        d.insert(
            false,
            "mic".into(),
            "Fadewire Send (Fadewire Mic)",
            "",
            false,
        );
        d.insert(true, "C".into(), "Cable Output (VB-Audio)", "", false);
        d.insert(false, "X".into(), "Sonar Game", "", false);
        d.insert(false, "Y".into(), "USB Headset", "", false);
        d.insert(true, "Z".into(), "Real microphone", "", false);
        assert_eq!(d.outputs, ["Y"]);
        assert_eq!(d.inputs, ["In · Z"]);
        assert_eq!(d.sockets[&17].capture, "In · I");
        assert_eq!(d.sockets[&17].render, "V");
        assert_eq!(d.sockets[&5].render, "mic");
    }
}
