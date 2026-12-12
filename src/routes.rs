//! Exactly one source per strip. Only Fadewire USB playback terminals can feed
//! program strips. The microphone is the sole hardware capture input.
use crate::{
    bridge,
    endpoints::Devices,
    usb::{MAX_SLOT, MIC, STREAM},
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Channel {
    pub slot: u32,
    pub targets: Vec<String>,
    pub denoise: bool,
    pub spatial: f32,
    pub angle: i32,
}
#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Routes {
    pub channels: Vec<Channel>,
    pub microphone: String,
    pub stream: String,
    pub echo: bool,
    pub echo_delay: u32,
    pub monitor: String,
}
#[derive(Debug, Serialize, PartialEq)]
pub struct Opened {
    pub targets: Vec<Vec<String>>,
    pub slots: BTreeMap<u32, String>,
    pub stream: String,
}
#[derive(Debug)]
pub struct Plan {
    pub sinks: Vec<(usize, String, Vec<usize>)>,
    pub mic: usize,
    pub opened: Opened,
}
impl Routes {
    pub fn plan(&self, d: &Devices) -> Result<Plan, String> {
        let n = self.channels.len();
        if !(2..=MAX_SLOT as usize).contains(&n)
            || self.channels[0].slot != 1
            || self.channels[n - 1].slot != MIC
        {
            return Err("Нужны игровой канал и микрофон".into());
        }
        let mic = n - 1;
        if self.echo_delay > 200 {
            return Err("Задержка эха до 200 мс".into());
        }
        let mut slots = BTreeMap::new();
        let mut targets = Vec::new();
        let mut sinks: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        let mut used = HashSet::new();
        for (i, c) in self.channels.iter().enumerate() {
            if !(1..=MAX_SLOT).contains(&c.slot)
                || c.slot == STREAM
                || slots.contains_key(&c.slot)
                || !(0.0..=1.).contains(&c.spatial)
                || !(15..=75).contains(&c.angle)
            {
                return Err("Проверьте параметры канала".into());
            }
            let id = d.sockets.get(&c.slot).ok_or_else(|| {
                format!(
                    "Канал {} не подключён. Проверьте USB/IP.",
                    crate::usb::label(c.slot)
                )
            })?;
            if !used.insert(id) || id.is_empty() || d.outputs.contains(id) || d.inputs.contains(id)
            {
                return Err("Неверное виртуальное устройство".into());
            }
            slots.insert(c.slot, id.clone());
            if i == mic {
                if !c.targets.is_empty() {
                    return Err("Прослушивание микрофона через колонки отключено".into());
                }
                if !self.microphone.is_empty() && !d.inputs.contains(&self.microphone) {
                    return Err("Проверьте физический микрофон".into());
                }
            } else if c.targets.is_empty() {
                return Err("Выберите наушники или колонки в настройках".into());
            }
            let mut unique = HashSet::new();
            for output in &c.targets {
                if !d.outputs.contains(output) || !unique.insert(output) {
                    return Err("Выберите разные физические устройства".into());
                }
                sinks.entry(output.clone()).or_default().push(i);
            }
            targets.push(c.targets.clone());
        }
        let mut sinks: Vec<_> = sinks
            .into_iter()
            .map(|(name, ids)| (0, name, ids))
            .collect();
        if !self.microphone.is_empty() {
            sinks.push((2, "".into(), vec![mic]));
        }
        let stream = match self.stream.as_str() {
            "" => String::new(),
            "virtual" | bridge::ENDPOINT => d
                .sockets
                .get(&STREAM)
                .filter(|s| {
                    !s.is_empty()
                        && !used.contains(s)
                        && !d.outputs.contains(s)
                        && !d.inputs.contains(s)
                })
                .ok_or("Не подключён Fadewire Stream")?
                .clone(),
            _ => return Err("Для трансляции выберите Fadewire Stream или OBS".into()),
        };
        if !stream.is_empty() {
            let sends: Vec<_> = (0..n)
                .filter(|i| *i != mic || !self.microphone.is_empty())
                .collect();
            // The optional WAV bridge has its own output clock. It never replaces
            // the capture endpoint and must not feed back into the monitor.
            if self.stream == bridge::ENDPOINT {
                sinks.push((1, bridge::ENDPOINT.into(), sends.clone()));
            }
            sinks.push((1, stream.clone(), sends));
        }
        Ok(Plan {
            sinks,
            mic,
            opened: Opened {
                targets,
                slots,
                stream,
            },
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> (Routes, Devices) {
        let d = Devices {
            inputs: vec!["In · USB".into()],
            outputs: vec!["Phones".into(), "Speakers".into()],
            sockets: [
                (1, "Game".into()),
                (2, "Chat".into()),
                (5, "Mic".into()),
                (6, "Stream".into()),
            ]
            .into(),
            ..Default::default()
        };
        let channels = [1, 2, 5]
            .into_iter()
            .map(|slot| Channel {
                slot,
                targets: match slot {
                    1 => d.outputs.clone(),
                    2 => vec!["Phones".into()],
                    _ => vec![],
                },
                denoise: false,
                angle: 30,
                spatial: 0.,
            })
            .collect();
        (
            Routes {
                channels,
                microphone: d.inputs[0].clone(),
                stream: "virtual".into(),
                echo: false,
                echo_delay: 0,
                monitor: "Phones".into(),
            },
            d,
        )
    }
    #[test]
    fn one_path_per_output_and_no_master_sink() {
        let (r, d) = setup();
        let p = r.plan(&d).unwrap();
        assert_eq!(p.opened.slots.len(), 3);
        assert_eq!(
            p.sinks,
            [
                (0, "Phones".into(), vec![0, 1]),
                (0, "Speakers".into(), vec![0]),
                (2, "".into(), vec![2]),
                (1, "Stream".into(), vec![0, 1, 2])
            ]
        );
    }
    #[test]
    fn streamer_mode_always_requires_one_virtual_capture() {
        let (mut r, mut d) = setup();
        r.stream = bridge::ENDPOINT.into();
        let p = r.plan(&d).unwrap();
        assert_eq!(p.opened.stream, "Stream");
        assert_eq!(p.sinks.iter().filter(|(bus, _, _)| *bus == 1).count(), 2);
        for id in ["Stream", bridge::ENDPOINT] {
            assert_eq!(
                p.sinks
                    .iter()
                    .filter(|(bus, name, _)| *bus == 1 && name == id)
                    .count(),
                1
            );
        }
        d.sockets.remove(&STREAM);
        assert!(r.plan(&d).is_err());
        r.stream.clear();
        assert!(
            r.plan(&d)
                .unwrap()
                .sinks
                .iter()
                .all(|(bus, _, _)| *bus != 1)
        );
    }
    #[test]
    fn no_fallback_or_duplicate_playback() {
        let (r, d) = setup();
        for bad in ["Phones", "Game", "Mic"] {
            let mut b = r.clone();
            b.channels[0].targets.push(bad.into());
            assert!(b.plan(&d).is_err());
        }
        let mut b = r.clone();
        b.channels[2].targets.push("Phones".into());
        assert!(b.plan(&d).is_err());
        let mut b = r.clone();
        b.stream = "Speakers".into();
        assert!(b.plan(&d).is_err());
        let mut d = d;
        d.sockets.remove(&1);
        assert!(r.plan(&d).is_err());
        assert!(serde_json::from_str::<Channel>(r#"{"slot":1,"copies":["App · Game.exe"],"targets":[],"angle":30,"spatial":0,"denoise":false}"#).is_err());
    }
    #[test]
    fn game_only_never_opens_a_microphone() {
        let (mut r, d) = setup();
        r.microphone.clear();
        r.stream.clear();
        let p = r.plan(&d).unwrap();
        assert!(
            p.sinks
                .iter()
                .all(|(bus, _, indices)| *bus == 0 && !indices.contains(&p.mic))
        );
    }
}
