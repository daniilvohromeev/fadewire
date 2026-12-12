//! Desktop end of the optional, per-endpoint capture effect.
//! The audio service owns the mapping. Never create it from the UI.
use crate::dsp::Mix;
#[cfg(windows)]
#[allow(dead_code)]
#[path = "../drivers/windows/apo/wire.rs"]
mod wire;
#[cfg(windows)]
use {
    std::sync::atomic::Ordering::{AcqRel, Acquire, Release},
    windows::{
        Win32::{
            Foundation::{CloseHandle, HANDLE},
            System::{Memory::*, SystemInformation::GetTickCount64},
        },
        core::HSTRING,
    },
    wire::{MAGIC, Wire, endpoint_key},
};
#[cfg(windows)]
pub struct Direct {
    h: HANDLE,
    view: MEMORY_MAPPED_VIEW_ADDRESS,
    token: u64,
    denoise: bool,
}
#[cfg(not(windows))]
pub enum Direct {}
#[cfg(not(windows))]
impl Direct {
    pub fn connect(_: &str, _: &Mix, _: bool) -> Result<Self, String> {
        Err("Режим APO доступен в Windows 11".into())
    }
    pub fn heartbeat(&self) -> bool {
        false
    }
    pub fn send(&self, _: f32) {}
    pub fn apply(&self, _: &Mix) {}
    pub fn clear(&self) {}
}
#[cfg(windows)]
// SAFETY: the OS mapping remains alive as long as Direct. All shared fields are
// atomic and control writes are serialized on the Engine::active mutex.
unsafe impl Send for Direct {}
#[cfg(windows)]
unsafe impl Sync for Direct {}
#[cfg(windows)]
impl Direct {
    fn wire(&self) -> &Wire {
        unsafe { &*self.view.Value.cast::<Wire>() }
    }
    pub fn connect(input: &str, m: &Mix, denoise: bool) -> Result<Self, String> {
        let name = HSTRING::from(endpoint_key(input).ok_or("Не удалось определить ID микрофона")?);
        let token = getrandom::u64().map_err(|e| e.to_string())?.max(1);
        let flags = FILE_MAP_READ | FILE_MAP_WRITE;
        // Opening a capture stream causes Windows to instantiate its endpoint
        // effects. Wait off the real-time thread for the matching instance.
        for _ in 0..40 {
            std::thread::sleep(std::time::Duration::from_millis(25));
            unsafe {
                let Ok(h) = OpenFileMappingW(flags.0, false, &name) else {
                    continue;
                };
                let view = MapViewOfFile(h, flags, 0, 0, size_of::<Wire>());
                if view.Value.is_null() {
                    let _ = CloseHandle(h);
                    continue;
                }
                let link = Self {
                    h,
                    view,
                    token,
                    denoise,
                };
                let w = link.wire();
                if w.version.load(Acquire) != MAGIC || w.rate.load(Acquire) == 0 {
                    continue;
                }
                if w.rate.load(Acquire) != 48000 {
                    return Err("Для эффекта микрофона нужны 48 кГц".into());
                }
                let old = w.owner.load(Acquire);
                let now = GetTickCount64();
                if old != 0 && now.abs_diff(w.lease.load(Acquire)) < 1500 {
                    return Err("Микрофон уже обрабатывается другим экземпляром Fadewire".into());
                }
                if w.owner
                    .compare_exchange(old, token, AcqRel, Acquire)
                    .is_err()
                {
                    continue;
                }
                w.lease.store(0, Release);
                link.clear();
                link.apply(m);
                w.lease.store(now, Release);
                for _ in 0..40 {
                    std::thread::sleep(std::time::Duration::from_millis(10));
                    if w.acknowledged.load(Acquire) == token {
                        return Ok(link);
                    }
                }
                return Err("Эффект не подтвердил обработку. Проверьте улучшения звука и формат моно или стерео 48 кГц.".into());
            }
        }
        Err("Для выбранного микрофона не найден активный эффект Fadewire APO. Выберите виртуальный микрофон или «Только микс».".into())
    }
    pub fn clear(&self) {
        self.wire().clear();
    }
    pub fn apply(&self, m: &Mix) {
        let index = m.strips.len() - 1;
        let gain = m.gain(0, index);
        if gain == 0. {
            self.clear();
        }
        self.wire().configure(m.strips[index], gain, self.denoise);
    }
    pub fn heartbeat(&self) -> bool {
        let w = self.wire();
        let now = unsafe { GetTickCount64() };
        if w.owner.load(Acquire) != self.token
            || w.version.load(Acquire) != MAGIC
            || w.acknowledged.load(Acquire) != self.token
            || now.abs_diff(w.alive.load(Acquire)) > 750
        {
            return false;
        }
        w.lease.store(now, Release);
        true
    }
    pub fn send(&self, s: f32) {
        self.wire().send(s);
    }
}
#[cfg(windows)]
impl Drop for Direct {
    fn drop(&mut self) {
        let w = self.wire();
        let _ = w.owner.compare_exchange(self.token, 0, AcqRel, Acquire);
        unsafe {
            let _ = UnmapViewOfFile(self.view);
            let _ = CloseHandle(self.h);
        }
    }
}
