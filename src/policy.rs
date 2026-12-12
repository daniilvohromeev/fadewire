//! Optional explicit per-process output selection. Windows 11 private interface.
//! The regular Windows mixer remains accessible if the interface is absent.
use std::ffi::c_void;
use windows::{
    Win32::System::WinRT::{
        RO_INIT_MULTITHREADED, RoGetActivationFactory, RoInitialize, RoUninitialize,
    },
    core::{HRESULT, HSTRING, IInspectable_Vtbl, Interface},
};

// Windows 11 21H2+ ABI, as described by EarTrumpet's
// IAudioPolicyConfigFactoryVariantFor21H2. No downlevel IID guessing.
windows::core::imp::define_interface!(Policy, PolicyVtable, 0xab3d4648_e242_459f_b02f_541c70306324);
#[repr(C)]
pub struct PolicyVtable {
    base: IInspectable_Vtbl,
    reserved: [usize; 19],
    set: unsafe extern "system" fn(*mut c_void, u32, i32, i32, *mut c_void) -> HRESULT,
}
pub fn route(pid: u32, name: String, device: String) -> Result<(), String> {
    let sessions = crate::sessions::sessions()?;
    if !sessions.iter().any(|s| s.pid == pid && s.name == name) {
        return Err("Обновите список приложений".into());
    }
    if !crate::endpoints::enumerate()?
        .sockets
        .iter()
        .any(|(&slot, id)| !crate::usb::capture(slot) && id == &device)
    {
        return Err("Выберите виртуальный канал Fadewire".into());
    }
    let id = {
        use cpal::traits::{DeviceTrait, HostTrait};
        let raw = cpal::default_host()
            .output_devices()
            .map_err(|e| e.to_string())?
            .filter_map(|d| d.id().ok())
            .find(|id| id.to_string() == device)
            .ok_or("Устройство отключено")?
            .1;
        HSTRING::from(format!(
            r"\\?\SWD#MMDEVAPI#{}#{{e6327cad-dcec-4949-ae8a-991e976a79d2}}",
            raw
        ))
    };
    // SAFETY: all interfaces are acquired on this thread, only the matching
    // Win11 IID is used. The input HSTRING lives across both synchronous calls.
    std::thread::spawn(move || unsafe {
        RoInitialize(RO_INIT_MULTITHREADED).map_err(|e| e.to_string())?;
        let result = (|| -> windows::core::Result<()> {
            let factory: Policy =
                RoGetActivationFactory(&HSTRING::from("Windows.Media.Internal.AudioPolicyConfig"))?;
            let handle = std::mem::transmute_copy::<HSTRING, *mut c_void>(&id);
            for role in [1, 0] {
                (factory.vtable().set)(factory.as_raw(), pid, 0, role, handle).ok()?;
            }
            Ok(())
        })();
        RoUninitialize();
        result.map_err(|e| format!("Проверьте назначение в микшере Windows — {e}"))
    })
    .join()
    .map_err(|_| "Ошибка маршрутизации Windows".to_string())?
}
