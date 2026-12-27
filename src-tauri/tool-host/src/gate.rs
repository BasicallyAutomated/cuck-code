//! The permission gate (`packages/tool-host/src/policy/gate.ts`) and the audit log (`policy/audit.ts`).
//!
//! | Mode          | read    | edit    | execute | vcs     |
//! | ------------- | ------- | ------- | ------- | ------- |
//! | `plan`        | allowed | denied  | denied  | denied  |
//! | `ask`         | allowed | ask     | ask     | ask     |
//! | `acceptEdits` | allowed | allowed | ask     | ask     |
//! | `auto`        | allowed | ask     | ask     | ask     |
//! | `bypass`      | allowed | allowed | allowed | allowed |
//!
//! `auto` (protocol 1.2) asks like `ask`: the controller's reviewer answers first and escalates to the person.
//!
//! `bypass` is opt-in per host (`allow_bypass`). In every mode the confinement, the protected paths and the command
//! deny list still apply. "Ask" asks the controller; without one, it denies (`no_prompt`).

use std::fs::OpenOptions;
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use serde::Serialize;

use crate::cancel::Cancel;
use crate::policy::{CommandPolicy, session_rule_for};
use crate::protocol::{
    Category, ErrorCode, PermissionDecision, PermissionMode, PermissionRequest, ToolError, ToolResult, category_of,
};

/// The call was cancelled while the controller was asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cancelled;

/// Who answers "ask": the user, through the controller.
pub type AskController = Arc<dyn Fn(PermissionRequest, &Cancel) -> Result<PermissionDecision, Cancelled> + Send + Sync>;

/// How the call was allowed (or why not) — `AuditDecision`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    Mode,
    Rule,
    AllowOnce,
    AllowSession,
    Deny,
    Grant,
    Policy,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Allowed(Decision),
    Refused(Decision, ToolError),
}

/// What the gate shows the user about a call: one line.
#[derive(Debug, Clone, Default)]
pub struct CallSummary {
    pub target: String,
    pub cwd: Option<String>,
    /// cmd.run / test.run: the command line.
    pub command: Option<String>,
}

#[derive(Debug, Default)]
struct SessionRules {
    edits: bool,
    tools: Vec<String>,
    commands: Vec<String>,
}

static REQUEST_COUNTER: AtomicU64 = AtomicU64::new(0);

pub struct PermissionGate {
    mode: Mutex<PermissionMode>,
    allow_bypass: bool,
    commands: CommandPolicy,
    ask: Mutex<Option<AskController>>,
    session: Mutex<SessionRules>,
}

fn denied(reason: &str, message: &str) -> Verdict {
    let decision = if reason == "user" {
        Decision::Deny
    } else {
        Decision::Policy
    };
    Verdict::Refused(
        decision,
        ToolError::new(ErrorCode::PermissionDenied, message).with("reason", reason),
    )
}

impl PermissionGate {
    /// # Errors
    /// `permission_denied` for `bypass` without `allow_bypass`.
    pub fn new(
        mode: PermissionMode,
        allow_bypass: bool,
        commands: CommandPolicy,
        ask: Option<AskController>,
    ) -> ToolResult<Self> {
        let gate = Self {
            mode: Mutex::new(PermissionMode::Ask),
            allow_bypass,
            commands,
            ask: Mutex::new(ask),
            session: Mutex::new(SessionRules::default()),
        };
        gate.set_mode(mode)?;
        Ok(gate)
    }

    #[must_use]
    pub fn mode(&self) -> PermissionMode {
        *self.mode.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// # Errors
    /// `permission_denied` for `bypass` on a host that does not allow it.
    pub fn set_mode(&self, mode: PermissionMode) -> ToolResult<()> {
        if mode == PermissionMode::Bypass && !self.allow_bypass {
            return Err(
                ToolError::new(ErrorCode::PermissionDenied, "bypass mode is not enabled on this host")
                    .with("reason", "policy"),
            );
        }
        *self.mode.lock().unwrap_or_else(PoisonError::into_inner) = mode;
        Ok(())
    }

    pub fn set_ask(&self, ask: Option<AskController>) {
        *self.ask.lock().unwrap_or_else(PoisonError::into_inner) = ask;
    }

    #[must_use]
    pub fn commands(&self) -> &CommandPolicy {
        &self.commands
    }

    /// The session rules so far: (every edit, tools, command prefixes).
    #[must_use]
    pub fn session_rules(&self) -> (bool, Vec<String>, Vec<String>) {
        let session = self.session.lock().unwrap_or_else(PoisonError::into_inner);
        (session.edits, session.tools.clone(), session.commands.clone())
    }

    /// Decides on one call (`grant`: an in-process caller already holds the user's consent for exactly this call).
    ///
    /// # Errors
    /// `Cancelled` when the call was cancelled while the controller was asked.
    pub fn decide(
        &self,
        call_id: &str,
        tool: &str,
        summary: &CallSummary,
        cancel: &Cancel,
        grant: bool,
    ) -> Result<Verdict, Cancelled> {
        let category = category_of(tool).unwrap_or(Category::Read);
        // The deny list holds in every mode, bypass and grants included.
        if let Some(command) = &summary.command
            && self.commands.denied(command)
        {
            return Ok(Verdict::Refused(
                Decision::Policy,
                ToolError::new(ErrorCode::CommandDenied, "the command matches a deny pattern"),
            ));
        }
        if matches!(category, Category::Read | Category::Session) {
            return Ok(Verdict::Allowed(Decision::Mode));
        }
        if grant {
            return Ok(Verdict::Allowed(Decision::Grant));
        }
        match self.mode() {
            PermissionMode::Plan => return Ok(denied("plan_mode", "plan mode: nothing is changed or run")),
            PermissionMode::Bypass => return Ok(Verdict::Allowed(Decision::Mode)),
            PermissionMode::AcceptEdits if category == Category::Edit => return Ok(Verdict::Allowed(Decision::Mode)),
            _ => {}
        }
        if self.session_allows(tool, category, summary) {
            return Ok(Verdict::Allowed(Decision::Rule));
        }
        let ask = self.ask.lock().unwrap_or_else(PoisonError::into_inner).clone();
        let Some(ask) = ask else {
            return Ok(denied(
                "no_prompt",
                "the action needs permission and nobody can be asked",
            ));
        };
        let rule = Self::rule_for(tool, category, summary);
        let number = REQUEST_COUNTER.fetch_add(1, Ordering::Relaxed) + 1;
        let request = PermissionRequest {
            request_id: format!("perm-{number}"),
            call_id: call_id.to_owned(),
            tool: tool.to_owned(),
            category,
            target: summary.target.clone(),
            cwd: summary.cwd.clone(),
            session_rule: rule.clone(),
            options: vec![
                PermissionDecision::AllowOnce,
                PermissionDecision::AllowSession,
                PermissionDecision::Deny,
            ],
        };
        let decision = ask(request, cancel)?;
        Ok(match decision {
            PermissionDecision::Deny => denied("user", "the user denied the action"),
            PermissionDecision::AllowSession => {
                self.remember(tool, category, &rule);
                Verdict::Allowed(Decision::AllowSession)
            }
            PermissionDecision::AllowOnce => Verdict::Allowed(Decision::AllowOnce),
        })
    }

    fn session_allows(&self, tool: &str, category: Category, summary: &CallSummary) -> bool {
        let session = self.session.lock().unwrap_or_else(PoisonError::into_inner);
        if category == Category::Edit {
            return session.edits;
        }
        if let Some(command) = &summary.command {
            return self.commands.allowed(command, &session.commands);
        }
        session.tools.iter().any(|allowed| allowed == tool)
    }

    fn rule_for(tool: &str, category: Category, summary: &CallSummary) -> String {
        if category == Category::Edit {
            return "edits".to_owned();
        }
        match &summary.command {
            Some(command) => session_rule_for(command),
            None => tool.to_owned(),
        }
    }

    fn remember(&self, tool: &str, category: Category, rule: &str) {
        let mut session = self.session.lock().unwrap_or_else(PoisonError::into_inner);
        if category == Category::Edit {
            session.edits = true;
        } else if rule.ends_with(":*") {
            session.commands.push(rule.to_owned());
        } else {
            session.tools.push(tool.to_owned());
        }
    }
}

// ── audit ───────────────────────────────────────────────────────────────────────────────────────────────

/// One entry per decided call — never contents, outputs or environment values (`AuditEntry`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub at: u64,
    pub call_id: String,
    pub tool: String,
    pub category: Option<Category>,
    pub mode: PermissionMode,
    pub decision: Decision,
    pub target: String,
    pub outcome: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<ErrorCode>,
    pub duration_ms: u64,
}

pub trait AuditSink: Send + Sync {
    fn record(&self, entry: &AuditEntry);
}

/// Keeps the last `limit` entries in memory (tests, the app's activity view).
pub struct MemoryAuditLog {
    entries: Mutex<Vec<AuditEntry>>,
    limit: usize,
}

impl Default for MemoryAuditLog {
    fn default() -> Self {
        Self {
            entries: Mutex::new(Vec::new()),
            limit: 5_000,
        }
    }
}

impl MemoryAuditLog {
    #[must_use]
    pub fn entries(&self) -> Vec<AuditEntry> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }
}

impl AuditSink for MemoryAuditLog {
    fn record(&self, entry: &AuditEntry) {
        let mut entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
        entries.push(entry.clone());
        if entries.len() > self.limit {
            let excess = entries.len() - self.limit;
            entries.drain(..excess);
        }
    }
}

/// Appends each entry as one JSON line (the file is the user's: created 0600 on POSIX).
pub struct JsonlAuditSink {
    path: PathBuf,
    lock: Mutex<()>,
}

impl JsonlAuditSink {
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            lock: Mutex::new(()),
        }
    }
}

impl AuditSink for JsonlAuditSink {
    fn record(&self, entry: &AuditEntry) {
        let _guard = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let Ok(line) = serde_json::to_string(entry) else { return };
        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt as _;
            options.mode(0o600);
        }
        if let Ok(mut file) = options.open(&self.path) {
            let _ = writeln!(file, "{line}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn summary(command: Option<&str>) -> CallSummary {
        CallSummary {
            target: command.unwrap_or("a.txt").to_owned(),
            cwd: None,
            command: command.map(str::to_owned),
        }
    }

    #[test]
    fn modes_follow_the_table() {
        let cancel = Cancel::new();
        let plan = PermissionGate::new(PermissionMode::Plan, false, CommandPolicy::default(), None).unwrap();
        assert!(matches!(
            plan.decide("1", "fs.read", &summary(None), &cancel, false),
            Ok(Verdict::Allowed(Decision::Mode))
        ));
        assert!(matches!(
            plan.decide("1", "fs.write", &summary(None), &cancel, false),
            Ok(Verdict::Refused(Decision::Policy, _))
        ));
        let edits = PermissionGate::new(PermissionMode::AcceptEdits, false, CommandPolicy::default(), None).unwrap();
        assert!(matches!(
            edits.decide("1", "fs.write", &summary(None), &cancel, false),
            Ok(Verdict::Allowed(Decision::Mode))
        ));
        let Ok(Verdict::Refused(_, error)) = edits.decide("1", "cmd.run", &summary(Some("ls")), &cancel, false) else {
            panic!()
        };
        assert_eq!(error.details.unwrap()["reason"], "no_prompt");
        assert!(PermissionGate::new(PermissionMode::Bypass, false, CommandPolicy::default(), None).is_err());
        let bypass = PermissionGate::new(PermissionMode::Bypass, true, CommandPolicy::default(), None).unwrap();
        let Ok(Verdict::Refused(_, error)) = bypass.decide("1", "cmd.run", &summary(Some("sudo ls")), &cancel, false)
        else {
            panic!()
        };
        assert_eq!(error.code, ErrorCode::CommandDenied);
    }

    #[test]
    fn allow_session_remembers_the_rule() {
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = asked.clone();
        let ask: AskController = Arc::new(move |request, _| {
            log.lock().unwrap().push(request.session_rule);
            Ok(PermissionDecision::AllowSession)
        });
        let gate = PermissionGate::new(PermissionMode::Ask, false, CommandPolicy::default(), Some(ask)).unwrap();
        let cancel = Cancel::new();
        for command in ["echo one", "echo two", "printenv HOME"] {
            assert!(matches!(
                gate.decide("1", "cmd.run", &summary(Some(command)), &cancel, false),
                Ok(Verdict::Allowed(_))
            ));
        }
        gate.decide("1", "fs.write", &summary(None), &cancel, false).unwrap();
        gate.decide("1", "fs.write", &summary(None), &cancel, false).unwrap();
        assert_eq!(*asked.lock().unwrap(), vec!["echo:*", "printenv:*", "edits"]);
    }

    #[test]
    fn auto_asks_the_controller_like_ask() {
        let asked = Arc::new(Mutex::new(0_u32));
        let count = asked.clone();
        let ask: AskController = Arc::new(move |_request, _| {
            *count.lock().unwrap() += 1;
            Ok(PermissionDecision::AllowOnce)
        });
        let gate = PermissionGate::new(PermissionMode::Auto, false, CommandPolicy::default(), Some(ask)).unwrap();
        let cancel = Cancel::new();
        assert!(matches!(
            gate.decide("1", "fs.read", &summary(None), &cancel, false),
            Ok(Verdict::Allowed(Decision::Mode))
        ));
        gate.decide("1", "fs.write", &summary(None), &cancel, false).unwrap();
        gate.decide("1", "cmd.run", &summary(Some("echo one")), &cancel, false)
            .unwrap();
        assert_eq!(*asked.lock().unwrap(), 2);
        let nobody = PermissionGate::new(PermissionMode::Auto, false, CommandPolicy::default(), None).unwrap();
        assert!(matches!(
            nobody.decide("1", "fs.write", &summary(None), &cancel, false),
            Ok(Verdict::Refused(..))
        ));
    }
}
