//! Each slot exposes exactly one local USB Audio Class terminal via usbip-win2.
//! No process loopback, virtual pair loop or external network listener.
mod activity;
pub use activity::Flow;
mod device;
mod format;
mod resample;
mod retune;
#[cfg(any(windows, test))]
pub(crate) use format::Encoding;
pub use format::Format;
pub use retune::Retuned;
#[cfg(windows)]
pub(crate) use timing::AudioScheduling;
mod protocol;
mod timing;
use std::{
    collections::{BTreeMap, BTreeSet},
    net::{Shutdown, TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{
            AtomicBool,
            Ordering::{Acquire, Release},
        },
    },
    time::{Duration, Instant},
};
pub(crate) use timing::Cadence;
pub const MIC: u32 = 5;
pub const STREAM: u32 = 6;
pub const MAX_SLOT: u32 = 255;
const VID: u16 = 0xffff; // reserved experimental range, local emulation only
pub(crate) const PID_BASE: u16 = 0xd000;
pub fn capture(slot: u32) -> bool {
    matches!(slot, MIC | STREAM)
}
pub fn label(slot: u32) -> String {
    match slot {
        1 => "Fadewire Game".into(),
        2 => "Fadewire Chat".into(),
        3 => "Fadewire Media".into(),
        4 => "Fadewire Aux".into(),
        MIC => "Fadewire Mic".into(),
        STREAM => "Fadewire Stream".into(),
        n => format!("Fadewire Mix {n}"),
    }
}
type Handler = Box<dyn FnMut(&mut [f32]) + Send>;
struct Port {
    slot: u32,
    format: Format,
    activity: activity::Activity,
    // These are per attachment. A cached endpoint or a previous cable cannot
    // supply configuration or playback evidence for a new instance.
    configured: AtomicBool,
    playback_verified: AtomicBool,
    online: AtomicBool,
    closed: AtomicBool,
    socket: Mutex<Option<TcpStream>>,
    callback: Mutex<Option<Handler>>,
}
impl Port {
    fn new(slot: u32, format: Format) -> Self {
        Self {
            slot,
            format,
            activity: activity::Activity::new(),
            configured: false.into(),
            playback_verified: false.into(),
            online: false.into(),
            closed: false.into(),
            socket: Mutex::new(None),
            callback: Mutex::new(None),
        }
    }
    fn process(&self, frames: &mut [f32]) {
        if let Ok(mut lock) = self.callback.try_lock()
            && let Some(f) = lock.as_mut()
        {
            f(frames);
        }
    }
    fn close(&self) {
        self.closed.store(true, Release);
        if let Ok(mut socket) = self.socket.lock() {
            self.online.store(false, Release);
            if let Some(s) = socket.take() {
                let _ = s.shutdown(Shutdown::Both);
            }
        }
    }
}
// A graph binding outlives one USB connection. Only its rate adapter is
// replaced when the user explicitly changes this terminal's format.
struct Binding {
    port: Mutex<Arc<Port>>,
    callback: Arc<Mutex<Handler>>,
}
impl Binding {
    fn install(&self, port: &Arc<Port>) -> Result<(), String> {
        let callback = self.callback.clone();
        let mut target = port.callback.lock().map_err(|e| e.to_string())?;
        if target.is_some() {
            return Err("fw.err_busyChannel".into());
        }
        *target = Some(resample::adapt(
            port.format.rate,
            capture(port.slot),
            move |frames| {
                if let Ok(mut f) = callback.try_lock() {
                    f(frames);
                }
            },
        ));
        Ok(())
    }
}
pub struct Link(Arc<Binding>);
impl Link {
    pub fn connected(&self) -> bool {
        match self.0.port.try_lock() {
            Ok(port) => port.online.load(Acquire),
            // Retuning holds the control lock until commit or rollback.
            Err(std::sync::TryLockError::WouldBlock) => true,
            Err(_) => false,
        }
    }
}
impl Drop for Binding {
    fn drop(&mut self) {
        if let Ok(port) = self.port.get_mut()
            && let Ok(mut cb) = port.callback.lock()
        {
            *cb = None;
        }
    }
}
struct Attached {
    binding: std::sync::Weak<Binding>,
    port: Arc<Port>,
    worker: Option<std::thread::JoinHandle<()>>,
}
impl Drop for Attached {
    fn drop(&mut self) {
        self.port.close();
        if let Some(h) = self.worker.take() {
            let _ = h.join();
        }
    }
}
impl Attached {
    fn start(slot: u32, format: Format) -> Result<Self, String> {
        Self::start_until(slot, format, Instant::now() + Duration::from_secs(15))
    }
    fn start_until(slot: u32, format: Format, deadline: Instant) -> Result<Self, String> {
        if Instant::now() >= deadline {
            return Err("fw.err_usbTimeout".into());
        }
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
        let tcp = listener.local_addr().map_err(|e| e.to_string())?.port();
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let token = format!(
            "fw-{:016x}{:08x}",
            getrandom::u64().map_err(|e| e.to_string())?,
            getrandom::u32().map_err(|e| e.to_string())?
        );
        let port = Arc::new(Port::new(slot, format));
        let thread_port = port.clone();
        let secret = token.clone();
        let worker = std::thread::spawn(move || {
            let until = (Instant::now() + Duration::from_secs(12)).min(deadline);
            while Instant::now() < until && !thread_port.closed.load(Acquire) {
                match listener.accept() {
                    Ok((socket, _)) => {
                        let _ = protocol::serve(socket, &secret, thread_port.clone());
                        if thread_port.socket.lock().is_ok_and(|s| s.is_some()) {
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5))
                    }
                    _ => break,
                }
            }
            thread_port.close();
        });
        let result = Self {
            binding: Default::default(),
            port,
            worker: Some(worker),
        };
        attach(slot, tcp, &token, deadline)?;
        if !result.port.online.load(Acquire) {
            return Err(format!("fw.err_offline|{}", label(slot)));
        }
        Ok(result)
    }
}
#[derive(Default)]
pub struct Hub(Mutex<BTreeMap<u32, Attached>>);
impl Hub {
    pub fn sync(
        &self,
        slots: &[u32],
        formats: &[Format],
        repair: &[u32],
    ) -> Result<Vec<u32>, String> {
        let ids: BTreeSet<_> = slots.iter().copied().collect();
        if ids.len() != slots.len()
            || formats.len() != slots.len()
            || repair.len() > ids.len()
            || repair.iter().any(|id| !ids.contains(id))
            || !formats.iter().all(|f| f.valid())
            || !ids.contains(&1)
            || !ids.contains(&MIC)
            || !ids.iter().all(|n| (1..=MAX_SLOT).contains(n))
        {
            return Err("fw.err_channels".into());
        }
        let mut current = self.0.lock().map_err(|e| e.to_string())?;
        current.retain(|_, a| a.port.online.load(Acquire));
        let changed: Vec<_> = slots
            .iter()
            .zip(formats)
            .filter_map(|(id, f)| {
                current
                    .get(id)
                    .filter(|a| {
                        (a.port.format != *f && a.port.format.alternate_pcm24() != Some(*f))
                            || repair.contains(id)
                    })
                    .map(|_| *id)
            })
            .collect();
        if !changed.is_empty() {
            for id in &changed {
                if current[id]
                    .port
                    .callback
                    .lock()
                    .map_err(|e| e.to_string())?
                    .is_some()
                {
                    return Err("fw.err_stop".into());
                }
            }
            for id in &changed {
                current.remove(id);
            }
            // Do not mistake a stale Windows endpoint for the replacement.
            let until = Instant::now() + Duration::from_secs(5);
            while crate::audio::devices()?
                .sockets
                .keys()
                .any(|id| changed.contains(id))
            {
                if Instant::now() >= until {
                    return Err("fw.err_releaseTimeout".into());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        let mut check = Vec::new();
        for (id, format) in slots.iter().zip(formats) {
            if let std::collections::btree_map::Entry::Vacant(e) = current.entry(*id) {
                e.insert(Attached::start(*id, *format)?);
                if format.alternate_playback(*id).is_some() {
                    check.push(*id);
                }
            }
        }
        // Close only this instance's TCP connections. Never detach other USB devices.
        current.retain(|id, _| ids.contains(id));
        Ok(check)
    }
    #[cfg(windows)]
    pub fn recent_packets(&self, slot: u32) -> bool {
        self.0.try_lock().is_ok_and(|ports| {
            ports
                .get(&slot)
                .is_some_and(|a| a.port.online.load(Acquire) && a.port.activity.flow().packets)
        })
    }
    #[cfg(windows)]
    pub fn waiting_for_playback(&self, slot: u32) -> bool {
        self.0.try_lock().is_ok_and(|ports| {
            ports.get(&slot).is_some_and(|a| {
                a.port.format.alternate_playback(slot).is_some()
                    && !a.port.playback_verified.load(Acquire)
            })
        })
    }
    pub fn flows(&self) -> BTreeMap<u32, Flow> {
        let Ok(map) = self.0.try_lock() else {
            return BTreeMap::new();
        };
        map.iter()
            .filter(|(_, a)| a.port.online.load(Acquire))
            .map(|(&id, a)| (id, a.port.activity.flow()))
            .collect()
    }
    pub fn formats(&self) -> Result<BTreeMap<u32, Format>, String> {
        let map = self.0.lock().map_err(|e| e.to_string())?;
        Ok(map
            .iter()
            .filter(|(_, a)| a.port.online.load(Acquire))
            .map(|(&id, a)| (id, a.port.format))
            .collect())
    }
    pub fn bind(
        &self,
        id: u32,
        callback: impl FnMut(&mut [f32]) + Send + 'static,
    ) -> Result<Link, String> {
        let mut map = self.0.lock().map_err(|e| e.to_string())?;
        let attached = map
            .get_mut(&id)
            .filter(|a| a.port.online.load(Acquire))
            .ok_or_else(|| format!("fw.err_connection|{}", label(id)))?;
        if attached.binding.upgrade().is_some() {
            return Err("fw.err_busyChannel".into());
        }
        let binding = Arc::new(Binding {
            port: Mutex::new(attached.port.clone()),
            callback: Arc::new(Mutex::new(Box::new(callback))),
        });
        binding.install(&attached.port)?;
        attached.binding = Arc::downgrade(&binding);
        Ok(Link(binding))
    }
}
#[cfg(not(windows))]
fn attach(_: u32, _: u16, _: &str, _: Instant) -> Result<(), String> {
    Err("fw.err_virtualPlatform".into())
}
#[cfg(windows)]
fn attach(slot: u32, port: u16, token: &str, until: Instant) -> Result<(), String> {
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };
    let path =
        std::path::PathBuf::from(std::env::var_os("ProgramFiles").ok_or("fw.err_programFiles")?)
            .join("USBip")
            .join("usbip.exe");
    if !path.is_file() {
        return Err("fw.err_driverMissing".into());
    }
    let mut cmd = Command::new(path);
    let mut child = cmd
        .args([
            "--tcp-port",
            &port.to_string(),
            "attach",
            "-r",
            "127.0.0.1",
            "-b",
            token,
            "--serial",
            &format!("FWIRE{slot:04}"),
            "--once",
        ])
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("USB/IP — {e}"))?;
    loop {
        if let Some(code) = child.try_wait().map_err(|e| e.to_string())? {
            return if code.success() {
                Ok(())
            } else {
                Err(format!("fw.err_attachFailed|{}|{code}", label(slot)))
            };
        }
        if Instant::now() > until {
            let _ = child.kill();
            let _ = child.wait();
            return Err("fw.err_usbTimeout".into());
        }
        std::thread::sleep(Duration::from_millis(30));
    }
}
