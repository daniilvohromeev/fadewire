//! Replace one terminal on a blocking worker, keeping the other USB and
//! WASAPI streams, processing, mute gates and OBS listener alive.
use super::*;
use crate::endpoints::Devices;

#[derive(serde::Serialize)]
pub struct Retuned {
    devices: Devices,
    restored: bool,
}

fn replace(slot: u32, format: Format, restoring: bool) -> Result<(Attached, Devices), String> {
    let until = Instant::now() + Duration::from_secs(5);
    while crate::audio::devices()?.sockets.contains_key(&slot) {
        if Instant::now() >= until {
            return Err("fw.err_releaseTimeout".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let next = Attached::start(slot, format)?;
    let until = Instant::now() + Duration::from_secs(8);
    loop {
        let devices = crate::audio::devices()?;
        if !next.port.online.load(Acquire) {
            return Err(format!("fw.err_offline|{}", label(slot)));
        }
        if devices.sockets.contains_key(&slot)
            && devices
                .windows_formats
                .get(&slot)
                .is_some_and(|win| win.matches(format))
        {
            return Ok((next, devices));
        }
        if Instant::now() >= until {
            // An unreadable property should not take a previously working
            // terminal offline. Do not persist a new format in this case.
            if restoring
                && devices.sockets.contains_key(&slot)
                && !devices.windows_formats.contains_key(&slot)
            {
                return Ok((next, devices));
            }
            return Err("fw.err_deviceFormat".into());
        }
        std::thread::sleep(Duration::from_millis(180));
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
        mut open: impl FnMut(u32, Format) -> Result<(Attached, Devices), String>,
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
        let ((mut next, mut devices), restored) = match open(slot, format) {
            Ok(pair) => (pair, false),
            Err(_) => (
                open(slot, previous).map_err(|_| "fw.err_formatRecovery")?,
                true,
            ),
        };
        if let (Some(b), Some(current)) = (&binding, control.as_mut()) {
            b.install(&next.port)?;
            next.binding = Arc::downgrade(b);
            **current = next.port.clone();
        }
        ports.insert(slot, next);
        devices.formats = ports
            .iter()
            .filter(|(_, a)| a.port.online.load(Acquire))
            .map(|(&id, a)| (id, a.port.format))
            .collect();
        Ok(Retuned { devices, restored })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    fn attached(slot: u32, format: Format) -> Attached {
        let port = Arc::new(Port::new(slot, format));
        port.online.store(true, Release);
        Attached {
            port,
            worker: None,
            binding: Default::default(),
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
                Ok((attached(id, f), Devices::default()))
            })
            .unwrap();
        assert_eq!(report.devices.formats[&1], next);
        assert!(!report.restored);
        game.0.port.lock().unwrap().process(&mut [0.2; 882]);
        assert_eq!(count.load(Acquire), 480);
        let rollback = hub
            .replace_one(1, Format::default(), |id, f| {
                if f == next {
                    Ok((attached(id, f), Devices::default()))
                } else {
                    Err("rejected".into())
                }
            })
            .unwrap();
        assert!(rollback.restored);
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
