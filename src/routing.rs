//! Windows persists output preferences separately from live audio sessions.
//! Collect fresh audio PIDs by executable identity. Never route by filename alone.
#[cfg(any(windows, test))]
use crate::sessions::Session;
#[cfg(any(windows, test))]
use std::collections::BTreeSet;

#[derive(serde::Serialize)]
pub struct Receipt {
    pub pids: Vec<u32>,
    pub undo: Option<u32>,
    pub system_default: bool,
    pub probe: Option<Probe>,
}

#[derive(serde::Serialize)]
pub struct Probe {
    pub wasapi_rate: Option<u32>,
    pub packets_before: bool,
    pub packets_after: bool,
}

#[cfg(any(windows, test))]
pub fn processes(sessions: &[Session], id: &str, name: &str) -> Result<Vec<u32>, String> {
    let matches: Vec<_> = sessions
        .iter()
        .filter(|s| s.pid != 0 && s.app_id == id && s.name == name)
        .collect();
    let live = matches.iter().any(|s| s.active);
    let pids: BTreeSet<_> = matches
        .iter()
        .filter(|s| !live || s.active)
        .map(|s| s.pid)
        .collect();
    if pids.is_empty() || !id.starts_with("exe-") {
        return Err("fw.err_refresh".into());
    }
    Ok(pids.into_iter().collect())
}

#[cfg(any(windows, test))]
pub trait Preferences {
    fn get(&self, pid: u32, role: i32) -> Result<String, String>;
    fn set(&self, pid: u32, role: i32, endpoint: &str) -> Result<(), String>;
}

#[cfg(any(windows, test))]
#[derive(Clone)]
pub struct Entry {
    pub pid: u32,
    pub role: i32,
    pub previous: String,
    applied: String,
}

#[cfg(any(windows, test))]
fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

// A drop always pins the validated render endpoint. Defaults are relevant
// only to readback: Windows can report no override for an equivalent choice.
#[cfg(any(windows, test))]
pub struct Defaults {
    pub console: String,
    pub multimedia: String,
}
#[cfg(any(windows, test))]
impl Defaults {
    pub fn follows(&self, role: i32, target: &str) -> bool {
        match role {
            0 => same(&self.console, target),
            1 => same(&self.multimedia, target),
            _ => false,
        }
    }
}

#[cfg(any(windows, test))]
pub fn legacy_selected(
    policy: &impl Preferences,
    pids: &[u32],
    legacy: &[String],
) -> Result<bool, String> {
    if pids.is_empty() || legacy.is_empty() {
        return Ok(false);
    }
    for &pid in pids {
        for role in [0, 1] {
            let current = policy.get(pid, role)?;
            if current.is_empty() || !legacy.iter().any(|id| same(id, &current)) {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

#[cfg(any(windows, test))]
pub fn can_resume(
    policy: &impl Preferences,
    pids: &[u32],
    target: &str,
    previous: &[String],
) -> Result<bool, String> {
    for &pid in pids {
        for role in [0, 1] {
            let current = policy.get(pid, role)?;
            if !current.is_empty()
                && !same(&current, target)
                && !previous.iter().any(|id| same(id, &current))
            {
                return Ok(false);
            }
        }
    }
    Ok(!pids.is_empty())
}

// Snapshot both roles for *all* PIDs before writing. Multiple Chrome
// processes may share one Windows application preference.
#[cfg(any(windows, test))]
pub fn assign(
    policy: &impl Preferences,
    pids: &[u32],
    target: &str,
    defaults: &Defaults,
) -> Result<Vec<Entry>, String> {
    let mut changes = vec![];
    for &pid in pids {
        for role in [1, 0] {
            let previous = policy.get(pid, role)?;
            // A saved route can already point at the destination while a
            // newly spawned audio service still plays on its previous device.
            // Reissue both roles, but keep only real changes for Undo.
            changes.push(Entry {
                pid,
                role,
                previous,
                applied: target.to_owned(),
            });
        }
    }
    for (index, change) in changes.iter_mut().enumerate() {
        // The helper and parent can share a single Windows preference.
        // Do not trigger a second device change when the first PID updated both.
        let result = (|| {
            if index >= 2
                && !same(&change.previous, target)
                && same(&policy.get(change.pid, change.role)?, target)
            {
                return Ok(());
            }
            policy.set(change.pid, change.role, &change.applied)?;
            let observed = policy.get(change.pid, change.role)?;
            // Do not turn an explicit drop into a reset. If Windows
            // normalizes the persisted choice, the live session is still
            // verified independently after the drop.
            if same(&observed, target)
                || (observed.is_empty() && defaults.follows(change.role, target))
            {
                change.applied = observed;
                Ok(())
            } else {
                Err("fw.err_routeRejected".into())
            }
        })();
        if let Err(e) = result {
            // A write can partially succeed. Do not overwrite a later external change.
            if restore(policy, &changes[..=index]).is_err() {
                return Err("fw.err_routePartial".into());
            }
            return Err(e);
        }
    }
    changes.retain(|entry| !same(&entry.previous, &entry.applied));
    Ok(changes)
}

#[cfg(any(windows, test))]
pub fn restore(policy: &impl Preferences, changes: &[Entry]) -> Result<(), String> {
    let mut failed = false;
    for change in changes.iter().rev() {
        let result = (|| {
            let now = policy.get(change.pid, change.role)?;
            if same(&now, &change.previous) {
                return Ok(());
            }
            if !same(&now, &change.applied) {
                return Err("fw.err_routeChanged".to_string());
            }
            policy.set(change.pid, change.role, &change.previous)?;
            if same(&policy.get(change.pid, change.role)?, &change.previous) {
                Ok(())
            } else {
                Err("fw.err_routeRejected".into())
            }
        })();
        failed |= result.is_err();
    }
    if failed {
        Err("fw.err_routeChanged".into())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, collections::HashMap};
    #[derive(Default)]
    struct Mock {
        endpoints: RefCell<HashMap<(u32, i32), String>>,
        reject: Option<(u32, i32)>,
        writes: std::cell::Cell<usize>,
        clears: std::cell::Cell<usize>,
        normalize: Option<String>,
    }
    impl Preferences for Mock {
        fn set(&self, pid: u32, role: i32, endpoint: &str) -> Result<(), String> {
            self.writes.set(self.writes.get() + 1);
            if endpoint.is_empty() {
                self.clears.set(self.clears.get() + 1);
            }
            if self.reject != Some((pid, role)) {
                self.endpoints.borrow_mut().insert(
                    (pid, role),
                    if self.normalize.as_deref() == Some(endpoint) {
                        String::new()
                    } else {
                        endpoint.into()
                    },
                );
            }
            Ok(())
        }
        fn get(&self, pid: u32, role: i32) -> Result<String, String> {
            Ok(self
                .endpoints
                .borrow()
                .get(&(pid, role))
                .cloned()
                .unwrap_or_default())
        }
    }
    fn defaults(name: &str) -> Defaults {
        Defaults {
            console: name.to_owned(),
            multimedia: name.to_owned(),
        }
    }
    #[test]
    fn auto_resume_respects_a_new_manual_output_on_either_role() {
        let m = Mock::default();
        let allowed = ["old-game".to_owned()];
        assert!(can_resume(&m, &[1, 2], "game", &allowed).unwrap());
        m.set(1, 0, "old-game").unwrap();
        m.set(2, 0, "Game").unwrap();
        assert!(can_resume(&m, &[1, 2], "game", &allowed).unwrap());
        m.set(2, 1, "other").unwrap();
        assert!(!can_resume(&m, &[1, 2], "game", &allowed).unwrap());
        assert!(!can_resume(&m, &[], "game", &allowed).unwrap());
    }
    #[test]
    fn migration_requires_both_roles_and_every_process_to_still_use_the_retired_port() {
        let m = Mock::default();
        let retired = ["Retired".to_string()];
        assert!(!legacy_selected(&m, &[1], &retired).unwrap());
        assign(&m, &[1], "retired", &defaults("Game")).unwrap();
        assert!(legacy_selected(&m, &[1], &retired).unwrap());
        assert!(!legacy_selected(&m, &[1, 2], &retired).unwrap());
        m.set(1, 1, "Media").unwrap();
        assert!(!legacy_selected(&m, &[1], &retired).unwrap());
    }
    #[test]
    fn shared_chrome_preference_does_not_repeat_notifications_for_each_pid() {
        #[derive(Default)]
        struct Shared(Mock);
        impl Preferences for Shared {
            fn get(&self, _: u32, role: i32) -> Result<String, String> {
                self.0.get(1, role)
            }
            fn set(&self, _: u32, role: i32, device: &str) -> Result<(), String> {
                self.0.set(1, role, device)
            }
        }
        let shared = Shared::default();
        assign(&shared, &[11], "Chat", &defaults("Game")).unwrap();
        let before = shared.0.writes.get();
        let changes = assign(&shared, &[11, 19, 23], "Link", &defaults("Game")).unwrap();
        assert_eq!(shared.0.writes.get() - before, 2);
        restore(&shared, &changes).unwrap();
        assert_eq!(shared.get(19, 0).unwrap(), "Chat");
        assert_eq!(shared.get(23, 1).unwrap(), "Chat");
    }
    #[test]
    fn chrome_is_pinned_even_on_the_windows_default_and_can_undo() {
        for dest in ["Game", "Chat", "Media", "Aux"] {
            let m = Mock::default();
            let system = defaults(dest);
            let from = if dest == "Game" { "Chat" } else { "Game" };
            assign(&m, &[11, 19], from, &system).unwrap();
            let changes = assign(&m, &[11, 19], dest, &system).unwrap();
            assert_eq!(changes.len(), 4);
            assert_eq!(m.clears.get(), 0);
            for pid in [11, 19] {
                for role in [0, 1] {
                    assert_eq!(m.get(pid, role).unwrap(), dest);
                }
            }
            restore(&m, &changes).unwrap();
            for pid in [11, 19] {
                for role in [0, 1] {
                    assert_eq!(m.get(pid, role).unwrap(), from);
                }
            }
        }
    }
    #[test]
    fn defaults_are_role_specific_and_never_clear_other_apps() {
        let m = Mock::default();
        m.set(1, 2, "Calls").unwrap();
        m.set(2, 0, "Aux").unwrap();
        m.set(1, 0, "Game").unwrap();
        let sys = Defaults {
            console: "GAME".into(),
            multimedia: "Music".into(),
        };
        let changes = assign(&m, &[1], "Game", &sys).unwrap();
        assert_eq!(m.get(1, 0).unwrap(), "Game");
        assert_eq!(m.get(1, 1).unwrap(), "Game");
        assert_eq!(m.get(1, 2).unwrap(), "Calls");
        assert_eq!(m.get(2, 0).unwrap(), "Aux");
        restore(&m, &changes).unwrap();
        assert_eq!(m.get(1, 0).unwrap(), "Game");
        assert_eq!(m.get(1, 1).unwrap(), "");
    }
    #[test]
    fn normalized_readback_is_valid_only_for_matching_system_output() {
        let m = Mock {
            normalize: Some("Game".into()),
            ..Default::default()
        };
        let sys = defaults("Game");
        assign(&m, &[1], "Aux", &sys).unwrap();
        let undo = assign(&m, &[1], "Game", &sys).unwrap();
        assert_eq!(m.clears.get(), 0);
        restore(&m, &undo).unwrap();
        assert_eq!(m.get(1, 1).unwrap(), "Aux");
        assert!(assign(&m, &[1], "Game", &defaults("Media")).is_err());
    }
    #[test]
    fn rejected_default_pin_rolls_back_previous_role() {
        let m = Mock {
            reject: Some((3, 0)),
            ..Default::default()
        };
        m.endpoints
            .borrow_mut()
            .extend([((3, 0), "Chat".into()), ((3, 1), "Media".into())]);
        assert!(assign(&m, &[3], "Game", &defaults("Game")).is_err());
        assert_eq!(m.get(3, 0).unwrap(), "Chat");
        assert_eq!(m.get(3, 1).unwrap(), "Media");
    }
    #[test]
    fn chrome_uses_live_audio_processes_only() {
        let session = |pid, active, id: &str| Session {
            preferred: false,
            communications: false,
            pid,
            active,
            name: "chrome.exe".into(),
            endpoint: "Speakers".into(),
            has_signal: false,
            silenced: false,
            volume: Some(100),
            muted: false,
            app_id: id.into(),
        };
        let rows = [
            session(11, true, "exe-a"),
            session(11, true, "exe-a"),
            session(19, true, "exe-a"),
            session(10, false, "exe-a"),
            session(9, true, "exe-b"),
        ];
        assert_eq!(processes(&rows, "exe-a", "chrome.exe").unwrap(), [11, 19]);
        assert!(processes(&rows, "exe-b", "other.exe").is_err());
        assert_eq!(processes(&rows[3..], "exe-a", "chrome.exe").unwrap(), [10]);
    }
    #[test]
    fn silent_rejection_restores_other_roles_and_helpers() {
        let m = Mock {
            reject: Some((3, 0)),
            ..Default::default()
        };
        m.set(1, 1, "Speakers").unwrap();
        assert!(assign(&m, &[1, 3], "Game", &defaults("Speakers")).is_err());
        assert_eq!(m.get(1, 1).unwrap(), "Speakers");
        assert_eq!(m.get(1, 0).unwrap(), "");
        assert_eq!(m.get(3, 1).unwrap(), "");
    }
    #[test]
    fn undo_keeps_later_changes() {
        let m = Mock::default();
        let changes = assign(&m, &[3, 6], "Game", &defaults("Speakers")).unwrap();
        assert_eq!(changes.len(), 4);
        assert!(
            assign(&m, &[3, 6], "GAME", &defaults("Speakers"))
                .unwrap()
                .is_empty()
        );
        assert_eq!(m.writes.get(), 8);
        m.set(3, 0, "Chat").unwrap();
        assert!(restore(&m, &changes).is_err());
        assert_eq!(m.get(3, 0).unwrap(), "Chat");
        assert_eq!(m.get(6, 1).unwrap(), "");
    }
}
