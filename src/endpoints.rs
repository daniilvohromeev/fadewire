//! Distinguish Fadewire USB audio functions from physical playback hardware.
#[cfg(any(windows, test))]
pub(crate) mod shared;
pub(crate) mod wave;
use crate::usb;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Default, Serialize, Debug)]
pub struct Devices {
    pub outputs: Vec<String>,
    pub output_kinds: BTreeMap<String, &'static str>,
    pub inputs: Vec<String>,
    pub labels: BTreeMap<String, String>,
    pub formats: BTreeMap<u32, usb::Format>,
    pub playback_checks: BTreeMap<u32, bool>,
    pub windows_formats: BTreeMap<u32, wave::DeviceFormat>,
    pub sockets: BTreeMap<u32, String>,
    pub default_output: String,
    pub default_input: String,
    pub system_default: String,
    pub programs: Vec<String>,
    #[serde(skip)]
    pub(crate) conflicts: std::collections::BTreeSet<u32>,
}

// Reserved local emulation IDs. Never use an editable label to infer a slot.
fn slot_from_path(path: &str) -> Option<u32> {
    let id = path.replace('\\', "#").to_ascii_uppercase();
    let mut parts = id.split('#');
    parts.find(|x| *x == "USB")?;
    let hw = parts.next()?;
    let product = hw.strip_prefix("VID_FFFF&PID_")?.split('&').next()?;
    if product.len() != 4 {
        return None;
    }
    let n = u16::from_str_radix(product, 16)
        .ok()?
        .checked_sub(usb::PID_BASE)? as u32;
    (1..=usb::MAX_SLOT).contains(&n).then_some(n)
}
#[derive(Default)]
struct Identity {
    format: Option<wave::DeviceFormat>,
    adapter: String,
    topology: String,
}
impl Identity {
    fn slot(&self) -> Option<u32> {
        match (
            slot_from_path(&self.adapter),
            slot_from_path(&self.topology),
        ) {
            (Some(a), Some(b)) if a != b => None,
            (a, b) => a.or(b),
        }
    }
    fn hardware_bus(&self) -> bool {
        [&self.adapter, &self.topology].iter().any(|id| {
            let upper = id.to_ascii_uppercase().replace('\\', "#");
            let mut ids = upper
                .split('#')
                .filter(|s| !s.is_empty() && *s != "?" && !s.starts_with('{'));
            matches!(
                ids.next(),
                Some(
                    "USB"
                        | "USB4"
                        | "PCI"
                        | "HDAUDIO"
                        | "INTELAUDIO"
                        | "ACPI"
                        | "HID"
                        | "BTHENUM"
                        | "BTHHFENUM"
                        | "BTHLEDEVICE"
                        | "BTHLE"
                        | "BTHA2DP"
                        | "DISPLAY"
                        | "I2S"
                        | "ACP"
                        | "1394"
                        | "SOUNDWIRE"
                )
            )
        })
    }
    fn hardware(&self, name: &str, interface: cpal::InterfaceType) -> bool {
        use cpal::InterfaceType::*;
        let path = format!("{} {}", self.adapter, self.topology)
            .to_ascii_uppercase()
            .replace('\\', "#");
        if path.contains("ROOT#")
            || path.contains("VID_FFFF&PID_D0")
            || path.contains("VID_FFFF&PID_D100")
            || matches!(interface, Aggregate | Network)
        {
            return false;
        }
        if self.hardware_bus() {
            return true;
        }
        if cfg!(windows) || cfg!(test) {
            // A missing hardware path must not make an arbitrary software endpoint
            // selectable. Allow only specific hardware interfaces in that case.
            return matches!(
                interface,
                Usb | Bluetooth
                    | Pci
                    | BuiltIn
                    | Thunderbolt
                    | FireWire
                    | Hdmi
                    | DisplayPort
                    | Spdif
            ) && !path.contains("SWD#")
                && !path.contains("SW#")
                && !name.to_lowercase().contains("virtual");
        }
        !matches!(interface, Virtual)
    }
}
impl Devices {
    fn insert(
        &mut self,
        capture: bool,
        key: String,
        name: &str,
        identity: &Identity,
        interface: cpal::InterfaceType,
    ) {
        let key = if capture { format!("In · {key}") } else { key };
        self.labels.insert(key.clone(), name.into());
        if let Some(id) = identity.slot() {
            if self.conflicts.contains(&id) {
                return;
            }
            if capture != usb::capture(id)
                || self
                    .sockets
                    .get(&id)
                    .is_some_and(|existing| *existing != key)
            {
                self.sockets.remove(&id);
                self.windows_formats.remove(&id);
                self.conflicts.insert(id);
                return;
            }
            if let Some(format) = identity.format {
                self.windows_formats.insert(id, format);
            }
            self.sockets.insert(id, key);
        } else if identity.hardware(name, interface) {
            if capture {
                self.inputs.push(key);
            } else {
                self.outputs.push(key);
            }
        }
    }
}
pub fn enumerate() -> Result<Devices, String> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    let mut result = Devices::default();
    #[cfg(windows)]
    let paths = windows_paths(None).map_err(|e| format!("fw.err_enumeration|{e}"))?;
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
            let missing = Identity::default();
            #[cfg(windows)]
            let identity = paths.get(&id.1).unwrap_or(&missing);
            #[cfg(not(windows))]
            let identity = &missing;
            let previous = result.outputs.len();
            result.insert(
                capture,
                id.to_string(),
                name,
                identity,
                desc.interface_type(),
            );
            if let Some(output) = result.outputs.get(previous) {
                // Use the enumerated endpoint type even if Windows renamed the device.
                let kind = match desc.device_type() {
                    cpal::DeviceType::Speaker => "speaker",
                    cpal::DeviceType::Headphones | cpal::DeviceType::Headset => "headphones",
                    _ => "audio",
                };
                result.output_kinds.insert(output.clone(), kind);
            }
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
pub fn playback_target(device: &str) -> Result<(String, u32), String> {
    virtual_target(device, false)
}

// Resolve the live endpoint by its USB identity and its direction. A name
// or the UI's "In" prefix alone must never authorize a format change.
#[cfg(any(windows, test))]
fn target_slot(identity: &Identity, capture: bool) -> Option<u32> {
    identity.slot().filter(|&id| usb::capture(id) == capture)
}
#[cfg(windows)]
pub(super) fn virtual_target(device: &str, capture: bool) -> Result<(String, u32), String> {
    let device = if capture {
        device.strip_prefix("In · ").ok_or("fw.err_selectCable")?
    } else {
        device
    };
    let id = device
        .parse::<cpal::DeviceId>()
        .map_err(|e| e.to_string())?;
    if id.0 != cpal::platform::HostId::Wasapi {
        return Err("fw.err_window".into());
    }
    let paths = windows_paths(Some((id.1.clone(), capture))).map_err(|e| e.to_string())?;
    let slot = paths
        .get(&id.1)
        .and_then(|i| target_slot(i, capture))
        .ok_or("fw.err_selectCable")?;
    Ok((id.1, slot))
}
#[cfg(windows)]
fn windows_paths(
    target: Option<(String, bool)>,
) -> windows::core::Result<BTreeMap<String, Identity>> {
    use windows::{
        Win32::{
            Devices::FunctionDiscovery::PKEY_Device_InstanceId,
            Foundation::PROPERTYKEY,
            Media::Audio::*,
            System::Com::{
                StructuredStorage::{PropVariantClear, PropVariantToStringAlloc},
                *,
            },
        },
        core::HSTRING,
    };
    fn property(dev: &IMMDevice, key: &PROPERTYKEY) -> windows::core::Result<String> {
        // SAFETY: the property and returned string have distinct COM ownership.
        unsafe {
            let store = dev.OpenPropertyStore(STGM_READ)?;
            let mut value = store.GetValue(key)?;
            let raw = PropVariantToStringAlloc(&value);
            let _ = PropVariantClear(&mut value);
            take_id(raw?)
        }
    }
    // CPAL and COM initialization are per-thread. Scope the topology walk to
    // its own apartment and release the interfaces before uninitialization.
    std::thread::spawn(move || unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let result = (|| {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let devices = en.EnumAudioEndpoints(
                match &target {
                    Some((_, true)) => eCapture,
                    Some((_, false)) => eRender,
                    None => eAll,
                },
                DEVICE_STATE_ACTIVE,
            )?;
            let mut paths = BTreeMap::new();
            for index in 0..devices.GetCount()? {
                let Ok(dev) = devices.Item(index) else {
                    continue;
                };
                let Ok(id) = dev.GetId().and_then(take_id) else {
                    continue;
                };

                if target.as_ref().is_some_and(|(key, _)| key != &id) {
                    continue;
                }
                let topology = dev
                    .Activate::<IDeviceTopology>(CLSCTX_ALL, None)
                    .and_then(|t| t.GetConnector(0))
                    .and_then(|c| c.GetDeviceIdConnectedTo())
                    .and_then(take_id)
                    .unwrap_or_default();
                let adapter = if topology.is_empty() {
                    String::new()
                } else {
                    en.GetDevice(&HSTRING::from(&topology))
                        .and_then(|d| property(&d, &PKEY_Device_InstanceId))
                        .unwrap_or_default()
                };
                let mut identity = Identity {
                    topology,
                    adapter,
                    format: None,
                };
                if identity.slot().is_some() {
                    identity.format = wave::read(&dev);
                }
                paths.insert(id, identity);
            }
            Ok(paths)
        })();
        CoUninitialize();
        result
    })
    .join()
    .unwrap_or_else(|_| Err(windows::Win32::Foundation::E_FAIL.into()))
}
#[cfg(test)]
mod tests {
    use super::*;
    use cpal::InterfaceType::*;
    fn node(path: &str) -> Identity {
        Identity {
            adapter: path.into(),
            format: None,
            topology: String::new(),
        }
    }
    #[test]
    fn only_virtual_mic_and_stream_are_capture_format_targets() {
        let mic = node(r"USB\VID_FFFF&PID_D005\FWIRE0005");
        assert_eq!(target_slot(&mic, true), Some(usb::MIC));
        assert_eq!(target_slot(&mic, false), None);
        let stream = node(r"USB\VID_FFFF&PID_D006\FWIRE0006");
        assert_eq!(target_slot(&stream, true), Some(usb::STREAM));
        assert_eq!(target_slot(&stream, false), None);
        for id in [
            r"USB\VID_FFFF&PID_D001\FWIRE0001",
            r"USB\VID_0123&PID_0001",
            r"HDAUDIO\DEV_1234",
        ] {
            assert_eq!(target_slot(&node(id), true), None);
        }
    }
    #[test]
    fn hardware_and_virtual_directions_are_disjoint() {
        let mut d = Devices::default();
        d.insert(
            false,
            "game".into(),
            "Игры",
            &node(r"\\?\USB#VID_FFFF&PID_D001&MI_00#serial"),
            Usb,
        );
        d.insert(
            true,
            "mic".into(),
            "Renamed",
            &node(r"USB\VID_FFFF&PID_D005\FWIRE0005"),
            Usb,
        );
        d.insert(
            false,
            "usb".into(),
            "Fadewire Game",
            &node(r"USB\VID_0123&PID_0001"),
            Usb,
        );
        d.insert(
            true,
            "voice".into(),
            "Mic",
            &node(r"HDAUDIO\DEV_1234"),
            Unknown,
        );
        d.insert(
            false,
            "untrusted".into(),
            "Headphones",
            &node(r"ROOT\SomeDevice\0003"),
            Unknown,
        );
        // A stale device from a previous installation cannot become a monitor.
        assert!(!node(r"USB\VID_FFFF&PID_D100\FWIRE0256").hardware("Old device", Usb));
        assert_eq!(d.sockets[&1], "game");
        assert_eq!(d.sockets[&5], "In · mic");
        assert_eq!(d.inputs, ["In · voice"]);
        assert_eq!(d.outputs, ["usb"]);
    }
    #[test]
    fn reject_duplicate_or_wrong_direction() {
        let mut d = Devices::default();
        for key in ["a", "b"] {
            d.insert(
                false,
                key.into(),
                "Game",
                &node(r"USB\VID_FFFF&PID_D001"),
                Usb,
            );
        }
        d.insert(
            false,
            "wrong".into(),
            "Mic",
            &node(r"USB\VID_FFFF&PID_D005"),
            Usb,
        );
        assert!(d.sockets.is_empty());
        assert!(d.outputs.is_empty());
    }
}
