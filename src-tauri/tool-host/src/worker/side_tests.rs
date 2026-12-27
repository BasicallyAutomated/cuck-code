//! The Rust worker side end to end over an in-memory socket: a session opens, a call runs once, its result is held
//! across a dropped socket and arrives after `resume`, the hub's `ack` empties the journal, and a large result is
//! cut into binary chunks no bigger than the cap.

use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};

use super::journal::MemoryJournal;
use super::sched::WorkerSocket;
use super::side::WorkerSide;
use super::{Assembler, unwrap};
use crate::host::{HostConfig, ToolHost};
use crate::protocol::PermissionMode;

enum Sent {
    Text(String),
    Binary(Vec<u8>),
}

struct TestSocket {
    tx: Mutex<Sender<Sent>>,
    open: Mutex<bool>,
}

impl WorkerSocket for TestSocket {
    fn send_text(&self, text: &str) -> std::io::Result<()> {
        self.send(Sent::Text(text.to_owned()))
    }
    fn send_binary(&self, bytes: &[u8]) -> std::io::Result<()> {
        self.send(Sent::Binary(bytes.to_vec()))
    }
    fn close(&self) {
        *self.open.lock().unwrap() = false;
    }
}

impl TestSocket {
    fn send(&self, sent: Sent) -> std::io::Result<()> {
        if !*self.open.lock().unwrap() {
            return Err(std::io::Error::other("closed"));
        }
        self.tx.lock().unwrap().send(sent).map_err(std::io::Error::other)
    }
}

fn socket() -> (Arc<TestSocket>, Receiver<Sent>) {
    let (tx, rx) = channel();
    (
        Arc::new(TestSocket {
            tx: Mutex::new(tx),
            open: Mutex::new(true),
        }),
        rx,
    )
}

/// The next whole message on `rx` (binary chunks put back together; each chunk checked against the cap).
fn next(rx: &Receiver<Sent>, assembler: &mut Assembler, max_chunk: &mut usize) -> Value {
    loop {
        match rx
            .recv_timeout(Duration::from_secs(20))
            .expect("a frame from the worker")
        {
            Sent::Text(text) => return serde_json::from_str(&text).unwrap(),
            Sent::Binary(bytes) => {
                *max_chunk = (*max_chunk).max(bytes.len());
                if let Some(text) = assembler.push(&bytes).unwrap() {
                    return serde_json::from_str(&text).unwrap();
                }
            }
        }
    }
}

fn until(rx: &Receiver<Sent>, assembler: &mut Assembler, max_chunk: &mut usize, kind: &str) -> Value {
    loop {
        let message = next(rx, assembler, max_chunk);
        if message["type"] == kind {
            return message;
        }
    }
}

fn project() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("worker-side-{}-{}", std::process::id(), rand_suffix()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("big.txt"), "x".repeat(300 * 1024)).unwrap();
    dunce_canonical(&dir)
}

fn rand_suffix() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos()
}

fn dunce_canonical(path: &std::path::Path) -> PathBuf {
    let canonical = std::fs::canonicalize(path).unwrap();
    let text = canonical.to_string_lossy().into_owned();
    PathBuf::from(text.strip_prefix(r"\\?\").map_or(text.clone(), str::to_owned))
}

#[test]
fn a_session_runs_once_holds_its_result_across_a_drop_and_chunks_big_frames() {
    let root = project();
    let side = WorkerSide::start(
        Box::new(MemoryJournal::default()),
        Box::new(|open| {
            let mut config = HostConfig::new(PathBuf::from(&open.root));
            config.mode = PermissionMode::parse(&open.permission_mode).unwrap_or(PermissionMode::Ask);
            config.pty = false;
            ToolHost::new(config)
        }),
        false,
    )
    .unwrap();
    let mut assembler = Assembler::new(1 << 24);
    let mut max_chunk = 0usize;

    let (first, rx) = socket();
    let generation = side.attach(first.clone());
    assert_eq!(next(&rx, &mut assembler, &mut max_chunk)["type"], "resume");
    let root_text = root.to_string_lossy().into_owned();
    let open = json!({ "type": "session.open", "s": "a", "root": root_text, "permissionMode": "plan" });
    side.receive_text(generation, &open.to_string());
    let hello = json!({ "type": "hello", "s": "a", "protocol": "1.2", "client": { "name": "t" } });
    side.receive_text(generation, &hello.to_string());
    let greeting = until(&rx, &mut assembler, &mut max_chunk, "hello");
    assert_eq!(greeting["s"], "a");

    // A 300 KiB read comes back as binary chunks, none over the 64 KiB cap.
    let read = json!({ "type": "call", "s": "a", "id": "c1", "tool": "fs.read", "input": { "path": "big.txt" } });
    side.receive_text(generation, &read.to_string());
    let result = until(&rx, &mut assembler, &mut max_chunk, "result");
    assert_eq!(result["ok"], true, "{result}");
    assert!(max_chunk > 0 && max_chunk <= 64 * 1024, "chunk {max_chunk}");

    // The socket drops before the hub acknowledges: the result is held and comes again after `resume`.
    first.close();
    side.detach(generation);
    let (second, rx2) = socket();
    let generation = side.attach(second);
    let resume = next(&rx2, &mut assembler, &mut max_chunk);
    assert_eq!(resume["type"], "resume");
    assert_eq!(resume["entries"], json!([{ "s": "a", "id": "c1", "state": "done" }]));
    let again = until(&rx2, &mut assembler, &mut max_chunk, "result");
    let (s, inner) = unwrap(&again.to_string()).unwrap();
    assert_eq!((s.as_str(), &inner["id"]), ("a", &json!("c1")));

    // The ack empties the journal; a reconnect then resumes with nothing.
    side.receive_text(generation, &json!({ "type": "ack", "s": "a", "id": "c1" }).to_string());
    side.detach(generation);
    let (third, rx3) = socket();
    let generation = side.attach(third);
    assert_eq!(next(&rx3, &mut assembler, &mut max_chunk)["entries"], json!([]));

    // A frame for a session this worker does not have answers `session.close`, once.
    side.receive_text(generation, &json!({ "type": "call", "s": "zz", "id": "q" }).to_string());
    let gone = until(&rx3, &mut assembler, &mut max_chunk, "session.close");
    assert_eq!(
        (gone["s"].as_str(), gone["reason"].as_str()),
        (Some("zz"), Some("error"))
    );
    assert_eq!(side.session_count(), 1);
    side.close();
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn a_session_s_limits_reach_its_host_and_malformed_ones_refuse_it() {
    // A3.9: the lease's request rides `session.open`; the factory (as `tool-host --worker-stdio` builds it) holds the
    // host to it and refuses a session whose limits it cannot read, rather than run it uncapped.
    let root = project();
    let seen: Arc<Mutex<Vec<Option<crate::enforce::JobLimits>>>> = Arc::new(Mutex::new(Vec::new()));
    let record = seen.clone();
    let side = WorkerSide::start(
        Box::new(MemoryJournal::default()),
        Box::new(move |open| {
            let mut config = HostConfig::new(PathBuf::from(&open.root));
            config.mode = PermissionMode::parse(&open.permission_mode).unwrap_or(PermissionMode::Ask);
            config.pty = false;
            config.job_limits = crate::enforce::session_limits(open.limits.as_ref())?;
            record.lock().unwrap().push(config.job_limits);
            ToolHost::new(config)
        }),
        false,
    )
    .unwrap();
    let mut assembler = Assembler::new(1 << 24);
    let mut max_chunk = 0usize;
    let (first, rx) = socket();
    let generation = side.attach(first);
    assert_eq!(next(&rx, &mut assembler, &mut max_chunk)["type"], "resume");
    let root_text = root.to_string_lossy().into_owned();

    let open = json!({ "type": "session.open", "s": "lim", "root": root_text, "permissionMode": "plan",
        "limits": { "memoryBytes": 536_870_912, "cores": 1.5, "pids": 64 } });
    side.receive_text(generation, &open.to_string());
    let hello = json!({ "type": "hello", "s": "lim", "protocol": "1.2", "client": { "name": "t" } });
    side.receive_text(generation, &hello.to_string());
    assert_eq!(until(&rx, &mut assembler, &mut max_chunk, "hello")["s"], "lim");
    let unlimited = json!({ "type": "session.open", "s": "free", "root": root_text, "permissionMode": "plan" });
    side.receive_text(generation, &unlimited.to_string());
    assert_eq!(
        *seen.lock().unwrap(),
        vec![
            Some(crate::enforce::JobLimits {
                memory_bytes: 536_870_912,
                cores: 1.5,
                processes: Some(64),
            }),
            None,
        ]
    );

    let bad = json!({ "type": "session.open", "s": "bad", "root": root_text, "permissionMode": "plan",
        "limits": { "memoryBytes": "8G", "cores": 1 } });
    side.receive_text(generation, &bad.to_string());
    let closed = until(&rx, &mut assembler, &mut max_chunk, "session.close");
    assert_eq!(closed["s"], "bad");
    assert_eq!(closed["reason"], "error");
    assert_eq!(
        seen.lock().unwrap().len(),
        2,
        "no host was made for the malformed limits"
    );
}

#[test]
fn a_device_with_trees_lists_them_on_connect_answers_orders_and_refuses_unplaced_sandboxes() {
    let root = project();
    let work = root.join("work");
    std::fs::create_dir_all(&work).unwrap();
    let opened = Arc::new(Mutex::new(0usize));
    let count = opened.clone();
    let trees = super::trees::DeviceTrees::open(&super::trees::TreeConfig {
        trees_root: work.join("trees"),
        own_data_dirs: vec![root.clone()],
        transport: None,
    })
    .unwrap();
    let side = WorkerSide::start(
        Box::new(MemoryJournal::default()),
        Box::new(move |open| {
            *count.lock().unwrap() += 1;
            let mut config = HostConfig::new(PathBuf::from(&open.root));
            config.pty = false;
            ToolHost::new(config)
        }),
        false,
    )
    .unwrap()
    .with_trees(trees);
    // Announced: the base frames; never the three that move bytes (no transport), never lanes (no transfers).
    assert_eq!(side.frames(), vec!["tree.inventory", "tree.wipe", "tree.result"]);
    let mut assembler = Assembler::new(1 << 24);
    let mut max_chunk = 0usize;
    let (first, rx) = socket();
    let generation = side.attach(first);
    assert_eq!(next(&rx, &mut assembler, &mut max_chunk)["type"], "resume");
    // The inventory follows the resume on every connect, device-level (no `s`).
    let inventory = until(&rx, &mut assembler, &mut max_chunk, "tree.inventory");
    assert_eq!(
        inventory,
        json!({ "type": "tree.inventory", "trees": [], "complete": true, "inputSources": {} })
    );
    // A tree order without `s` is answered under its id.
    let wipe = json!({ "type": "tree.wipe", "id": "op-1", "treeId": "nope", "discard": false, "expectHead": null });
    side.receive_text(generation, &wipe.to_string());
    let result = until(&rx, &mut assembler, &mut max_chunk, "tree.result");
    assert_eq!(result["id"], "op-1");
    assert_eq!(result["op"], "wipe");
    assert_eq!(result["ok"], false);
    assert_eq!(result["reason"], "not_cuck_tree");
    let create = json!({ "type": "tree.create", "id": "op-2", "treeId": "t2", "projectId": "p", "folder": "p/x",
        "branch": "x", "base": "a".repeat(40), "head": "a".repeat(40), "path": "/v1/machines/transfers/abcdefgh",
        "token": "t".repeat(40), "size": 1, "sha256": "b".repeat(64), "inputs": [] });
    side.receive_text(generation, &create.to_string());
    let refused = until(&rx, &mut assembler, &mut max_chunk, "tree.result");
    assert_eq!(
        (refused["op"].as_str(), refused["reason"].as_str()),
        (Some("create"), Some("error"))
    );

    // A3.6: a sandbox session this side cannot place is refused, never run directly in its place; so is an unknown
    // placement. A direct one opens.
    let root_text = root.to_string_lossy().into_owned();
    for (s, placement) in [("sb", json!("sandbox")), ("odd", json!(7))] {
        let open = json!({ "type": "session.open", "s": s, "root": root_text, "permissionMode": "plan",
            "placement": placement });
        side.receive_text(generation, &open.to_string());
        let closed = until(&rx, &mut assembler, &mut max_chunk, "session.close");
        assert_eq!(
            (closed["s"].as_str(), closed["reason"].as_str()),
            (Some(s), Some("error"))
        );
    }
    assert_eq!(*opened.lock().unwrap(), 0, "no host was made for a sandbox session");
    let direct = json!({ "type": "session.open", "s": "d", "root": root_text, "permissionMode": "plan",
        "placement": "direct" });
    side.receive_text(generation, &direct.to_string());
    let hello = json!({ "type": "hello", "s": "d", "protocol": "1.2", "client": { "name": "t" } });
    side.receive_text(generation, &hello.to_string());
    assert_eq!(until(&rx, &mut assembler, &mut max_chunk, "hello")["s"], "d");
    assert_eq!(*opened.lock().unwrap(), 1);
    side.close();
    let _ = std::fs::remove_dir_all(root);
}
