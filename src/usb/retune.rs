//! Replace one terminal on a blocking worker, keeping the other USB and
//! WASAPI streams, processing, mute gates and OBS listener alive.
use super::*;
use crate::endpoints::Devices;

#[derive(serde::Serialize)]
pub struct Retuned {
    devices: Devices,
    restored: bool,
    failure: Option<String>,
    confirmation: Confirmation,
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
enum Confirmation {
    Windows,
    Playback,
    Configured,
    Restored,
}

fn confirmation(port: &Port, devices: &Devices, restoring: bool) -> Option<Confirmation> {
    if !port.online.load(Acquire) || !devices.sockets.contains_key(&port.slot) {
        return None;
    }
    let win = devices.windows_formats.get(&port.slot);
    if win.is_some_and(|f| f.matches(port.format)) {
        return Some(Confirmation::Windows);
    }
    // A restore must not discard the old connection just because the same
    // optional property is missing or still has the last attempted value.
    if restoring {
        return Some(Confirmation::Restored);
    }
    if !capture(port.slot) && port.playback_verified.load(Acquire) {
        return Some(Confirmation::Playback);
    }
    // The host selected our single-format USB configuration and enumerated
    // its active endpoint. No stream is required on an idle cable.
    if win.is_none() && port.configured.load(Acquire) {
        return Some(Confirmation::Configured);
    }
    None
}

// One budget covers release, attach and discovery. Never let a slow COM
// device query hold the graph's binding lock indefinitely.
const BUDGET: Duration = Duration::from_secs(9);
const SETTLE: Duration = Duration::from_millis(900);
fn inventory(until: Instant) -> Result<Devices, String> {
    let remaining = until
        .checked_duration_since(Instant::now())
        .ok_or("fw.err_endpointTimeout")?;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::Builder::new()
        .name("format-inventory".into())
        .spawn(move || {
            let _ = tx.send(crate::audio::devices());
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(remaining)
        .map_err(|_| "fw.err_endpointTimeout")?
}

#[cfg(windows)]
fn probe(port: &Arc<Port>, id: &str, until: Instant) {
    // All reads are scoped to this instance. Never start a capture client
    // or play a tone. The detached worker owns no hub or binding locks.
    if capture(port.slot) {
        return;
    }
    let id = id.to_owned();
    let port = port.clone();
    let _ = std::thread::Builder::new()
        .name("format-check".into())
        .spawn(move || {
            if !port.online.load(Acquire) || Instant::now() >= until {
                return;
            }
            if let Ok((_stream, _)) = crate::audio::warm_playback(&id) {
                while Instant::now() < until
                    && port.online.load(Acquire)
                    && !port.playback_verified.load(Acquire)
                {
                    std::thread::sleep(Duration::from_millis(8));
                }
            }
        });
}

type Replacement = (Attached, Devices, Confirmation);
fn replace(slot: u32, format: Format, restoring: bool) -> Result<Replacement, String> {
    let deadline = Instant::now() + BUDGET;
    let release = Instant::now() + Duration::from_secs(3);
    while inventory(release)?.sockets.contains_key(&slot) {
        if Instant::now() >= release {
            return Err("fw.err_releaseTimeout".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let next = Attached::start_until(slot, format, deadline)?;
    loop {
        let devices = inventory(deadline)?;
        if !next.port.online.load(Acquire) {
            return Err(format!("fw.err_offline|{}", label(slot)));
        }
        if let Some(proof) = confirmation(&next.port, &devices, restoring) {
            return Ok((next, devices, proof));
        }
        if !devices.sockets.contains_key(&slot) {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        }
        // The endpoint is already live. Observe this connection directly
        // while allowing one last metadata refresh, not repeated full scans.
        let until = (Instant::now() + SETTLE).min(deadline);
        #[cfg(windows)]
        probe(&next.port, &devices.sockets[&slot], until);
        let mut current = devices;
        let mut refreshed = false;
        while Instant::now() < until {
            if !next.port.online.load(Acquire) {
                return Err(format!("fw.err_offline|{}", label(slot)));
            }
            if let Some(proof) = confirmation(&next.port, &current, restoring) {
                return Ok((next, current, proof));
            }
            if !refreshed && until.saturating_duration_since(Instant::now()) <= SETTLE / 2 {
                refreshed = true;
                if let Ok(updated) = inventory(until) {
                    current = updated;
                }
            } else {
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        let proof = confirmation(&next.port, &current, restoring).ok_or("fw.err_deviceFormat")?;
        return Ok((next, current, proof));
    }
}
impl Hub {
    pub fn retune(
        &self,
        slot: u32,
        format: Format,
        on_restore: impl Fn(),
    ) -> Result<Retuned, String> {
        let mut restoring = false;
        self.replace_one(slot, format, |id, requested| {
            if restoring {
                on_restore();
            }
            let result = replace(id, requested, restoring);
            restoring = true;
            result
        })
    }
    fn replace_one(
        &self,
        slot: u32,
        format: Format,
        mut open: impl FnMut(u32, Format) -> Result<Replacement, String>,
    ) -> Result<Retuned, String> {
        if !(1..=MAX_SLOT).contains(&slot) || !format.valid() {
            return Err("fw.err_channel".into());
        }
        let mut ports = self.0.lock().map_err(|e| e.to_string())?;
        let old = ports.get(&slot).ok_or("fw.err_selectCable")?;
        let previous = old.port.format;
        let binding = old.binding.upgrade();
        let mut control = binding
            .as_ref()
            .map(|b| b.port.lock())
            .transpose()
            .map_err(|e| e.to_string())?;
        // Closing and joining the old USB worker prevents overlapping producers.
        drop(ports.remove(&slot));
        let ((mut next, mut devices, confirmation), failure) = match open(slot, format) {
            Ok(pair) => (pair, None),
            Err(cause) => (
                open(slot, previous).map_err(|_| "fw.err_formatRecovery")?,
                Some(cause),
            ),
        };
        if let (Some(b), Some(current)) = (&binding, control.as_mut()) {
            b.install(&next.port)?;
            next.binding = Arc::downgrade(b);
            **current = next.port.clone();
        }
        let restored = failure.is_some();
        ports.insert(slot, next);
        devices.formats = ports
            .iter()
            .filter(|(_, a)| a.port.online.load(Acquire))
            .map(|(&id, a)| (id, a.port.format))
            .collect();
        Ok(Retuned {
            devices,
            restored,
            failure,
            confirmation,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    fn attached(slot: u32, format: Format) -> Attached {
        let port = Arc::new(Port::new(slot, format));
        port.online.store(true, Release);
        port.configured.store(true, Release);
        Attached {
            port,
            worker: None,
            binding: Default::default(),
        }
    }
    fn inventory_with(slot: u32) -> Devices {
        Devices {
            sockets: [(slot, "test".into())].into(),
            ..Default::default()
        }
    }
    #[test]
    fn pcm16_16khz_accepts_a_missing_property_but_requires_evidence_for_a_conflict() {
        let wire = Format {
            rate: 16000,
            ..Format::default()
        };
        for slot in [1, 2, 3] {
            let port = Port::new(slot, wire);
            let mut list = inventory_with(slot);
            port.online.store(true, Release);
            assert_eq!(confirmation(&port, &list, false), None);
            port.configured.store(true, Release);
            assert_eq!(
                confirmation(&port, &list, false),
                Some(Confirmation::Configured)
            );
            let stale = crate::endpoints::wave::DeviceFormat {
                rate: 48000,
                channels: 2,
                bits: 16,
                container: 16,
                float: false,
            };
            list.windows_formats.insert(slot, stale);
            assert_eq!(confirmation(&port, &list, false), None);
            assert_eq!(
                confirmation(&port, &list, true),
                Some(Confirmation::Restored)
            );
            port.playback_verified.store(true, Release);
            assert_eq!(
                confirmation(&port, &list, false),
                Some(Confirmation::Playback)
            );
            list.windows_formats.get_mut(&slot).unwrap().rate = 16000;
            assert_eq!(
                confirmation(&port, &list, false),
                Some(Confirmation::Windows)
            );
            list.sockets.clear();
            assert_eq!(confirmation(&port, &list, false), None);
            assert_eq!(confirmation(&port, &list, true), None);
            port.online.store(false, Release);
            assert_eq!(confirmation(&port, &inventory_with(slot), false), None);
        }
    }
    #[test]
    fn switch_pcm16_48_to_16_and_back_preserves_mixer_clock() {
        let hub = Hub::default();
        hub.0
            .lock()
            .unwrap()
            .insert(1, attached(1, Format::default()));
        let count = Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        let link = hub
            .bind(1, move |pcm| {
                seen.fetch_add(pcm.len() / 2, Release);
            })
            .unwrap();
        for rate in [16000, 48000, 16000, 48000] {
            let requested = Format {
                rate,
                ..Format::default()
            };
            let result = hub
                .replace_one(1, requested, |slot, f| {
                    let fresh = attached(slot, f);
                    let list = inventory_with(slot);
                    let proof = confirmation(&fresh.port, &list, false).unwrap();
                    Ok((fresh, list, proof))
                })
                .unwrap();
            assert!(!result.restored);
            assert_eq!(result.devices.formats[&1], requested);
            link.0
                .port
                .lock()
                .unwrap()
                .process(&mut vec![0.1; rate as usize / 50]);
            assert_eq!(count.swap(0, Release), 480);
        }
    }
    #[test]
    fn changing_one_live_cable_preserves_the_other_callback_and_rolls_back() {
        let hub = Hub::default();
        for slot in [1, 2] {
            hub.0
                .lock()
                .unwrap()
                .insert(slot, attached(slot, Format::default()));
        }
        let count = Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        let game = hub
            .bind(1, move |pcm| {
                seen.fetch_add(pcm.len() / 2, Release);
            })
            .unwrap();
        let chat = hub.bind(2, |pcm| pcm.fill(0.25)).unwrap();
        let other = chat.0.port.lock().unwrap().clone();
        let next = Format {
            encoding: format::Encoding::Pcm24,
            rate: 44100,
        };
        let report = hub
            .replace_one(1, next, |id, f| {
                assert!(game.connected() && chat.connected());
                let mut pcm = [0.; 96];
                other.process(&mut pcm);
                assert_eq!(pcm, [0.25; 96]);
                Ok((
                    attached(id, f),
                    inventory_with(id),
                    Confirmation::Configured,
                ))
            })
            .unwrap();
        assert_eq!(report.devices.formats[&1], next);
        assert!(!report.restored);
        game.0.port.lock().unwrap().process(&mut [0.2; 882]);
        assert_eq!(count.load(Acquire), 480);
        let rollback = hub
            .replace_one(1, Format::default(), |id, f| {
                if f == next {
                    Ok((
                        attached(id, f),
                        inventory_with(id),
                        Confirmation::Configured,
                    ))
                } else {
                    Err("rejected".into())
                }
            })
            .unwrap();
        assert!(rollback.restored);
        assert_eq!(rollback.failure.as_deref(), Some("rejected"));
        assert_eq!(rollback.devices.formats[&1], next);
        assert!(Arc::ptr_eq(&other, &chat.0.port.lock().unwrap()));
        game.0.port.lock().unwrap().process(&mut [0.2; 882]);
        assert_eq!(count.load(Acquire), 960);
        drop(game);
        assert!(hub.bind(1, |_| {}).is_ok());
    }
    #[test]
    fn failed_restore_is_visible_to_the_engine() {
        let hub = Hub::default();
        hub.0
            .lock()
            .unwrap()
            .insert(MIC, attached(MIC, Format::default()));
        let mic = hub.bind(MIC, |_| {}).unwrap();
        assert!(
            hub.replace_one(
                MIC,
                Format {
                    rate: 96000,
                    ..Format::default()
                },
                |_, _| Err("lost".into())
            )
            .is_err()
        );
        assert!(!mic.connected());
    }
}
