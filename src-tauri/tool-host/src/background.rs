//! Background processes (protocol 1.2: `proc.spawn`, `proc.read`, `proc.kill`; the Node host's
//! `packages/tool-host/src/host/background.ts`). A process started here outlives the call that started it: its
//! combined output is kept in a ring of `max_output_bytes` addressed by BYTE OFFSET from its first byte, so a reader
//! that comes back asks for exactly what it has not seen and is told how much the ring dropped. The process runs
//! through `process::run`, so the tree kill is the same one a command gets (a process group on POSIX, `taskkill /T`
//! on Windows).

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use crate::cancel::{Abort, Cancel};
use crate::enforce::JobLimits;
use crate::process;
use crate::protocol::{ErrorCode, ToolError, ToolResult};

/// How many background processes one host keeps at once (running, or finished and not yet forgotten).
pub const MAX_BACKGROUND_PROCESSES: usize = 16;
const KILL_WAIT: Duration = Duration::from_secs(6);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Running,
    Exited,
    Killed,
}

impl State {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Exited => "exited",
            Self::Killed => "killed",
        }
    }
}

#[derive(Debug)]
struct Ring {
    capacity: usize,
    chunks: VecDeque<Vec<u8>>,
    kept: usize,
    total: usize,
}

impl Ring {
    fn new(capacity: usize) -> Self {
        Self {
            capacity,
            chunks: VecDeque::new(),
            kept: 0,
            total: 0,
        }
    }

    fn start(&self) -> usize {
        self.total - self.kept
    }

    fn write(&mut self, chunk: &[u8]) {
        if chunk.is_empty() {
            return;
        }
        self.total += chunk.len();
        self.kept += chunk.len();
        self.chunks.push_back(chunk.to_vec());
        while self.kept > self.capacity {
            let excess = self.kept - self.capacity;
            let Some(first) = self.chunks.front_mut() else { break };
            if first.len() <= excess {
                self.kept -= first.len();
                self.chunks.pop_front();
            } else {
                first.drain(..excess);
                self.kept -= excess;
            }
        }
    }

    /// The kept bytes from `offset` (clamped to what is kept), at most `limit`: `(where they start, the bytes)`.
    fn slice(&self, offset: usize, limit: usize) -> (usize, Vec<u8>) {
        let start = offset.clamp(self.start(), self.total);
        let wanted = limit.min(self.total - start);
        let mut out = Vec::with_capacity(wanted);
        let mut position = self.start();
        for chunk in &self.chunks {
            let end = position + chunk.len();
            if end > start && out.len() < wanted {
                let from = start.saturating_sub(position);
                let take = (wanted - out.len()).min(chunk.len() - from);
                out.extend_from_slice(&chunk[from..from + take]);
            }
            position = end;
        }
        (start, out)
    }
}

struct Proc {
    ring: Mutex<Ring>,
    state: Mutex<(State, Option<i32>)>,
    cancel: Cancel,
    kill_requested: AtomicBool,
}

/// What `proc.read` answers.
pub struct Read {
    pub data: String,
    pub offset: usize,
    pub next_offset: usize,
    pub dropped: usize,
    pub state: State,
    pub exit_code: Option<i32>,
}

fn is_continuation(byte: u8) -> bool {
    byte & 0xc0 == 0x80
}

#[derive(Default)]
pub struct Background {
    procs: Mutex<HashMap<String, Arc<Proc>>>,
    /// Each process's limits (A3.9; a worker lease's request): its own Job Object on Windows, as a command gets.
    job: Option<JobLimits>,
}

impl Background {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// A background table whose processes each run inside `job` (none: not capped).
    #[must_use]
    pub fn with_job(job: Option<JobLimits>) -> Self {
        Self { job, ..Self::default() }
    }

    fn get(&self, id: &str) -> ToolResult<Arc<Proc>> {
        self.procs
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(id)
            .cloned()
            .ok_or_else(|| ToolError::new(ErrorCode::NotFound, "no such background process"))
    }

    /// Starts `command` and returns at once. `id` is the new process's id.
    ///
    /// # Errors
    /// `too_large` when the host already holds `MAX_BACKGROUND_PROCESSES`.
    pub fn spawn(
        &self,
        id: String,
        command: String,
        cwd: PathBuf,
        env: BTreeMap<String, String>,
        max_output_bytes: usize,
    ) -> ToolResult<()> {
        let proc = Arc::new(Proc {
            ring: Mutex::new(Ring::new(max_output_bytes)),
            state: Mutex::new((State::Running, None)),
            cancel: Cancel::new(),
            kill_requested: AtomicBool::new(false),
        });
        {
            let mut procs = self.procs.lock().unwrap_or_else(PoisonError::into_inner);
            if procs.len() >= MAX_BACKGROUND_PROCESSES {
                let finished = procs
                    .iter()
                    .find(|(_, p)| p.state.lock().unwrap_or_else(PoisonError::into_inner).0 != State::Running)
                    .map(|(key, _)| key.clone());
                if let Some(key) = finished {
                    procs.remove(&key);
                }
            }
            if procs.len() >= MAX_BACKGROUND_PROCESSES {
                return Err(
                    ToolError::new(ErrorCode::TooLarge, "too many background processes; kill one first")
                        .with("limit", MAX_BACKGROUND_PROCESSES),
                );
            }
            procs.insert(id, proc.clone());
        }
        let job = self.job;
        std::thread::spawn(move || {
            let outcome = process::run(
                &process::Spec {
                    command: &command,
                    cwd: &cwd,
                    env: &env,
                    stdin: None,
                    job: job.as_ref(),
                },
                &mut || proc.cancel.is_aborted(),
                &mut |_, chunk| {
                    proc.ring.lock().unwrap_or_else(PoisonError::into_inner).write(chunk);
                },
            );
            let mut state = proc.state.lock().unwrap_or_else(PoisonError::into_inner);
            match outcome {
                Ok(exit) => {
                    let killed = proc.kill_requested.load(Ordering::SeqCst);
                    *state = (
                        if killed { State::Killed } else { State::Exited },
                        if killed { None } else { exit.exit_code },
                    );
                }
                Err(error) => {
                    proc.ring
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .write(format!("\n[host: the process could not run: {}]\n", error.message).as_bytes());
                    *state = (State::Exited, None);
                }
            }
        });
        Ok(())
    }

    /// # Errors
    /// `not_found` for an id this host does not hold.
    pub fn read(&self, id: &str, offset: usize, limit: usize) -> ToolResult<Read> {
        let proc = self.get(id)?;
        let (state, exit_code) = *proc.state.lock().unwrap_or_else(PoisonError::into_inner);
        let (start, bytes) = proc
            .ring
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .slice(offset, limit);
        let mut from = 0;
        let mut to = bytes.len();
        // Never cut a character in two: skip a continuation run at the front when the ring dropped its lead byte,
        // and hold back an unfinished sequence at the back while the process still runs.
        if start > offset {
            while from < to && is_continuation(bytes[from]) {
                from += 1;
            }
        }
        if to > from && state == State::Running {
            let mut back = to - 1;
            let mut seen = 0;
            while back > from && is_continuation(bytes[back]) && seen < 3 {
                back -= 1;
                seen += 1;
            }
            let lead = bytes[back];
            let need = if lead >= 0xf0 {
                4
            } else if lead >= 0xe0 {
                3
            } else if lead >= 0xc0 {
                2
            } else {
                1
            };
            if need > 1 && to - back < need {
                to = back;
            }
        }
        let data_start = start + from;
        Ok(Read {
            data: String::from_utf8_lossy(&bytes[from..to]).into_owned(),
            offset: data_start,
            next_offset: start + to,
            dropped: data_start.saturating_sub(offset),
            state,
            exit_code,
        })
    }

    /// Stops the process and its whole tree; returns its final state.
    ///
    /// # Errors
    /// `not_found`, or `io_error` when it did not stop within the grace period.
    pub fn kill(&self, id: &str) -> ToolResult<(State, Option<i32>)> {
        let proc = self.get(id)?;
        if proc.state.lock().unwrap_or_else(PoisonError::into_inner).0 == State::Running {
            proc.kill_requested.store(true, Ordering::SeqCst);
            proc.cancel.abort(Abort::Cancelled);
            let deadline = Instant::now() + KILL_WAIT;
            while Instant::now() < deadline
                && proc.state.lock().unwrap_or_else(PoisonError::into_inner).0 == State::Running
            {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        let state = *proc.state.lock().unwrap_or_else(PoisonError::into_inner);
        if state.0 == State::Running {
            return Err(ToolError::new(
                ErrorCode::IoError,
                "the process did not stop within the grace period",
            ));
        }
        Ok(state)
    }

    /// Stops everything (the host is going away).
    pub fn dispose(&self) {
        let all: Vec<Arc<Proc>> = self
            .procs
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .drain()
            .map(|(_, proc)| proc)
            .collect();
        for proc in &all {
            proc.kill_requested.store(true, Ordering::SeqCst);
            proc.cancel.abort(Abort::Cancelled);
        }
        let deadline = Instant::now() + KILL_WAIT;
        for proc in &all {
            while Instant::now() < deadline
                && proc.state.lock().unwrap_or_else(PoisonError::into_inner).0 == State::Running
            {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ring_keeps_the_newest_bytes_and_slices_by_offset() {
        let mut ring = Ring::new(10);
        ring.write(b"hello ");
        ring.write(b"world!!");
        assert_eq!((ring.start(), ring.total), (3, 13));
        assert_eq!(ring.slice(0, 100), (3, b"lo world!!".to_vec()));
        assert_eq!(ring.slice(6, 3), (6, b"wor".to_vec()));
        assert_eq!(ring.slice(13, 5), (13, Vec::new()));
        assert_eq!(ring.slice(99, 5), (13, Vec::new()));
    }
}
