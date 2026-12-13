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
    // Audio clients can be idle. An exact endpoint format is enough
    // without forcing a renderer to send eight packets of silence.
    let win = devices.windows_formats.get(&port.slot);
    if win.is_some_and(|f| f.matches(port.format)) {
        return Some(Confirmation::Windows);
    }
    // A restore must not discard the old connection just because the same
    // optional property is missing or still has the last attempted value.
    if restoring {
        return Some(Confirmation::Restored);
    }
    // PCM32, Float32 and 24 valid bits in a 32-bit container can all
    // produce identical packet sizes. Resolve a conflicting sample type
    // through Windows instead of accepting it on byte count alone.
    let ambiguous = win.is_some_and(|f| {
        f.container == 32
            && port.format.encoding.bytes() == 4
            && (f.bits == 32 || port.format.encoding.precision() == 32)
    });
    if !ambiguous && !capture(port.slot) && port.playback_verified.load(Acquire) {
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
fn replace(
    slot: u32,
    format: Format,
    restoring: bool,
    deadline: Instant,
    explicit: bool,
) -> Result<Replacement, String> {
    let release = (Instant::now() + Duration::from_secs(3)).min(deadline);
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
        // An explicitly requested change can leave Windows pointing at a
        // previous device format. Update only that validated virtual terminal,
        // never as a side effect of boot, probing, or rollback.
        #[cfg(windows)]
        if explicit
            && !restoring
            && confirmation(&next.port, &current, false).is_none()
            && next.port.online.load(Acquire)
            && let Some(id) = current.sockets.get(&slot)
            && let Some(previous) = current.windows_formats.get(&slot).copied()
            && crate::endpoints::shared::can_reconcile(slot, format, previous)
        {
            let selected = crate::endpoints::shared::reconcile(id, slot, format, previous)?;
            current.windows_formats.insert(slot, selected);
        }
        #[cfg(not(windows))]
        let _ = explicit;
        let proof = confirmation(&next.port, &current, restoring).ok_or("fw.err_deviceFormat")?;
        return Ok((next, current, proof));
    }
}
fn try_layouts<T>(
    format: Format,
    mut open: impl FnMut(Format) -> Result<T, String>,
) -> Result<T, String> {
    match open(format) {
        Err(e)
            if matches!(
                e.as_str(),
                "fw.err_deviceFormat" | "fw.err_formatUnsupported"
            ) || e.starts_with("fw.err_offline|") =>
        {
            if let Some(alternate) = format.alternate_pcm24() {
                // Only report a permanent rejection if both layouts got
                // that verdict. A timeout on either layout stays retryable.
                match open(alternate) {
                    Err(last) if last == "fw.err_formatUnsupported" => Err(e),
                    other => other,
                }
            } else {
                Err(e)
            }
        }
        result => result,
    }
}
impl Hub {
    // Check only 24-bit render endpoints created during this connection.
    // Probe them together. Never re-open another live strip, Mic or Stream.
    pub fn verify_new_playback(&self, list: Devices, slots: &[u32]) -> Result<Devices, String> {
        self.check_new(list, slots, |id, f, restoring| {
            replace(id, f, restoring, Instant::now() + BUDGET, false)
        })
    }
    fn check_new(
        &self,
        mut list: Devices,
        slots: &[u32],
        mut reopen: impl FnMut(u32, Format, bool) -> Result<Replacement, String>,
    ) -> Result<Devices, String> {
        if slots.is_empty() {
            return Ok(list);
        }
        let pending: Vec<_> = {
            let map = self.0.lock().map_err(|e| e.to_string())?;
            slots
                .iter()
                .filter_map(|&id| {
                    let a = map.get(&id)?;
                    let alternate = a.port.format.alternate_playback(id)?;
                    Some((id, a.port.clone(), alternate))
                })
                .collect()
        };
        let until = Instant::now() + Duration::from_millis(1400);
        #[cfg(windows)]
        for (id, port, _) in &pending {
            if confirmation(port, &list, false).is_none()
                && let Some(endpoint) = list.sockets.get(id)
            {
                probe(port, endpoint, until);
            }
        }
        while Instant::now() < until
            && pending.iter().any(|(id, p, _)| {
                list.sockets.contains_key(id)
                    && p.online.load(Acquire)
                    && confirmation(p, &list, false).is_none()
            })
        {
            std::thread::sleep(Duration::from_millis(10));
        }
        let mut checks = BTreeMap::new();
        for (slot, port, alternate) in pending {
            if confirmation(&port, &list, false).is_some() {
                checks.insert(slot, true);
                continue;
            }
            // The first layout did not carry frames. Try its alternative just
            // once, keeping the previous format if the replacement fails.
            let mut restoring = false;
            let outcome = self.replace_one(slot, alternate, |id, f| {
                let result = reopen(id, f, restoring);
                restoring = true;
                result
            })?;
            checks.insert(
                slot,
                !outcome.restored && outcome.confirmation != Confirmation::Restored,
            );
            list = outcome.devices;
        }
        list.playback_checks = checks;
        Ok(list)
    }
    pub fn retune(
        &self,
        slot: u32,
        format: Format,
        on_restore: impl Fn(),
    ) -> Result<Retuned, String> {
        let mut restoring = false;
        self.replace_one(slot, format, |id, requested| {
            let deadline = Instant::now() + BUDGET;
            if restoring {
                on_restore();
                return replace(id, requested, true, deadline, false);
            }
            restoring = true;
            try_layouts(requested, |f| replace(id, f, false, deadline, true))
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
        if next.port.format.alternate_playback(slot).is_some() && !restored {
            devices
                .playback_checks
                .insert(slot, confirmation != Confirmation::Restored);
        }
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
    fn cold_game_allows_an_idle_matching_endpoint_but_rechecks_a_new_connection() {
        let f = Format {
            encoding: format::Encoding::Pcm24,
            rate: 48000,
        };
        let hub = Hub::default();
        let initial = attached(1, f);
        let mut d = inventory_with(1);
        d.windows_formats.insert(
            1,
            crate::endpoints::wave::DeviceFormat {
                rate: 48000,
                channels: 2,
                bits: 24,
                container: 32,
                float: false,
            },
        );
        assert_eq!(
            confirmation(&initial.port, &d, false),
            Some(Confirmation::Windows)
        );
        assert!(!initial.port.playback_verified.load(Acquire));
        hub.0.lock().unwrap().insert(1, initial);
        let good = hub
            .check_new(d, &[1], |_, _, _| panic!("reopened a working endpoint"))
            .unwrap();
        assert_eq!(good.playback_checks.get(&1), Some(&true));
        // A new connection has no evidence from the previous boot.
        let next = attached(1, f);
        let mut good = good;
        let old = good.windows_formats.get_mut(&1).unwrap();
        old.bits = 16;
        old.container = 16;
        assert!(confirmation(&next.port, &good, false).is_none());
        next.port.online.store(false, Release);
        hub.0.lock().unwrap().insert(1, next);
        let mut attempts = 0;
        let result = hub
            .check_new(good, &[1], |id, wide, restoring| {
                attempts += 1;
                assert!(!restoring);
                assert_eq!(wide.encoding, format::Encoding::Pcm24In32);
                assert_eq!(wide.rate, 48000);
                let fresh = attached(id, wide);
                fresh.port.playback_verified.store(true, Release);
                let list = inventory_with(id);
                let check = confirmation(&fresh.port, &list, false).unwrap();
                Ok((fresh, list, check))
            })
            .unwrap();
        assert_eq!(attempts, 1);
        assert!(result.playback_checks[&1]);
        assert_eq!(result.formats[&1].encoding.precision(), 24);
        assert_eq!(result.formats[&1].packet(), 384);
    }
    #[test]
    fn idle_24_bit_channels_accept_valid_precision_without_a_silent_stream() {
        for slot in [1, 2, 3, 4] {
            let f = Format {
                encoding: format::Encoding::Pcm24,
                rate: 48000,
            };
            for mode in [f, f.alternate_playback(slot).unwrap()] {
                let port = Port::new(slot, mode);
                port.online.store(true, Release);
                let mut d = inventory_with(slot);
                assert_eq!(confirmation(&port, &d, false), None);
                port.configured.store(true, Release);
                assert_eq!(
                    confirmation(&port, &d, false),
                    Some(Confirmation::Configured)
                );
                for container in [24, 32] {
                    d.windows_formats.insert(
                        slot,
                        crate::endpoints::wave::DeviceFormat {
                            rate: 48000,
                            bits: 24,
                            channels: 2,
                            container,
                            float: false,
                        },
                    );
                    assert_eq!(confirmation(&port, &d, false), Some(Confirmation::Windows));
                }
                d.windows_formats.get_mut(&slot).unwrap().bits = 16;
                assert_eq!(confirmation(&port, &d, false), None);
                port.playback_verified.store(true, Release);
                assert_eq!(confirmation(&port, &d, false), Some(Confirmation::Playback));
                d.sockets.clear();
                assert_eq!(confirmation(&port, &d, false), None);
            }
        }
    }
    #[test]
    fn pcm32_switch_checks_precision_even_when_old_packets_have_the_same_size() {
        let requested = Format {
            encoding: format::Encoding::Pcm32,
            rate: 48000,
        };
        for slot in [1, 2, 3] {
            let port = attached(slot, requested);
            let mut list = inventory_with(slot);
            let exact = crate::endpoints::wave::DeviceFormat {
                rate: 48000,
                channels: 2,
                bits: 32,
                container: 32,
                float: false,
            };
            for old in [
                crate::endpoints::wave::DeviceFormat { bits: 24, ..exact },
                crate::endpoints::wave::DeviceFormat {
                    float: true,
                    ..exact
                },
            ] {
                list.windows_formats.insert(slot, old);
                for packets in [false, true] {
                    port.port.playback_verified.store(packets, Release);
                    assert_eq!(confirmation(&port.port, &list, false), None);
                    assert!(crate::endpoints::shared::can_reconcile(
                        slot, requested, old
                    ));
                }
            }
            port.port.playback_verified.store(false, Release);
            list.windows_formats.insert(slot, exact);
            assert_eq!(
                confirmation(&port.port, &list, false),
                Some(Confirmation::Windows)
            );
        }
    }

    #[test]
    fn only_a_definitive_rejection_of_every_layout_hides_a_format() {
        let request = Format {
            encoding: format::Encoding::Pcm24,
            rate: 48000,
        };
        for (first, last, expected) in [
            (
                "fw.err_deviceFormat",
                "fw.err_formatUnsupported",
                "fw.err_deviceFormat",
            ),
            (
                "fw.err_formatUnsupported",
                "fw.err_endpointTimeout",
                "fw.err_endpointTimeout",
            ),
            (
                "fw.err_formatUnsupported",
                "fw.err_formatUnsupported",
                "fw.err_formatUnsupported",
            ),
        ] {
            let error = try_layouts::<()>(request, |f| {
                Err(if f == request { first } else { last }.to_owned())
            })
            .unwrap_err();
            assert_eq!(error, expected);
        }
    }

    #[test]
    fn retry_changes_only_pcm24_container_and_never_changes_capture_or_sample_rate() {
        let f = Format {
            encoding: format::Encoding::Pcm24,
            rate: 48000,
        };
        for id in [1, 2, 3, 4, 7] {
            let mut tried = vec![];
            let layout = try_layouts(f, |x| {
                tried.push(x);
                if x == f {
                    Err("fw.err_deviceFormat".into())
                } else {
                    Ok(x)
                }
            })
            .unwrap();
            assert_eq!(tried.len(), 2);
            assert_eq!(layout.encoding.precision(), 24);
            assert_eq!(layout.rate, f.rate);
            assert_eq!(layout.alternate_playback(id), Some(f));
        }
        for (id, source) in [(MIC, f), (STREAM, f), (1, Format::default())] {
            assert_eq!(source.alternate_playback(id), None);
        }
        let mut calls = 0;
        assert!(
            try_layouts::<()>(f, |_| {
                calls += 1;
                Err("fw.err_releaseTimeout".into())
            })
            .is_err()
        );
        assert_eq!(calls, 1);
    }
    #[test]
    fn both_capture_layouts_must_fail_before_rejecting_pcm24() {
        let requested = Format {
            encoding: format::Encoding::Pcm24,
            rate: 48000,
        };
        for id in [MIC, STREAM] {
            let mut tried = vec![];
            let actual = try_layouts(requested, |f| {
                assert!(capture(id));
                tried.push(f);
                if f == requested {
                    Err("fw.err_formatUnsupported".to_owned())
                } else {
                    Ok(f)
                }
            })
            .unwrap();
            assert_eq!(actual.encoding, format::Encoding::Pcm24In32);
            assert_eq!(tried.len(), 2);
            assert!(requested.alternate_playback(id).is_none());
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
    fn live_mic_and_stream_retune_independently_at_the_48khz_mix_clock() {
        use format::Encoding::*;
        for (slot, other) in [(MIC, STREAM), (STREAM, MIC)] {
            let hub = Hub::default();
            for id in [slot, other] {
                hub.0
                    .lock()
                    .unwrap()
                    .insert(id, attached(id, Format::default()));
            }
            let independent = hub.bind(other, |x| x.fill(-0.25)).unwrap();
            let original = independent.0.port.lock().unwrap().clone();
            let count = Arc::new(AtomicUsize::new(0));
            let seen = count.clone();
            let link = hub
                .bind(slot, move |x| {
                    seen.fetch_add(x.len() / 2, Release);
                    x.fill(0.5);
                })
                .unwrap();
            for (encoding, rate) in [
                (Pcm24, 48000),
                (Pcm32, 48000),
                (Pcm24In32, 48000),
                (Pcm16, 48000),
                (Pcm16, 44100),
                (Pcm16, 16000),
                (Pcm24, 96000),
            ] {
                let target = Format { encoding, rate };
                let report = hub
                    .replace_one(slot, target, |id, f| {
                        let mut still_playing = [0.; 960];
                        original.process(&mut still_playing);
                        assert!(still_playing.iter().all(|&s| s == -0.25));
                        let fresh = attached(id, f);
                        let mut devices = inventory_with(id);
                        devices.windows_formats.insert(
                            id,
                            crate::endpoints::wave::DeviceFormat {
                                rate,
                                channels: 2,
                                bits: u16::from(encoding.precision()),
                                container: (encoding.bytes() * 8) as u16,
                                float: false,
                            },
                        );
                        let proof = confirmation(&fresh.port, &devices, false).unwrap();
                        Ok((fresh, devices, proof))
                    })
                    .unwrap();
                assert!(!report.restored);
                assert_eq!(report.devices.formats[&slot], target);
                assert_eq!(report.devices.formats[&other], Format::default());
                assert!(Arc::ptr_eq(&original, &independent.0.port.lock().unwrap()));
                let mut out = vec![0.; rate as usize / 50];
                link.0.port.lock().unwrap().process(&mut out);
                assert_eq!(count.swap(0, Release), 480);
                assert!((out.last().unwrap() - 0.5).abs() < 0.0001);
            }
        }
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
