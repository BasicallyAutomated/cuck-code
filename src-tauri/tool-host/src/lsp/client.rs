//! One running language server: the process (no shell, the project folder, the scrubbed environment, its own
//! process group on Unix), JSON-RPC framed by `Content-Length`, the documents it holds and the diagnostics it
//! publishes. The Rust mirror of `packages/tool-host/src/lsp/{jsonrpc,client}.ts`, with the same freshness rule:
//! a publish counts for a document only when it arrived after the document's last sync (and is of its version when
//! the server names one), followed by a short quiet period for the server's follow-up publish.

use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::LspServerSpec;
use super::convert::file_uri;
use crate::cancel::Cancel;
use crate::protocol::{ErrorCode, ToolError, ToolResult};

const MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;
pub const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(60);
pub const QUIET: Duration = Duration::from_millis(400);
/// How long a query waits, after handing the server new content, for its report on it (`QUERY_SETTLE_MS`).
pub const QUERY_SETTLE: Duration = Duration::from_secs(15);
/// At most this many files are held open (`MAX_OPEN_DOCUMENTS`).
pub const MAX_OPEN_DOCUMENTS: usize = 200;

struct Published {
    seq: u64,
    at: Instant,
    version: Option<i64>,
    items: Vec<Value>,
}

struct Document {
    uri: String,
    version: i64,
    etag: String,
    synced_at: u64,
}

#[derive(Default)]
struct State {
    seq: u64,
    published: HashMap<String, Published>,
    documents: HashMap<String, Document>,
}

type Reply = Result<Value, String>;

pub struct Client {
    pub spec: LspServerSpec,
    root_absolute: String,
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Child>,
    pending: Arc<Mutex<HashMap<u64, Sender<Reply>>>>,
    next_id: AtomicU64,
    state: Arc<(Mutex<State>, Condvar)>,
    dead: Arc<AtomicBool>,
}

fn io_error(message: &str) -> ToolError {
    ToolError::new(ErrorCode::IoError, message)
}

fn frame(message: &Value) -> Vec<u8> {
    let body = serde_json::to_vec(message).unwrap_or_default();
    let mut out = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
    out.extend_from_slice(&body);
    out
}

/// Reads one frame's body; `None` at the end of the stream or on a malformed header.
fn read_frame(reader: &mut impl BufRead) -> Option<Vec<u8>> {
    let mut length: Option<usize> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':')
            && name.trim().eq_ignore_ascii_case("content-length")
        {
            length = value.trim().parse().ok();
        }
    }
    let length = length.filter(|length| *length <= MAX_FRAME_BYTES)?;
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some(body)
}

fn spawn_command(spec: &LspServerSpec, cwd: &Path, env: &BTreeMap<String, String>) -> std::io::Result<Child> {
    let (program, args) = spec
        .command
        .split_first()
        .ok_or_else(|| std::io::Error::other("a language server needs a command"))?;
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .env_clear()
        .envs(env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn()
}

impl Client {
    /// Starts the process and its reader thread (no handshake yet: `initialize`).
    ///
    /// # Errors
    /// `io_error` when the program does not start.
    pub fn spawn(spec: &LspServerSpec, root_absolute: &str, env: &BTreeMap<String, String>) -> ToolResult<Arc<Self>> {
        let mut child = spawn_command(spec, Path::new(root_absolute), env).map_err(|failure| {
            io_error(&format!("the {} language server did not start", spec.id))
                .with("server", spec.id.clone())
                .with("reason", failure.to_string().chars().take(200).collect::<String>())
        })?;
        let stdout = child.stdout.take().ok_or_else(|| io_error("no stdout"))?;
        let stdin = child.stdin.take();
        let client = Arc::new(Self {
            spec: spec.clone(),
            root_absolute: root_absolute.to_owned(),
            stdin: Mutex::new(stdin),
            child: Mutex::new(child),
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            state: Arc::new((Mutex::new(State::default()), Condvar::new())),
            dead: Arc::new(AtomicBool::new(false)),
        });
        let reader = Arc::clone(&client);
        std::thread::spawn(move || reader.read_loop(stdout));
        Ok(client)
    }

    fn read_loop(&self, stdout: impl Read) {
        let mut reader = BufReader::new(stdout);
        while let Some(body) = read_frame(&mut reader) {
            let Ok(message) = serde_json::from_slice::<Value>(&body) else {
                continue;
            };
            self.dispatch(&message);
        }
        self.dead.store(true, Ordering::SeqCst);
        for (_, sender) in self.pending.lock().unwrap_or_else(PoisonError::into_inner).drain() {
            let _ = sender.send(Err("the language server stopped".to_owned()));
        }
        self.state.1.notify_all();
    }

    fn dispatch(&self, message: &Value) {
        let id = message.get("id");
        if let Some(method) = message.get("method").and_then(Value::as_str) {
            match id {
                Some(id) if !id.is_null() => {
                    // A request from the server: the neutral answer LSP allows.
                    let result = if method == "workspace/configuration" {
                        let count = message["params"]["items"].as_array().map_or(0, Vec::len);
                        Value::Array(vec![Value::Null; count])
                    } else {
                        Value::Null
                    };
                    self.send(&json!({ "jsonrpc": "2.0", "id": id, "result": result }));
                }
                _ if method == "textDocument/publishDiagnostics" => self.on_publish(&message["params"]),
                _ => {}
            }
            return;
        }
        let Some(id) = id.and_then(Value::as_u64) else { return };
        let sender = self.pending.lock().unwrap_or_else(PoisonError::into_inner).remove(&id);
        if let Some(sender) = sender {
            let reply = match message.get("error") {
                Some(error) if error.is_object() => Err(error["message"]
                    .as_str()
                    .unwrap_or("language server error")
                    .chars()
                    .take(300)
                    .collect()),
                _ => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
            };
            let _ = sender.send(reply);
        }
    }

    fn on_publish(&self, params: &Value) {
        let (Some(uri), Some(items)) = (params["uri"].as_str(), params["diagnostics"].as_array()) else {
            return;
        };
        let (lock, condvar) = &*self.state;
        let mut state = lock.lock().unwrap_or_else(PoisonError::into_inner);
        state.seq += 1;
        let seq = state.seq;
        state.published.insert(
            uri.to_owned(),
            Published {
                seq,
                at: Instant::now(),
                version: params["version"].as_i64(),
                items: items.clone(),
            },
        );
        condvar.notify_all();
    }

    fn send(&self, message: &Value) {
        let mut stdin = self.stdin.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(pipe) = stdin.as_mut()
            && pipe.write_all(&frame(message)).and_then(|()| pipe.flush()).is_err()
        {
            *stdin = None;
        }
    }

    pub fn is_dead(&self) -> bool {
        self.dead.load(Ordering::SeqCst)
    }

    pub fn notify(&self, method: &str, params: &Value) {
        self.send(&json!({ "jsonrpc": "2.0", "method": method, "params": params }));
    }

    /// One request, waiting at most `timeout` and stopping when `cancel` aborts (then `$/cancelRequest` is sent).
    ///
    /// # Errors
    /// `io_error` when the server answers an error or stops, `timeout` or `cancelled`.
    pub fn request(&self, method: &str, params: &Value, cancel: &Cancel, timeout: Duration) -> ToolResult<Value> {
        if self.is_dead() {
            return Err(io_error("the language server stopped"));
        }
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (sender, receiver): (Sender<Reply>, Receiver<Reply>) = mpsc::channel();
        self.pending
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(id, sender);
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        let deadline = Instant::now() + timeout;
        loop {
            if cancel.is_aborted() || Instant::now() >= deadline {
                self.pending.lock().unwrap_or_else(PoisonError::into_inner).remove(&id);
                self.notify("$/cancelRequest", &json!({ "id": id }));
                return Err(if cancel.is_aborted() {
                    ToolError::new(ErrorCode::Cancelled, "the call was cancelled")
                } else {
                    ToolError::new(
                        ErrorCode::Timeout,
                        format!("the language server did not answer {method}"),
                    )
                });
            }
            match receiver.recv_timeout(Duration::from_millis(20)) {
                Ok(Ok(value)) => return Ok(value),
                Ok(Err(message)) => return Err(io_error(&format!("{method}: {message}"))),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err(io_error("the language server stopped")),
            }
        }
    }

    /// The `initialize` handshake, then `initialized`.
    ///
    /// # Errors
    /// When the server does not answer in time or answers an error.
    pub fn initialize(&self, cancel: &Cancel) -> ToolResult<()> {
        let root_uri = file_uri(&self.root_absolute);
        let params = json!({
            "processId": null,
            "rootUri": root_uri,
            "workspaceFolders": [{ "uri": root_uri, "name": "project" }],
            "capabilities": {
                "workspace": { "configuration": true, "workspaceFolders": true },
                "window": { "workDoneProgress": false },
                "textDocument": {
                    "synchronization": { "dynamicRegistration": false, "didSave": false, "willSave": false },
                    "publishDiagnostics": { "versionSupport": true, "relatedInformation": false },
                    "definition": { "linkSupport": true },
                    "references": {},
                    "hover": { "contentFormat": ["markdown", "plaintext"] },
                    "documentSymbol": { "hierarchicalDocumentSymbolSupport": true },
                },
            },
            "initializationOptions": self.spec.initialization_options.clone(),
        });
        self.request("initialize", &params, cancel, INITIALIZE_TIMEOUT)?;
        self.notify("initialized", &json!({}));
        Ok(())
    }

    #[must_use]
    pub fn uri_of(&self, rel: &str) -> String {
        if rel == "." {
            file_uri(&self.root_absolute)
        } else {
            file_uri(&format!("{}/{rel}", self.root_absolute.trim_end_matches(['/', '\\'])))
        }
    }

    /// The files the server holds open.
    pub fn open_documents(&self) -> Vec<String> {
        self.state
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .documents
            .keys()
            .cloned()
            .collect()
    }

    /// The file is gone or unreadable: the server forgets its copy.
    pub fn close(&self, rel: &str) {
        let removed = self
            .state
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .documents
            .remove(rel);
        if let Some(document) = removed {
            self.notify(
                "textDocument/didClose",
                &json!({ "textDocument": { "uri": document.uri } }),
            );
        }
    }

    /// Hands the server the file as just read: `didOpen` the first time, a full `didChange` when it changed. True
    /// when the server got new content.
    pub fn sync(&self, rel: &str, text: &str, etag: &str, language_id: &str) -> bool {
        let uri = self.uri_of(rel);
        let message = {
            let mut state = self.state.0.lock().unwrap_or_else(PoisonError::into_inner);
            let seq = state.seq;
            match state.documents.get_mut(rel) {
                Some(document) if document.etag == etag => None,
                Some(document) => {
                    document.version += 1;
                    etag.clone_into(&mut document.etag);
                    document.synced_at = seq;
                    Some((
                        "textDocument/didChange",
                        json!({
                            "textDocument": { "uri": document.uri, "version": document.version },
                            "contentChanges": [{ "text": text }],
                        }),
                    ))
                }
                None => {
                    state.documents.insert(
                        rel.to_owned(),
                        Document {
                            uri: uri.clone(),
                            version: 1,
                            etag: etag.to_owned(),
                            synced_at: seq,
                        },
                    );
                    Some((
                        "textDocument/didOpen",
                        json!({ "textDocument": { "uri": uri, "languageId": language_id, "version": 1, "text": text } }),
                    ))
                }
            }
        };
        if let Some((method, params)) = message {
            self.notify(method, &params);
            true
        } else {
            false
        }
    }

    /// `(settled, items)`: waits at most `wait` for a fresh publish and its quiet period.
    pub fn diagnostics(&self, rel: &str, wait: Duration, cancel: &Cancel) -> (bool, Vec<Value>) {
        let deadline = Instant::now() + wait;
        let (lock, condvar) = &*self.state;
        let mut state = lock.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            let fresh = state.documents.get(rel).and_then(|document| {
                state.published.get(&document.uri).filter(|published| {
                    published.seq > document.synced_at
                        && published.version.is_none_or(|version| version == document.version)
                })
            });
            let now = Instant::now();
            let dead = self.is_dead();
            if let Some(published) = fresh {
                if now >= published.at + QUIET || now >= deadline || dead {
                    return (true, published.items.clone());
                }
            } else if now >= deadline || dead || cancel.is_aborted() {
                return (false, Vec::new());
            }
            if cancel.is_aborted() {
                return (false, Vec::new());
            }
            let until = fresh.map_or(deadline, |published| (published.at + QUIET).min(deadline));
            let step = until
                .saturating_duration_since(now)
                .min(Duration::from_millis(50))
                .max(Duration::from_millis(1));
            state = condvar
                .wait_timeout(state, step)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    /// `shutdown`, `exit`, then the process (group) is killed whatever it answered.
    pub fn stop(&self) {
        if !self.is_dead() {
            let _ = self.request("shutdown", &Value::Null, &Cancel::new(), Duration::from_millis(500));
            self.notify("exit", &Value::Null);
        }
        *self.stdin.lock().unwrap_or_else(PoisonError::into_inner) = None;
        let mut child = self.child.lock().unwrap_or_else(PoisonError::into_inner);
        #[cfg(unix)]
        {
            use nix::sys::signal::{Signal, killpg};
            use nix::unistd::Pid;
            if let Ok(pid) = i32::try_from(child.id()) {
                let _ = killpg(Pid::from_raw(pid), Signal::SIGKILL);
            }
        }
        #[cfg(windows)]
        {
            let _ = Command::new("taskkill")
                .args(["/PID", &child.id().to_string(), "/T", "/F"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
        let _ = child.kill();
        let _ = child.wait();
        self.dead.store(true, Ordering::SeqCst);
    }
}
