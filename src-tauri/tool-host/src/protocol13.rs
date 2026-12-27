//! Protocol 1.3's types, the Rust mirror of `packages/tool-host/src/protocol/{machine,worker-frames,negotiate}.ts`
//! field for field (types and their checks only; the handlers are the machine lanes'): the optional `idle` and
//! `capabilities` reports of `hello` and `sys.stats`, the worker frames `screen.capture` / `screen.capture.result`
//! and `lane.clone` / `lane.push` / `lane.result`, and the negotiation that keeps every one of them away from a 1.2
//! peer. The tool host's own `hello` (stdio, the desktop app) announces none of them, so `HostHello::frames` stays
//! `None` there; a worker announces what its side serves (`crate::worker::side::WorkerSide::frames`).

use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value};

use crate::protocol::{ErrorCode, PROTOCOL_MAJOR, PROTOCOL_MINOR, ToolError, parse_version};

// ── reports ─────────────────────────────────────────────────────────────────────────────────────────────

/// `IdleReport`: whether the machine's person is away (A3.16). `None` = the host cannot tell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IdleReport {
    pub input_idle_seconds: Option<u64>,
    pub screen_locked: Option<bool>,
    pub outside_hours: Option<bool>,
    pub sampled_at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GpuVendor {
    Nvidia,
    Amd,
    Intel,
    Apple,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GpuCapability {
    pub vendor: GpuVendor,
    pub name: String,
    pub vram_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CpuCapability {
    pub cores: u32,
    pub model: Option<String>,
}

/// `CapabilityReport`: the hardware and system, for placement by capability (A3.17).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CapabilityReport {
    pub os: String,
    pub os_version: Option<String>,
    pub arch: String,
    pub cpu: CpuCapability,
    pub memory_bytes: u64,
    pub gpus: Vec<GpuCapability>,
}

// ── a JSON boolean that must have one value (`ok: true` / `ok: false` arms) ─────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Flag<const V: bool>;

impl<const V: bool> Serialize for Flag<V> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_bool(V)
    }
}

impl<'de, const V: bool> Deserialize<'de> for Flag<V> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        if bool::deserialize(deserializer)? == V {
            Ok(Self)
        } else {
            Err(serde::de::Error::custom("unexpected ok"))
        }
    }
}

// ── screenshots (A3.23) ─────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScreenFormat {
    Png,
    Jpeg,
}

/// `screen.capture` (hub → worker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScreenCapture {
    pub s: String,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_edge: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<ScreenFormat>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScreenRefusal {
    NoDisplay,
    Locked,
    Denied,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScreenCaptured {
    pub s: String,
    pub id: String,
    pub ok: Flag<true>,
    pub media_type: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
    pub sha256: String,
    pub captured_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScreenRefused {
    pub s: String,
    pub id: String,
    pub ok: Flag<false>,
    pub reason: ScreenRefusal,
    pub error: String,
}

/// `screen.capture.result` (worker → hub): the image's bytes follow as binary frames under the same `s` and `id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ScreenCaptureResult {
    Captured(ScreenCaptured),
    Refused(ScreenRefused),
}

// ── lanes on workers (A3.13) ────────────────────────────────────────────────────────────────────────────

/// `lane.clone` (hub → worker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LaneClone {
    pub s: String,
    pub id: String,
    pub lane_id: String,
    pub path: String,
    pub token: String,
    pub branch: String,
    pub folder: String,
    pub base: String,
    pub head: String,
    pub size: u64,
    pub sha256: String,
}

/// `lane.push` (hub → worker).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LanePush {
    pub s: String,
    pub id: String,
    pub lane_id: String,
    pub path: String,
    pub token: String,
    pub branch: String,
    pub base: String,
    pub max_bytes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LaneOp {
    Clone,
    Push,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LaneDone {
    pub s: String,
    pub id: String,
    pub lane_id: String,
    pub op: LaneOp,
    pub ok: Flag<true>,
    pub head: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LaneFailed {
    pub s: String,
    pub id: String,
    pub lane_id: String,
    pub op: LaneOp,
    pub ok: Flag<false>,
    pub error: String,
}

/// `lane.result` (worker → hub).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum LaneResult {
    Done(LaneDone),
    Failed(LaneFailed),
}

// ── framing: the `type` field ───────────────────────────────────────────────────────────────────────────

/// Writes a 1.3 frame with its `type` (the structs carry everything else).
///
/// # Errors
/// `Internal` when the value does not serialize to an object.
pub fn encode_frame<T: Serialize>(kind: &str, frame: &T) -> Result<Value, ToolError> {
    let Ok(Value::Object(mut fields)) = serde_json::to_value(frame) else {
        return Err(ToolError::new(ErrorCode::Internal, "a frame must be an object"));
    };
    fields.insert("type".to_owned(), Value::String(kind.to_owned()));
    Ok(Value::Object(fields))
}

/// Reads a 1.3 frame of `kind`: the `type` must match, and an unknown field is refused (`protocol_error`).
///
/// # Errors
/// `ProtocolError` for a wrong type or a malformed frame.
pub fn decode_frame<T: DeserializeOwned>(kind: &str, value: &Value) -> Result<T, ToolError> {
    let Value::Object(fields) = value else {
        return Err(ToolError::new(ErrorCode::ProtocolError, "a frame must be an object"));
    };
    if fields.get("type").and_then(Value::as_str) != Some(kind) {
        return Err(ToolError::new(ErrorCode::ProtocolError, format!("not a {kind} frame")));
    }
    let rest: Map<String, Value> = fields
        .iter()
        .filter(|(key, _)| *key != "type")
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    serde_json::from_value(Value::Object(rest))
        .map_err(|error| ToolError::new(ErrorCode::ProtocolError, format!("malformed {kind}: {error}")))
}

// ── negotiation (`negotiate.ts`) ────────────────────────────────────────────────────────────────────────

/// The 1.3 worker frames a peer announces it serves (`FRAMES_ADDED_IN_1_3`, `negotiate.ts`): screenshots, lanes, port
/// forwards, terminals and transfer in frames.
pub const FRAMES_ADDED_IN_1_3: [&str; 17] = [
    "screen.capture",
    "screen.capture.result",
    "lane.clone",
    "lane.push",
    "lane.result",
    "port.open",
    "port.data",
    "port.end",
    "tty.open",
    "tty.input",
    "tty.resize",
    "tty.output",
    "tty.exit",
    "xfer.chunk",
    "xfer.ack",
    "xfer.end",
    "xfer.fail",
];

/// The minor that added a control frame (`FRAME_SINCE`); `None` for a frame the protocol does not name. Matches the
/// TypeScript table entry for entry (the 1.5 tree frames included, which this table missed until the workers lane).
#[must_use]
pub fn frame_since(frame: &str) -> Option<u32> {
    match frame {
        "session.open" | "session.close" | "ack" | "resume" | "transfer" | "transfer.result" => Some(2),
        _ if FRAMES_ADDED_IN_1_3.contains(&frame) => Some(3),
        _ if crate::protocol15::FRAMES_ADDED_IN_1_5.contains(&frame) => Some(5),
        _ => None,
    }
}

/// The version two peers speak: same major, the lower minor; `None` when they cannot talk.
#[must_use]
pub fn agreed_version(peer: &str) -> Option<(u32, u32)> {
    let (major, minor) = parse_version(peer)?;
    (major == PROTOCOL_MAJOR).then_some((major, minor.min(PROTOCOL_MINOR)))
}

/// `checkPeerFrame`: `None` when `frame` may go to a peer that said `peer` and announced `frames`, else the refusal.
#[must_use]
pub fn check_peer_frame(frame: &str, peer: &str, frames: &[String]) -> Option<ToolError> {
    let Some(needs) = frame_since(frame) else {
        return Some(ToolError::new(
            ErrorCode::ProtocolError,
            format!("{frame} is not a protocol frame"),
        ));
    };
    let agreed = agreed_version(peer);
    if agreed.is_none_or(|(_, minor)| minor < needs) {
        return Some(
            ToolError::new(
                ErrorCode::ProtocolError,
                format!("{frame} needs protocol {PROTOCOL_MAJOR}.{needs}; the peer speaks {peer}"),
            )
            .with("needs", format!("{PROTOCOL_MAJOR}.{needs}"))
            .with("peer", peer),
        );
    }
    if needs >= 3 && !frames.iter().any(|announced| announced == frame) {
        return Some(
            ToolError::new(ErrorCode::Unsupported, format!("the peer does not announce {frame}")).with("frame", frame),
        );
    }
    None
}

#[cfg(test)]
#[path = "protocol13_tests.rs"]
mod tests;
