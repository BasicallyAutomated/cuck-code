//! Transfer in frames (protocol 1.3, ledger L.20, cc232): the bundle of a sync, a collect or a lane moving as
//! numbered `xfer.chunk` frames under its order's `s` and `id`, for a connection that carries nothing else (a lease
//! relayed through `AutoHUB`, whose agent cannot reach the hub's HTTPS). The same frames and checks as the TypeScript
//! side (`packages/tool-host/src/protocol/worker-xfer.ts`, `packages/tool-host/src/wire/worker-xfer.ts`); the
//! conformance suite drives both through one scenario.
//!
//! * Receiving (a clone): each chunk is checked (a frame over 64 KiB, a chunk over 32 KiB or bytes past the order's
//!   size are `too-large`; a chunk past the next is `out-of-order`; one at or below the last held is a RESEND,
//!   ignored and acknowledged again), written to the bundle file and acknowledged. `xfer.end` must match what arrived
//!   and what the order named (`mismatch` otherwise).
//! * Sending (a collect, a lane push): chunks of 32 KiB, at most 16 unacknowledged, then `xfer.end`; done when every
//!   chunk is acknowledged.
//! * Resuming: on a new socket, receivers acknowledge what they hold and senders send again from their last ack.
//! * A refusal fails that transfer (`xfer.fail` to the other side), never the session.

use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{Read, Write};
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::sched::Scheduler;

/// Bytes one `xfer.chunk` carries, decoded.
pub const XFER_CHUNK_MAX: usize = 32 * 1024;
/// The largest transfer frame accepted (the shared 64 KiB frame).
pub const XFER_FRAME_MAX: usize = 64 * 1024;
/// Chunks in flight without an acknowledgement.
pub const XFER_WINDOW: u64 = 16;

/// What a receiver expects of a transfer.
#[derive(Debug, Clone)]
pub struct Expect {
    pub max_bytes: u64,
    pub size: Option<u64>,
    pub sha256: Option<String>,
}

/// The verdict on one received chunk.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    Next(Vec<u8>),
    Resend,
    Refuse(&'static str, String),
}

fn base64_ok(data: &str) -> bool {
    data.len().is_multiple_of(4)
        && data.bytes().enumerate().all(|(at, byte)| {
            byte.is_ascii_alphanumeric() || byte == b'+' || byte == b'/' || (byte == b'=' && at + 2 >= data.len())
        })
}

/// A mutant proof's weakening (only in a build with the `xfer-mutants` feature, which no release has): the check
/// `TOOL_HOST_XFER_MUTANT` names is skipped (`oversized` or `out-of-order`).
fn mutant(name: &str) -> bool {
    cfg!(feature = "xfer-mutants") && std::env::var("TOOL_HOST_XFER_MUTANT").is_ok_and(|value| value == name)
}

/// The receiver's check of one chunk (the same rule as the TypeScript `checkChunk`).
#[must_use]
pub fn check_chunk(
    seq: Option<u64>,
    data: Option<&str>,
    frame_bytes: usize,
    held: u64,
    received: u64,
    expect: &Expect,
) -> Verdict {
    if frame_bytes > XFER_FRAME_MAX && !mutant("oversized") {
        return Verdict::Refuse("too-large", "a transfer frame carries at most 64 KiB".to_owned());
    }
    let Some(data) = data.filter(|data| base64_ok(data)) else {
        return Verdict::Refuse("malformed", "a chunk is not base64".to_owned());
    };
    let padding = data.bytes().rev().take_while(|byte| *byte == b'=').count();
    let decoded_len = data.len() / 4 * 3 - padding;
    if decoded_len > XFER_CHUNK_MAX && !mutant("oversized") {
        return Verdict::Refuse("too-large", "a chunk carries at most 32 KiB".to_owned());
    }
    let Some(seq) = seq.filter(|seq| *seq >= 1) else {
        return Verdict::Refuse("malformed", "a chunk without its seq".to_owned());
    };
    if seq <= held {
        return Verdict::Resend;
    }
    if seq != held + 1 && !mutant("out-of-order") {
        return Verdict::Refuse("out-of-order", format!("expected chunk {}", held + 1));
    }
    let limit = expect.max_bytes.min(expect.size.unwrap_or(u64::MAX));
    if received + decoded_len as u64 > limit {
        return Verdict::Refuse("too-large", "the transfer is larger than its order allows".to_owned());
    }
    match base64::engine::general_purpose::STANDARD.decode(data) {
        Ok(bytes) => Verdict::Next(bytes),
        Err(_) => Verdict::Refuse("malformed", "a chunk is not base64".to_owned()),
    }
}

/// The receiver's check at `xfer.end` (the same rule as the TypeScript `checkEnd`): None when it all checks out.
#[must_use]
pub fn check_end(
    chunks: Option<u64>,
    size: Option<u64>,
    sha256: Option<&str>,
    held: u64,
    received: u64,
    got: &str,
    expect: &Expect,
) -> Option<String> {
    let sha_ok = sha256.is_some_and(|sha| {
        sha.len() == 64
            && sha
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    });
    if !sha_ok {
        return Some("the end names no SHA-256".to_owned());
    }
    if chunks != Some(held) {
        return Some(format!(
            "the sender sent {} chunks, {held} arrived",
            chunks.map_or_else(|| "?".to_owned(), |c| c.to_string())
        ));
    }
    if size != Some(received) {
        return Some("the bytes that arrived are not the size sent".to_owned());
    }
    if sha256 != Some(got) {
        return Some("the bytes that arrived do not have the SHA-256 sent".to_owned());
    }
    if expect.size.is_some_and(|size| size != received) {
        return Some("the bundle is not the size ordered".to_owned());
    }
    if expect.sha256.as_deref().is_some_and(|sha| sha != got) {
        return Some("the bundle is not the one ordered".to_owned());
    }
    None
}

type Key = (String, String);

struct Incoming {
    expect: Expect,
    file: File,
    hasher: Sha256,
    held: u64,
    received: u64,
    end: Option<(u64, String)>,
    failed: Option<String>,
}

struct Outgoing {
    unacked: BTreeMap<u64, String>,
    acked: u64,
    sent: u64,
    end: Option<String>,
    failed: Option<String>,
}

#[derive(Default)]
struct State {
    incoming: HashMap<Key, Incoming>,
    outgoing: HashMap<Key, Outgoing>,
}

/// One connection end's transfers in frames.
#[derive(Default)]
pub struct Xfer {
    state: Mutex<State>,
    changed: Condvar,
}

fn frame(kind: &str, s: &str, id: &str, mut fields: Map<String, Value>) -> String {
    fields.insert("type".to_owned(), Value::String(kind.to_owned()));
    fields.insert("s".to_owned(), Value::String(s.to_owned()));
    fields.insert("id".to_owned(), Value::String(id.to_owned()));
    Value::Object(fields).to_string()
}

fn fields(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

impl Xfer {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Expects transfer `id` of session `s`, its bytes written to `file`.
    pub fn expect(&self, s: &str, id: &str, expect: Expect, file: File) {
        self.lock().incoming.insert(
            (s.to_owned(), id.to_owned()),
            Incoming {
                expect,
                file,
                hasher: Sha256::new(),
                held: 0,
                received: 0,
                end: None,
                failed: None,
            },
        );
    }

    /// Waits for an expected transfer to end: its size and SHA-256, or why it failed.
    ///
    /// # Errors
    /// The transfer failed, or nothing arrived within `timeout` (it is then failed and the sender told).
    pub fn wait(&self, sched: &Scheduler, s: &str, id: &str, timeout: Duration) -> Result<(u64, String), String> {
        let key = (s.to_owned(), id.to_owned());
        let deadline = Instant::now() + timeout;
        let mut state = self.lock();
        loop {
            let Some(incoming) = state.incoming.get(&key) else {
                return Err("no such transfer".to_owned());
            };
            if let Some(error) = &incoming.failed {
                let error = error.clone();
                state.incoming.remove(&key);
                return Err(error);
            }
            if let Some(end) = &incoming.end {
                let end = end.clone();
                state.incoming.remove(&key);
                return Ok(end);
            }
            let now = Instant::now();
            if now >= deadline {
                state.incoming.remove(&key);
                drop(state);
                sched.enqueue(
                    Some(s),
                    id,
                    frame(
                        "xfer.fail",
                        s,
                        id,
                        fields(json!({ "error": "the bundle did not arrive in time" })),
                    ),
                );
                return Err("the bundle did not arrive in time".to_owned());
            }
            state = self
                .changed
                .wait_timeout(state, deadline - now)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    /// Sends `reader`'s bytes as transfer `id` of session `s`: their size and SHA-256 once all are acknowledged.
    ///
    /// # Errors
    /// The file could not be read, the other side refused it, or the session ended.
    pub fn send(&self, sched: &Scheduler, s: &str, id: &str, reader: &mut dyn Read) -> Result<(u64, String), String> {
        let key = (s.to_owned(), id.to_owned());
        self.lock().outgoing.insert(
            key.clone(),
            Outgoing {
                unacked: BTreeMap::new(),
                acked: 0,
                sent: 0,
                end: None,
                failed: None,
            },
        );
        let result = self.pump(sched, s, id, &key, reader);
        let mut state = self.lock();
        let failed = state.outgoing.remove(&key).and_then(|out| out.failed);
        drop(state);
        match (result, failed) {
            (Ok(done), None) => Ok(done),
            (Ok(_), Some(error)) | (Err(error), _) => Err(error),
        }
    }

    fn pump(
        &self,
        sched: &Scheduler,
        s: &str,
        id: &str,
        key: &Key,
        reader: &mut dyn Read,
    ) -> Result<(u64, String), String> {
        let mut hasher = Sha256::new();
        let mut size = 0_u64;
        let mut buffer = vec![0_u8; XFER_CHUNK_MAX];
        loop {
            let mut filled = 0;
            while filled < XFER_CHUNK_MAX {
                let read = reader.read(&mut buffer[filled..]).map_err(|error| error.to_string())?;
                if read == 0 {
                    break;
                }
                filled += read;
            }
            if filled == 0 {
                break;
            }
            let mut state = self.lock();
            loop {
                let out = state.outgoing.get(key).ok_or("the transfer ended")?;
                if let Some(error) = &out.failed {
                    return Err(error.clone());
                }
                if out.sent - out.acked < XFER_WINDOW {
                    break;
                }
                state = self.changed.wait(state).unwrap_or_else(PoisonError::into_inner);
            }
            let bytes = &buffer[..filled];
            hasher.update(bytes);
            size += filled as u64;
            let out = state.outgoing.get_mut(key).ok_or("the transfer ended")?;
            out.sent += 1;
            let text = frame(
                "xfer.chunk",
                s,
                id,
                fields(json!({ "seq": out.sent, "data": base64::engine::general_purpose::STANDARD.encode(bytes) })),
            );
            out.unacked.insert(out.sent, text.clone());
            drop(state);
            sched.enqueue(Some(s), id, text);
            if filled < XFER_CHUNK_MAX {
                break;
            }
        }
        let sha256 = format!("{:x}", hasher.finalize());
        let mut state = self.lock();
        let out = state.outgoing.get_mut(key).ok_or("the transfer ended")?;
        let end = frame(
            "xfer.end",
            s,
            id,
            fields(json!({ "chunks": out.sent, "size": size, "sha256": sha256 })),
        );
        out.end = Some(end.clone());
        drop(state);
        sched.enqueue(Some(s), id, end);
        let mut state = self.lock();
        loop {
            let out = state.outgoing.get(key).ok_or("the transfer ended")?;
            if let Some(error) = &out.failed {
                return Err(error.clone());
            }
            if out.acked == out.sent {
                return Ok((size, sha256));
            }
            state = self.changed.wait(state).unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// A received frame: true when it was a transfer frame (handled), false otherwise.
    pub fn on_frame(&self, sched: &Scheduler, s: &str, message: &Map<String, Value>, frame_bytes: usize) -> bool {
        let Some(kind) = message.get("type").and_then(Value::as_str) else {
            return false;
        };
        if !kind.starts_with("xfer.") {
            return false;
        }
        let Some(id) = message.get("id").and_then(Value::as_str) else {
            return true;
        };
        let key = (s.to_owned(), id.to_owned());
        let mut state = self.lock();
        match kind {
            "xfer.chunk" | "xfer.end" => {
                let Some(incoming) = state.incoming.get_mut(&key) else {
                    drop(state);
                    if kind == "xfer.chunk" {
                        sched.enqueue(
                            Some(s),
                            id,
                            frame("xfer.fail", s, id, fields(json!({ "error": "no such transfer" }))),
                        );
                    }
                    return true;
                };
                if incoming.failed.is_some() || incoming.end.is_some() {
                    return true;
                }
                let reply = if kind == "xfer.end" {
                    end_of(incoming, message)
                } else {
                    Some(chunk_of(incoming, message, frame_bytes))
                };
                drop(state);
                self.changed.notify_all();
                if let Some(reply) = reply {
                    sched.enqueue(Some(s), id, frame(reply.0, s, id, reply.1));
                }
            }
            "xfer.ack" => {
                if let (Some(out), Some(seq)) =
                    (state.outgoing.get_mut(&key), message.get("seq").and_then(Value::as_u64))
                    && seq > out.acked
                    && seq <= out.sent
                {
                    out.unacked.retain(|at, _| *at > seq);
                    out.acked = seq;
                }
                drop(state);
                self.changed.notify_all();
            }
            "xfer.fail" => {
                let error = message
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("the transfer failed");
                let error: String = error.chars().take(500).collect();
                if let Some(out) = state.outgoing.get_mut(&key)
                    && out.failed.is_none()
                {
                    out.failed = Some(error.clone());
                }
                if let Some(incoming) = state.incoming.get_mut(&key)
                    && incoming.failed.is_none()
                {
                    incoming.failed = Some(error);
                }
                drop(state);
                self.changed.notify_all();
            }
            _ => {}
        }
        true
    }

    /// A new socket: receivers acknowledge what they hold, senders send again from their last acknowledgement.
    pub fn resume(&self, sched: &Scheduler) {
        let state = self.lock();
        for ((s, id), incoming) in &state.incoming {
            sched.enqueue(
                Some(s),
                id,
                frame("xfer.ack", s, id, fields(json!({ "seq": incoming.held }))),
            );
        }
        for ((s, id), out) in &state.outgoing {
            for text in out.unacked.values() {
                sched.enqueue(Some(s), id, text.clone());
            }
            if let Some(end) = &out.end {
                sched.enqueue(Some(s), id, end.clone());
            }
        }
    }

    /// Ends transfer `id` of session `s` from this side, whichever way it runs (a no-op once it finished).
    pub fn cancel(&self, sched: &Scheduler, s: &str, id: &str, error: &str) {
        let key = (s.to_owned(), id.to_owned());
        let mut state = self.lock();
        let mut tell = false;
        if let Some(incoming) = state.incoming.remove(&key) {
            tell = incoming.failed.is_none() && incoming.end.is_none();
        }
        if let Some(out) = state.outgoing.get_mut(&key)
            && out.failed.is_none()
        {
            out.failed = Some(error.to_owned());
            tell = true;
        }
        drop(state);
        self.changed.notify_all();
        if tell {
            sched.enqueue(
                Some(s),
                id,
                frame("xfer.fail", s, id, fields(json!({ "error": error }))),
            );
        }
    }

    /// The session ended: its transfers fail.
    pub fn drop_session(&self, s: &str) {
        let mut state = self.lock();
        for ((session, _), incoming) in &mut state.incoming {
            if session == s && incoming.failed.is_none() {
                incoming.failed = Some("the session ended".to_owned());
            }
        }
        for ((session, _), out) in &mut state.outgoing {
            if session == s && out.failed.is_none() {
                out.failed = Some("the session ended".to_owned());
            }
        }
        drop(state);
        self.changed.notify_all();
    }
}

/// A chunk for `incoming`: written and acknowledged, a resend acknowledged again, or a refusal (the reply to send).
fn chunk_of(
    incoming: &mut Incoming,
    message: &Map<String, Value>,
    frame_bytes: usize,
) -> (&'static str, Map<String, Value>) {
    let verdict = check_chunk(
        message.get("seq").and_then(Value::as_u64),
        message.get("data").and_then(Value::as_str),
        frame_bytes,
        incoming.held,
        incoming.received,
        &incoming.expect,
    );
    match verdict {
        Verdict::Resend => ("xfer.ack", fields(json!({ "seq": incoming.held }))),
        Verdict::Refuse(code, why) => {
            let error = format!("{code}: {why}");
            incoming.failed = Some(error.clone());
            ("xfer.fail", fields(json!({ "error": error })))
        }
        Verdict::Next(bytes) => {
            if let Err(error) = incoming.file.write_all(&bytes) {
                let error = format!("the bundle could not be written: {error}");
                incoming.failed = Some(error.clone());
                return ("xfer.fail", fields(json!({ "error": error })));
            }
            incoming.hasher.update(&bytes);
            incoming.held += 1;
            incoming.received += bytes.len() as u64;
            ("xfer.ack", fields(json!({ "seq": incoming.held })))
        }
    }
}

fn end_of(incoming: &mut Incoming, message: &Map<String, Value>) -> Option<(&'static str, Map<String, Value>)> {
    let got = format!("{:x}", incoming.hasher.clone().finalize());
    let problem = check_end(
        message.get("chunks").and_then(Value::as_u64),
        message.get("size").and_then(Value::as_u64),
        message.get("sha256").and_then(Value::as_str),
        incoming.held,
        incoming.received,
        &got,
        &incoming.expect,
    );
    if let Some(problem) = problem {
        let error = format!("mismatch: {problem}");
        incoming.failed = Some(error.clone());
        return Some(("xfer.fail", fields(json!({ "error": error }))));
    }
    if let Err(error) = incoming.file.flush() {
        let error = format!("the bundle could not be written: {error}");
        incoming.failed = Some(error.clone());
        return Some(("xfer.fail", fields(json!({ "error": error }))));
    }
    incoming.end = Some((incoming.received, got));
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn expect(max: u64) -> Expect {
        Expect {
            max_bytes: max,
            size: None,
            sha256: None,
        }
    }

    #[test]
    fn a_chunk_is_next_a_resend_or_refused() {
        let data = base64::engine::general_purpose::STANDARD.encode(b"hello");
        assert_eq!(
            check_chunk(Some(1), Some(&data), 100, 0, 0, &expect(100)),
            Verdict::Next(b"hello".to_vec())
        );
        assert_eq!(
            check_chunk(Some(1), Some(&data), 100, 1, 5, &expect(100)),
            Verdict::Resend
        );
        assert!(matches!(
            check_chunk(Some(3), Some(&data), 100, 1, 5, &expect(100)),
            Verdict::Refuse("out-of-order", _)
        ));
        assert!(matches!(
            check_chunk(Some(1), Some(&data), XFER_FRAME_MAX + 1, 0, 0, &expect(100)),
            Verdict::Refuse("too-large", _)
        ));
        let big = base64::engine::general_purpose::STANDARD.encode(vec![0_u8; XFER_CHUNK_MAX + 1]);
        assert!(matches!(
            check_chunk(Some(1), Some(&big), 100, 0, 0, &expect(u64::MAX)),
            Verdict::Refuse("too-large", _)
        ));
        assert!(matches!(
            check_chunk(Some(1), Some(&data), 100, 0, 0, &expect(4)),
            Verdict::Refuse("too-large", _)
        ));
        assert!(matches!(
            check_chunk(Some(1), Some("@@@@"), 100, 0, 0, &expect(100)),
            Verdict::Refuse("malformed", _)
        ));
    }

    #[test]
    fn the_end_must_match_what_arrived() {
        let sha = format!("{:x}", Sha256::digest(b"hello"));
        assert_eq!(check_end(Some(1), Some(5), Some(&sha), 1, 5, &sha, &expect(100)), None);
        assert!(check_end(Some(2), Some(5), Some(&sha), 1, 5, &sha, &expect(100)).is_some());
        let ordered = Expect {
            max_bytes: 100,
            size: Some(6),
            sha256: None,
        };
        assert!(check_end(Some(1), Some(5), Some(&sha), 1, 5, &sha, &ordered).is_some());
    }
}
