//! Reconcile an explicit format change with the same virtual Fadewire
//! terminal in Windows. Never choose a Windows default, write the registry,
//! open an exclusive stream, or modify physical hardware.
use super::wave::DeviceFormat;
use crate::usb::Format;

// The Windows container and the USB subframe need not have the same size.
// Use the IEEE float subtype for float32 and PCM for unsigned USB PCM8.
fn containers_for(request: Format) -> &'static [u16] {
    let enc = request.encoding;
    match (enc.tag(), enc.precision(), enc.bytes()) {
        (2, 8, 1) => &[1],
        (3, 32, 4) => &[4],
        (1, 16, 2) => &[2],
        (1, 24, 3) => &[3, 4],
        (1, 24, 4) => &[4, 3],
        (1, 32, 4) => &[4],
        _ => &[],
    }
}

fn formats(request: Format) -> Vec<[u8; 40]> {
    // WAVEFORMATEXTENSIBLE, stereo front left/right.
    let containers = containers_for(request);
    let mut candidates: Vec<_> = containers
        .iter()
        .copied()
        .map(|bytes| {
            let mut b = [0u8; 40];
            b[0..2].copy_from_slice(&0xfffeu16.to_le_bytes());
            b[2..4].copy_from_slice(&2u16.to_le_bytes());
            b[4..8].copy_from_slice(&request.rate.to_le_bytes());
            b[8..12].copy_from_slice(&(request.rate * 2 * u32::from(bytes)).to_le_bytes());
            b[12..14].copy_from_slice(&(2 * bytes).to_le_bytes());
            b[14..16].copy_from_slice(&(8 * bytes).to_le_bytes());
            b[16..18].copy_from_slice(&22u16.to_le_bytes());
            b[18..20].copy_from_slice(&u16::from(request.encoding.precision()).to_le_bytes());
            b[20..24].copy_from_slice(&3u32.to_le_bytes());
            let subtype = if request.encoding.tag() == 3 { 3 } else { 1 };
            b[24..].copy_from_slice(&[
                subtype, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113,
            ]);
            b
        })
        .collect();
    // Also check the original WAVEFORMATEX representation for stereo PCM.
    // The sample precision, rate and frame size stay identical.
    if matches!(request.encoding.precision(), 8 | 16)
        && let Some(&first) = candidates.first()
    {
        let mut pcm = first;
        pcm[..2].copy_from_slice(&1u16.to_le_bytes());
        pcm[16..].fill(0);
        candidates.push(pcm);
    }
    candidates
}

pub(crate) fn can_reconcile(slot: u32, request: Format, previous: DeviceFormat) -> bool {
    (1..=crate::usb::MAX_SLOT).contains(&slot)
        && request.valid()
        && !containers_for(request).is_empty()
        && (crate::usb::capture(slot)
            || (request.encoding.tag() == 1
                && (request.encoding.precision() != 16 || matches!(previous.bits, 24 | 32))))
        && !previous.matches(request)
}

fn needs_change(slot: u32, request: Format, previous: DeviceFormat, now: DeviceFormat) -> bool {
    previous == now && can_reconcile(slot, request, previous)
}

#[cfg(windows)]
mod windows_format {
    use super::*;
    use std::ffi::c_void;
    use windows::{
        Win32::{Media::Audio::*, System::Com::*},
        core::{GUID, HRESULT, HSTRING, IUnknown_Vtbl, Interface, PCWSTR},
    };
    // IPolicyConfig is private. Only the format setter is exposed here.
    // ABI reference: fxsound2/fxsound-app, audiopassthru/include/PolicyConfig.h.
    windows::core::imp::define_interface!(
        Config,
        ConfigVtable,
        0xf8679f50_850a_41cf_9c72_430f290290c8
    );
    #[repr(C)]
    pub struct ConfigVtable {
        base: IUnknown_Vtbl,
        read_and_reset: [usize; 3],
        set_format: unsafe extern "system" fn(
            *mut c_void,
            PCWSTR,
            *const WAVEFORMATEX,
            *const WAVEFORMATEX,
        ) -> HRESULT,
    }
    const CLIENT: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    fn failure(e: windows::core::Error) -> String {
        format!("fw.err_formatPolicy|0x{:08X}", e.code().0)
    }
    // Tauri may reuse a blocking worker on which CPAL has already selected
    // STA. Do not initialize MTA there, or uninitialize another owner's COM.
    // Join before the USB transaction can commit or roll back.
    fn with_format_mta<T: Send + 'static>(
        operation: impl FnOnce() -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        std::thread::Builder::new()
            .name("format-com".into())
            .spawn(move || {
                struct Apartment;
                impl Drop for Apartment {
                    fn drop(&mut self) {
                        // SAFETY: this guard exists only after S_OK or S_FALSE,
                        // and is dropped on the initializing thread.
                        unsafe { CoUninitialize() };
                    }
                }
                // SAFETY: fresh worker, with all interfaces scoped to operation.
                unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
                    .ok()
                    .map_err(|e| format!("fw.err_formatCom|0x{:08X}", e.code().0))?;
                let _apartment = Apartment;
                operation()
            })
            .map_err(|_| "fw.err_formatWorker")?
            .join()
            .map_err(|_| "fw.err_formatWorker")?
    }

    pub fn reconcile(
        id: &str,
        slot: u32,
        request: Format,
        previous: DeviceFormat,
    ) -> Result<DeviceFormat, String> {
        let (raw, actual) = crate::endpoints::virtual_target(id, crate::usb::capture(slot))?;
        if actual != slot || !can_reconcile(slot, request, previous) {
            return Err("fw.err_selectCable".into());
        }
        with_format_mta(move || {
            let name = HSTRING::from(raw);
            // SAFETY: all interfaces are created and released inside the MTA.
            // Both format buffers outlive their synchronous calls.
            unsafe {
                let en: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(failure)?;
                let dev = en.GetDevice(&name).map_err(failure)?;
                let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).map_err(failure)?;
                let mut last = None;
                for data in formats(request) {
                    let ptr = data.as_ptr().cast::<WAVEFORMATEX>();
                    let status = client.IsFormatSupported(AUDCLNT_SHAREMODE_EXCLUSIVE, ptr, None);
                    if status == AUDCLNT_E_UNSUPPORTED_FORMAT || status.0 == 1 {
                        continue;
                    }
                    if status.0 != 0 {
                        return Err(format!("fw.err_formatQuery|0x{:08X}", status.0));
                    }
                    let now = crate::endpoints::wave::read(&dev).ok_or("fw.err_deviceFormat")?;
                    if now.matches(request) {
                        return Ok(now);
                    }
                    if !needs_change(slot, request, previous, now) {
                        return Err("fw.err_formatChanged".into());
                    }
                    let config: Config =
                        CoCreateInstance(&CLIENT, None, CLSCTX_ALL).map_err(failure)?;
                    let hr = (config.vtable().set_format)(
                        config.as_raw(),
                        PCWSTR(name.as_ptr()),
                        ptr,
                        std::ptr::null(),
                    );
                    if hr.is_err() {
                        last = Some(hr);
                        continue;
                    }
                    // Re-read the shared format. A capability check alone is not
                    // evidence that Windows actually selected the new precision.
                    for _ in 0..8 {
                        if let Some(selected) = crate::endpoints::wave::read(&dev)
                            && selected.matches(request)
                        {
                            return Ok(selected);
                        }
                        std::thread::sleep(std::time::Duration::from_millis(40));
                    }
                    return Err("fw.err_formatNotApplied".into());
                }
                Err(last.map_or_else(
                    || "fw.err_formatUnsupported".to_owned(),
                    |hr| format!("fw.err_formatPolicy|0x{:08X}", hr.0),
                ))
            }
        })
    }

    #[cfg(test)]
    #[test]
    fn format_worker_from_sta_avoids_rpc_e_changed_mode() {
        use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
        fn apartment() -> APTTYPE {
            let mut ty = APTTYPE::default();
            let mut qualifier = APTTYPEQUALIFIER::default();
            // SAFETY: both out parameters are valid for the duration of the call.
            unsafe { CoGetApartmentType(&mut ty, &mut qualifier) }.unwrap();
            ty
        }
        std::thread::spawn(|| {
            // SAFETY: simulate the STA already owned by CPAL on a reused worker.
            unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }
                .ok()
                .unwrap();
            let caller = std::thread::current().id();
            let original = apartment();
            assert!(matches!(original, APTTYPE_STA | APTTYPE_MAINSTA));
            // The former implementation failed at this exact call. A failed
            // CoInitializeEx does not acquire a reference to release.
            let conflict = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            assert_eq!(conflict, RPC_E_CHANGED_MODE);
            for _ in 0..2 {
                let worker = with_format_mta(|| {
                    assert_eq!(apartment(), APTTYPE_MTA);
                    Ok(std::thread::current().id())
                })
                .unwrap();
                assert_ne!(worker, caller);
                assert_eq!(apartment(), original);
            }
            let failure = with_format_mta::<()>(|| Err("fw.err_formatUnsupported".into()));
            assert_eq!(failure.unwrap_err(), "fw.err_formatUnsupported");
            assert_eq!(apartment(), original);
            // SAFETY: balance only our successful STA initialization.
            unsafe { CoUninitialize() };
        })
        .join()
        .unwrap();
    }
}
#[cfg(windows)]
pub(crate) use windows_format::reconcile;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_windows_containers_retain_stereo_precision_at_48khz() {
        let mut f: Format = serde_json::from_str(r#"{"encoding":"pcm24","rate":48000}"#).unwrap();
        for first in [24, 32] {
            let descriptors = formats(f);
            for (i, d) in descriptors.iter().enumerate() {
                let observed = DeviceFormat::parse(d).unwrap();
                assert!(observed.matches(f));
                assert_eq!(observed.container, if i == 0 { first } else { 56 - first });
                assert_eq!(
                    u32::from_le_bytes(d[8..12].try_into().unwrap()),
                    48000 * u32::from(observed.container) / 4
                );
            }
            f = f.alternate_playback(1).unwrap();
        }
    }
    #[test]
    fn pcm32_48khz_has_32_valid_bits_and_an_integer_subtype() {
        let request: Format = serde_json::from_str(r#"{"encoding":"pcm32","rate":48000}"#).unwrap();
        let float: Format = serde_json::from_str(r#"{"encoding":"float32","rate":48000}"#).unwrap();
        assert_eq!(request.packet(), 384);
        assert!(
            DeviceFormat::parse(&formats(float)[0])
                .unwrap()
                .matches(float)
        );
        let choices = formats(request);
        assert_eq!(choices.len(), 1);
        let b = &choices[0];
        let selected = DeviceFormat::parse(b).unwrap();
        assert_eq!(
            (selected.bits, selected.container, selected.float),
            (32, 32, false)
        );
        assert_eq!(&b[8..12], &384000u32.to_le_bytes());
        assert_eq!(&b[12..14], &8u16.to_le_bytes());
        assert_eq!(&b[24..28], &1u32.to_le_bytes());
        assert!(selected.matches(request));
        assert!(!selected.matches(float));
        let padded = DeviceFormat {
            bits: 24,
            ..selected
        };
        let sixteen = DeviceFormat {
            bits: 16,
            container: 16,
            ..selected
        };
        let float_device = DeviceFormat {
            float: true,
            ..selected
        };
        for id in [1, 2, 3, 4, 7] {
            for previous in [sixteen, padded, float_device] {
                assert!(needs_change(id, request, previous, previous));
                assert!(!needs_change(id, request, previous, selected));
                assert!(!can_reconcile(id, float, previous));
            }
            assert!(can_reconcile(id, Format::default(), selected));
            assert!(!can_reconcile(id, request, selected));
        }
        for id in [0, 256] {
            assert!(!can_reconcile(id, request, padded));
        }
        assert!(!can_reconcile(
            1,
            Format {
                rate: 192000,
                ..request
            },
            padded
        ));
    }

    #[test]
    fn virtual_mic_and_stream_apply_both_bit_depth_directions_and_rate_only_changes() {
        let mut current = DeviceFormat {
            channels: 2,
            rate: 48000,
            bits: 16,
            container: 16,
            float: false,
        };
        for (enc, rate) in [
            ("pcm24", 48000),
            ("pcm32", 48000),
            ("pcm24", 48000),
            ("pcm16", 48000),
            ("pcm16", 44100),
            ("pcm16", 16000),
            ("float32", 48000),
            ("pcm8", 22050),
        ] {
            let f: Format =
                serde_json::from_value(serde_json::json!({"encoding":enc,"rate":rate})).unwrap();
            assert!(needs_change(crate::usb::MIC, f, current, current));
            assert!(needs_change(crate::usb::STREAM, f, current, current));
            for raw in formats(f) {
                let observed = DeviceFormat::parse(&raw).unwrap();
                assert!(observed.matches(f));
                assert!(!needs_change(crate::usb::MIC, f, current, observed));
                current = observed;
            }
        }
    }
    #[test]
    fn only_a_still_conflicting_virtual_playback_device_can_change() {
        let f: Format = serde_json::from_str(r#"{"encoding":"pcm24","rate":48000}"#).unwrap();
        let old = DeviceFormat {
            channels: 2,
            rate: 48000,
            bits: 16,
            container: 16,
            float: false,
        };
        let now = DeviceFormat {
            bits: 24,
            container: 32,
            ..old
        };
        for id in [1, 2, 3, 4, 7] {
            assert!(needs_change(id, f, old, old));
        }
        for id in [0, 256] {
            assert!(!needs_change(id, f, old, old));
        }
        assert!(!needs_change(1, f, now, now));
        assert!(!needs_change(
            1,
            f,
            old,
            DeviceFormat { rate: 44100, ..old }
        ));
        assert!(!needs_change(1, Format::default(), old, old));
        assert!(needs_change(1, Format::default(), now, now));
        let sixteen = formats(Format::default());
        assert_eq!(sixteen.len(), 2);
        assert_eq!(sixteen[1][..2], 1u16.to_le_bytes());
        assert_eq!(sixteen[1][16..18], [0, 0]);
        for candidate in sixteen {
            assert!(
                DeviceFormat::parse(&candidate)
                    .unwrap()
                    .matches(Format::default())
            );
        }
    }
}
