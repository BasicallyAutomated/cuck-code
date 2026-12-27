//! The tool-host protocol, v1 — the Rust mirror of `packages/tool-host/src/protocol` (version, error codes, limits,
//! tool names and categories, permission modes and requests). docs/coding-architecture.md › Protocol reference is
//! the prose; the TypeScript files are the reference this mirrors field for field.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// `major.minor`: majors must match (the `hello` exchange refuses a mismatch); minors only add.
pub const PROTOCOL_MAJOR: u32 = 1;
/// 1.2: the `auto` mode, the worker envelope and its limits, the enforcement report, and the process and image tools
/// (named, not yet run by this host: see `TOOLS_ADDED_IN_1_2`). 1.3: the `idle` and `capabilities` reports and the
/// negotiated worker frames (`protocol13`): the stdio host serves none; a worker side serves lanes and transfer in
/// frames (`worker::transfers`). 1.4: the language-server tools (`TOOLS_ADDED_IN_1_4`, served by `crate::lsp` when a
/// server is configured). 1.5: the device-level working-tree frames (`protocol15`, served by a worker side with
/// trees, `worker::trees`). A worker announces what its side serves (`worker::side::WorkerSide::frames`).
pub const PROTOCOL_MINOR: u32 = 5;

#[must_use]
pub fn protocol_version() -> String {
    format!("{PROTOCOL_MAJOR}.{PROTOCOL_MINOR}")
}

/// `'1.0'` → `(1, 0)`; `None` for anything else (1–4 digits each, like the TypeScript parser).
#[must_use]
pub fn parse_version(text: &str) -> Option<(u32, u32)> {
    let (major, minor) = text.split_once('.')?;
    let digits = |part: &str| !part.is_empty() && part.len() <= 4 && part.bytes().all(|byte| byte.is_ascii_digit());
    if !digits(major) || !digits(minor) {
        return None;
    }
    Some((major.parse().ok()?, minor.parse().ok()?))
}

// ── errors ──────────────────────────────────────────────────────────────────────────────────────────────

/// The closed set of tool error codes (`TOOL_ERROR_CODES`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidInput,
    UnknownTool,
    Unsupported,
    NotFound,
    AlreadyExists,
    NotADirectory,
    IsADirectory,
    OutsideRoot,
    ProtectedPath,
    PermissionDenied,
    CommandDenied,
    Conflict,
    EditNoMatch,
    EditAmbiguous,
    PatchFailed,
    BinaryFile,
    TooLarge,
    Timeout,
    Cancelled,
    GitError,
    NotARepository,
    IoError,
    ProtocolError,
    Internal,
}

impl ErrorCode {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidInput => "invalid_input",
            Self::UnknownTool => "unknown_tool",
            Self::Unsupported => "unsupported",
            Self::NotFound => "not_found",
            Self::AlreadyExists => "already_exists",
            Self::NotADirectory => "not_a_directory",
            Self::IsADirectory => "is_a_directory",
            Self::OutsideRoot => "outside_root",
            Self::ProtectedPath => "protected_path",
            Self::PermissionDenied => "permission_denied",
            Self::CommandDenied => "command_denied",
            Self::Conflict => "conflict",
            Self::EditNoMatch => "edit_no_match",
            Self::EditAmbiguous => "edit_ambiguous",
            Self::PatchFailed => "patch_failed",
            Self::BinaryFile => "binary_file",
            Self::TooLarge => "too_large",
            Self::Timeout => "timeout",
            Self::Cancelled => "cancelled",
            Self::GitError => "git_error",
            Self::NotARepository => "not_a_repository",
            Self::IoError => "io_error",
            Self::ProtocolError => "protocol_error",
            Self::Internal => "internal",
        }
    }
}

/// A failed call: a code from the closed set, a developer-facing message (never UI copy, never contents or
/// secrets) and machine-readable details (strings, numbers, booleans).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Map<String, Value>>,
}

impl ToolError {
    #[must_use]
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    #[must_use]
    pub fn with(mut self, key: &str, value: impl Into<Value>) -> Self {
        self.details
            .get_or_insert_with(Map::new)
            .insert(key.to_owned(), value.into());
        self
    }
}

impl std::fmt::Display for ToolError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}: {}", self.code.as_str(), self.message)
    }
}

impl std::error::Error for ToolError {}

/// Shorthand for `Err(ToolError::new(code, message))`.
///
/// # Errors
/// Always: that error.
pub fn fail<T>(code: ErrorCode, message: impl Into<String>) -> Result<T, ToolError> {
    Err(ToolError::new(code, message))
}

pub type ToolResult<T> = Result<T, ToolError>;

// ── limits ──────────────────────────────────────────────────────────────────────────────────────────────

/// `HostLimits`: announced in `hello.limits`. Bytes unless the name says otherwise.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostLimits {
    pub max_frame_bytes: usize,
    pub max_read_bytes: usize,
    pub max_write_bytes: usize,
    pub max_output_bytes: usize,
    pub max_grep_file_bytes: usize,
    pub max_grep_results: usize,
    pub max_glob_results: usize,
    pub max_list_entries: usize,
    pub default_command_timeout_ms: u64,
    pub max_command_timeout_ms: u64,
    pub default_test_timeout_ms: u64,
    pub default_tool_timeout_ms: u64,
    pub max_ptys: usize,
}

const KIB: usize = 1024;
const MIB: usize = 1024 * KIB;

impl Default for HostLimits {
    fn default() -> Self {
        Self {
            max_frame_bytes: 16 * MIB,
            max_read_bytes: MIB,
            max_write_bytes: 5 * MIB,
            max_output_bytes: MIB,
            max_grep_file_bytes: 2 * MIB,
            max_grep_results: 500,
            max_glob_results: 2_000,
            max_list_entries: 5_000,
            default_command_timeout_ms: 120_000,
            max_command_timeout_ms: 600_000,
            default_test_timeout_ms: 600_000,
            default_tool_timeout_ms: 30_000,
            max_ptys: 8,
        }
    }
}

impl HostLimits {
    /// Applies a partial override (`{ "maxReadBytes": 12 }`); unknown names and non-numbers are refused.
    ///
    /// # Errors
    /// A message naming the bad entry.
    pub fn with_overrides(self, overrides: &Map<String, Value>) -> Result<Self, String> {
        let mut value = serde_json::to_value(self).map_err(|error| error.to_string())?;
        let object = value.as_object_mut().ok_or("limits are not an object")?;
        for (key, item) in overrides {
            if !object.contains_key(key) {
                return Err(format!("unknown limit {key}"));
            }
            if item.as_u64().is_none() {
                return Err(format!("limit {key} is not a non-negative integer"));
            }
            object.insert(key.clone(), item.clone());
        }
        serde_json::from_value(value).map_err(|error| error.to_string())
    }
}

// ── tools ───────────────────────────────────────────────────────────────────────────────────────────────

/// Every tool of v1 (1.0 to 1.4), in protocol order (`TOOL_NAMES`).
pub const TOOL_NAMES: [&str; 35] = [
    "fs.read",
    "fs.write",
    "fs.edit",
    "fs.list",
    "fs.glob",
    "fs.grep",
    "fs.stat",
    "fs.move",
    "fs.delete",
    "cmd.run",
    "pty.open",
    "pty.input",
    "pty.resize",
    "pty.close",
    "git.status",
    "git.diff",
    "git.commit",
    "git.branch.list",
    "git.branch.create",
    "git.branch.switch",
    "git.log",
    "test.run",
    "checkpoint.create",
    "checkpoint.restore",
    "checkpoint.list",
    "sys.stats",
    "proc.spawn",
    "proc.read",
    "proc.kill",
    "fs.readImage",
    "lsp.definition",
    "lsp.references",
    "lsp.hover",
    "lsp.symbols",
    "lsp.diagnostics",
];

/// The tools protocol 1.4 added (`TOOLS_ADDED_IN_1_4`): announced only when a language server is configured.
pub const TOOLS_ADDED_IN_1_4: [&str; 5] = [
    "lsp.definition",
    "lsp.references",
    "lsp.hover",
    "lsp.symbols",
    "lsp.diagnostics",
];

/// The tools protocol 1.2 added (`TOOLS_ADDED_IN_1_2`). This host does not run them yet: it does not announce them,
/// and a call answers `unsupported`.
pub const TOOLS_ADDED_IN_1_2: [&str; 4] = ["proc.spawn", "proc.read", "proc.kill", "fs.readImage"];

/// What a tool does, for the permission gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Category {
    Read,
    Edit,
    Execute,
    Vcs,
    Session,
}

/// `TOOL_CATEGORIES`; `None` for a name that is not a v1 tool.
#[must_use]
pub fn category_of(tool: &str) -> Option<Category> {
    Some(match tool {
        "fs.read" | "fs.list" | "fs.glob" | "fs.grep" | "fs.stat" | "git.status" | "git.diff" | "git.branch.list"
        | "git.log" | "checkpoint.create" | "checkpoint.list" | "sys.stats" | "proc.read" | "fs.readImage"
        | "lsp.definition" | "lsp.references" | "lsp.hover" | "lsp.symbols" | "lsp.diagnostics" => Category::Read,
        "fs.write" | "fs.edit" | "fs.move" | "fs.delete" | "checkpoint.restore" => Category::Edit,
        "cmd.run" | "pty.open" | "test.run" | "proc.spawn" => Category::Execute,
        "git.commit" | "git.branch.create" | "git.branch.switch" => Category::Vcs,
        "pty.input" | "pty.resize" | "pty.close" | "proc.kill" => Category::Session,
        _ => return None,
    })
}

// ── permissions ─────────────────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PermissionMode {
    #[serde(rename = "ask")]
    Ask,
    #[serde(rename = "acceptEdits")]
    AcceptEdits,
    #[serde(rename = "plan")]
    Plan,
    /// `ask` as far as the host goes: the controller's reviewer answers the requests first (protocol 1.2).
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "bypass")]
    Bypass,
}

impl PermissionMode {
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "ask" => Self::Ask,
            "acceptEdits" => Self::AcceptEdits,
            "plan" => Self::Plan,
            "auto" => Self::Auto,
            "bypass" => Self::Bypass,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionDecision {
    AllowOnce,
    AllowSession,
    Deny,
}

impl PermissionDecision {
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "allow_once" => Self::AllowOnce,
            "allow_session" => Self::AllowSession,
            "deny" => Self::Deny,
            _ => return None,
        })
    }
}

/// What the controller is asked to decide (`PermissionRequest`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequest {
    pub request_id: String,
    pub call_id: String,
    pub tool: String,
    pub category: Category,
    pub target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    pub session_rule: String,
    pub options: Vec<PermissionDecision>,
}

/// Progress a call reports before its result (`CallEvent`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind")]
pub enum CallEvent {
    #[serde(rename = "output")]
    Output { stream: &'static str, data: String },
    #[serde(rename = "test.case")]
    TestCase {
        #[serde(rename = "case")]
        case: Value,
    },
}

/// What a host pushes without a call: terminal output and exit (`HostEvent`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind")]
pub enum HostEvent {
    #[serde(rename = "pty.output", rename_all = "camelCase")]
    PtyOutput { pty_id: String, data: String },
    #[serde(rename = "pty.exit", rename_all = "camelCase")]
    PtyExit { pty_id: String, exit_code: Option<i32> },
}

/// Host identity in `hello`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HostInfo {
    pub name: String,
    pub version: String,
    /// `linux`, `darwin`, `win32` (Node's names, which the protocol uses).
    pub platform: String,
}

/// This machine's platform name in the protocol's vocabulary.
#[must_use]
pub fn platform_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

/// The body of the host's `hello` (without `type`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostHello {
    pub protocol: String,
    pub host: HostInfo,
    pub tools: Vec<&'static str>,
    pub limits: HostLimits,
    pub permission_mode: PermissionMode,
    /// Protocol 1.2: how firmly this machine can cap a job; absent until the host probes (the resources lane).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enforcement: Option<EnforcementReport>,
    /// Protocol 1.3: whether the machine's person is away (A3.16); absent until a handler reports it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idle: Option<crate::protocol13::IdleReport>,
    /// Protocol 1.3: the hardware and system for placement (A3.17); absent until a handler reports it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<crate::protocol13::CapabilityReport>,
    /// Protocol 1.3: the negotiated worker frames this host serves (1.3's and 1.5's); `None` = none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frames: Option<Vec<&'static str>>,
}

/// How firmly a host holds a job to a reservation, per resource (`EnforcementLevel`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EnforcementLevel {
    Hard,
    Weak,
    None,
}

/// `EnforcementReport`: one level per resource (`ENFORCED_RESOURCES`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnforcementReport {
    pub memory: EnforcementLevel,
    pub cpu: EnforcementLevel,
    pub pids: EnforcementLevel,
    pub gpu: EnforcementLevel,
}

/// Protocol 1.2's limits of a shared worker connection (`WORKER_LIMITS`, docs/w0/A0.4-worker-transport.md).
pub mod worker_limits {
    pub const MAX_SHARED_FRAME_BYTES: usize = 64 * 1024;
    pub const BULK_PART_BYTES: usize = 8 * 1024 * 1024;
    pub const PING_INTERVAL_MS: u64 = 15_000;
    pub const PING_MISSED_LIMIT: u32 = 2;
    pub const RECONNECT_INITIAL_MS: u64 = 200;
    pub const RECONNECT_MAX_MS: u64 = 5_000;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_parse_like_the_typescript_reference() {
        assert_eq!(parse_version("1.0"), Some((1, 0)));
        assert_eq!(parse_version("12.345"), Some((12, 345)));
        assert_eq!(parse_version("1"), None);
        assert_eq!(parse_version("1.0.0"), None);
        assert_eq!(parse_version("a.b"), None);
        assert_eq!(protocol_version(), "1.5");
    }

    #[test]
    fn auto_mode_parses_and_serializes_like_the_typescript_reference() {
        assert_eq!(PermissionMode::parse("auto"), Some(PermissionMode::Auto));
        assert_eq!(serde_json::to_value(PermissionMode::Auto).unwrap(), "auto");
    }

    #[test]
    fn the_1_2_tools_are_named_with_their_categories() {
        for tool in TOOLS_ADDED_IN_1_2 {
            assert!(TOOL_NAMES.contains(&tool), "{tool}");
        }
        assert_eq!(category_of("proc.spawn"), Some(Category::Execute));
        assert_eq!(category_of("proc.read"), Some(Category::Read));
        assert_eq!(category_of("proc.kill"), Some(Category::Session));
        assert_eq!(category_of("fs.readImage"), Some(Category::Read));
    }

    #[test]
    fn an_enforcement_report_serializes_with_the_protocol_names() {
        let report = EnforcementReport {
            memory: EnforcementLevel::Hard,
            cpu: EnforcementLevel::Weak,
            pids: EnforcementLevel::Hard,
            gpu: EnforcementLevel::None,
        };
        let value = serde_json::to_value(report).unwrap();
        assert_eq!(value["memory"], "hard");
        assert_eq!(value["cpu"], "weak");
        assert_eq!(value["gpu"], "none");
    }

    #[test]
    fn every_tool_has_a_category() {
        assert!(TOOL_NAMES.iter().all(|tool| category_of(tool).is_some()));
        assert_eq!(category_of("fs.nope"), None);
    }

    #[test]
    fn limits_serialize_with_the_protocol_names() {
        let value = serde_json::to_value(HostLimits::default()).unwrap();
        assert_eq!(value["maxReadBytes"], 1_048_576);
        let lowered = HostLimits::default()
            .with_overrides(serde_json::json!({ "maxReadBytes": 12 }).as_object().unwrap())
            .unwrap();
        assert_eq!(lowered.max_read_bytes, 12);
        assert!(
            HostLimits::default()
                .with_overrides(serde_json::json!({ "nope": 1 }).as_object().unwrap())
                .is_err()
        );
    }
}
