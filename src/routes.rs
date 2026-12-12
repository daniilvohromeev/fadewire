use crate::{
    bridge,
    driver::{MAX_SLOT, MIC, STREAM},
    endpoints::Devices,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

#[derive(Deserialize, Clone, Debug)]
pub struct Channel {
    pub slot: u32,
    pub targets: Vec<String>,
    pub copies: Vec<String>,
    pub denoise: bool,
    pub spatial: f32,
    pub angle: i32,
}
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MicMode {
    Virtual,
    StreamOnly,
    Original,
}
#[derive(Deserialize, Clone)]
pub struct Routes {
    pub channels: Vec<Channel>,
    pub microphone: String,
    pub mic_mode: MicMode,
    pub stream: String,
    pub echo: bool,
    pub echo_delay: u32,
    pub monitor: String,
}
/// Snapshot of the opened graph. The UI must not infer the destination of live
/// audio from the presence of a device that arrived *after* stream startup.
#[derive(Debug, Serialize, PartialEq)]
pub struct Opened {
    pub targets: Vec<Vec<String>>,
    pub slots: BTreeMap<u32, String>,
    pub copies: Vec<u32>,
    pub missing: Vec<u32>,
    pub mic_path: &'static str,
    pub stream: String,
}
#[derive(Debug)]
pub struct Plan {
    pub sources: Vec<(usize, String)>,
    pub sinks: Vec<(usize, String, Vec<usize>)>,
    pub mic: usize,
    pub missing: Vec<u32>,
}
impl Plan {
    pub fn snapshot(&self, r: &Routes, d: &Devices) -> Opened {
        let mut targets = vec![Vec::new(); r.channels.len()];
        let mut slots = BTreeMap::new();
        let mut copies = vec![];
        let mut stream = String::new();
        let mut mic_path = if r.microphone.is_empty() {
            "none"
        } else if r.mic_mode == MicMode::Original {
            "original"
        } else {
            "stream_only"
        };
        for (i, source) in &self.sources {
            let slot = r.channels[*i].slot;
            if *i == self.mic {
                continue;
            }
            if source.starts_with("App · ") {
                if !copies.contains(&slot) {
                    copies.push(slot);
                }
            } else if let Some(pair) = d.sockets.get(&slot) {
                slots.insert(slot, pair.render.clone());
            }
        }
        for (side, key, indices) in &self.sinks {
            match side {
                0 => {
                    for &i in indices {
                        targets[i].push(key.clone());
                    }
                }
                1 => stream.clone_from(key),
                2 => mic_path = "virtual",
                _ => unreachable!(),
            }
        }
        Opened {
            targets,
            slots,
            copies,
            missing: self.missing.clone(),
            mic_path,
            stream,
        }
    }
}
impl Routes {
    pub fn plan(&self, d: &Devices) -> Result<Plan, String> {
        let n = self.channels.len();
        if !(2..=MAX_SLOT as usize).contains(&n)
            || self.channels[0].slot != 1
            || self.channels[n - 1].slot != MIC
        {
            return Err("Нужны канал игры и микрофон".into());
        }
        let mic = n - 1;
        let mut sources = vec![];
        let mut sinks: BTreeMap<String, (usize, Vec<usize>)> = BTreeMap::new();
        let mut missing = vec![];
        let mut slots = HashSet::new();
        let mut seen = HashSet::new();
        if self.mic_mode == MicMode::Original && self.microphone.is_empty() {
            return Err("Для эффекта выберите физический микрофон".into());
        }
        if self.echo_delay > 200 {
            return Err("Задержка эха до 200 мс".into());
        }
        let mut add = |side: usize, name: &str, i: usize| -> Result<(), String> {
            let entry = sinks.entry(name.into()).or_insert_with(|| (side, vec![]));
            if side != entry.0 || entry.1.contains(&i) {
                return Err("Проверьте повторное назначение выхода".into());
            }
            entry.1.push(i);
            Ok(())
        };
        let stream = if self.stream == "virtual" {
            d.sockets
                .get(&STREAM)
                .map(|p| p.render.as_str())
                .filter(|s| !s.is_empty())
                .ok_or("Виртуальный выход стрима не установлен")?
        } else if self.stream.is_empty()
            || self.stream == bridge::ENDPOINT
            || d.outputs.contains(&self.stream)
        {
            &self.stream
        } else {
            return Err("Выход стрима недоступен".into());
        };
        for (i, c) in self.channels.iter().enumerate() {
            if !slots.insert(c.slot)
                || c.slot == STREAM
                || !(1..=MAX_SLOT).contains(&c.slot)
                || !(0.0..=1.).contains(&c.spatial)
                || !(15..=75).contains(&c.angle)
            {
                return Err("Проверьте параметры канала".into());
            }
            if c.targets.iter().any(|id| !d.outputs.contains(id)) {
                return Err("Выберите физическое устройство воспроизведения".into());
            }
            if i == mic {
                if !c.copies.is_empty() {
                    return Err("Программы нельзя переносить на микрофон".into());
                }
                if self.microphone.is_empty() {
                    continue;
                }
                if !d.inputs.contains(&self.microphone) {
                    return Err("Выберите доступный физический микрофон".into());
                }
                sources.push((mic, self.microphone.clone()));
                if self.mic_mode == MicMode::Virtual {
                    let Some(pair) = d
                        .sockets
                        .get(&MIC)
                        .filter(|p| !p.render.is_empty() && !p.capture.is_empty())
                    else {
                        return Err("Микрофон Fadewire недоступен. Проверьте драйвер или выберите «Только микс»".into());
                    };
                    add(2, &pair.render, mic)?;
                }
            } else if let Some(pair) = d
                .sockets
                .get(&c.slot)
                .filter(|p| !p.render.is_empty() && !p.capture.is_empty())
            {
                sources.push((i, pair.capture.clone()));
            } else if !c.copies.is_empty() {
                for name in &c.copies {
                    if !name.starts_with("App · ") || !seen.insert(name) {
                        return Err("Программа уже добавлена в микс".into());
                    }
                    sources.push((i, name.clone()));
                }
            } else {
                missing.push(c.slot);
                continue;
            }
            if i != mic && c.targets.is_empty() && stream.is_empty() {
                return Err(
                    "Для активного микса выберите наушники, колонки или выход стрима".into(),
                );
            }
            for output in &c.targets {
                add(0, output, i)?;
            }
            if !stream.is_empty() {
                add(1, stream, i)?;
            }
        }
        if sources.is_empty() {
            return Err(
                "Нет источников. Проверьте драйвер Fadewire или выберите физический микрофон"
                    .into(),
            );
        }
        if sinks.is_empty() && self.mic_mode != MicMode::Original && self.microphone.is_empty() {
            return Err("Выберите устройство вывода".into());
        }
        let sinks = sinks
            .into_iter()
            .map(|(name, (bus, ids))| (bus, name, ids))
            .collect();
        Ok(Plan {
            sources,
            sinks,
            mic,
            missing,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::endpoints::Pair;
    fn setup() -> (Routes, Devices) {
        let mut d = Devices {
            inputs: vec!["In · USB".into()],
            outputs: vec!["Phones".into(), "Speakers".into()],
            ..Devices::default()
        };
        let mut channels = vec![];
        for slot in [1, 37, 5] {
            d.sockets.insert(
                slot,
                Pair {
                    capture: format!("In · c{slot}"),
                    render: format!("r{slot}"),
                },
            );
            channels.push(Channel {
                slot,
                targets: match slot {
                    1 => d.outputs.clone(),
                    5 => vec![],
                    _ => vec!["Phones".into()],
                },
                copies: vec![],
                denoise: false,
                angle: 30,
                spatial: 0.,
            });
        }
        (
            Routes {
                channels,
                microphone: d.inputs[0].clone(),
                mic_mode: MicMode::Virtual,
                stream: bridge::ENDPOINT.into(),
                echo: false,
                echo_delay: 0,
                monitor: "Phones".into(),
            },
            d,
        )
    }
    #[test]
    fn one_source_per_mix_many_sinks_no_master_endpoint() {
        let (r, d) = setup();
        let p = r.plan(&d).unwrap();
        assert_eq!(
            p.sources,
            [
                (0, "In · c1".into()),
                (1, "In · c37".into()),
                (2, "In · USB".into())
            ]
        );
        assert!(p.sinks.contains(&(0, "Phones".into(), vec![0, 1])));
        assert!(p.sinks.contains(&(0, "Speakers".into(), vec![0])));
        assert!(
            p.sinks
                .contains(&(1, bridge::ENDPOINT.into(), vec![0, 1, 2]))
        );
        assert!(p.sinks.contains(&(2, "r5".into(), vec![2])));
        assert_eq!(p.sinks.len(), 4);
    }
    #[test]
    fn rejects_virtual_monitor_wrong_mic_and_duplicate() {
        let (mut r, d) = setup();
        r.channels[0].targets.push("r37".into());
        assert!(r.plan(&d).is_err());
        r.channels[0].targets.pop();
        r.microphone = "In · c1".into();
        assert!(r.plan(&d).is_err());
        r.microphone = d.inputs[0].clone();
        r.channels[1].slot = 1;
        assert!(r.plan(&d).is_err());
    }
    #[test]
    fn dozens_of_mixes_do_not_alias_existing_endpoints() {
        let (mut r, mut d) = setup();
        for id in 100..140 {
            let mut channel = r.channels[0].clone();
            channel.slot = id;
            r.channels.insert(r.channels.len() - 1, channel);
            d.sockets.insert(
                id,
                Pair {
                    capture: format!("In · c{id}"),
                    render: format!("r{id}"),
                },
            );
        }
        let p = r.plan(&d).unwrap();
        assert_eq!(p.sources.len(), 43);
        assert_eq!(
            p.sinks.iter().find(|x| x.1 == "Phones").unwrap().2.len(),
            42
        );
        assert_eq!(
            p.sinks.iter().find(|x| x.1 == "Speakers").unwrap().2.len(),
            41
        );
        assert_eq!(p.sinks.iter().find(|x| x.0 == 2).unwrap().2, [42]);
        assert!(p.missing.is_empty());
    }
    #[test]
    fn opened_graph_is_not_a_device_inventory() {
        let (mut r, mut d) = setup();
        d.sockets.remove(&37);
        r.channels[1].copies = vec!["App · browser.exe".into(), "App · game.exe".into()];
        let p = r.plan(&d).unwrap();
        let opened = p.snapshot(&r, &d);
        d.sockets.insert(
            37,
            Pair {
                capture: "In · added".into(),
                render: "new".into(),
            },
        );
        assert_eq!(opened.mic_path, "virtual");
        assert_eq!(opened.copies, [37]);
        assert_eq!(opened.slots.len(), 1);
        assert_eq!(opened.slots[&1], "r1");
        assert_eq!(opened.targets[0], ["Phones", "Speakers"]);
        assert!(opened.targets[2].is_empty());
        assert_eq!(opened.stream, bridge::ENDPOINT);
        r.mic_mode = MicMode::StreamOnly;
        r.channels[1].copies.clear();
        let reopened = r.plan(&d).unwrap().snapshot(&r, &d);
        assert_eq!(reopened.mic_path, "stream_only");
        assert!(reopened.copies.is_empty());
        assert_eq!(reopened.slots[&37], "new");
    }
    #[test]
    fn reject_game_with_no_output_even_when_microphone_is_active() {
        let (mut r, d) = setup();
        r.stream.clear();
        r.channels[0].targets.clear();
        assert!(r.plan(&d).is_err());
    }
    #[test]
    fn original_mode_does_not_open_a_virtual_mic() {
        let (mut r, mut d) = setup();
        d.sockets.remove(&MIC);
        r.mic_mode = MicMode::Original;
        let p = r.plan(&d).unwrap();
        assert!(!p.sinks.iter().any(|x| x.0 == 2));
        assert_eq!(p.sources.last().unwrap().1, "In · USB");
    }
    #[test]
    fn missing_devices_are_not_silently_substituted() {
        let (mut r, mut d) = setup();
        d.sockets.clear();
        assert!(r.plan(&d).is_err());
        r.mic_mode = MicMode::StreamOnly;
        assert_eq!(r.plan(&d).unwrap().missing, [1, 37]);
        r.channels[0].copies = vec!["App · test.exe".into()];
        assert_eq!(r.plan(&d).unwrap().missing, [37]);
    }
}
