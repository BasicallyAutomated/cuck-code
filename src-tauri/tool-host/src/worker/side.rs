//! The worker's end of its connection in Rust (protocol 1.2, A3.1), the same behaviour as the TypeScript
//! `WorkerSide` (`packages/tool-host/src/wire/worker-side.ts`): one `ToolHost` per session, served by
//! [`crate::wire::serve`] over a virtual channel (so the host sees an ordinary v1 client), every call journalled
//! BEFORE it reaches the host, each result held until the hub's `ack`, and `resume` first on every (re)connect.
//! A session the hub closes has its host disposed, which stops every process it started (a lease's kill switch).

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Map, Value, json};

use super::channel::{ChannelReader, EnvelopeWriter};
use super::journal::{Journal, SessionRecord};
use super::sched::{Scheduler, WorkerSocket};
use super::transfers::{self, HubTransport, TransferConfig};
use super::trees::DeviceTrees;
use super::xfer::Xfer;
use super::{Assembler, envelope};
use crate::host::ToolHost;
use crate::protocol13::encode_frame;
use crate::protocol15::{TREE_BASE_FRAMES, TREE_INVENTORY_MIN_INTERVAL_MS, TREE_TRANSFER_FRAMES};
use crate::wire::serve;

/// The transfer-in-frames frames a side serves with its transfers (`XFER_FRAMES`).
const XFER_FRAMES: [&str; 4] = ["xfer.chunk", "xfer.ack", "xfer.end", "xfer.fail"];

/// A host for a new session; an `Err` refuses it (a root this worker does not allow).
pub type CreateHost = Box<dyn Fn(&SessionRecord) -> Result<ToolHost, String> + Send + Sync>;

pub(super) struct Session {
    pub(super) token: u64,
    lines: Sender<Vec<u8>>,
    /// The session's folder (as `session.open` named it): where its sync, collect and lanes run.
    root: PathBuf,
}

pub(super) struct State {
    pub(super) sessions: HashMap<String, Session>,
    pub(super) held: HashMap<(String, String), String>,
    restored: Vec<String>,
    refused: HashSet<String>,
    current: Option<(u64, Arc<dyn WorkerSocket>)>,
    assembler: Assembler,
}

pub(super) struct Inner {
    pub(super) journal: Mutex<Box<dyn Journal>>,
    create_host: CreateHost,
    ask: bool,
    pub(super) sched: Scheduler,
    pub(super) state: Mutex<State>,
    counter: AtomicU64,
    /// 1.3 transfer in frames (`./xfer.rs`): bundles riding this connection.
    xfer: Xfer,
    /// Sync, collect and lanes (`./transfers.rs`); unset: every order is refused.
    transfers: OnceLock<TransferConfig>,
    /// The hub's HTTPS (`./transfers.rs › HubTransport`) for sync, collect and lanes on that road; unset: frames only.
    hub: OnceLock<Arc<dyn HubTransport>>,
    /// This device's working trees (protocol 1.5, `./trees.rs`); unset: every tree order is refused.
    trees: OnceLock<Arc<DeviceTrees>>,
    /// One tree order (or inventory) at a time: a wipe never races a push of the same tree.
    tree_lock: Mutex<()>,
    /// When the last inventory went out, and whether a paced one is waiting.
    inventory_at: Mutex<Option<Instant>>,
    inventory_waiting: AtomicBool,
}

/// The worker's end; cheap to clone.
#[derive(Clone)]
pub struct WorkerSide {
    inner: Arc<Inner>,
}

impl WorkerSide {
    /// A worker process starting: what the journal still holds was lost with the previous process.
    ///
    /// # Errors
    /// The journal cannot be written.
    pub fn start(mut journal: Box<dyn Journal>, create_host: CreateHost, ask: bool) -> std::io::Result<Self> {
        journal.mark_lost()?;
        let restored = journal.load().sessions.into_iter().map(|session| session.s).collect();
        Ok(Self {
            inner: Arc::new(Inner {
                journal: Mutex::new(journal),
                create_host,
                ask,
                sched: Scheduler::start(None),
                state: Mutex::new(State {
                    sessions: HashMap::new(),
                    held: HashMap::new(),
                    restored,
                    refused: HashSet::new(),
                    current: None,
                    assembler: Assembler::new(32 * 1024 * 1024),
                }),
                counter: AtomicU64::new(0),
                xfer: Xfer::default(),
                transfers: OnceLock::new(),
                hub: OnceLock::new(),
                trees: OnceLock::new(),
                tree_lock: Mutex::new(()),
                inventory_at: Mutex::new(None),
                inventory_waiting: AtomicBool::new(false),
            }),
        })
    }

    /// Serves sync, collect and lanes (ledger L.20, cc232): their bundles in frames (`transfer` / `lane.clone` /
    /// `lane.push` with `road: "frames"`), git in the session's folder, bundles under `config.data_folder`. Without
    /// it every such order is refused ("this worker does not sync"). Set once; a second call changes nothing.
    #[must_use]
    pub fn with_transfers(self, config: TransferConfig) -> Self {
        let _ = self.inner.transfers.set(config);
        self
    }

    /// Moves sync, collect and lane bundles over the hub's HTTPS too (the TypeScript worker's road: the order's `path`
    /// and one-transfer `token`), through the embedder's transport; needs `with_transfers`. Without it an order on that
    /// road is refused ("frames only"). Set once.
    #[must_use]
    pub fn with_hub(self, hub: Arc<dyn HubTransport>) -> Self {
        let _ = self.inner.hub.set(hub);
        self
    }

    /// Keeps this device's working trees (protocol 1.5): `tree.inventory` after every (re)connect and after each change
    /// (at most every `TREE_INVENTORY_MIN_INTERVAL_MS`), and the hub's `tree.*` orders, device-level (no `s`). Set
    /// once; a second call changes nothing.
    #[must_use]
    pub fn with_trees(self, trees: DeviceTrees) -> Self {
        let _ = self.inner.trees.set(Arc::new(trees));
        self
    }

    /// The negotiated worker frames this side serves, for the worker's self-report (`frames`) and `hello`: lanes and
    /// transfer in frames with transfers; the tree frames with trees (create, sync and push only when the trees can
    /// move bytes over the hub's HTTPS). Screenshots, port forwards and terminals are not served by this side.
    #[must_use]
    pub fn frames(&self) -> Vec<&'static str> {
        let mut frames = Vec::new();
        if self.inner.transfers.get().is_some() {
            frames.extend(["lane.clone", "lane.push"]);
            frames.extend(XFER_FRAMES);
        }
        if let Some(trees) = self.inner.trees.get() {
            frames.extend(TREE_BASE_FRAMES);
            if trees.moves_bytes() {
                frames.extend(TREE_TRANSFER_FRAMES);
            }
        }
        frames
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.inner.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn journal(&self) -> std::sync::MutexGuard<'_, Box<dyn Journal>> {
        self.inner.journal.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_current(&self, generation: u64) -> bool {
        self.state()
            .current
            .as_ref()
            .is_some_and(|(current, _)| *current == generation)
    }

    #[must_use]
    pub fn session_count(&self) -> usize {
        self.state().sessions.len()
    }

    /// A new authenticated socket: `resume` first, then the sessions of a previous process as gone, then every
    /// result the hub has not acknowledged. Returns the socket's generation (for `receive_*` and `detach`).
    pub fn attach(&self, socket: Arc<dyn WorkerSocket>) -> u64 {
        let generation = self.inner.counter.fetch_add(1, Ordering::SeqCst) + 1;
        let entries = self.journal().load().entries;
        let mut state = self.state();
        state.current = Some((generation, Arc::clone(&socket)));
        state.assembler.reset();
        let sched = &self.inner.sched;
        sched.enqueue(None, "-", json!({ "type": "resume", "entries": entries }).to_string());
        for s in std::mem::take(&mut state.restored) {
            let close = json!({ "type": "session.close", "s": s, "reason": "worker_shutdown" });
            sched.enqueue(None, "-", close.to_string());
            let _ = self.journal().close_session(&s);
        }
        for ((s, id), frame) in &state.held {
            sched.enqueue(Some(s), id, frame.clone());
        }
        drop(state);
        // Transfers in frames outlive a socket: each side says how far it got, the sender goes on from there.
        self.inner.xfer.resume(sched);
        sched.attach(generation, socket);
        // 1.5: the device's trees, first thing after the resume on every connect (never delayed by the interval).
        if self.inner.trees.get().is_some() {
            let side = self.clone();
            thread::spawn(move || side.send_inventory(generation));
        }
        generation
    }

    /// Lists the trees and sends `tree.inventory` on the socket of `generation` (if it is still the current one).
    fn send_inventory(&self, generation: u64) {
        let Some(trees) = self.inner.trees.get() else {
            return;
        };
        *self.inner.inventory_at.lock().unwrap_or_else(PoisonError::into_inner) = Some(Instant::now());
        let inventory = {
            let _turn = self.inner.tree_lock.lock().unwrap_or_else(PoisonError::into_inner);
            trees.inventory()
        };
        if !self.is_current(generation) {
            return;
        }
        if let Ok(frame) = encode_frame("tree.inventory", &inventory) {
            self.inner.sched.enqueue(None, "-", frame.to_string());
        }
    }

    /// This device's trees changed (made, synced, pushed, wiped): a new `tree.inventory`, at most once every
    /// `TREE_INVENTORY_MIN_INTERVAL_MS`. Offline, nothing is sent: the next connect sends a fresh one anyway.
    pub fn trees_changed(&self) {
        if self.inner.trees.get().is_none() || self.inner.inventory_waiting.swap(true, Ordering::SeqCst) {
            return;
        }
        let last = *self.inner.inventory_at.lock().unwrap_or_else(PoisonError::into_inner);
        let wait = last.map_or(Duration::ZERO, |at| {
            (at + Duration::from_millis(TREE_INVENTORY_MIN_INTERVAL_MS)).saturating_duration_since(Instant::now())
        });
        let side = self.clone();
        thread::spawn(move || {
            thread::sleep(wait);
            side.inner.inventory_waiting.store(false, Ordering::SeqCst);
            let generation = side.state().current.as_ref().map(|(generation, _)| *generation);
            if let Some(generation) = generation {
                side.send_inventory(generation);
            }
        });
    }

    /// A 1.5 tree order (device-level, no session): run on its own thread, answered `tree.result` under its id, then a
    /// new inventory. A frame that is not an order (a missing id, an unknown type) breaks the connection, as the
    /// TypeScript worker does.
    fn tree(&self, generation: u64, message: Map<String, Value>) {
        let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
        let has_ids =
            message.get("id").is_some_and(Value::is_string) && message.get("treeId").is_some_and(Value::is_string);
        if !has_ids || !matches!(kind, "tree.create" | "tree.sync" | "tree.push" | "tree.wipe") {
            self.fail(generation);
            return;
        }
        let Some(trees) = self.inner.trees.get().cloned() else {
            let mut reply = json!({ "type": "tree.result", "id": message["id"], "treeId": message["treeId"],
                "op": kind.trim_start_matches("tree."), "ok": false, "reason": "error",
                "error": "this worker keeps no working trees" });
            if let Value::Object(reply) = &mut reply {
                reply.retain(|_, value| !value.is_null());
            }
            self.inner.sched.enqueue(None, "-", reply.to_string());
            return;
        };
        let side = self.clone();
        thread::spawn(move || {
            let busy = |folder: &std::path::Path| side.session_in(folder);
            let result = {
                let _turn = side.inner.tree_lock.lock().unwrap_or_else(PoisonError::into_inner);
                trees.run(&message, &busy)
            };
            if let Ok(frame) = encode_frame("tree.result", &result) {
                side.inner.sched.enqueue(None, "-", frame.to_string());
            }
            side.trees_changed();
        });
    }

    /// Whether an open session works in `folder` (its root is the folder or inside it).
    fn session_in(&self, folder: &std::path::Path) -> bool {
        let roots: Vec<PathBuf> = self
            .state()
            .sessions
            .values()
            .map(|session| session.root.clone())
            .collect();
        roots
            .iter()
            .filter_map(|root| std::fs::canonicalize(root).ok())
            .any(|root| root.starts_with(folder))
    }

    /// The socket of `generation` closed.
    pub fn detach(&self, generation: u64) {
        let mut state = self.state();
        if state
            .current
            .as_ref()
            .is_some_and(|(current, _)| *current == generation)
        {
            state.current = None;
        }
        drop(state);
        self.inner.sched.detach(generation);
    }

    /// A binary frame from the socket of `generation`.
    pub fn receive_binary(&self, generation: u64, bytes: &[u8]) {
        let text = {
            let mut state = self.state();
            if state.current.as_ref().is_none_or(|(current, _)| *current != generation) {
                return;
            }
            state.assembler.push(bytes)
        };
        match text {
            Ok(Some(text)) => self.receive_text(generation, &text),
            Ok(None) => {}
            Err(_) => self.fail(generation),
        }
    }

    /// A text frame from the socket of `generation`.
    pub fn receive_text(&self, generation: u64, text: &str) {
        if !self.is_current(generation) {
            return;
        }
        let Ok(Value::Object(mut message)) = serde_json::from_str::<Value>(text) else {
            self.fail(generation);
            return;
        };
        // Protocol 1.5: tree orders belong to the device, not a session (no `s`).
        if message
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|kind| kind.starts_with("tree."))
        {
            self.tree(generation, message);
            return;
        }
        let Some(Value::String(s)) = message.remove("s") else {
            self.fail(generation);
            return;
        };
        let kind = message.get("type").and_then(Value::as_str).unwrap_or("").to_owned();
        match kind.as_str() {
            "session.open" => {
                let root = message.get("root").and_then(Value::as_str).unwrap_or("").to_owned();
                let mode = message
                    .get("permissionMode")
                    .and_then(Value::as_str)
                    .unwrap_or("ask")
                    .to_owned();
                let limits = message.get("limits").filter(|limits| !limits.is_null()).cloned();
                // A3.6: a sandbox session is placed in a sandbox or not at all. This side places none (it announces
                // `sandboxes: false`), so it refuses one rather than run it directly in its place: the hub may ask
                // anyway (an `AutoHUB` agent's machine row says "unknown, the agent decides").
                match message.get("placement") {
                    None | Some(Value::Null) => {}
                    Some(Value::String(placement)) if placement == "direct" => {}
                    Some(_) => {
                        self.refuse_open(&s);
                        return;
                    }
                }
                self.open(SessionRecord {
                    s,
                    root,
                    permission_mode: mode,
                    limits,
                });
            }
            "session.close" => self.close_session(&s, "done", false, None),
            "transfer" => self.transfer(&s, &message),
            "lane.clone" | "lane.push" => self.lane(&s, &kind, &message),
            kind if kind.starts_with("xfer.") => {
                self.inner.xfer.on_frame(&self.inner.sched, &s, &message, text.len());
            }
            "ack" => {
                if let Some(id) = message.get("id").and_then(Value::as_str) {
                    self.state().held.remove(&(s.clone(), id.to_owned()));
                    let _ = self.journal().ack(&s, id);
                }
            }
            _ => self.deliver(&s, &Value::Object(message)),
        }
    }

    fn deliver(&self, s: &str, message: &Value) {
        let mut state = self.state();
        let Some(lines) = state.sessions.get(s).map(|session| session.lines.clone()) else {
            if state.refused.insert(s.to_owned()) {
                let close = json!({ "type": "session.close", "s": s, "reason": "error" });
                self.inner.sched.enqueue(None, "-", close.to_string());
            }
            return;
        };
        drop(state);
        if message.get("type").and_then(Value::as_str) == Some("call")
            && let Some(id) = message.get("id").and_then(Value::as_str)
            && self.journal().take(s, id).is_err()
        {
            // A call that cannot be journalled is not run: a restart could not tell whether it ran.
            let error = json!({ "type": "result", "id": id, "ok": false,
                "error": { "code": "internal", "message": "the worker's journal cannot be written" } });
            if let Ok(frame) = envelope(s, &error) {
                self.inner.sched.enqueue(Some(s), id, frame);
            }
            return;
        }
        let mut line = message.to_string().into_bytes();
        line.push(b'\n');
        let _ = lines.send(line);
    }

    fn open(&self, record: SessionRecord) {
        if self.state().sessions.contains_key(&record.s) {
            return;
        }
        let Ok(host) = (self.inner.create_host)(&record) else {
            let close = json!({ "type": "session.close", "s": record.s, "reason": "error" });
            self.inner.sched.enqueue(None, "-", close.to_string());
            return;
        };
        let _ = self.journal().open_session(&record);
        let (sender, receiver) = channel();
        let token = self.inner.counter.fetch_add(1, Ordering::SeqCst) + 1;
        self.state().sessions.insert(
            record.s.clone(),
            Session {
                token,
                lines: sender,
                root: PathBuf::from(&record.root),
            },
        );
        let writer = EnvelopeWriter::new(record.s.clone(), token, Arc::downgrade(&self.inner));
        let side = self.clone();
        let ask = self.inner.ask;
        let s = record.s;
        thread::spawn(move || {
            let mut reader = ChannelReader::new(receiver);
            serve(host, &mut reader, Box::new(writer), ask);
            // The host side ended it (a `shutdown`): tell the hub, unless the hub ended it first.
            side.close_session(&s, "done", true, Some(token));
        });
    }

    /// A `session.open` this side will not serve: answered `session.close` with `error`, nothing opened.
    fn refuse_open(&self, s: &str) {
        let close = json!({ "type": "session.close", "s": s, "reason": "error" });
        self.inner.sched.enqueue(None, "-", close.to_string());
    }

    /// Ends a session: its host is disposed (the channel closes, `serve` stops every call and process).
    fn close_session(&self, s: &str, reason: &str, tell_hub: bool, token: Option<u64>) {
        let mut state = self.state();
        match state.sessions.get(s) {
            Some(session) if token.is_none_or(|token| token == session.token) => {}
            _ => return,
        }
        state.sessions.remove(s);
        state.held.retain(|(held_s, _), _| held_s != s);
        drop(state);
        self.inner.xfer.drop_session(s);
        let _ = self.journal().close_session(s);
        if tell_hub {
            let close = json!({ "type": "session.close", "s": s, "reason": reason });
            self.inner.sched.enqueue(None, "-", close.to_string());
        }
    }

    /// The session's folder, if it is open here.
    fn root_of(&self, s: &str) -> Option<PathBuf> {
        let root = self.state().sessions.get(s).map(|session| session.root.clone())?;
        std::fs::canonicalize(root).ok()
    }

    /// A `transfer` (1.2's sync and collect) on the frames road: answered `transfer.result`.
    fn transfer(&self, s: &str, message: &Map<String, Value>) {
        let Some(id) = message.get("id").and_then(Value::as_str).map(str::to_owned) else {
            return;
        };
        let sched = &self.inner.sched;
        let reply = move |sched: &Scheduler, result: Value| {
            let mut frame = json!({ "type": "transfer.result", "s": s, "id": id });
            if let (Value::Object(frame), Value::Object(result)) = (&mut frame, result) {
                frame.extend(result);
            }
            sched.enqueue(None, "-", frame.to_string());
        };
        let refusal = |error: String| json!({ "ok": false, "error": error });
        let Some(root) = self.root_of(s) else {
            reply(sched, refusal("no such session".to_owned()));
            return;
        };
        let Some(config) = self.inner.transfers.get().cloned() else {
            reply(sched, refusal("this worker does not sync".to_owned()));
            return;
        };
        let order = message.clone();
        let id = order.get("id").and_then(Value::as_str).unwrap_or_default().to_owned();
        if message.get("road").and_then(Value::as_str) != Some("frames") {
            let Some(hub) = self.inner.hub.get().cloned() else {
                reply(sched, refusal("this worker moves bundles in frames only".to_owned()));
                return;
            };
            let kind = order.get("kind").and_then(Value::as_str).unwrap_or_default().to_owned();
            let side = self.clone();
            let s = s.to_owned();
            thread::spawn(move || {
                let result = match kind.as_str() {
                    "clone" => transfers::prepare_clone_https(hub.as_ref(), &config, &root, &order, None)
                        .and_then(|prepared| transfers::finish_clone_https(&config, &root, &order, &prepared, None))
                        .map_or_else(
                            |error| json!({ "ok": false, "error": error }),
                            |head| json!({ "ok": true, "head": head }),
                        ),
                    "collect" => transfers::collect_https(hub.as_ref(), &config, &root, &order, None).map_or_else(
                        |error| json!({ "ok": false, "error": error }),
                        |done| collected_json(&done),
                    ),
                    _ => json!({ "ok": false, "error": "the order is malformed (kind)" }),
                };
                let mut frame = json!({ "type": "transfer.result", "s": s, "id": id });
                if let (Value::Object(frame), Value::Object(result)) = (&mut frame, result) {
                    frame.extend(result);
                }
                side.inner.sched.enqueue(None, "-", frame.to_string());
            });
            return;
        }
        match order.get("kind").and_then(Value::as_str) {
            Some("clone") => {
                // Prepared here, on the reading thread: the bundle's chunks follow the order at once.
                let prepared = match transfers::prepare_clone(&self.inner.xfer, &config, &root, s, &id, &order, None) {
                    Ok(prepared) => prepared,
                    Err(error) => {
                        reply(sched, refusal(error));
                        return;
                    }
                };
                let side = self.clone();
                let s = s.to_owned();
                thread::spawn(move || {
                    let inner = &side.inner;
                    let result = transfers::finish_clone(
                        &inner.xfer,
                        &inner.sched,
                        &config,
                        &root,
                        &s,
                        &id,
                        &order,
                        &prepared,
                        None,
                    )
                    .map_or_else(
                        |error| json!({ "ok": false, "error": error }),
                        |head| json!({ "ok": true, "head": head }),
                    );
                    inner.xfer.cancel(&inner.sched, &s, &id, "the transfer ended");
                    let mut frame = json!({ "type": "transfer.result", "s": s, "id": id });
                    if let (Value::Object(frame), Value::Object(result)) = (&mut frame, result) {
                        frame.extend(result);
                    }
                    inner.sched.enqueue(None, "-", frame.to_string());
                });
            }
            Some("collect") => {
                let side = self.clone();
                let s = s.to_owned();
                thread::spawn(move || {
                    let inner = &side.inner;
                    let result =
                        match transfers::collect(&inner.xfer, &inner.sched, &config, &root, &s, &id, &order, None) {
                            Ok(collected) => collected_json(&collected),
                            Err(error) => json!({ "ok": false, "error": error }),
                        };
                    inner.xfer.cancel(&inner.sched, &s, &id, "the transfer ended");
                    let mut frame = json!({ "type": "transfer.result", "s": s, "id": id });
                    if let (Value::Object(frame), Value::Object(result)) = (&mut frame, result) {
                        frame.extend(result);
                    }
                    inner.sched.enqueue(None, "-", frame.to_string());
                });
            }
            _ => reply(sched, refusal("the order is malformed (kind)".to_owned())),
        }
    }

    /// A `lane.clone` / `lane.push` (1.3, A3.13) on the frames road: answered `lane.result` on the session's lane.
    fn lane(&self, s: &str, kind: &str, message: &Map<String, Value>) {
        let id = message.get("id").and_then(Value::as_str).unwrap_or("-").to_owned();
        let lane_id = message
            .get("laneId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let op = if kind == "lane.clone" { "clone" } else { "push" };
        let send = {
            let s = s.to_owned();
            let id = id.clone();
            let lane_id = lane_id.clone();
            move |sched: &Scheduler, result: Value| {
                let mut frame = json!({ "type": "lane.result", "s": s, "id": id, "laneId": lane_id, "op": op });
                if let (Value::Object(frame), Value::Object(result)) = (&mut frame, result) {
                    frame.extend(result);
                }
                sched.enqueue(Some(&s), &id, frame.to_string());
            }
        };
        let sched = &self.inner.sched;
        let refusal = |error: String| json!({ "ok": false, "error": error });
        let Some(root) = self.root_of(s) else {
            send(sched, refusal("no such session".to_owned()));
            return;
        };
        let Some(config) = self.inner.transfers.get().cloned() else {
            send(sched, refusal("this worker runs no lanes".to_owned()));
            return;
        };
        let https = message.get("road").and_then(Value::as_str) != Some("frames");
        let hub = self.inner.hub.get().cloned();
        if https && hub.is_none() {
            send(sched, refusal("this worker moves bundles in frames only".to_owned()));
            return;
        }
        if lane_id.is_empty() || lane_id.len() > 200 {
            send(sched, refusal("the order is malformed (laneId)".to_owned()));
            return;
        }
        let order = message.clone();
        if let (true, Some(hub)) = (https, hub) {
            let side = self.clone();
            let clone = kind == "lane.clone";
            thread::spawn(move || {
                let result = if clone {
                    let folder = order
                        .get("folder")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned();
                    if order
                        .get("base")
                        .and_then(Value::as_str)
                        .is_some_and(transfers::commit_ok)
                    {
                        transfers::prepare_clone_https(hub.as_ref(), &config, &root, &order, Some(&folder))
                            .and_then(|prepared| {
                                let lane = Some((folder.as_str(), lane_id.as_str()));
                                transfers::finish_clone_https(&config, &root, &order, &prepared, lane)
                            })
                            .map_or_else(
                                |error| json!({ "ok": false, "error": error }),
                                |head| json!({ "ok": true, "head": head }),
                            )
                    } else {
                        json!({ "ok": false, "error": "the order is malformed (base)" })
                    }
                } else {
                    transfers::collect_https(hub.as_ref(), &config, &root, &order, Some(&lane_id)).map_or_else(
                        |error| json!({ "ok": false, "error": error }),
                        |done| collected_json(&done),
                    )
                };
                send(&side.inner.sched, result);
            });
            return;
        }
        if kind == "lane.clone" {
            let folder = order
                .get("folder")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            if !order
                .get("base")
                .and_then(Value::as_str)
                .is_some_and(transfers::commit_ok)
            {
                send(sched, refusal("the order is malformed (base)".to_owned()));
                return;
            }
            let prepared =
                match transfers::prepare_clone(&self.inner.xfer, &config, &root, s, &id, &order, Some(&folder)) {
                    Ok(prepared) => prepared,
                    Err(error) => {
                        send(sched, refusal(error));
                        return;
                    }
                };
            let side = self.clone();
            let s = s.to_owned();
            thread::spawn(move || {
                let inner = &side.inner;
                let lane = Some((folder.as_str(), lane_id.as_str()));
                let result = transfers::finish_clone(
                    &inner.xfer,
                    &inner.sched,
                    &config,
                    &root,
                    &s,
                    &id,
                    &order,
                    &prepared,
                    lane,
                )
                .map_or_else(
                    |error| json!({ "ok": false, "error": error }),
                    |head| json!({ "ok": true, "head": head }),
                );
                inner.xfer.cancel(&inner.sched, &s, &id, "the transfer ended");
                send(&inner.sched, result);
            });
        } else {
            let side = self.clone();
            let s = s.to_owned();
            thread::spawn(move || {
                let inner = &side.inner;
                let result = match transfers::collect(
                    &inner.xfer,
                    &inner.sched,
                    &config,
                    &root,
                    &s,
                    &id,
                    &order,
                    Some(&lane_id),
                ) {
                    Ok(collected) => collected_json(&collected),
                    Err(error) => json!({ "ok": false, "error": error }),
                };
                inner.xfer.cancel(&inner.sched, &s, &id, "the transfer ended");
                send(&inner.sched, result);
            });
        }
    }

    /// The worker is stopping: every session ends, every host is disposed.
    pub fn close(&self) {
        let sessions: Vec<String> = self.state().sessions.keys().cloned().collect();
        for s in sessions {
            self.close_session(&s, "worker_shutdown", true, None);
        }
    }

    fn fail(&self, generation: u64) {
        let socket = {
            let mut state = self.state();
            match state.current.take() {
                Some((current, socket)) if current == generation => Some(socket),
                other => {
                    state.current = other;
                    None
                }
            }
        };
        self.inner.sched.detach(generation);
        if let Some(socket) = socket {
            socket.close();
        }
    }
}

fn collected_json(collected: &transfers::Collected) -> Value {
    match &collected.sent {
        None => json!({ "ok": true, "head": collected.head, "size": 0 }),
        Some((size, sha256)) => json!({ "ok": true, "head": collected.head, "size": size, "sha256": sha256 }),
    }
}
