//! The hub's HTTPS for a worker served over a pipe (`tool-host --worker-stdio --worker-trees <dir>`): the
//! [`HubTransport`] of a child process is its parent's, the way the `AutoHUB` agent's is its own pinned TLS. The parent
//! holds the connection to the hub (and its certificate pin); this side asks it, one line per request, to move a
//! transfer's bytes between the hub and a staging file inside the trees folder, then reads or fills the caller's file
//! from that staging file. Nothing here opens a network connection.
//!
//!   `H<json>`  (out)  `{"id":n,"op":"download"|"upload","path":"/v1/machines/transfers/…","token":"…","size":n,
//!                     "file":"<absolute staging file>"}`
//!   `h<json>`  (in)   `{"id":n,"error":null}` done, or `{"id":n,"error":"why"}`
//!
//! The crate re-checks every download's size and SHA-256 itself, so the parent is trusted with bytes no more than a
//! network is. A request unanswered within [`ANSWER_TIMEOUT`] fails (a pipe that died never hangs a tree order).

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::{Seek as _, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};

use super::transfers::{HubTransport, token_ok, transfer_path_ok};

/// The shared output of the pipe (the same one the socket frames use).
pub type Output = Arc<Mutex<Box<dyn Write + Send>>>;

/// How long one transfer may wait for its parent's answer.
pub const ANSWER_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// Bytes moved through the parent of a pipe-served worker.
pub struct StdioTransport {
    out: Output,
    /// Where staging files are made (a folder only this worker writes: the trees folder's `.transfers`).
    staging: PathBuf,
    next: AtomicU64,
    pending: Mutex<HashMap<u64, Sender<Result<(), String>>>>,
}

impl StdioTransport {
    /// A transport writing its requests to `out`, staging bytes under `staging` (made if missing).
    ///
    /// # Errors
    /// The staging folder cannot be made.
    pub fn new(out: Output, staging: PathBuf) -> std::io::Result<Self> {
        std::fs::create_dir_all(&staging)?;
        Ok(Self {
            out,
            staging,
            next: AtomicU64::new(1),
            pending: Mutex::new(HashMap::new()),
        })
    }

    /// An `h` line from the parent: the answer to one request (an unknown or malformed one is ignored).
    pub fn answer(&self, body: &str) {
        let Ok(Value::Object(answer)) = serde_json::from_str::<Value>(body) else {
            return;
        };
        let Some(id) = answer.get("id").and_then(Value::as_u64) else {
            return;
        };
        let outcome = match answer.get("error") {
            None | Some(Value::Null) => Ok(()),
            Some(Value::String(why)) => Err(why.chars().take(300).collect()),
            Some(_) => Err("the transfer failed".to_owned()),
        };
        let waiting = self.pending.lock().unwrap_or_else(PoisonError::into_inner).remove(&id);
        if let Some(waiting) = waiting {
            let _ = waiting.send(outcome);
        }
    }

    /// The pipe ended: every request still waiting fails at once.
    pub fn close(&self) {
        self.pending.lock().unwrap_or_else(PoisonError::into_inner).clear();
    }

    /// Asks the parent to move `size` bytes between `path` and a fresh staging file; answers that file's path.
    fn ask(
        &self,
        op: &str,
        path: &str,
        token: &str,
        size: u64,
        prepare: impl FnOnce(&PathBuf) -> std::io::Result<()>,
    ) -> Result<PathBuf, String> {
        if !transfer_path_ok(path) || !token_ok(token) {
            return Err("a malformed transfer".to_owned());
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let file = self.staging.join(format!("stdio-{}-{id}.part", std::process::id()));
        prepare(&file).map_err(|error| format!("the staging file: {error}"))?;
        let (sender, receiver) = channel();
        self.pending
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(id, sender);
        let line = json!({ "id": id, "op": op, "path": path, "token": token, "size": size, "file": file });
        let written = {
            let mut out = self.out.lock().unwrap_or_else(PoisonError::into_inner);
            out.write_all(b"H")
                .and_then(|()| out.write_all(line.to_string().as_bytes()))
                .and_then(|()| out.write_all(b"\n"))
                .and_then(|()| out.flush())
        };
        let outcome = match written {
            Ok(()) => receiver
                .recv_timeout(ANSWER_TIMEOUT)
                .unwrap_or_else(|_| Err("no answer from the worker's parent".to_owned())),
            Err(error) => Err(format!("the pipe: {error}")),
        };
        self.pending.lock().unwrap_or_else(PoisonError::into_inner).remove(&id);
        match outcome {
            Ok(()) => Ok(file),
            Err(why) => {
                let _ = std::fs::remove_file(&file);
                Err(why)
            }
        }
    }
}

impl HubTransport for StdioTransport {
    fn download(&self, path: &str, token: &str, size: u64, out: &mut File) -> Result<(), String> {
        // The parent fills an empty staging file (created here, so a symlink planted in its place is never followed).
        let staged = self.ask("download", path, token, size, |file| {
            OpenOptions::new().write(true).create_new(true).open(file).map(drop)
        })?;
        let copied = (|| {
            let mut from = File::open(&staged)?;
            if from.metadata()?.len() != size {
                return Err(std::io::Error::other("the size differs"));
            }
            out.seek(SeekFrom::Start(0))?;
            out.set_len(0)?;
            std::io::copy(&mut from, out)?;
            out.flush()
        })();
        let _ = std::fs::remove_file(&staged);
        copied.map_err(|error| format!("the download: {error}"))
    }

    fn upload(&self, path: &str, token: &str, input: &mut File, size: u64) -> Result<(), String> {
        let staged = self.ask("upload", path, token, size, |file| {
            let mut to = OpenOptions::new().write(true).create_new(true).open(file)?;
            input.seek(SeekFrom::Start(0))?;
            let copied = std::io::copy(&mut std::io::Read::take(&mut *input, size), &mut to)?;
            if copied == size {
                to.flush()
            } else {
                Err(std::io::Error::other("the bundle is shorter than its size"))
            }
        })?;
        let _ = std::fs::remove_file(&staged);
        Ok(())
    }
}
