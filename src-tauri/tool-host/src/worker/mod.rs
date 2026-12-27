//! The worker wire's framing for the Rust host (protocol 1.2, A3.1), the same bytes as the TypeScript side
//! (`packages/tool-host/src/wire/worker-mux.ts`): the `{ "s": <session>, ...v1 }` envelope, binary frames
//! (`4-byte big-endian header length + UTF-8 JSON header + bytes`) for any frame larger than the connection's cap,
//! and their reassembly. Pure: no socket, no runtime. Beside it:
//!
//!   `journal`  the journal (a call recorded before it runs, held until the hub's `ack`, `lost` after a restart)
//!   `sched`    turns between sessions on the one socket, one frame or 64 KiB chunk per session per turn
//!   `side`     the worker's end: one host per session, `resume` on every (re)connect
//!   `stdio`    the wire over a pipe (`tool-host --worker-stdio`), what the conformance suite drives
//!   `stdio_transport` the hub's HTTPS for a pipe-served worker's trees: its parent moves the bytes (`--worker-trees`)
//!   `xfer`     1.3 transfer in frames: a sync's, collect's or lane's bundle as numbered `xfer.*` frames (L.20)
//!   `transfers` sync, collect and lanes over that road (`WorkerSide::with_transfers`)
//!   `trees`    protocol 1.5 working trees on this device (`WorkerSide::with_trees`): inventory, create, sync, push,
//!              wipe; the bytes over the hub's HTTPS through the embedder's `transfers::HubTransport`
//!   `tree_inputs` a new tree's local inputs, linked or copied from the source the server sent, refused by the
//!              device's own deny list (`crate::input_sources`) for system and credential folders
//!
//! The WebSocket transport and its device-key handshake are the embedder's: the TypeScript worker (`cuck worker`), or
//! the `AutoHUB` agent's built-in worker (`apps/agent/crates/code-worker`, which plugs into `sched::WorkerSocket` the
//! way `stdio` does). `side::WorkerSide::frames` is what such a worker announces.

mod channel;
pub mod journal;
pub mod sched;
pub mod side;
#[cfg(test)]
mod side_tests;
pub mod stdio;
pub mod stdio_transport;
pub mod transfers;
pub mod tree_inputs;
pub mod trees;
pub mod xfer;

use serde_json::{Map, Value};

use crate::protocol::worker_limits::MAX_SHARED_FRAME_BYTES;

/// Room kept for a binary frame's JSON header inside the frame cap.
pub const HEADER_ROOM: usize = 256;

/// The JSON header of a binary frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BinaryHeader {
    pub s: String,
    pub id: String,
    pub offset: u64,
    pub fin: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum FrameError {
    Short,
    HeaderOverrun,
    BadHeader,
    OutOfOrder,
    TooLarge,
    NotAnObject,
}

/// Puts a v1 message (a JSON object) in a session's envelope.
///
/// # Errors
/// `NotAnObject` when the message is not a JSON object.
pub fn envelope(s: &str, message: &Value) -> Result<String, FrameError> {
    let Value::Object(fields) = message else {
        return Err(FrameError::NotAnObject);
    };
    let mut out = Map::new();
    for (key, value) in fields {
        out.insert(key.clone(), value.clone());
    }
    out.insert("s".to_owned(), Value::String(s.to_owned()));
    Ok(Value::Object(out).to_string())
}

/// Takes a v1 message out of its envelope: the session and the message without `s`.
///
/// # Errors
/// `BadHeader` when the frame is not JSON or names no session; `NotAnObject` when it is not an object.
pub fn unwrap(frame: &str) -> Result<(String, Value), FrameError> {
    let value: Value = serde_json::from_str(frame).map_err(|_| FrameError::BadHeader)?;
    let Value::Object(mut fields) = value else {
        return Err(FrameError::NotAnObject);
    };
    let Some(Value::String(s)) = fields.remove("s") else {
        return Err(FrameError::BadHeader);
    };
    Ok((s, Value::Object(fields)))
}

/// One binary frame.
#[must_use]
pub fn encode_binary(header: &BinaryHeader, bytes: &[u8]) -> Vec<u8> {
    // Field order matches the TypeScript encoder (`JSON.stringify({ s, id, offset, final })`).
    let head = format!(
        "{{\"s\":{},\"id\":{},\"offset\":{},\"final\":{}}}",
        Value::String(header.s.clone()),
        Value::String(header.id.clone()),
        header.offset,
        header.fin
    );
    let mut out = Vec::with_capacity(4 + head.len() + bytes.len());
    out.extend_from_slice(&(head.len() as u32).to_be_bytes());
    out.extend_from_slice(head.as_bytes());
    out.extend_from_slice(bytes);
    out
}

/// Splits a binary frame into its header and bytes.
///
/// # Errors
/// `Short`, `HeaderOverrun` or `BadHeader` for a malformed frame.
pub fn decode_binary(frame: &[u8]) -> Result<(BinaryHeader, &[u8]), FrameError> {
    if frame.len() < 4 {
        return Err(FrameError::Short);
    }
    let length = u32::from_be_bytes([frame[0], frame[1], frame[2], frame[3]]) as usize;
    if length > frame.len() - 4 {
        return Err(FrameError::HeaderOverrun);
    }
    let header: Value = serde_json::from_slice(&frame[4..4 + length]).map_err(|_| FrameError::BadHeader)?;
    let (Some(s), Some(id), Some(offset), Some(fin)) = (
        header.get("s").and_then(Value::as_str),
        header.get("id").and_then(Value::as_str),
        header.get("offset").and_then(Value::as_u64),
        header.get("final").and_then(Value::as_bool),
    ) else {
        return Err(FrameError::BadHeader);
    };
    Ok((
        BinaryHeader {
            s: s.to_owned(),
            id: id.to_owned(),
            offset,
            fin,
        },
        &frame[4 + length..],
    ))
}

/// What goes on the socket for one enveloped frame: the text itself when it fits, else binary chunks.
pub enum Outgoing {
    Text(String),
    Binary(Vec<Vec<u8>>),
}

#[must_use]
/// Cuts `text` for session `s` (call `id`) so no frame exceeds `max` bytes (default: the shared cap).
pub fn frames_for(s: &str, id: &str, text: &str, max: Option<usize>) -> Outgoing {
    let max = max.unwrap_or(MAX_SHARED_FRAME_BYTES);
    let bytes = text.as_bytes();
    if bytes.len() <= max {
        return Outgoing::Text(text.to_owned());
    }
    let room = max - HEADER_ROOM;
    let mut chunks = Vec::new();
    let mut offset = 0usize;
    while offset < bytes.len() {
        let end = (offset + room).min(bytes.len());
        let header = BinaryHeader {
            s: s.to_owned(),
            id: id.to_owned(),
            offset: offset as u64,
            fin: end == bytes.len(),
        };
        chunks.push(encode_binary(&header, &bytes[offset..end]));
        offset = end;
    }
    Outgoing::Binary(chunks)
}

/// Puts chunked frames back together; one in flight per session (each session's frames are in order).
#[derive(Default)]
pub struct Assembler {
    parts: std::collections::HashMap<String, (String, u64, Vec<u8>)>,
    max_bytes: usize,
}

impl Assembler {
    #[must_use]
    pub fn new(max_bytes: usize) -> Self {
        Self {
            parts: std::collections::HashMap::new(),
            max_bytes,
        }
    }

    /// A binary frame in; the whole text once its last chunk is here.
    ///
    /// # Errors
    /// `OutOfOrder` for a gap or another call's chunk mid-way, `TooLarge` past the cap, `BadHeader` for bad UTF-8.
    pub fn push(&mut self, frame: &[u8]) -> Result<Option<String>, FrameError> {
        let (header, bytes) = decode_binary(frame)?;
        if header.offset == 0 {
            self.parts.insert(header.s.clone(), (header.id.clone(), 0, Vec::new()));
        }
        let Some((id, next, buffer)) = self.parts.get_mut(&header.s) else {
            return Err(FrameError::OutOfOrder);
        };
        if *id != header.id || *next != header.offset {
            return Err(FrameError::OutOfOrder);
        }
        buffer.extend_from_slice(bytes);
        *next += bytes.len() as u64;
        if buffer.len() > self.max_bytes {
            return Err(FrameError::TooLarge);
        }
        if !header.fin {
            return Ok(None);
        }
        let (_, _, whole) = self.parts.remove(&header.s).unwrap_or_default();
        String::from_utf8(whole).map(Some).map_err(|_| FrameError::BadHeader)
    }

    /// A new socket: half-received frames will be sent again from their start.
    pub fn reset(&mut self) {
        self.parts.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn envelope_round_trips_a_v1_message() {
        let message = json!({ "type": "call", "id": "c1", "tool": "fs.read", "input": { "path": "a" } });
        let frame = envelope("s1", &message).unwrap();
        let (s, back) = unwrap(&frame).unwrap();
        assert_eq!(s, "s1");
        assert_eq!(back, message);
        assert_eq!(envelope("s1", &json!([1])), Err(FrameError::NotAnObject));
    }

    #[test]
    fn binary_frames_match_the_typescript_bytes() {
        // encodeBinaryFrame({ s: 's', id: 'c', offset: 0, final: true }, [1, 2]) in worker-mux.ts.
        let frame = encode_binary(
            &BinaryHeader {
                s: "s".into(),
                id: "c".into(),
                offset: 0,
                fin: true,
            },
            &[1, 2],
        );
        let head = br#"{"s":"s","id":"c","offset":0,"final":true}"#;
        let mut expected = (head.len() as u32).to_be_bytes().to_vec();
        expected.extend_from_slice(head);
        expected.extend_from_slice(&[1, 2]);
        assert_eq!(frame, expected);
        let (header, bytes) = decode_binary(&frame).unwrap();
        assert_eq!(header.id, "c");
        assert_eq!(bytes, &[1, 2]);
        assert_eq!(
            decode_binary(&[0, 0, 0, 9, b'{']).unwrap_err(),
            FrameError::HeaderOverrun
        );
    }

    #[test]
    fn a_megabyte_is_cut_under_the_cap_and_reassembled() {
        let text = format!(
            "{{\"type\":\"call\",\"id\":\"w\",\"s\":\"a\",\"content\":\"{}\"}}",
            "x".repeat(1024 * 1024)
        );
        let Outgoing::Binary(chunks) = frames_for("a", "w", &text, None) else {
            panic!("a megabyte must be chunked");
        };
        assert!(chunks.len() >= 16);
        assert!(chunks.iter().all(|chunk| chunk.len() <= MAX_SHARED_FRAME_BYTES));
        let mut assembler = Assembler::new(32 * 1024 * 1024);
        let mut whole = None;
        for chunk in &chunks {
            whole = assembler.push(chunk).unwrap();
        }
        assert_eq!(whole.as_deref(), Some(text.as_str()));
        assert!(matches!(frames_for("a", "w", "{}", None), Outgoing::Text(_)));
    }

    #[test]
    fn a_gap_or_another_frame_mid_way_is_refused() {
        let text = "y".repeat(200_000);
        let Outgoing::Binary(chunks) = frames_for("a", "w", &text, None) else {
            panic!("chunked");
        };
        let mut assembler = Assembler::new(1024 * 1024);
        assembler.push(&chunks[0]).unwrap();
        assert_eq!(assembler.push(&chunks[2]).unwrap_err(), FrameError::OutOfOrder);
        let mut fresh = Assembler::new(1024 * 1024);
        assert_eq!(fresh.push(&chunks[1]).unwrap_err(), FrameError::OutOfOrder);
    }
}
