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
    // PKEY_AudioEndpoint_GUID belongs to the audio engine. The device ID is
    // opaque and must never be split to guess the APO mapping name.
    #[serde(skip)]
    pub capture_guids: BTreeMap<String, String>,
    #[serde(skip)]
    pub(crate) conflicts: std::collections::BTreeSet<u32>,
}

/// Decode only the bus instance format created by our own setup code.
/// Display names are user editable and are never evidence of a cable.
fn slot_from_path(path: &str) -> Option<u32> {
    let upper = path.to_ascii_uppercase().replace('\\', "#");
    let mut parts = upper.split('#');
    parts.find(|part| *part == "ROOT")?;
    if parts.next() != Some("FADEWIREBUS") {
        return None;
    }
    let digits = parts.next()?;
    if digits.len() != 4 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n = digits.parse().ok()?;
    (1..=driver::MAX_SLOT).contains(&n).then_some(n)
}

#[derive(Default)]
struct Identity {
    adapter: String,
    topology: String,
    guid: String,
}
impl Identity {
    fn slot(&self) -> Option<u32> {
        let via_path = slot_from_path(&self.topology);
        let via_node = slot_from_path(&self.adapter);
        if let (Some(a), Some(b)) = (via_path, via_node)
            && a != b
        {
            return None;
        }
        if self.hardware_bus() {
            return None;
        }
        via_node.or(via_path)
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
            || path.contains("FADEWIREBUS")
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
            let pair = self.sockets.entry(id).or_default();
            let side = if capture {
                &mut pair.capture
            } else {
                &mut pair.render
            };
            if !side.is_empty() && *side != key {
                // Never route microphone audio to an arbitrary duplicate endpoint.
                self.sockets.remove(&id);
                self.conflicts.insert(id);
                return;
            }
            *side = key;
        } else if identity.hardware(name, interface) {
            if capture {
                if !identity.guid.is_empty() {
                    self.capture_guids
                        .insert(key.clone(), identity.guid.clone());
                }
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
    let paths =
        windows_paths().map_err(|e| format!("Ошибка определения аудиоустройств Windows — {e}"))?;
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
            result.insert(
                capture,
                id.to_string(),
                name,
                identity,
                desc.interface_type(),
            );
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
fn windows_paths() -> windows::core::Result<BTreeMap<String, Identity>> {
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
                let guid = property(&dev, &PKEY_AudioEndpoint_GUID).unwrap_or_default();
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
                paths.insert(
                    id,
                    Identity {
                        topology,
                        adapter,
                        guid,
                    },
                );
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
    fn node(id: &str) -> Identity {
        Identity {
            adapter: id.into(),
            ..Default::default()
        }
    }
    #[test]
    fn separates_virtual_pairs_from_hardware() {
        let mut d = Devices::default();
        d.insert(
            false,
            "V".into(),
            "Игры",
            &node(r"\\?\ROOT#FADEWIREBUS#0017#{audio}"),
            Unknown,
        );
        d.insert(
            true,
            "I".into(),
            "Custom name",
            &node(r"ROOT\FADEWIREBUS\0017"),
            Virtual,
        );
        d.insert(
            false,
            "mic".into(),
            "Renamed",
            &node(r"Root\FadewireBus\0005"),
            Unknown,
        );
        d.insert(
            false,
            "X".into(),
            "Speakers",
            &node(r"ROOT\Fixture\0000"),
            Unknown,
        );
        d.insert(
            false,
            "Y".into(),
            "USB Headset",
            &node(r"USB\VID_FFFF&PID_CAFE"),
            Virtual,
        );
        d.insert(
            true,
            "Z".into(),
            "Microphone",
            &node(r"HDAUDIO\DEV_1234"),
            Unknown,
        );
        assert_eq!(d.outputs, ["Y"]);
        assert_eq!(d.inputs, ["In · Z"]);
        assert_eq!(d.sockets[&17].capture, "In · I");
        assert_eq!(d.sockets[&17].render, "V");
        assert_eq!(d.sockets[&5].render, "mic");
    }
    #[test]
    fn renamed_hardware_and_duplicate_cables_are_not_mic_sinks() {
        let mut d = Devices::default();
        d.insert(
            false,
            "speakers".into(),
            "Fadewire Mic",
            &node(r"USB\HEADSET"),
            Usb,
        );
        d.insert(
            false,
            "ambiguous".into(),
            "Fadewire Mic",
            &node(""),
            Unknown,
        );
        assert_eq!(d.outputs, ["speakers"]);
        assert!(d.sockets.is_empty());
        for id in ["first", "second", "third"] {
            d.insert(
                false,
                id.into(),
                "Device",
                &node(r"ROOT\FADEWIREBUS\0005"),
                Unknown,
            );
        }
        assert!(d.sockets.is_empty());
        assert!(d.conflicts.contains(&5));
    }
    #[test]
    fn reject_malformed_or_conflicting_slots() {
        for id in [
            r"ROOT\FADEWIREBUS\0000",
            r"ROOT\FADEWIREBUS\5",
            r"ROOT\FADEWIREBUS\10000",
            r"OTHERROOT\FADEWIREBUS\0001",
        ] {
            assert!(node(id).slot().is_none());
        }
        let mut d = node(r"ROOT\FADEWIREBUS\0005");
        d.topology = r"ROOT\FADEWIREBUS\0001".into();
        assert_eq!(d.slot(), None);
    }
    #[test]
    fn preserve_opaque_ids_for_apo() {
        let mut d = Devices::default();
        let mut info = node(r"BTHHFENUM\ABC");
        info.guid = "{10000000-0000-0000-0000-000000000001}".into();
        d.insert(true, "id:opaque".into(), "Mic", &info, Unknown);
        assert_eq!(d.capture_guids["In · id:opaque"], info.guid);
        assert!(!serde_json::to_string(&d).unwrap().contains(&info.guid));
    }
}
