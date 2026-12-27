//! The Rust tool host: tool-host protocol v1 over one granted folder, with the security model of
//! docs/coding-architecture.md (confinement through symlinks, protected paths, the command deny list, environment
//! scrubbing, the output cap, timeouts and cancellation, permission modes, the audit log). It mirrors the Node host
//! (`packages/tool-host`) and passes the same conformance suite (`packages/tool-host/conformance/rust.test.ts`).
//!
//! In process (the desktop app's local mode, src-tauri/src/local_mode.rs):
//!
//! ```no_run
//! use app_tool_host::{CallContext, HostConfig, ToolHost};
//! let host = ToolHost::new(HostConfig::new("/path/to/project".into())).expect("a folder");
//! let input = serde_json::json!({ "path": "README.md" });
//! let result = host.call("1", "fs.read", Some(&input), None, &CallContext::default());
//! ```
//!
//! Over stdio: the `tool-host` binary (src/bin/tool-host.rs) speaks NDJSON, like `packages/tool-host`'s CLI.

pub mod background;
pub mod cancel;
pub mod diff;
pub mod enforce;
pub mod fs;
pub mod gate;
pub mod git;
pub mod glob;
pub mod host;
pub mod image;
pub mod input_sources;
pub mod lsp;
pub mod policy;
pub mod process;
pub mod protocol;
pub mod protocol13;
pub mod protocol15;
pub mod pty;
pub mod reports;
pub mod sandbox;
pub mod stats;
pub mod stored_log;
pub mod text;
pub mod validate;
pub mod walk;
pub mod wire;
pub mod worker;

pub use cancel::{Abort, Cancel};
pub use gate::{AskController, AuditEntry, AuditSink, JsonlAuditSink};
pub use host::{CallContext, HostConfig, ToolHost};
pub use protocol::{
    CallEvent, ErrorCode, HostEvent, HostLimits, PermissionDecision, PermissionMode, PermissionRequest, ToolError,
};
