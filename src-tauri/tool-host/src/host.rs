//! The tool host (`createToolHost` in `packages/tool-host/src/host/dispatch.ts`, over the real file system). For
//! every call, in this order:
//!
//!  1. validate the input (`invalid_input` / `unknown_tool`);
//!  2. normalize and confine every path (`outside_root`), refuse protected ones (`protected_path`), check the tool
//!     is available here (`unsupported`);
//!  3. the permission gate (mode, deny list, allow list, session rules; may ask the controller): `command_denied`,
//!     `permission_denied`;
//!  4. run it under its timeout and the caller's cancel, within the size limits;
//!  5. write one audit entry; answer exactly one result.
//!
//! Calls never panic out: every failure is a `ToolError` from the closed set. Calls may run concurrently (one
//! thread each); the host is shared behind an `Arc`.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use regex::RegexBuilder;
use serde_json::{Value, json};

use crate::background::Background;
use crate::cancel::{Abort, Cancel};
use crate::diff::{apply_hunks, diff_hunks, parse_hunks};
use crate::enforce::JobLimits;
use crate::fs::{EntryKind, RootFs};
use crate::gate::{
    AskController, AuditEntry, AuditSink, CallSummary, Cancelled, Decision, MemoryAuditLog, PermissionGate, Verdict,
};
use crate::git::{Git, GitOptions, is_safe_ref_name};
use crate::glob::{PathGlob, glob_to_regex};
use crate::image::{MAX_DECODE_PIXELS, ScaleError, scale as scale_image, sniff as sniff_image};
use crate::policy::{
    CommandPolicy, DEFAULT_DENY_PATTERNS, EnvPolicy, PathOptions, ProtectedPaths, normalize_relative, parent_of, redact,
};
use crate::process::{self, Stream};
use crate::protocol::{
    CallEvent, EnforcementReport, ErrorCode, HostEvent, HostHello, HostInfo, HostLimits, PermissionMode, TOOL_NAMES,
    ToolError, ToolResult, category_of, platform_name, protocol_version,
};
use crate::pty::{Pty, default_shell};
use crate::reports::{TestSuite, parse_junit, parse_tap, summarize};
use crate::text::{
    Encoding, StreamDecoder, decode_text, encode_text, etag_of, keep_crlf, split_lines, to_base64, utf16_len,
    utf16_prefix, utf16_suffix,
};
use crate::validate::{BaseEtag, Input, TextEdit, validate_call};
use crate::walk::{WalkOptions, walk};

/// How a host is set up (the CLI's flags, or the desktop app's grant and its local settings).
#[derive(Clone)]
#[allow(clippy::struct_excessive_bools)] // independent switches, each a CLI flag
pub struct HostConfig {
    pub name: String,
    pub version: String,
    /// The project folder (the grant): nothing outside it is read, written or run in.
    pub root: PathBuf,
    pub limits: HostLimits,
    pub mode: PermissionMode,
    /// `bypass` must be enabled per host (default false: switching to it fails).
    pub allow_bypass: bool,
    /// Command allow patterns (skip the prompt).
    pub allow: Vec<String>,
    /// Deny patterns added to `DEFAULT_DENY_PATTERNS` (the defaults always stay).
    pub deny: Vec<String>,
    /// Globs the file tools refuse besides `.git/` (e.g. `.env*`).
    pub protect: Vec<String>,
    /// The command `test.run` uses when the call names none.
    pub test_command: Option<String>,
    /// Root-relative path of the `JUnit` XML report the test command writes.
    pub junit_path: Option<String>,
    pub pty: bool,
    pub git: bool,
    pub git_binary: String,
    /// Run the repository's commit hooks (default false: hooks are code from the repository).
    pub run_git_hooks: bool,
    /// Host variables passed to commands as they are (besides the scrubbed base).
    pub env_passthrough: Vec<String>,
    /// The environment to scrub (default: this process's).
    pub host_env: BTreeMap<String, String>,
    /// Another audit sink besides the in-memory log (a JSONL file).
    pub audit: Option<Arc<dyn AuditSink>>,
    /// Who answers permission requests (none: asking means denying, `no_prompt`).
    pub ask: Option<AskController>,
    /// Each command's limits (A3.9): a worker session's lease request. On Windows every command and background
    /// process runs in its own Job Object; `None`: not capped (a Full lease is watched, never capped).
    pub job_limits: Option<JobLimits>,
    /// Language servers for the `lsp.*` tools (protocol 1.4, `crate::lsp`); empty: the tools are not announced.
    pub lsp_servers: Vec<crate::lsp::LspServerSpec>,
}

impl HostConfig {
    #[must_use]
    pub fn new(root: PathBuf) -> Self {
        Self {
            name: "rust-tool-host".to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
            root,
            limits: HostLimits::default(),
            mode: PermissionMode::Ask,
            allow_bypass: false,
            allow: Vec::new(),
            deny: Vec::new(),
            protect: Vec::new(),
            test_command: None,
            junit_path: None,
            pty: true,
            git: true,
            git_binary: "git".to_owned(),
            run_git_hooks: false,
            env_passthrough: Vec::new(),
            host_env: std::env::vars().collect(),
            audit: None,
            ask: None,
            job_limits: None,
            lsp_servers: Vec::new(),
        }
    }
}

/// What the caller adds to one call.
#[derive(Default)]
pub struct CallContext<'a> {
    /// Cancels the call.
    pub cancel: Option<Cancel>,
    /// Progress before the result (command output, test cases).
    pub on_event: Option<&'a (dyn Fn(CallEvent) + Sync)>,
    /// In process only, never from the wire: the caller already holds the user's consent for exactly this call.
    pub grant: bool,
}

type Listener = Arc<dyn Fn(&HostEvent) + Send + Sync>;

struct StoredCheckpoint {
    checkpoint: Value,
    created_at: u64,
    contents: BTreeMap<String, Option<Vec<u8>>>,
}

struct Inner {
    name: String,
    version: String,
    limits: HostLimits,
    fs: RootFs,
    paths: PathOptions,
    gate: PermissionGate,
    protected: ProtectedPaths,
    env_policy: EnvPolicy,
    host_env: BTreeMap<String, String>,
    test_command: Option<String>,
    junit_path: Option<String>,
    audit: MemoryAuditLog,
    extra_audit: Option<Arc<dyn AuditSink>>,
    git: Option<Git>,
    pty_enabled: bool,
    tools: Vec<&'static str>,
    lifetime: Cancel,
    counter: AtomicU64,
    listener_ids: AtomicU64,
    listeners: Mutex<Vec<(u64, Listener)>>,
    ptys: Mutex<HashMap<String, Arc<Pty>>>,
    background: Background,
    job_limits: Option<JobLimits>,
    /// How firmly this host holds a job (`enforce::this_host`), the same in `hello` and `sys.stats` (A3.9).
    enforcement: EnforcementReport,
    touched: Mutex<BTreeSet<String>>,
    checkpoints: Mutex<Vec<(String, StoredCheckpoint)>>,
    lsp: Option<crate::lsp::LanguageServers>,
}

/// A tool host, in process (the wire server in `wire.rs` exposes one over NDJSON).
#[derive(Clone)]
pub struct ToolHost {
    inner: Arc<Inner>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis() as u64)
}

fn base36(mut value: u64) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if value == 0 {
        return "0".to_owned();
    }
    let mut out = Vec::new();
    while value > 0 {
        out.push(DIGITS[(value % 36) as usize]);
        value /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

fn error(code: ErrorCode, message: &str) -> ToolError {
    ToolError::new(code, message)
}

fn aborted(reason: Abort) -> ToolError {
    match reason {
        Abort::Timeout => error(ErrorCode::Timeout, "the call took longer than its timeout"),
        Abort::Cancelled | Abort::OutputLimit => error(ErrorCode::Cancelled, "the call was cancelled"),
    }
}

fn ref_or_fail(name: Option<&str>, field: &str) -> ToolResult<()> {
    match name {
        Some(name) if !is_safe_ref_name(name) => Err(error(
            ErrorCode::InvalidInput,
            &format!("{field}: not a valid ref name"),
        )
        .with("path", format!("input.{field}"))),
        _ => Ok(()),
    }
}

/// One command's run, as `cmd.run` answers it plus the cwd the test adapter needs.
struct CommandRun {
    exit_code: Option<i32>,
    signal: Option<String>,
    termination: &'static str,
    stdout: String,
    stderr: String,
    truncated: bool,
    duration_ms: u64,
    cwd: String,
}

impl ToolHost {
    /// # Errors
    /// When the root is not a directory, or the configured mode is `bypass` without `allow_bypass`.
    pub fn new(config: HostConfig) -> Result<Self, String> {
        let fs = RootFs::new(&config.root).map_err(|error| format!("tool host root: {error}"))?;
        let mut deny: Vec<String> = DEFAULT_DENY_PATTERNS
            .iter()
            .map(|pattern| (*pattern).to_owned())
            .collect();
        deny.extend(config.deny.iter().cloned());
        let commands = CommandPolicy::new(Some(&deny), &config.allow);
        let gate = PermissionGate::new(config.mode, config.allow_bypass, commands, config.ask.clone())
            .map_err(|error| error.message)?;
        let env_policy = EnvPolicy::new(&config.env_passthrough);
        let git = config.git.then(|| {
            Git::new(
                fs.clone(),
                GitOptions {
                    binary: config.git_binary.clone(),
                    env: env_policy.build(&config.host_env, None),
                    max_output_bytes: config.limits.max_output_bytes,
                    run_hooks: config.run_git_hooks,
                },
            )
        });
        let lsp = crate::lsp::LanguageServers::new(
            config.lsp_servers.clone(),
            fs.root(),
            env_policy.build(&config.host_env, None),
        );
        let tools: Vec<&'static str> = TOOL_NAMES
            .iter()
            .copied()
            .filter(|tool| {
                if tool.starts_with("lsp.") {
                    lsp.is_some()
                } else if tool.starts_with("pty.") {
                    config.pty
                } else if tool.starts_with("git.") {
                    config.git
                } else {
                    true
                }
            })
            .collect();
        let junit_path = match &config.junit_path {
            Some(path) => Some(normalize_relative(path, &PathOptions::default()).map_err(|error| error.message)?),
            None => None,
        };
        let windows = cfg!(windows);
        let paths = PathOptions {
            root_absolute: Some(fs.root().to_string_lossy().into_owned()),
            windows,
        };
        Ok(Self {
            inner: Arc::new(Inner {
                name: config.name,
                version: config.version,
                limits: config.limits,
                paths,
                gate,
                protected: ProtectedPaths::new(&config.protect),
                env_policy,
                host_env: config.host_env,
                test_command: config.test_command,
                junit_path,
                audit: MemoryAuditLog::default(),
                extra_audit: config.audit,
                git,
                pty_enabled: config.pty,
                tools,
                lifetime: Cancel::new(),
                counter: AtomicU64::new(0),
                listener_ids: AtomicU64::new(0),
                listeners: Mutex::new(Vec::new()),
                ptys: Mutex::new(HashMap::new()),
                background: Background::with_job(config.job_limits),
                job_limits: config.job_limits,
                enforcement: crate::enforce::this_host(),
                touched: Mutex::new(BTreeSet::new()),
                checkpoints: Mutex::new(Vec::new()),
                lsp,
                fs,
            }),
        })
    }

    /// What the host's `hello` says.
    #[must_use]
    pub fn hello(&self) -> HostHello {
        HostHello {
            protocol: protocol_version(),
            host: HostInfo {
                name: self.inner.name.clone(),
                version: self.inner.version.clone(),
                platform: platform_name().to_owned(),
            },
            tools: self.inner.tools.clone(),
            limits: self.inner.limits,
            permission_mode: self.inner.gate.mode(),
            enforcement: Some(self.inner.enforcement),
            idle: None,
            capabilities: None,
            frames: None,
        }
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        self.inner.fs.root()
    }

    #[must_use]
    pub fn gate(&self) -> &PermissionGate {
        &self.inner.gate
    }

    #[must_use]
    pub fn audit(&self) -> Vec<AuditEntry> {
        self.inner.audit.entries()
    }

    /// Terminal output and exit. Returns the id to `unsubscribe` with.
    pub fn subscribe(&self, listener: Listener) -> u64 {
        let id = self.inner.listener_ids.fetch_add(1, Ordering::Relaxed);
        self.inner
            .listeners
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push((id, listener));
        id
    }

    pub fn unsubscribe(&self, id: u64) {
        self.inner
            .listeners
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|(known, _)| *known != id);
    }

    /// Stops every call and terminal.
    pub fn dispose(&self) {
        self.inner.lifetime.abort(Abort::Cancelled);
        let ptys: Vec<Arc<Pty>> = self
            .inner
            .ptys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .drain()
            .map(|(_, pty)| pty)
            .collect();
        self.inner.background.dispose();
        for pty in ptys {
            pty.kill();
        }
        if let Some(lsp) = &self.inner.lsp {
            lsp.dispose();
        }
    }

    /// Runs one call: validation, confinement, the gate, the tool, the audit entry. Never panics out.
    ///
    /// # Errors
    /// The call's failure, from the closed set.
    pub fn call(
        &self,
        id: &str,
        tool: &str,
        input: Option<&Value>,
        timeout_ms: Option<u64>,
        context: &CallContext<'_>,
    ) -> ToolResult<Value> {
        let started = now_ms();
        let prepared = validate_call(tool, input).and_then(|parsed| {
            if !self.inner.tools.contains(&tool) {
                return Err(error(
                    ErrorCode::Unsupported,
                    &format!("{tool} is not available on this host"),
                ));
            }
            let summary = self.summary_of(&parsed)?;
            Ok((parsed, summary))
        });
        let (parsed, summary) = match prepared {
            Ok(prepared) => prepared,
            Err(failure) => {
                let result = Err(failure);
                self.record(id, tool, false, Decision::Policy, "", started, &result);
                return result;
            }
        };
        let cancel = self.inner.lifetime.child();
        if let Some(outer) = &context.cancel {
            outer.adopt(&cancel);
        }
        let mut decision = Decision::Policy;
        let result = match self.inner.gate.decide(id, tool, &summary, &cancel, context.grant) {
            Err(Cancelled) => Err(aborted(cancel.reason().unwrap_or(Abort::Cancelled))),
            Ok(_) if cancel.is_aborted() => Err(aborted(cancel.reason().unwrap_or(Abort::Cancelled))),
            Ok(Verdict::Refused(refused, failure)) => {
                decision = refused;
                Err(failure)
            }
            Ok(Verdict::Allowed(allowed)) => {
                decision = allowed;
                if matches!(parsed, Input::CmdRun { .. } | Input::TestRun { .. }) {
                    // Commands and tests time themselves (their result carries `termination`).
                    self.run_tool(parsed, &cancel, context.on_event)
                } else {
                    self.run_timed(
                        parsed,
                        &cancel,
                        timeout_ms.unwrap_or(self.inner.limits.default_tool_timeout_ms),
                    )
                }
            }
        };
        self.record(id, tool, true, decision, &summary.target, started, &result);
        result
    }

    /// Runs a tool on a worker thread under `timeout_ms` and the call's cancel: the call answers `timeout` or
    /// `cancelled` the moment either fires (the worker sees its token aborted and stops at its next check).
    fn run_timed(&self, parsed: Input, cancel: &Cancel, timeout_ms: u64) -> ToolResult<Value> {
        let timed = cancel.child();
        let (sender, receiver) = mpsc::channel();
        let host = self.clone();
        let token = timed.clone();
        std::thread::spawn(move || {
            let _ = sender.send(host.run_tool(parsed, &token, None));
        });
        let deadline = Instant::now() + Duration::from_millis(timeout_ms);
        loop {
            if let Some(reason) = timed.reason() {
                return Err(aborted(reason));
            }
            let now = Instant::now();
            if now >= deadline {
                timed.abort(Abort::Timeout);
                return Err(aborted(Abort::Timeout));
            }
            match receiver.recv_timeout((deadline - now).min(Duration::from_millis(20))) {
                Ok(result) => return result,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(error(ErrorCode::Internal, "the tool stopped"));
                }
            }
        }
    }

    // ── paths ───────────────────────────────────────────────────────────────────────────────────────────

    fn rel(&self, path: Option<&str>) -> ToolResult<String> {
        normalize_relative(path.unwrap_or("."), &self.inner.paths)
    }

    /// A path the file tools may touch.
    fn file_path(&self, path: Option<&str>) -> ToolResult<String> {
        let normalized = self.rel(path)?;
        self.inner.protected.check(&normalized)?;
        Ok(normalized)
    }

    fn directory(&self, path: Option<&str>) -> ToolResult<String> {
        let normalized = self.rel(path)?;
        match self.inner.fs.stat(&normalized)? {
            None => Err(error(ErrorCode::NotFound, "no such directory")),
            Some(stat) if stat.kind != EntryKind::Dir => Err(error(ErrorCode::NotADirectory, "not a directory")),
            Some(_) => Ok(normalized),
        }
    }

    fn touch(&self, path: &str) {
        if let Some(lsp) = &self.inner.lsp {
            lsp.touched(path);
        }
        self.inner
            .touched
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(path.to_owned());
    }

    fn read_text(&self, path: &str) -> ToolResult<(Vec<u8>, crate::text::DecodedText)> {
        let fs = &self.inner.fs;
        match fs.stat(path)? {
            None => return Err(error(ErrorCode::NotFound, "no such file")),
            Some(stat) if stat.kind == EntryKind::Dir => return Err(error(ErrorCode::IsADirectory, "is a directory")),
            Some(_) => {}
        }
        let bytes = fs.read_file(path)?;
        let decoded = decode_text(&bytes).ok_or_else(|| error(ErrorCode::BinaryFile, "the file is binary"))?;
        Ok((bytes, decoded))
    }

    fn write_checked(&self, path: &str, data: &[u8], create_dirs: bool) -> ToolResult<()> {
        let limit = self.inner.limits.max_write_bytes;
        if data.len() > limit {
            return Err(error(ErrorCode::TooLarge, "the content exceeds maxWriteBytes").with("limit", limit));
        }
        self.inner.fs.write_file(path, data, create_dirs)?;
        self.touch(path);
        Ok(())
    }

    fn emit(&self, event: &HostEvent) {
        let listeners: Vec<Listener> = self
            .inner
            .listeners
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .map(|(_, listener)| listener.clone())
            .collect();
        for listener in listeners {
            listener(event);
        }
    }

    fn new_id(&self) -> String {
        let count = self.inner.counter.fetch_add(1, Ordering::Relaxed) + 1;
        format!("{}-{count}", base36(now_ms()))
    }

    // ── commands ────────────────────────────────────────────────────────────────────────────────────────

    #[allow(clippy::too_many_arguments)] // cmd.run's inputs, plus the call's cancel and event sink
    fn run_command(
        &self,
        command: &str,
        cwd_input: Option<&str>,
        requested_env: Option<&BTreeMap<String, String>>,
        stdin: Option<&str>,
        timeout_ms: u64,
        cancel: &Cancel,
        on_event: Option<&(dyn Fn(CallEvent) + Sync)>,
    ) -> ToolResult<CommandRun> {
        let cwd = self.directory(cwd_input)?;
        let absolute = self.inner.fs.directory(&cwd)?;
        let env = self.inner.env_policy.build(&self.inner.host_env, requested_env);
        let control = cancel.child();
        let deadline = Instant::now() + Duration::from_millis(timeout_ms);
        let started = Instant::now();
        let max = self.inner.limits.max_output_bytes;
        let mut bytes = 0usize;
        let mut truncated = false;
        let mut stdout = String::new();
        let mut stderr = String::new();
        let mut decoders = (StreamDecoder::default(), StreamDecoder::default());
        let mut deliver = |stream: Stream, text: String| {
            if text.is_empty() || truncated {
                return;
            }
            if bytes + text.len() > max {
                truncated = true;
                control.abort(Abort::OutputLimit);
                return;
            }
            bytes += text.len();
            match stream {
                Stream::Stdout => stdout.push_str(&text),
                Stream::Stderr => stderr.push_str(&text),
            }
            if let Some(on_event) = on_event {
                on_event(CallEvent::Output {
                    stream: stream.as_str(),
                    data: text,
                });
            }
        };
        let stopper = control.clone();
        let exit = process::run(
            &process::Spec {
                command,
                cwd: &absolute,
                env: &env,
                stdin,
                job: self.inner.job_limits.as_ref(),
            },
            &mut || {
                if Instant::now() >= deadline {
                    stopper.abort(Abort::Timeout);
                }
                stopper.is_aborted()
            },
            &mut |stream, chunk| {
                let text = match stream {
                    Stream::Stdout => decoders.0.write(chunk),
                    Stream::Stderr => decoders.1.write(chunk),
                };
                deliver(stream, text);
            },
        )?;
        deliver(Stream::Stdout, decoders.0.end());
        deliver(Stream::Stderr, decoders.1.end());
        let termination = control.reason().map_or("exit", Abort::as_str);
        Ok(CommandRun {
            exit_code: if termination == "exit" { exit.exit_code } else { None },
            signal: exit.signal,
            termination,
            stdout,
            stderr,
            truncated,
            duration_ms: started.elapsed().as_millis() as u64,
            cwd,
        })
    }

    fn test_command(&self, command: Option<&str>, filter: Option<&str>) -> ToolResult<String> {
        let Some(base) = command.map(str::to_owned).or_else(|| self.inner.test_command.clone()) else {
            return Err(
                error(ErrorCode::InvalidInput, "no test command configured; pass command")
                    .with("path", "input.command"),
            );
        };
        Ok(match filter {
            Some(filter) => format!("{base} {}", process::quote(filter)),
            None => base,
        })
    }

    fn collect_tests(&self, run: &CommandRun) -> (&'static str, Vec<TestSuite>) {
        let fs = &self.inner.fs;
        let relativize = |printed: &str| fs.relativize(printed, &run.cwd);
        if let Some(junit) = &self.inner.junit_path {
            let suites = fs
                .read_file(junit)
                .ok()
                .as_deref()
                .and_then(decode_text)
                .and_then(|decoded| parse_junit(&decoded.text, &relativize));
            if let Some(suites) = suites {
                return ("junit", suites);
            }
        }
        match parse_tap(&run.stdout, &relativize) {
            Some(suites) => ("tap", suites),
            None => ("none", Vec::new()),
        }
    }

    // ── the tools ───────────────────────────────────────────────────────────────────────────────────────

    fn git(&self) -> ToolResult<&Git> {
        self.inner
            .git
            .as_ref()
            .ok_or_else(|| error(ErrorCode::Unsupported, "this host has no git"))
    }

    fn pty(&self, id: &str) -> ToolResult<Arc<Pty>> {
        self.inner
            .ptys
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(id)
            .cloned()
            .ok_or_else(|| error(ErrorCode::NotFound, "no such terminal"))
    }

    fn run_tool(
        &self,
        parsed: Input,
        cancel: &Cancel,
        on_event: Option<&(dyn Fn(CallEvent) + Sync)>,
    ) -> ToolResult<Value> {
        let fs = &self.inner.fs;
        let limits = self.inner.limits;
        match parsed {
            Input::FsRead {
                path,
                offset,
                limit,
                base64,
                byte_offset,
                byte_length,
            } => {
                let path = self.file_path(Some(&path))?;
                let size = match fs.stat(&path)? {
                    None => return Err(error(ErrorCode::NotFound, "no such file")),
                    Some(stat) if stat.kind == EntryKind::Dir => {
                        return Err(error(ErrorCode::IsADirectory, "is a directory"));
                    }
                    Some(stat) => stat.size,
                };
                if byte_offset.is_some() || byte_length.is_some() {
                    let (Some(offset), Some(length), true) = (byte_offset, byte_length, base64) else {
                        return Err(error(
                            ErrorCode::InvalidInput,
                            "byteOffset and byteLength go together, with encoding base64",
                        ));
                    };
                    let length = usize::try_from(length).unwrap_or(usize::MAX);
                    if length > limits.max_read_bytes {
                        return Err(error(ErrorCode::TooLarge, "byteLength exceeds maxReadBytes")
                            .with("limit", limits.max_read_bytes));
                    }
                    let offset = u64::try_from(offset).unwrap_or(0);
                    let part = fs.read_range(&path, offset, length)?;
                    return Ok(json!({
                        "path": path,
                        "content": to_base64(&part),
                        "etag": etag_of(&part),
                        "size": size,
                        "binary": true,
                        "encoding": null,
                        "lineEnding": null,
                        "totalLines": 0,
                        "startLine": 0,
                        "endLine": 0,
                        "truncated": offset + (part.len() as u64) < size,
                    }));
                }
                let bytes = fs.read_file(&path)?;
                let tag = etag_of(&bytes);
                let decoded = decode_text(&bytes);
                if base64 {
                    if bytes.len() > limits.max_read_bytes {
                        return Err(error(ErrorCode::TooLarge, "the file exceeds maxReadBytes")
                            .with("limit", limits.max_read_bytes));
                    }
                    return Ok(json!({
                        "path": path,
                        "content": to_base64(&bytes),
                        "etag": tag,
                        "size": bytes.len(),
                        "binary": decoded.is_none(),
                        "encoding": decoded.as_ref().map(|text| text.encoding.as_str()),
                        "lineEnding": decoded.as_ref().map(|text| text.line_ending.as_str()),
                        "totalLines": decoded.as_ref().map_or(0, |text| split_lines(&text.text).len()),
                        "startLine": 0,
                        "endLine": 0,
                        "truncated": false,
                    }));
                }
                let Some(decoded) = decoded else {
                    return Err(error(
                        ErrorCode::BinaryFile,
                        "the file is binary; read it with encoding base64",
                    ));
                };
                let lines = split_lines(&decoded.text);
                let start = (offset.unwrap_or(1) as usize).min(lines.len() + 1);
                let from = (start - 1).min(lines.len());
                let to = limit.map_or(lines.len(), |limit| {
                    from.saturating_add(limit as usize).min(lines.len())
                });
                let mut taken: Vec<&str> = Vec::new();
                let mut size = 0usize;
                let mut truncated = false;
                for line in &lines[from..to] {
                    let line_bytes = line.len() + 1;
                    if size + line_bytes > limits.max_read_bytes {
                        truncated = true;
                        break;
                    }
                    size += line_bytes;
                    taken.push(line);
                }
                let end_line = if taken.is_empty() { 0 } else { start + taken.len() - 1 };
                let to_end = end_line == lines.len() && decoded.text.ends_with('\n');
                let mut content = taken.join("\n");
                if to_end && !taken.is_empty() {
                    content.push('\n');
                }
                Ok(json!({
                    "path": path,
                    "content": content,
                    "etag": tag,
                    "size": bytes.len(),
                    "binary": false,
                    "encoding": decoded.encoding.as_str(),
                    "lineEnding": decoded.line_ending.as_str(),
                    "totalLines": lines.len(),
                    "startLine": if taken.is_empty() { 0 } else { start },
                    "endLine": end_line,
                    "truncated": truncated,
                }))
            }

            Input::FsWrite {
                path,
                content,
                base_etag,
                encoding,
                line_ending,
                create_dirs,
            } => {
                let path = self.file_path(Some(&path))?;
                if path == "." {
                    return Err(error(ErrorCode::IsADirectory, "the root is a directory"));
                }
                let existing = fs.stat(&path)?;
                if existing.is_some_and(|stat| stat.kind == EntryKind::Dir) {
                    return Err(error(ErrorCode::IsADirectory, "is a directory"));
                }
                let current_bytes = if existing.is_some() {
                    Some(fs.read_file(&path)?)
                } else {
                    None
                };
                match (&base_etag, &current_bytes) {
                    (BaseEtag::MustNotExist, Some(_)) => {
                        return Err(error(ErrorCode::AlreadyExists, "the file exists"));
                    }
                    (BaseEtag::Is(tag), current) if current.as_ref().is_none_or(|bytes| &etag_of(bytes) != tag) => {
                        return Err(error(ErrorCode::Conflict, "the file changed since it was read"));
                    }
                    _ => {}
                }
                let current = current_bytes.as_deref().and_then(decode_text);
                let encoding = encoding
                    .and_then(Encoding::parse)
                    .or_else(|| current.as_ref().map(|text| text.encoding))
                    .unwrap_or(Encoding::Utf8);
                let crlf = match line_ending {
                    Some(ending) => ending == "crlf",
                    None => keep_crlf(current.as_ref().map(|text| text.line_ending), false),
                };
                let data = encode_text(&content, encoding, crlf);
                self.write_checked(&path, &data, create_dirs.unwrap_or(true))?;
                Ok(
                    json!({ "path": path, "etag": etag_of(&data), "size": data.len(), "created": current_bytes.is_none() }),
                )
            }

            Input::FsEdit {
                path,
                base_etag,
                edits,
                patch,
            } => {
                let path = self.file_path(Some(&path))?;
                let (bytes, decoded) = self.read_text(&path)?;
                if etag_of(&bytes) != base_etag {
                    return Err(error(ErrorCode::Conflict, "the file changed since it was read"));
                }
                let mut text = decoded.text.clone();
                if let Some(edits) = edits {
                    for (
                        index,
                        TextEdit {
                            old_text,
                            new_text,
                            replace_all,
                        },
                    ) in edits.iter().enumerate()
                    {
                        let Some(first) = text.find(old_text.as_str()) else {
                            return Err(
                                error(ErrorCode::EditNoMatch, &format!("edit {index}: oldText not found"))
                                    .with("edit", index),
                            );
                        };
                        if *replace_all {
                            text = text.replace(old_text.as_str(), new_text);
                        } else {
                            let step = old_text.chars().next().map_or(1, char::len_utf8);
                            if text[first + step..].contains(old_text.as_str()) {
                                return Err(error(
                                    ErrorCode::EditAmbiguous,
                                    &format!("edit {index}: oldText occurs more than once"),
                                )
                                .with("edit", index));
                            }
                            text.replace_range(first..first + old_text.len(), new_text);
                        }
                    }
                } else {
                    let patched =
                        parse_hunks(patch.as_deref().unwrap_or("")).and_then(|hunks| apply_hunks(&text, &hunks));
                    let Some(patched) = patched else {
                        return Err(error(ErrorCode::PatchFailed, "the patch does not apply to the file"));
                    };
                    text = patched;
                }
                let data = encode_text(&text, decoded.encoding, keep_crlf(Some(decoded.line_ending), false));
                self.write_checked(&path, &data, false)?;
                Ok(
                    json!({ "path": path, "etag": etag_of(&data), "size": data.len(), "hunks": diff_hunks(&decoded.text, &text, 3) }),
                )
            }

            Input::FsList {
                path,
                depth,
                include_hidden,
                respect_gitignore,
            } => {
                let path = self.file_path(path.as_deref())?;
                self.directory(Some(&path))?;
                let mut entries: Vec<Value> = Vec::new();
                let mut truncated = false;
                let options = WalkOptions {
                    include_hidden: include_hidden.unwrap_or(true),
                    respect_gitignore: respect_gitignore.unwrap_or(false),
                    max_depth: Some(depth.unwrap_or(1) as usize),
                    all_kinds: true,
                };
                walk(fs, &path, options, cancel, &mut |entry| {
                    if entries.len() >= limits.max_list_entries {
                        truncated = true;
                        return Ok(false);
                    }
                    let stat = fs.lstat(&entry.rel).ok().flatten();
                    let mut item = json!({
                        "name": entry.name,
                        "path": entry.rel,
                        "kind": entry.kind.as_str(),
                        "size": if entry.kind == EntryKind::File { stat.map_or(0, |stat| stat.size) } else { 0 },
                        "mtimeMs": stat.map_or(0, |stat| stat.mtime_ms),
                    });
                    if entry.kind == EntryKind::Symlink {
                        item["outsideRoot"] = json!(!fs.link_inside(&entry.rel));
                    }
                    entries.push(item);
                    Ok(true)
                })?;
                if let Some(reason) = cancel.reason() {
                    return Err(aborted(reason));
                }
                Ok(json!({ "path": path, "entries": entries, "truncated": truncated }))
            }

            Input::FsGlob {
                pattern,
                path,
                include_hidden,
                respect_gitignore,
                limit,
            } => {
                let base = self.file_path(path.as_deref())?;
                self.directory(Some(&base))?;
                let regex = glob_to_regex(&pattern);
                let limit =
                    (limit.map_or(limits.max_glob_results, |limit| limit as usize)).min(limits.max_glob_results);
                let mut paths: Vec<String> = Vec::new();
                let mut truncated = false;
                let options = WalkOptions {
                    include_hidden: include_hidden.unwrap_or(false),
                    respect_gitignore: respect_gitignore.unwrap_or(true),
                    max_depth: None,
                    all_kinds: false,
                };
                walk(fs, &base, options, cancel, &mut |entry| {
                    let from_base = if base == "." {
                        entry.rel.as_str()
                    } else {
                        &entry.rel[base.len() + 1..]
                    };
                    if !regex.is_match(from_base) {
                        return Ok(true);
                    }
                    if paths.len() >= limit {
                        truncated = true;
                        return Ok(false);
                    }
                    paths.push(entry.rel.clone());
                    Ok(true)
                })?;
                if let Some(reason) = cancel.reason() {
                    return Err(aborted(reason));
                }
                paths.sort();
                Ok(json!({ "paths": paths, "truncated": truncated }))
            }

            Input::FsGrep {
                pattern,
                path,
                glob,
                ignore_case,
                literal,
                context,
                output_mode,
                include_hidden,
                limit,
            } => {
                let target = self.file_path(path.as_deref())?;
                let Some(stat) = fs.stat(&target)? else {
                    return Err(error(ErrorCode::NotFound, "no such file or directory"));
                };
                let source = if literal {
                    regex::escape(&pattern)
                } else {
                    pattern.clone()
                };
                let regex = RegexBuilder::new(&source)
                    .case_insensitive(ignore_case)
                    .build()
                    .map_err(|_| {
                        error(ErrorCode::InvalidInput, "pattern: not a valid regular expression")
                            .with("path", "input.pattern")
                    })?;
                let include = glob.as_deref().map(PathGlob::new);
                let mode = output_mode.unwrap_or("matches");
                let limit =
                    (limit.map_or(limits.max_grep_results, |limit| limit as usize)).min(limits.max_grep_results);
                let context = context.unwrap_or(0) as usize;
                let mut matches: Vec<(String, usize, Value)> = Vec::new();
                let mut counts: Vec<(String, usize)> = Vec::new();
                let mut searched = 0usize;
                let mut truncated = false;
                let mut search = |file: &str| -> ToolResult<bool> {
                    if include.as_ref().is_some_and(|glob| !glob.matches(file))
                        || self.inner.protected.is_protected(file)
                    {
                        return Ok(true);
                    }
                    let Some(file_stat) = fs.stat(file).ok().flatten() else {
                        return Ok(true);
                    };
                    if file_stat.kind != EntryKind::File || file_stat.size > limits.max_grep_file_bytes as u64 {
                        return Ok(true);
                    }
                    let Some(decoded) = fs.read_file(file).ok().as_deref().and_then(decode_text) else {
                        return Ok(true);
                    };
                    searched += 1;
                    let lines = split_lines(&decoded.text);
                    let mut count = 0usize;
                    for (index, line) in lines.iter().enumerate() {
                        let Some(found) = regex.find(line) else { continue };
                        count += 1;
                        if mode == "matches" {
                            if matches.len() >= limit {
                                truncated = true;
                                return Ok(false);
                            }
                            let mut item = json!({
                                "path": file,
                                "line": index + 1,
                                "column": utf16_len(&line[..found.start()]) + 1,
                                "text": utf16_prefix(line, 500),
                            });
                            if context > 0 {
                                item["before"] = json!(lines[index.saturating_sub(context)..index]);
                                item["after"] =
                                    json!(lines[(index + 1).min(lines.len())..(index + 1 + context).min(lines.len())]);
                            }
                            matches.push((file.to_owned(), index + 1, item));
                        }
                    }
                    if count > 0 && mode != "matches" {
                        if counts.len() >= limit {
                            truncated = true;
                            return Ok(false);
                        }
                        counts.push((file.to_owned(), count));
                    }
                    Ok(true)
                };
                if stat.kind == EntryKind::Dir {
                    let options = WalkOptions {
                        include_hidden: include_hidden.unwrap_or(false),
                        respect_gitignore: true,
                        max_depth: None,
                        all_kinds: false,
                    };
                    walk(fs, &target, options, cancel, &mut |entry| search(&entry.rel))?;
                } else {
                    search(&target)?;
                }
                if let Some(reason) = cancel.reason() {
                    return Err(aborted(reason));
                }
                matches.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
                let mut files: Vec<String> = if mode == "matches" {
                    matches
                        .iter()
                        .map(|(path, _, _)| path.clone())
                        .collect::<BTreeSet<_>>()
                        .into_iter()
                        .collect()
                } else {
                    counts.iter().map(|(path, _)| path.clone()).collect()
                };
                files.sort();
                counts.sort_by(|a, b| a.0.cmp(&b.0));
                let counts: Vec<Value> = if mode == "count" {
                    counts
                        .into_iter()
                        .map(|(path, count)| json!({ "path": path, "count": count }))
                        .collect()
                } else {
                    Vec::new()
                };
                Ok(json!({
                    "matches": matches.into_iter().map(|(_, _, item)| item).collect::<Vec<_>>(),
                    "files": files,
                    "counts": counts,
                    "filesSearched": searched,
                    "truncated": truncated,
                }))
            }

            Input::FsStat { path } => {
                let path = self.file_path(Some(&path))?;
                let Some(stat) = fs.lstat(&path)? else {
                    return Err(error(ErrorCode::NotFound, "no such file or directory"));
                };
                if stat.kind != EntryKind::File {
                    return Ok(
                        json!({ "path": path, "kind": stat.kind.as_str(), "size": 0, "mtimeMs": stat.mtime_ms, "etag": null, "binary": null }),
                    );
                }
                let bytes = fs.read_file(&path)?;
                Ok(json!({
                    "path": path, "kind": "file", "size": bytes.len(), "mtimeMs": stat.mtime_ms,
                    "etag": etag_of(&bytes), "binary": decode_text(&bytes).is_none(),
                }))
            }

            Input::FsMove { from, to, overwrite } => {
                let from = self.file_path(Some(&from))?;
                let to = self.file_path(Some(&to))?;
                if from == "." || to == "." {
                    return Err(error(ErrorCode::InvalidInput, "cannot move the root"));
                }
                if fs.lstat(&from)?.is_none() {
                    return Err(error(ErrorCode::NotFound, "no such file or directory"));
                }
                if fs.lstat(&to)?.is_some() && !overwrite {
                    return Err(error(ErrorCode::AlreadyExists, "the target exists"));
                }
                if to.starts_with(&format!("{from}/")) {
                    return Err(error(ErrorCode::InvalidInput, "cannot move a directory into itself"));
                }
                let parent = parent_of(&to);
                if fs.stat(parent)?.is_none() {
                    fs.mkdir(parent)?;
                }
                fs.rename(&from, &to)?;
                self.touch(&from);
                self.touch(&to);
                Ok(json!({ "from": from, "to": to }))
            }

            Input::FsDelete { path, recursive } => {
                let path = self.file_path(Some(&path))?;
                if path == "." {
                    return Err(error(ErrorCode::InvalidInput, "cannot delete the root"));
                }
                let Some(stat) = fs.lstat(&path)? else {
                    return Err(error(ErrorCode::NotFound, "no such file or directory"));
                };
                if stat.kind == EntryKind::Dir && !recursive && !fs.read_dir(&path)?.is_empty() {
                    return Err(error(ErrorCode::IoError, "the directory is not empty; pass recursive")
                        .with("errno", "ENOTEMPTY"));
                }
                fs.remove(&path, recursive)?;
                self.touch(&path);
                Ok(json!({ "path": path, "kind": stat.kind.as_str() }))
            }

            Input::CmdRun {
                command,
                cwd,
                timeout_ms,
                env,
                stdin,
            } => {
                let timeout = (timeout_ms.map_or(limits.default_command_timeout_ms, |ms| ms as u64))
                    .min(limits.max_command_timeout_ms);
                let run = self.run_command(
                    &command,
                    cwd.as_deref(),
                    env.as_ref(),
                    stdin.as_deref(),
                    timeout,
                    cancel,
                    on_event,
                )?;
                Ok(json!({
                    "exitCode": run.exit_code,
                    "signal": run.signal,
                    "termination": run.termination,
                    "stdout": run.stdout,
                    "stderr": run.stderr,
                    "truncated": run.truncated,
                    "durationMs": run.duration_ms,
                }))
            }

            Input::PtyOpen {
                cols,
                rows,
                cwd,
                shell,
                env,
            } => {
                if !self.inner.pty_enabled {
                    return Err(error(ErrorCode::Unsupported, "this host has no terminal adapter"));
                }
                if self.inner.ptys.lock().unwrap_or_else(PoisonError::into_inner).len() >= limits.max_ptys {
                    return Err(error(ErrorCode::TooLarge, "too many open terminals").with("limit", limits.max_ptys));
                }
                let cwd = self.directory(cwd.as_deref())?;
                let absolute = fs.directory(&cwd)?;
                let env = self.inner.env_policy.build(&self.inner.host_env, env.as_ref());
                let shell = shell.unwrap_or_else(|| default_shell(&env));
                let pty_id = format!("pty-{}", self.new_id());
                let (data_host, exit_host) = (self.clone(), self.clone());
                let (data_id, exit_id) = (pty_id.clone(), pty_id.clone());
                let pty = Pty::spawn(
                    &shell,
                    &absolute,
                    cols as u16,
                    rows as u16,
                    &env,
                    Box::new(move |data| {
                        data_host.emit(&HostEvent::PtyOutput {
                            pty_id: data_id.clone(),
                            data,
                        });
                    }),
                    Box::new(move |exit_code| {
                        exit_host
                            .inner
                            .ptys
                            .lock()
                            .unwrap_or_else(PoisonError::into_inner)
                            .remove(&exit_id);
                        exit_host.emit(&HostEvent::PtyExit {
                            pty_id: exit_id.clone(),
                            exit_code,
                        });
                    }),
                )
                .map_err(|message| error(ErrorCode::IoError, &format!("cannot open a terminal: {message}")))?;
                let shell = pty.shell.clone();
                self.inner
                    .ptys
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .insert(pty_id.clone(), Arc::new(pty));
                Ok(json!({ "ptyId": pty_id, "shell": shell }))
            }

            Input::PtyInput { pty_id, data } => {
                self.pty(&pty_id)?
                    .write(&data)
                    .map_err(|_| error(ErrorCode::NotFound, "no such terminal"))?;
                Ok(json!({}))
            }

            Input::PtyResize { pty_id, cols, rows } => {
                self.pty(&pty_id)?.resize(cols as u16, rows as u16);
                Ok(json!({}))
            }

            Input::PtyClose { pty_id } => {
                let pty = self.pty(&pty_id)?;
                pty.kill();
                let exit_code = pty.wait_exit(Duration::from_secs(2)).flatten();
                self.inner
                    .ptys
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .remove(&pty_id);
                Ok(json!({ "ptyId": pty_id, "exitCode": exit_code }))
            }

            Input::GitStatus => self.git()?.status(cancel),
            Input::GitDiff {
                path,
                staged,
                base,
                context_lines,
            } => {
                ref_or_fail(base.as_deref(), "base")?;
                let path = path.map(|path| self.rel(Some(&path))).transpose()?;
                self.git()?.diff(
                    path.as_deref(),
                    staged,
                    base.as_deref(),
                    context_lines.unwrap_or(3) as usize,
                    cancel,
                )
            }
            Input::GitCommit {
                message,
                paths,
                allow_empty,
            } => {
                let paths = paths
                    .map(|paths| {
                        paths
                            .iter()
                            .map(|path| self.rel(Some(path)))
                            .collect::<ToolResult<Vec<_>>>()
                    })
                    .transpose()?;
                self.git()?.commit(&message, paths.as_deref(), allow_empty, cancel)
            }
            Input::GitBranchList => self.git()?.branches(cancel),
            Input::GitBranchCreate { name, from, switch } => {
                ref_or_fail(Some(&name), "name")?;
                ref_or_fail(from.as_deref(), "from")?;
                self.git()?.create_branch(&name, from.as_deref(), switch, cancel)
            }
            Input::GitBranchSwitch { name } => {
                ref_or_fail(Some(&name), "name")?;
                self.git()?.switch_branch(&name, cancel)
            }
            Input::GitLog { limit, path, git_ref } => {
                ref_or_fail(git_ref.as_deref(), "ref")?;
                let path = path.map(|path| self.rel(Some(&path))).transpose()?;
                self.git()?.log(
                    git_ref.as_deref(),
                    path.as_deref(),
                    limit.unwrap_or(20) as usize,
                    cancel,
                )
            }

            Input::TestRun {
                command,
                filter,
                cwd,
                timeout_ms,
            } => {
                let command = self.test_command(command.as_deref(), filter.as_deref())?;
                let timeout = (timeout_ms.map_or(limits.default_test_timeout_ms, |ms| ms as u64))
                    .min(limits.max_command_timeout_ms);
                let run = self.run_command(&command, cwd.as_deref(), None, None, timeout, cancel, on_event)?;
                let (format, suites) = if run.termination == "exit" {
                    self.collect_tests(&run)
                } else {
                    ("none", Vec::new())
                };
                if let Some(on_event) = on_event {
                    for case in suites.iter().flat_map(|suite| &suite.cases) {
                        on_event(CallEvent::TestCase {
                            case: serde_json::to_value(case).unwrap_or(Value::Null),
                        });
                    }
                }
                let summary = summarize(&suites, run.duration_ms);
                let status = match run.termination {
                    "timeout" | "output_limit" => "timed_out",
                    "cancelled" => "cancelled",
                    _ if summary.failed > 0 => "failed",
                    _ if summary.total > 0 => {
                        if run.exit_code == Some(0) {
                            "passed"
                        } else {
                            "error"
                        }
                    }
                    _ if run.exit_code == Some(0) => "passed",
                    _ => "failed",
                };
                let output = format!("{}{}", run.stdout, run.stderr);
                Ok(json!({
                    "status": status,
                    "summary": summary,
                    "suites": suites,
                    "format": format,
                    "exitCode": run.exit_code,
                    "output": utf16_suffix(&output, 64 * 1024),
                }))
            }

            Input::CheckpointCreate { label, paths } => {
                let mut wanted: BTreeSet<String> = self
                    .inner
                    .touched
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .clone();
                for path in paths.unwrap_or_default() {
                    wanted.insert(self.file_path(Some(&path))?);
                }
                let mut files: Vec<Value> = Vec::new();
                let mut contents = BTreeMap::new();
                for path in wanted {
                    match fs.lstat(&path)? {
                        Some(stat) if stat.kind == EntryKind::Dir => {}
                        Some(stat) if stat.kind == EntryKind::File => {
                            let bytes = fs.read_file(&path)?;
                            files.push(json!({ "path": path, "existed": true, "etag": etag_of(&bytes) }));
                            contents.insert(path, Some(bytes));
                        }
                        None => {
                            files.push(json!({ "path": path, "existed": false, "etag": null }));
                            contents.insert(path, None);
                        }
                        Some(_) => {}
                    }
                }
                let created_at = now_ms();
                let checkpoint = json!({
                    "checkpointId": format!("cp-{}", self.new_id()),
                    "label": label.unwrap_or_default(),
                    "createdAt": created_at,
                    "files": files,
                });
                let id = checkpoint["checkpointId"].as_str().unwrap_or_default().to_owned();
                self.inner
                    .checkpoints
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push((
                        id,
                        StoredCheckpoint {
                            checkpoint: checkpoint.clone(),
                            created_at,
                            contents,
                        },
                    ));
                Ok(checkpoint)
            }

            Input::CheckpointRestore { checkpoint_id } => {
                let contents = {
                    let stored = self.inner.checkpoints.lock().unwrap_or_else(PoisonError::into_inner);
                    let Some((_, found)) = stored.iter().find(|(id, _)| *id == checkpoint_id) else {
                        return Err(error(ErrorCode::NotFound, "no such checkpoint"));
                    };
                    found.contents.clone()
                };
                let mut restored = Vec::new();
                let mut deleted = Vec::new();
                for (path, bytes) in contents {
                    match bytes {
                        None => {
                            if fs.lstat(&path)?.is_some() {
                                fs.remove(&path, false)?;
                                deleted.push(path.clone());
                            }
                        }
                        Some(bytes) => {
                            fs.write_file(&path, &bytes, true)?;
                            restored.push(path.clone());
                        }
                    }
                    self.touch(&path);
                }
                Ok(json!({ "checkpointId": checkpoint_id, "restored": restored, "deleted": deleted }))
            }

            Input::ProcSpawn {
                command,
                cwd,
                env,
                label,
            } => {
                let cwd = self.directory(cwd.as_deref())?;
                let absolute = fs.directory(&cwd)?;
                let env = self.inner.env_policy.build(&self.inner.host_env, env.as_ref());
                let proc_id = format!("proc-{}", self.new_id());
                let _ = label;
                self.inner
                    .background
                    .spawn(proc_id.clone(), command, absolute, env, limits.max_output_bytes)?;
                Ok(json!({ "procId": proc_id, "pid": Value::Null, "startedAt": now_ms() }))
            }

            Input::ProcRead { proc_id, offset, limit } => {
                let limit = limit.map_or(limits.max_read_bytes, |l| (l as usize).min(limits.max_read_bytes));
                let read = self
                    .inner
                    .background
                    .read(&proc_id, offset.unwrap_or(0) as usize, limit)?;
                Ok(json!({
                    "procId": proc_id,
                    "data": read.data,
                    "offset": read.offset,
                    "nextOffset": read.next_offset,
                    "dropped": read.dropped,
                    "state": read.state.as_str(),
                    "exitCode": read.exit_code,
                }))
            }

            Input::ProcKill { proc_id, tree } => {
                if !tree {
                    return Err(error(
                        ErrorCode::Unsupported,
                        "this host kills the whole process tree; tree: false is not available",
                    ));
                }
                let (state, exit_code) = self.inner.background.kill(&proc_id)?;
                Ok(json!({ "procId": proc_id, "state": state.as_str(), "exitCode": exit_code }))
            }

            Input::FsReadImage { path, max_edge } => {
                let path = self.file_path(Some(&path))?;
                match fs.stat(&path)? {
                    None => return Err(error(ErrorCode::NotFound, "no such file")),
                    Some(stat) if stat.kind == EntryKind::Dir => {
                        return Err(error(ErrorCode::IsADirectory, "is a directory"));
                    }
                    Some(_) => {}
                }
                let bytes = fs.read_file(&path)?;
                let Some(info) = sniff_image(&bytes) else {
                    return Err(
                        error(ErrorCode::InvalidInput, "not a PNG, JPEG, GIF or WebP image").with("path", "input.path")
                    );
                };
                if let (Some(w), Some(h)) = (info.width, info.height)
                    && u64::from(w) * u64::from(h) > MAX_DECODE_PIXELS
                {
                    return Err(error(
                        ErrorCode::TooLarge,
                        "the image's dimensions exceed the decode limit; it was not decoded",
                    )
                    .with("limit", MAX_DECODE_PIXELS));
                }
                let longest = info.width.zip(info.height).map(|(w, h)| w.max(h));
                let size = bytes.len();
                let etag = etag_of(&bytes);
                let encoded = to_base64(&bytes);
                let wants_scale = max_edge.is_some_and(|edge| longest.is_none_or(|l| l > edge));
                if !wants_scale && encoded.len() <= limits.max_read_bytes {
                    return Ok(json!({
                        "path": path, "mediaType": info.media_type, "data": encoded, "width": info.width,
                        "height": info.height, "size": size, "etag": etag, "scaled": false,
                    }));
                }
                // Scale: to `maxEdge`, and further (25% off the edge a try, at most twelve tries) until the encoded
                // image fits `maxReadBytes`. Only an image that cannot be decoded, or that cannot fit at 16 px, is refused.
                let mut edge = max_edge.or(longest).unwrap_or(4_096);
                for _ in 0..12 {
                    let scaled = scale_image(&bytes, info.media_type, edge).map_err(|reason| match reason {
                        ScaleError::TooManyPixels => error(
                            ErrorCode::TooLarge,
                            "the image's dimensions exceed the decode limit; it was not decoded",
                        )
                        .with("limit", MAX_DECODE_PIXELS),
                        ScaleError::Undecodable => {
                            error(ErrorCode::InvalidInput, "the image could not be decoded to scale it")
                                .with("path", "input.path")
                        }
                    })?;
                    let data = to_base64(&scaled.bytes);
                    if data.len() <= limits.max_read_bytes {
                        return Ok(json!({
                            "path": path, "mediaType": scaled.media_type, "data": data, "width": scaled.width,
                            "height": scaled.height, "size": size, "etag": etag, "scaled": true,
                        }));
                    }
                    let ratio = (limits.max_read_bytes as f64 / data.len() as f64).sqrt().min(0.9);
                    edge = (f64::from(scaled.width.max(scaled.height)) * ratio) as u32;
                    if edge < 16 {
                        break;
                    }
                }
                Err(error(
                    ErrorCode::TooLarge,
                    "the image does not fit maxReadBytes even scaled down",
                )
                .with("limit", limits.max_read_bytes))
            }

            Input::Lsp(input) => match &self.inner.lsp {
                Some(lsp) => lsp.run(&input, self, cancel),
                None => Err(error(ErrorCode::Unsupported, "this host has no language server")),
            },

            Input::SysStats => crate::stats::read(self.inner.fs.root(), cancel)
                .map(|mut stats| {
                    // The same report as `hello` (protocol 1.2), so the board reads one answer from either.
                    if let (Some(object), Ok(report)) =
                        (stats.as_object_mut(), serde_json::to_value(self.inner.enforcement))
                    {
                        object.insert("enforcement".to_owned(), report);
                    }
                    stats
                })
                .ok_or_else(|| error(ErrorCode::Cancelled, "the call was cancelled")),

            Input::CheckpointList => {
                let stored = self.inner.checkpoints.lock().unwrap_or_else(PoisonError::into_inner);
                let mut list: Vec<(u64, Value)> = stored
                    .iter()
                    .map(|(_, entry)| (entry.created_at, entry.checkpoint.clone()))
                    .collect();
                list.sort_by_key(|(created_at, _)| *created_at);
                Ok(json!({ "checkpoints": list.into_iter().map(|(_, checkpoint)| checkpoint).collect::<Vec<_>>() }))
            }
        }
    }

    /// The one line the gate and the audit log show (`summaryOf`).
    fn summary_of(&self, parsed: &Input) -> ToolResult<CallSummary> {
        let target = |target: String| CallSummary {
            target,
            cwd: None,
            command: None,
        };
        Ok(match parsed {
            Input::CmdRun { command, cwd, .. } | Input::ProcSpawn { command, cwd, .. } => CallSummary {
                target: redact(command),
                cwd: Some(self.rel(cwd.as_deref())?),
                command: Some(command.clone()),
            },
            Input::TestRun {
                command, filter, cwd, ..
            } => {
                let command = self.test_command(command.as_deref(), filter.as_deref())?;
                CallSummary {
                    target: redact(&command),
                    cwd: Some(self.rel(cwd.as_deref())?),
                    command: Some(command),
                }
            }
            Input::PtyOpen { shell, cwd, .. } => CallSummary {
                target: shell.clone().unwrap_or_else(|| "terminal".to_owned()),
                cwd: Some(self.rel(cwd.as_deref())?),
                command: None,
            },
            Input::FsMove { from, to, .. } => target(format!("{} → {}", self.rel(Some(from))?, self.rel(Some(to))?)),
            Input::GitCommit { message, .. } => target(redact(message.split('\n').next().unwrap_or(""))),
            Input::GitBranchCreate { name, .. } | Input::GitBranchSwitch { name } => target(name.clone()),
            Input::CheckpointRestore { checkpoint_id } => target(checkpoint_id.clone()),
            Input::PtyInput { pty_id, .. } | Input::PtyResize { pty_id, .. } | Input::PtyClose { pty_id } => {
                target(pty_id.clone())
            }
            Input::ProcRead { proc_id, .. } | Input::ProcKill { proc_id, .. } => target(proc_id.clone()),
            Input::FsReadImage { path, .. }
            | Input::FsRead { path, .. }
            | Input::FsWrite { path, .. }
            | Input::FsEdit { path, .. }
            | Input::FsStat { path }
            | Input::FsDelete { path, .. } => target(self.rel(Some(path))?),
            Input::FsList { path, .. } | Input::FsGlob { path, .. } | Input::FsGrep { path, .. } => {
                target(self.rel(path.as_deref())?)
            }
            Input::GitDiff { path, .. } | Input::GitLog { path, .. } => target(match path {
                Some(path) => self.rel(Some(path))?,
                None => ".".to_owned(),
            }),
            Input::GitStatus
            | Input::GitBranchList
            | Input::CheckpointCreate { .. }
            | Input::CheckpointList
            | Input::SysStats => target(".".to_owned()),
            Input::Lsp(input) => target(
                input
                    .paths()
                    .into_iter()
                    .map(|path| self.rel(Some(path)))
                    .collect::<ToolResult<Vec<_>>>()?
                    .join(", ")
                    .chars()
                    .take(300)
                    .collect(),
            ),
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn record(
        &self,
        id: &str,
        tool: &str,
        known: bool,
        decision: Decision,
        target: &str,
        started: u64,
        result: &ToolResult<Value>,
    ) {
        let entry = AuditEntry {
            at: started,
            call_id: id.to_owned(),
            tool: if known {
                tool.to_owned()
            } else {
                tool.chars().take(100).collect()
            },
            category: if known { category_of(tool) } else { None },
            mode: self.inner.gate.mode(),
            decision,
            target: target.to_owned(),
            outcome: if result.is_ok() { "ok" } else { "error" },
            error_code: result.as_ref().err().map(|failure| failure.code),
            duration_ms: now_ms().saturating_sub(started),
        };
        self.inner.audit.record(&entry);
        if let Some(sink) = &self.inner.extra_audit {
            sink.record(&entry);
        }
    }
}

/// The confinement `crate::lsp` borrows: the same rules as the file tools.
impl crate::lsp::LspHost for ToolHost {
    fn lsp_file_path(&self, path: &str) -> ToolResult<String> {
        self.file_path(Some(path))
    }

    fn lsp_read_text(&self, rel: &str) -> ToolResult<(String, String)> {
        let (bytes, decoded) = self.read_text(rel)?;
        Ok((decoded.text, etag_of(&bytes)))
    }
}
