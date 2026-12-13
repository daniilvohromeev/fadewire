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

// A drop on the current system output means "follow Windows". Console and
// multimedia can have different defaults. Never change the communications role.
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
                applied: if defaults.follows(role, target) {
                    String::new()
                } else {
                    target.to_owned()
                },
            });
        }
    }
    for (index, change) in changes.iter_mut().enumerate() {
        let result = policy
            .set(change.pid, change.role, &change.applied)
            .and_then(|()| {
                let observed = policy.get(change.pid, change.role)?;
                // Accept either an unset override or the resolved device after
                // clearing it. Remember exactly what was read for guarded Undo.
                if same(&observed, &change.applied)
                    || (change.applied.is_empty() && same(&observed, target))
                {
                    change.applied = observed;
                    Ok(())
                } else {
                    Err("fw.err_routeRejected".into())
                }
            });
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
        resolved: Option<String>,
    }
    impl Preferences for Mock {
        fn set(&self, pid: u32, role: i32, endpoint: &str) -> Result<(), String> {
            self.writes.set(self.writes.get() + 1);
            if self.reject != Some((pid, role)) {
                self.endpoints.borrow_mut().insert(
                    (pid, role),
                    if endpoint.is_empty() {
                        self.resolved.clone().unwrap_or_default()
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
    fn chrome_returns_to_any_windows_default_via_null_and_can_undo() {
        for dest in ["Game", "Chat", "Media", "Aux"] {
            let m = Mock::default();
            let system = defaults(dest);
            let from = if dest == "Game" { "Chat" } else { "Game" };
            assign(&m, &[11, 19], from, &system).unwrap();
            let changes = assign(&m, &[11, 19], dest, &system).unwrap();
            assert_eq!(changes.len(), 4);
            for pid in [11, 19] {
                for role in [0, 1] {
                    assert_eq!(m.get(pid, role).unwrap(), "");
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
        assert_eq!(m.get(1, 0).unwrap(), "");
        assert_eq!(m.get(1, 1).unwrap(), "Game");
        assert_eq!(m.get(1, 2).unwrap(), "Calls");
        assert_eq!(m.get(2, 0).unwrap(), "Aux");
        restore(&m, &changes).unwrap();
        assert_eq!(m.get(1, 0).unwrap(), "Game");
        assert_eq!(m.get(1, 1).unwrap(), "");
    }
    #[test]
    fn resolved_readback_is_valid_only_for_matching_system_output() {
        let m = Mock {
            resolved: Some("Game".into()),
            ..Default::default()
        };
        let sys = defaults("Game");
        assign(&m, &[1], "Aux", &sys).unwrap();
        let undo = assign(&m, &[1], "Game", &sys).unwrap();
        restore(&m, &undo).unwrap();
        assert_eq!(m.get(1, 1).unwrap(), "Aux");
        assert!(assign(&m, &[1], "Media", &defaults("Media")).is_err());
    }
    #[test]
    fn rejected_reset_rolls_back_previous_role() {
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
            pid,
            active,
            name: "chrome.exe".into(),
            endpoint: "Speakers".into(),
            has_signal: false,
            silenced: false,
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
