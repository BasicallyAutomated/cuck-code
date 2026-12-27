//! The worker's journal (protocol 1.2, A3.1), the same contract as the TypeScript side
//! (`packages/tool-host/src/wire/worker-journal.ts`): a call is recorded (`running`) BEFORE it runs, becomes `done`
//! when its result exists, and leaves the journal when the hub acknowledges it. After a worker PROCESS restart,
//! everything it still lists is `lost`, and the hub answers `internal: host restarted` instead of re-running it.
//!
//! `FileJournal` rewrites one JSON file through a temporary file, `fsync` and a rename on every change, so a crash
//! leaves either the old journal or the new one, never half of one.

use std::fs;
use std::io::Write;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// The state of one journalled call.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryState {
    Running,
    Done,
    Lost,
}

/// One call the worker took and the hub has not acknowledged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JournalEntry {
    pub s: String,
    pub id: String,
    pub state: EntryState,
}

/// A session the worker serves (what `session.open` said).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionRecord {
    pub s: String,
    pub root: String,
    #[serde(rename = "permissionMode")]
    pub permission_mode: String,
    /// The lease's request (protocol 1.2 `limits`, A3.9), as sent: the host factory reads it with
    /// `enforce::session_limits` and refuses the session when it is malformed. Absent: not capped.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<serde_json::Value>,
}

/// Everything a journal holds.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct JournalState {
    pub sessions: Vec<SessionRecord>,
    pub entries: Vec<JournalEntry>,
}

impl JournalState {
    fn set(&mut self, s: &str, id: &str, state: EntryState) {
        if let Some(entry) = self.entries.iter_mut().find(|entry| entry.s == s && entry.id == id) {
            entry.state = state;
        } else {
            self.entries.push(JournalEntry {
                s: s.to_owned(),
                id: id.to_owned(),
                state,
            });
        }
    }
}

/// Where the worker keeps its journal. Every method returns once the change is durable.
pub trait Journal: Send {
    /// The journal as it is.
    fn load(&self) -> JournalState;
    /// Applies one change and makes it durable.
    ///
    /// # Errors
    /// The journal could not be written; the caller must not run the call it was about to record.
    fn change(&mut self, apply: &mut dyn FnMut(&mut JournalState)) -> std::io::Result<()>;

    /// Records a call before it runs.
    ///
    /// # Errors
    /// See [`Journal::change`].
    fn take(&mut self, s: &str, id: &str) -> std::io::Result<()> {
        self.change(&mut |state| state.set(s, id, EntryState::Running))
    }
    /// The call's result exists and waits for the hub's `ack`.
    ///
    /// # Errors
    /// See [`Journal::change`].
    fn done(&mut self, s: &str, id: &str) -> std::io::Result<()> {
        self.change(&mut |state| state.set(s, id, EntryState::Done))
    }
    /// The hub holds the result: forget the call.
    ///
    /// # Errors
    /// See [`Journal::change`].
    fn ack(&mut self, s: &str, id: &str) -> std::io::Result<()> {
        self.change(&mut |state| state.entries.retain(|entry| !(entry.s == s && entry.id == id)))
    }
    /// A new process starts: whatever the previous one held is lost.
    ///
    /// # Errors
    /// See [`Journal::change`].
    fn mark_lost(&mut self) -> std::io::Result<()> {
        self.change(&mut |state| {
            for entry in &mut state.entries {
                entry.state = EntryState::Lost;
            }
        })
    }
    /// # Errors
    /// See [`Journal::change`].
    fn open_session(&mut self, record: &SessionRecord) -> std::io::Result<()> {
        self.change(&mut |state| {
            state.sessions.retain(|session| session.s != record.s);
            state.sessions.push(record.clone());
        })
    }
    /// A session ended: it and every entry of it leave the journal.
    ///
    /// # Errors
    /// See [`Journal::change`].
    fn close_session(&mut self, s: &str) -> std::io::Result<()> {
        self.change(&mut |state| {
            state.sessions.retain(|session| session.s != s);
            state.entries.retain(|entry| entry.s != s);
        })
    }
}

/// A journal in memory (tests, and a worker that accepts losing it).
#[derive(Debug, Default)]
pub struct MemoryJournal {
    state: JournalState,
    /// How many calls were ever recorded (tests: "nothing ran twice").
    pub takes: usize,
}

impl Journal for MemoryJournal {
    fn load(&self) -> JournalState {
        self.state.clone()
    }
    fn change(&mut self, apply: &mut dyn FnMut(&mut JournalState)) -> std::io::Result<()> {
        let running = self
            .state
            .entries
            .iter()
            .filter(|e| e.state == EntryState::Running)
            .count();
        apply(&mut self.state);
        if self
            .state
            .entries
            .iter()
            .filter(|e| e.state == EntryState::Running)
            .count()
            > running
        {
            self.takes += 1;
        }
        Ok(())
    }
}

/// A journal in one file, written atomically.
#[derive(Debug)]
pub struct FileJournal {
    path: PathBuf,
    state: JournalState,
}

impl FileJournal {
    /// Opens (or starts) the journal at `path`.
    ///
    /// # Errors
    /// The file exists and is not a journal.
    pub fn open(path: PathBuf) -> std::io::Result<Self> {
        let state = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(std::io::Error::other)?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => JournalState::default(),
            Err(error) => return Err(error),
        };
        Ok(Self { path, state })
    }
}

impl Journal for FileJournal {
    fn load(&self) -> JournalState {
        self.state.clone()
    }
    fn change(&mut self, apply: &mut dyn FnMut(&mut JournalState)) -> std::io::Result<()> {
        let mut next = self.state.clone();
        apply(&mut next);
        let bytes = serde_json::to_vec(&next).map_err(std::io::Error::other)?;
        let temporary = self.path.with_extension("tmp");
        {
            let mut file = fs::File::create(&temporary)?;
            file.write_all(&bytes)?;
            file.sync_all()?;
        }
        fs::rename(&temporary, &self.path)?;
        self.state = next;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_runs_finishes_and_leaves_on_ack() {
        let mut journal = MemoryJournal::default();
        journal.take("s", "c1").unwrap();
        journal.done("s", "c1").unwrap();
        assert_eq!(journal.load().entries[0].state, EntryState::Done);
        journal.ack("s", "c1").unwrap();
        assert_eq!(journal.load().entries, Vec::new());
        assert_eq!(journal.takes, 1);
    }

    #[test]
    fn a_file_journal_survives_a_restart_and_marks_what_it_held_lost() {
        let dir = std::env::temp_dir().join(format!("worker-journal-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("journal.json");
        let _ = fs::remove_file(&path);
        let record = SessionRecord {
            s: "s".into(),
            root: "/r".into(),
            permission_mode: "ask".into(),
            limits: None,
        };
        {
            let mut journal = FileJournal::open(path.clone()).unwrap();
            journal.open_session(&record).unwrap();
            journal.take("s", "c1").unwrap();
        }
        let mut journal = FileJournal::open(path.clone()).unwrap();
        journal.mark_lost().unwrap();
        let state = journal.load();
        assert_eq!(state.sessions, vec![record]);
        assert_eq!(state.entries[0].state, EntryState::Lost);
        journal.close_session("s").unwrap();
        assert_eq!(FileJournal::open(path).unwrap().load(), JournalState::default());
        let _ = fs::remove_dir_all(dir);
    }
}
