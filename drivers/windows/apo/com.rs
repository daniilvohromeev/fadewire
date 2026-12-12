//! EFX for the physical capture endpoint. No audio is sent to another process.
//! The client can write bounded parameter values and mono soundboard samples.
#![allow(non_snake_case)]
use super::wire::{Effect, MAGIC, Wire, endpoint_key};
use std::{
    ffi::c_void,
    mem::size_of,
    ptr,
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering::*},
    },
};
use windows::{
    Win32::{
        Foundation::*,
        Media::Audio::{Apo::*, PKEY_AudioEndpoint_GUID},
        Security::{Authorization::*, *},
        System::{
            Com::{
                CoTaskMemAlloc, CoTaskMemFree, IClassFactory, IClassFactory_Impl,
                StructuredStorage::{PropVariantClear, PropVariantToStringAlloc},
            },
            Memory::*,
            RemoteDesktop::*,
            SystemInformation::GetTickCount64,
        },
        UI::Shell::PropertiesSystem::IPropertyStore,
    },
    core::*,
};
const CLASS: GUID = GUID::from_u128(0xa6c85b07_6ea6_45b8_8542_260991d782b1);
const FLOAT: GUID = GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);
static OBJECTS: AtomicUsize = AtomicUsize::new(0);

/// Resolve a concrete local console SID. Never grant the control section to
/// Everyone or all logged-on users. Lack of a console leaves capture unchanged.
fn console_sid() -> Result<String> {
    // SAFETY: WTS and LocalAlloc buffers are released by their matching APIs.
    unsafe {
        let session = WTSGetActiveConsoleSessionId();
        if session == u32::MAX {
            return Err(E_ACCESSDENIED.into());
        }
        let field = |key| {
            let mut p = PWSTR::null();
            let mut size = 0;
            WTSQuerySessionInformationW(None, session, key, &mut p, &mut size)?;
            if p.is_null() {
                return Err(Error::from(E_ACCESSDENIED));
            }
            let text = p.to_string();
            WTSFreeMemory(p.0.cast());
            Ok(text?)
        };
        let user = field(WTSUserName)?;
        let domain = field(WTSDomainName)?;
        if user.is_empty() || domain.is_empty() {
            return Err(E_ACCESSDENIED.into());
        }
        let account = HSTRING::from(format!("{domain}\\{user}"));
        let mut bytes = [0u32; 32];
        let mut len = size_of::<[u32; 32]>() as u32;
        let mut refname = [0u16; 256];
        let mut n = 256;
        let mut kind = SID_NAME_USE::default();
        let sid = PSID(bytes.as_mut_ptr().cast());
        LookupAccountNameW(
            PCWSTR::null(),
            &account,
            Some(sid),
            &mut len,
            Some(PWSTR(refname.as_mut_ptr())),
            &mut n,
            &mut kind,
        )?;
        if kind != SidTypeUser {
            return Err(E_ACCESSDENIED.into());
        }
        let mut p = PWSTR::null();
        ConvertSidToStringSidW(sid, &mut p)?;
        let text = p.to_string();
        let _ = LocalFree(Some(HLOCAL(p.0.cast())));
        Ok(text?)
    }
}
struct Section {
    h: HANDLE,
    view: MEMORY_MAPPED_VIEW_ADDRESS,
}
// SAFETY: the mapped object only contains aligned atomic integers and its
// handle and mapping stay alive together until after processing is unlocked.
unsafe impl Send for Section {}
impl Section {
    fn new(store: &IPropertyStore) -> Result<Self> {
        unsafe {
            let mut property = store.GetValue(&PKEY_AudioEndpoint_GUID)?;
            let raw = PropVariantToStringAlloc(&property);
            let _ = PropVariantClear(&mut property);
            let p = raw?;
            let id = p.to_string();
            CoTaskMemFree(Some(p.0.cast()));
            let name = HSTRING::from(endpoint_key(&id?).ok_or(E_INVALIDARG)?);
            let sid = console_sid()?;
            let acl = HSTRING::from(format!("D:P(A;;GA;;;SY)(A;;GA;;;LS)(A;;GRGW;;;{sid})"));
            let mut sd = PSECURITY_DESCRIPTOR::default();
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                &acl,
                SDDL_REVISION_1,
                &mut sd,
                None,
            )?;
            let attrs = SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: sd.0,
                bInheritHandle: BOOL(0),
            };
            let handle = CreateFileMappingW(
                INVALID_HANDLE_VALUE,
                Some(&attrs),
                PAGE_READWRITE,
                0,
                size_of::<Wire>() as u32,
                &name,
            );
            let existing = GetLastError() == ERROR_ALREADY_EXISTS;
            let _ = LocalFree(Some(HLOCAL(sd.0)));
            let h = handle?;
            if existing {
                let _ = CloseHandle(h);
                return Err(E_ACCESSDENIED.into());
            }
            let view = MapViewOfFile(h, FILE_MAP_ALL_ACCESS, 0, 0, size_of::<Wire>());
            if view.Value.is_null() {
                let _ = CloseHandle(h);
                return Err(E_OUTOFMEMORY.into());
            }
            let section = Self { h, view };
            VirtualLock(view.Value, size_of::<Wire>())?;
            section.wire().version.store(MAGIC, Release);
            Ok(section)
        }
    }
    fn wire(&self) -> &Wire {
        unsafe { &*self.view.Value.cast::<Wire>() }
    }
}
impl Drop for Section {
    fn drop(&mut self) {
        self.wire().version.store(0, Release);
        unsafe {
            let _ = VirtualUnlock(self.view.Value, size_of::<Wire>());
            let _ = UnmapViewOfFile(self.view);
            let _ = CloseHandle(self.h);
        }
    }
}
#[derive(Default)]
struct State {
    section: Option<Section>,
    effect: Option<Effect>,
    channels: usize,
    limit: u32,
    locked: bool,
    initialized: bool,
}
#[implement(
    IAudioProcessingObject,
    IAudioProcessingObjectConfiguration,
    IAudioProcessingObjectRT,
    IAudioSystemEffects2
)]
struct Capture {
    state: Mutex<State>,
}
impl Drop for Capture {
    fn drop(&mut self) {
        OBJECTS.fetch_sub(1, SeqCst);
    }
}
fn format_of(m: &IAudioMediaType) -> Result<(usize, u32)> {
    let mut f = UNCOMPRESSEDAUDIOFORMAT::default();
    unsafe {
        m.GetUncompressedAudioFormat(&mut f)?;
    }
    if f.guidFormatType != FLOAT
        || f.dwBytesPerSampleContainer != 4
        || f.dwValidBitsPerSample != 32
        || !(1..=32).contains(&f.dwSamplesPerFrame)
        || !(8000.0..=384000.0).contains(&f.fFramesPerSecond)
    {
        return Err(APOERR_FORMAT_NOT_SUPPORTED.into());
    }
    Ok((f.dwSamplesPerFrame as usize, f.fFramesPerSecond as u32))
}
fn supported(a: Ref<'_, IAudioMediaType>, b: Ref<'_, IAudioMediaType>) -> Result<IAudioMediaType> {
    let f = format_of(b.ok()?)?;
    if let Some(other) = a.as_ref()
        && f != format_of(other)?
    {
        return Err(APOERR_FORMAT_NOT_SUPPORTED.into());
    }
    Ok(b.ok()?.clone())
}
impl IAudioProcessingObject_Impl for Capture_Impl {
    fn Reset(&self) -> Result<()> {
        let mut s = self.state.try_lock().map_err(|_| E_FAIL)?;
        if s.locked {
            return Err(APOERR_APO_LOCKED.into());
        }
        s.effect = None;
        Ok(())
    }
    fn GetLatency(&self) -> Result<i64> {
        Ok(0)
    }
    fn GetRegistrationProperties(&self) -> Result<*mut APO_REG_PROPERTIES> {
        let mut reg = APO_REG_PROPERTIES {
            clsid: CLASS,
            Flags: APO_FLAG(15),
            u32MajorVersion: 1,
            u32MinorVersion: 0,
            u32MinInputConnections: 1,
            u32MaxInputConnections: 1,
            u32MinOutputConnections: 1,
            u32MaxOutputConnections: 1,
            u32MaxInstances: u32::MAX,
            u32NumAPOInterfaces: 1,
            iidAPOInterfaceList: [IAudioProcessingObject::IID],
            ..Default::default()
        };
        for (c, v) in reg
            .szFriendlyName
            .iter_mut()
            .zip("Fadewire Mic".encode_utf16())
        {
            *c = v;
        }
        for (c, v) in reg
            .szCopyrightInfo
            .iter_mut()
            .zip("Fadewire".encode_utf16())
        {
            *c = v;
        }
        unsafe {
            let p = CoTaskMemAlloc(size_of::<APO_REG_PROPERTIES>()).cast::<APO_REG_PROPERTIES>();
            if p.is_null() {
                return Err(E_OUTOFMEMORY.into());
            }
            p.write(reg);
            Ok(p)
        }
    }
    fn Initialize(&self, bytes: u32, data: *const u8) -> Result<()> {
        let mut s = self.state.try_lock().map_err(|_| E_FAIL)?;
        if s.initialized {
            return Err(APOERR_ALREADY_INITIALIZED.into());
        }
        let size = bytes as usize;
        if data.is_null() || size < size_of::<APOInitSystemEffects>() {
            return Err(E_INVALIDARG.into());
        }
        // All versions begin with the base and endpoint property store.
        let base = unsafe { &*data.cast::<APOInitSystemEffects>() };
        let discover = unsafe {
            if size == size_of::<APOInitSystemEffects2>() {
                (*data.cast::<APOInitSystemEffects2>())
                    .InitializeForDiscoveryOnly
                    .as_bool()
            } else if size == size_of::<APOInitSystemEffects3>() {
                (*data.cast::<APOInitSystemEffects3>())
                    .InitializeForDiscoveryOnly
                    .as_bool()
            } else {
                false
            }
        };
        if !discover && let Some(store) = base.pAPOEndpointProperties.as_ref() {
            s.section = Section::new(store).ok();
        }
        s.initialized = true;
        Ok(())
    }
    fn IsInputFormatSupported(
        &self,
        a: Ref<'_, IAudioMediaType>,
        b: Ref<'_, IAudioMediaType>,
    ) -> Result<IAudioMediaType> {
        supported(a, b)
    }
    fn IsOutputFormatSupported(
        &self,
        a: Ref<'_, IAudioMediaType>,
        b: Ref<'_, IAudioMediaType>,
    ) -> Result<IAudioMediaType> {
        supported(a, b)
    }
    fn GetInputChannelCount(&self) -> Result<u32> {
        let s = self.state.try_lock().map_err(|_| E_FAIL)?;
        if !s.locked {
            return Err(APOERR_NOT_INITIALIZED.into());
        }
        Ok(s.channels as u32)
    }
}
impl IAudioProcessingObjectConfiguration_Impl for Capture_Impl {
    fn LockForProcess(
        &self,
        n: u32,
        input: *const *const APO_CONNECTION_DESCRIPTOR,
        m: u32,
        output: *const *const APO_CONNECTION_DESCRIPTOR,
    ) -> Result<()> {
        if n != 1 || m != 1 {
            return Err(APOERR_NUM_CONNECTIONS_INVALID.into());
        }
        let mut s = self.state.try_lock().map_err(|_| E_FAIL)?;
        if s.locked {
            return Err(APOERR_APO_LOCKED.into());
        }
        if !s.initialized {
            return Err(APOERR_NOT_INITIALIZED.into());
        }
        unsafe {
            let src = (*input.as_ref().ok_or(E_POINTER)?)
                .as_ref()
                .ok_or(E_POINTER)?;
            let dst = (*output.as_ref().ok_or(E_POINTER)?)
                .as_ref()
                .ok_or(E_POINTER)?;
            let f = format_of(src.pFormat.as_ref().ok_or(E_POINTER)?)?;
            if f != format_of(dst.pFormat.as_ref().ok_or(E_POINTER)?)?
                || src.u32MaxFrameCount > dst.u32MaxFrameCount
            {
                return Err(APOERR_INVALID_CONNECTION_FORMAT.into());
            }
            s.channels = f.0;
            s.limit = src.u32MaxFrameCount;
            if let Some(section) = &s.section {
                section.wire().rate.store(f.1, Release);
                if f.1 == 48000 && f.0 <= 2 {
                    s.effect = Some(Effect::new());
                }
            }
        }
        s.locked = true;
        Ok(())
    }
    fn UnlockForProcess(&self) -> Result<()> {
        let mut s = self.state.try_lock().map_err(|_| E_FAIL)?;
        if !s.locked {
            return Err(APOERR_ALREADY_UNLOCKED.into());
        }
        s.locked = false;
        s.effect = None;
        if let Some(section) = &s.section {
            section.wire().acknowledged.store(0, Release);
        }
        Ok(())
    }
}
impl IAudioProcessingObjectRT_Impl for Capture_Impl {
    fn CalcInputFrames(&self, n: u32) -> u32 {
        n
    }
    fn CalcOutputFrames(&self, n: u32) -> u32 {
        n
    }
    fn APOProcess(
        &self,
        n: u32,
        input: *const *const APO_CONNECTION_PROPERTY,
        m: u32,
        output: *mut *mut APO_CONNECTION_PROPERTY,
    ) {
        if n != 1 || m != 1 || input.is_null() || output.is_null() {
            return;
        }
        // SAFETY: the host supplies one interleaved buffer pair as negotiated
        // in LockForProcess. Read both lanes before writing to support aliasing.
        unsafe {
            if (*input).is_null() || (*output).is_null() {
                return;
            }
            let src = **input;
            let dst = &mut **output;
            dst.u32ValidFrameCount = 0;
            dst.u32BufferFlags = BUFFER_INVALID;
            let Ok(mut state) = self.state.try_lock() else {
                return;
            };
            let s = &mut *state;
            if !s.locked
                || src.u32BufferFlags == BUFFER_INVALID
                || src.u32ValidFrameCount > s.limit
                || dst.pBuffer == 0
            {
                return;
            }
            let silent = src.u32BufferFlags == BUFFER_SILENT;
            if !silent && src.pBuffer == 0 {
                return;
            }
            let count = src.u32ValidFrameCount as usize;
            dst.u32ValidFrameCount = src.u32ValidFrameCount;
            dst.u32BufferFlags = src.u32BufferFlags;
            let active = match (&s.section, &mut s.effect) {
                (Some(section), Some(fx)) => fx
                    .begin(section.wire(), GetTickCount64())
                    .then_some((section.wire(), fx)),
                _ => None,
            };
            let src = src.pBuffer as *const f32;
            let dst_ptr = dst.pBuffer as *mut f32;
            let Some((w, fx)) = active else {
                if !silent && src != dst_ptr.cast_const() {
                    ptr::copy(src, dst_ptr, count * s.channels);
                }
                return;
            };
            for i in 0..count {
                let j = i * s.channels;
                let x = if silent {
                    [0.; 2]
                } else {
                    [*src.add(j), *src.add(j + s.channels - 1)]
                };
                let y = fx.process(w, x);
                if s.channels == 1 {
                    *dst_ptr.add(j) = (y[0] + y[1]) * 0.5;
                } else {
                    *dst_ptr.add(j) = y[0];
                    *dst_ptr.add(j + 1) = y[1];
                }
            }
            dst.u32BufferFlags = BUFFER_VALID;
        }
    }
}
impl IAudioSystemEffects_Impl for Capture_Impl {}
impl IAudioSystemEffects2_Impl for Capture_Impl {
    fn GetEffectsList(&self, ids: *mut *mut GUID, n: *mut u32, _event: HANDLE) -> Result<()> {
        if ids.is_null() || n.is_null() {
            return Err(E_POINTER.into());
        }
        unsafe {
            let p = CoTaskMemAlloc(size_of::<GUID>()).cast::<GUID>();
            if p.is_null() {
                return Err(E_OUTOFMEMORY.into());
            }
            p.write(CLASS);
            *ids = p;
            *n = 1;
        }
        Ok(())
    }
}
#[implement(IClassFactory)]
struct Factory;
impl Drop for Factory {
    fn drop(&mut self) {
        OBJECTS.fetch_sub(1, SeqCst);
    }
}
impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        outer: Ref<'_, IUnknown>,
        iid: *const GUID,
        out: *mut *mut c_void,
    ) -> Result<()> {
        if iid.is_null() || out.is_null() {
            return Err(E_POINTER.into());
        }
        unsafe {
            *out = ptr::null_mut();
        }
        if !outer.is_null() {
            return Err(CLASS_E_NOAGGREGATION.into());
        }
        OBJECTS.fetch_add(1, SeqCst);
        let obj: IAudioProcessingObject = Capture {
            state: Default::default(),
        }
        .into();
        unsafe { obj.query(iid, out).ok() }
    }
    fn LockServer(&self, flag: BOOL) -> Result<()> {
        if flag.as_bool() {
            OBJECTS.fetch_add(1, SeqCst);
        } else {
            OBJECTS.fetch_sub(1, SeqCst);
        }
        Ok(())
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "system" fn DllGetClassObject(
    clsid: *const GUID,
    iid: *const GUID,
    out: *mut *mut c_void,
) -> HRESULT {
    if clsid.is_null() || iid.is_null() || out.is_null() {
        return E_POINTER;
    }
    unsafe {
        *out = ptr::null_mut();
        if *clsid != CLASS {
            return CLASS_E_CLASSNOTAVAILABLE;
        }
        OBJECTS.fetch_add(1, SeqCst);
        let factory: IClassFactory = Factory.into();
        factory.query(iid, out)
    }
}
#[unsafe(no_mangle)]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    if OBJECTS.load(SeqCst) == 0 {
        S_OK
    } else {
        S_FALSE
    }
}
