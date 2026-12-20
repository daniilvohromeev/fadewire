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
    get: unsafe extern "system" fn(*mut c_void, u32, i32, i32, *mut HSTRING) -> HRESULT,
}
use crate::routing::{self, Defaults, Entry, Preferences, Receipt};
use std::{
    sync::{
        Mutex,
        atomic::{AtomicU32, Ordering},
    },
    time::{Duration, Instant},
};

const PREFIX: &str = r"\\?\SWD#MMDEVAPI#";
const RENDER: &str = "#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
fn render_path(raw: &str) -> String {
    format!("{PREFIX}{raw}{RENDER}")
}

// Query MMDevice in the current WinRT apartment just before the write.
// The cached UI inventory may be stale after a Windows default change.
fn current_defaults() -> Result<Defaults, String> {
    use windows::Win32::{
        Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator, eConsole, eMultimedia, eRender},
        System::Com::{CLSCTX_ALL, CoCreateInstance},
    };
    // SAFETY: with_policy owns an initialized apartment. GetId transfers a
    // COM-allocated string and take_id frees it on both success and failure.
    unsafe {
        let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            .map_err(|e| format!("fw.err_enumeration|{e}"))?;
        let read = |role| {
            en.GetDefaultAudioEndpoint(eRender, role)
                .and_then(|d| d.GetId())
                .and_then(crate::endpoints::take_id)
                .map(|raw| render_path(&raw))
                .map_err(|e| format!("fw.err_enumeration|{e}"))
        };
        Ok(Defaults {
            console: read(eConsole)?,
            multimedia: read(eMultimedia)?,
        })
    }
}

impl Preferences for Policy {
    fn get(&self, pid: u32, role: i32) -> Result<String, String> {
        let mut value = HSTRING::new();
        // SAFETY: this method follows Set on the same IInspectable interface.
        // On success the out parameter transfers one owned HSTRING reference.
        let hr = unsafe { (self.vtable().get)(self.as_raw(), pid, 0, role, &mut value) };
        if matches!(hr.0 as u32, 0x80070490 | 0x80070002) {
            return Ok(String::new());
        }
        hr.ok().map_err(|e| format!("fw.err_assignment|{e}"))?;
        let text = value.to_string_lossy();
        if text.is_empty() {
            return Ok(text);
        }
        if text.starts_with('{') {
            return Ok(render_path(&text));
        }
        Ok(text)
    }
    fn set(&self, pid: u32, role: i32, endpoint: &str) -> Result<(), String> {
        let value = HSTRING::from(endpoint);
        // SAFETY: HSTRING is a transparent handle. It stays alive throughout
        // the synchronous call. The empty string is the system default (null).
        unsafe {
            let handle = if endpoint.is_empty() {
                std::ptr::null_mut()
            } else {
                std::mem::transmute_copy::<HSTRING, *mut c_void>(&value)
            };
            (self.vtable().set)(self.as_raw(), pid, 0, role, handle).ok()
        }
        .map_err(|e| format!("fw.err_assignment|{e}"))
    }
}
struct Undo {
    ticket: u32,
    app_id: String,
    name: String,
    changes: Vec<Entry>,
    time: Instant,
}
// Only opaque tickets cross the IPC boundary. Never accept arbitrary restore paths.
static NEXT_TICKET: AtomicU32 = AtomicU32::new(1);
static HISTORY: Mutex<Vec<Undo>> = Mutex::new(Vec::new());
fn with_policy<T: Send + 'static>(
    action: impl FnOnce(&Policy) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    std::thread::spawn(move || {
        // SAFETY: create and drop the WinRT interface in this dedicated apartment.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|e| e.to_string())?;
        let result = unsafe {
            RoGetActivationFactory::<Policy>(&HSTRING::from(
                "Windows.Media.Internal.AudioPolicyConfig",
            ))
        }
        .map_err(|e| format!("fw.err_assignment|{e}"))
        .and_then(|factory| action(&factory));
        unsafe { RoUninitialize() };
        result
    })
    .join()
    .map_err(|_| "fw.err_routing".to_string())?
}
// Read preferences only for ambiguous tiles. A failure of this private
// interface must never hide sessions or prevent the mixer from starting.
pub fn mark_preferred(rows: &mut [crate::sessions::Session]) {
    use std::collections::{HashMap, HashSet};
    let mut first = HashMap::new();
    let mut ambiguous = HashSet::new();
    for row in rows.iter() {
        let endpoint = first.entry(&row.app_id).or_insert(&row.endpoint);
        if *endpoint != &row.endpoint {
            ambiguous.insert(&row.app_id);
        }
    }
    if ambiguous.is_empty() {
        return;
    }
    let candidates: Vec<_> = rows
        .iter()
        .enumerate()
        .filter(|(_, r)| ambiguous.contains(&r.app_id))
        .filter_map(|(i, r)| {
            Some((
                i,
                r.pid,
                render_path(&r.endpoint.parse::<cpal::DeviceId>().ok()?.1),
            ))
        })
        .collect();
    let Ok(matches) = with_policy(move |factory| {
        let mut choices = HashMap::new();
        let mut matches = vec![];
        for (i, pid, target) in candidates {
            let choice = choices.entry(pid).or_insert_with(|| {
                [0, 1]
                    .into_iter()
                    .filter_map(|role| factory.get(pid, role).ok())
                    .find(|s| !s.is_empty())
            });
            if choice
                .as_ref()
                .is_some_and(|id| id.eq_ignore_ascii_case(&target))
            {
                matches.push(i);
            }
        }
        Ok(matches)
    }) else {
        return;
    };
    for index in matches {
        rows[index].preferred = true;
    }
}
pub fn route(
    app_id: String,
    name: String,
    device: String,
    hub: std::sync::Arc<crate::usb::Hub>,
    legacy: Option<Vec<String>>,
    remembered: Option<Vec<String>>,
) -> Result<Receipt, String> {
    let (raw, slot) = crate::endpoints::playback_target(&device)?;
    let target = render_path(&raw);
    with_policy(move |factory| {
        let mut history = HISTORY.lock().map_err(|e| e.to_string())?;
        let sessions = crate::sessions::sessions()?;
        let pids = routing::processes(&sessions, &app_id, &name)?;
        let defaults = current_defaults()?;
        let system_default = defaults.follows(0, &target);
        if let Some(ids) = legacy {
            // An upgrade or format change can replace a stale app route. Leave
            // hardware, system defaults and newer manual choices untouched.
            let previous: Vec<_> = ids
                .into_iter()
                .filter_map(|s| s.parse::<cpal::DeviceId>().ok())
                .filter(|id| id.0 == cpal::platform::HostId::Wasapi)
                .map(|id| render_path(&id.1))
                .collect();
            if !routing::legacy_selected(factory, &pids, &previous)? {
                return Err("fw.err_routeChanged".into());
            }
        }
        let packets = || hub.recent_packets(slot);
        let browser = name.eq_ignore_ascii_case("chrome.exe");
        let before = browser && packets();
        let unverified = browser && hub.waiting_for_playback(slot);
        let warm = if browser && (!before || unverified) && hub.formats()?.contains_key(&slot) {
            crate::audio::warm_playback(&device).ok()
        } else {
            None
        };
        if warm.is_some() {
            let until = Instant::now() + Duration::from_millis(if unverified { 600 } else { 120 });
            while Instant::now() < until && (!packets() || hub.waiting_for_playback(slot)) {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        // Warm-up is advisory. Some drivers suppress digital silence.
        // Confirm the live Chrome session and its signal after assignment.
        let probe = browser.then(|| routing::Probe {
            wasapi_rate: warm.as_ref().map(|(_, rate)| *rate),
            packets_before: before,
            packets_after: packets(),
        });
        if let Some(known) = remembered {
            let previous: Vec<_> = known
                .into_iter()
                .filter_map(|s| s.parse::<cpal::DeviceId>().ok())
                .filter(|id| id.0 == cpal::platform::HostId::Wasapi)
                .map(|id| render_path(&id.1))
                .collect();
            // An explicit Windows choice outside our previous assignments wins.
            if !routing::can_resume(factory, &pids, &target, &previous)? {
                return Err("fw.err_routeChanged".into());
            }
        }
        let changes = routing::assign(factory, &pids, &target, &defaults)?;
        drop(warm);
        history.retain(|entry| entry.time.elapsed() < Duration::from_secs(90));
        if changes.is_empty() {
            // A failed new gesture must never undo a different, earlier one.
            return Ok(Receipt {
                pids,
                undo: None,
                probe,
                system_default,
            });
        }
        history.retain(|entry| entry.app_id != app_id);
        if history.len() >= 32 {
            history.remove(0);
        }
        let ticket = NEXT_TICKET.fetch_add(1, Ordering::Relaxed);
        history.push(Undo {
            ticket,
            app_id,
            name,
            changes,
            time: Instant::now(),
        });
        Ok(Receipt {
            pids,
            undo: Some(ticket),
            probe,
            system_default,
        })
    })
}
pub fn undo(ticket: u32) -> Result<(), String> {
    with_policy(move |factory| {
        let mut history = HISTORY.lock().map_err(|e| e.to_string())?;
        let i = history
            .iter()
            .position(|e| e.ticket == ticket && e.time.elapsed() < Duration::from_secs(90))
            .ok_or("fw.err_routeChanged")?;
        let undo = &history[i];
        let sessions = crate::sessions::sessions()?;
        let mut changes = undo.changes.clone();
        let same = |s: &&crate::sessions::Session| s.app_id == undo.app_id && s.name == undo.name;
        let current = sessions
            .iter()
            .filter(same)
            .find(|s| s.active)
            .or_else(|| sessions.iter().find(same))
            .ok_or("fw.err_refresh")?;
        for entry in &mut changes {
            if !sessions.iter().filter(same).any(|s| s.pid == entry.pid) {
                entry.pid = current.pid;
            }
        }
        routing::restore(factory, &changes)?;
        history.remove(i);
        Ok(())
    })
}
