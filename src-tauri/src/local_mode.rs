//! Desktop local mode (CAPABILITIES.code.localMode; docs/coding-architecture.md › Local mode): the coding agent's
//! tools run on a folder on this machine, through the Rust tool host (the workspace crate `app-tool-host`), the way
//! the CLI runs them through the Node host. The model stays remote; its `tool.request` events reach the webview,
//! which runs each here and posts the result back.
//!
//! What the webview can do, command by command (each one granted by capabilities/local-mode.json, desktop only):
//!
//!  - `local_folders()`: the granted folders (per project) and their local settings.
//!  - `local_grant_folder(projectId, title)`: opens the NATIVE folder picker (tauri-plugin-dialog, called from Rust:
//!    the webview has no dialog permission and never names a path) and remembers the user's choice for the
//!    project. Refuses a filesystem root and the home folder itself (too broad to hand to an agent).
//!  - `local_revoke_folder(projectId)`: forgets the grant and closes its sessions.
//!  - `local_configure(projectId, settings)`: the local permission mode (ask, acceptEdits, plan — never bypass),
//!    the test command and whether commits run the repository's hooks (default: they do not).
//!  - `local_open(projectId, onEvent)`: a tool host on the granted folder; permission requests and terminal output
//!    stream through `onEvent` (an IPC channel). `local_permission_reply` answers a request; `local_set_mode`
//!    switches the mode for this session; `local_close` ends it.
//!  - `local_call(handle, call, onEvent)`: one tool call (protocol v1), its command output and test cases through
//!    `onEvent`; `local_cancel` stops it. `local_audit(handle)`: the session's audit log.
//!
//! The host enforces the security model (confinement through symlinks, `.git/` and `.env*` protected, the command
//! deny list, environment scrubbing, output caps, timeouts, the permission modes). Every decided call is also
//! appended to `<app data>/local-audit/<project>.jsonl` (0600; paths and redacted command lines, never contents).
//! With the switch off (brand.gen.json `localMode`, written by `pnpm brand:sync`) every command answers
//! `not-enabled`. Logs stay content-free: no paths, commands or file names reach them.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use app_tool_host::{
    Abort, AskController, AuditEntry, CallContext, CallEvent, Cancel, HostConfig, HostEvent, JsonlAuditSink,
    PermissionDecision, PermissionMode, ToolHost, gate::Cancelled,
};
use serde::{Deserialize, Serialize, Serializer};
use serde_json::{Value, json};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt as _;

/// The switch, compiled in from brand.gen.json (`pnpm brand:sync` writes it from config/capabilities.ts).
const BRAND_GEN_JSON: &str = include_str!("../brand.gen.json");
const GRANTS_FILE: &str = "local-folders.json";
const AUDIT_DIR: &str = "local-audit";
const MAX_ID: usize = 200;
const MAX_TEXT: usize = 1_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BrandGen {
    #[serde(default)]
    local_mode: bool,
}

/// The switch; E2E builds (cargo feature `e2e`, never shipped) always have local mode, for the native specs.
pub(crate) fn enabled() -> bool {
    cfg!(feature = "e2e")
        || serde_json::from_str::<BrandGen>(BRAND_GEN_JSON).is_ok_and(|generated| generated.local_mode)
}

/// Why a local-mode command failed, as the webview sees it: a code, never a message or a path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LocalError {
    /// `CAPABILITIES.code.localMode` is off in this build.
    NotEnabled,
    /// The project has no granted folder.
    NoGrant,
    /// The granted folder is gone (moved, deleted, unmounted): grant it again.
    FolderMissing,
    /// The chosen folder is a filesystem root or the home folder itself.
    TooBroad,
    /// No such session (closed, or the folder was revoked).
    NoSession,
    /// An argument the command refuses (an id too long, a mode it never offers).
    Invalid,
    /// Anything else (the app's data folder is not writable, the host did not start).
    Failed,
}

impl LocalError {
    const fn code(self) -> &'static str {
        match self {
            Self::NotEnabled => "not-enabled",
            Self::NoGrant => "no-grant",
            Self::FolderMissing => "folder-missing",
            Self::TooBroad => "too-broad",
            Self::NoSession => "no-session",
            Self::Invalid => "invalid",
            Self::Failed => "failed",
        }
    }
}

impl std::fmt::Display for LocalError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.code())
    }
}

impl std::error::Error for LocalError {}

impl Serialize for LocalError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

/// The local settings of one granted folder (the server never sees them).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalSettings {
    /// `ask`, `acceptEdits` or `plan` (bypass is not offered in local mode).
    pub mode: PermissionMode,
    /// What `test.run` runs when the agent names no command; None: the agent must name one.
    pub test_command: Option<String>,
    /// Commits run the repository's hooks (default false: hooks are code from the repository).
    pub run_git_hooks: bool,
}

impl Default for LocalSettings {
    fn default() -> Self {
        Self {
            mode: PermissionMode::Ask,
            test_command: None,
            run_git_hooks: false,
        }
    }
}

impl LocalSettings {
    fn validate(&self) -> Result<(), LocalError> {
        let command_ok = self
            .test_command
            .as_ref()
            .is_none_or(|command| !command.trim().is_empty() && command.len() <= MAX_TEXT && !command.contains('\0'));
        if self.mode == PermissionMode::Bypass || !command_ok {
            return Err(LocalError::Invalid);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Grant {
    path: PathBuf,
    granted_at: u64,
    #[serde(default)]
    settings: LocalSettings,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct GrantFile {
    version: u32,
    projects: BTreeMap<String, Grant>,
}

/// What the webview learns about a grant.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderView {
    project_id: String,
    /// The folder's own name (for labels).
    name: String,
    /// The full path, for the user to recognise (shown, never logged).
    path: String,
    granted_at: u64,
    settings: LocalSettings,
    /// The folder still exists.
    available: bool,
}

fn view(project_id: &str, grant: &Grant) -> FolderView {
    FolderView {
        project_id: project_id.to_owned(),
        name: grant.path.file_name().map_or_else(
            || grant.path.to_string_lossy().into_owned(),
            |name| name.to_string_lossy().into_owned(),
        ),
        path: grant.path.to_string_lossy().into_owned(),
        granted_at: grant.granted_at,
        settings: grant.settings.clone(),
        available: grant.path.is_dir(),
    }
}

/// Permission requests waiting for the user's answer, by request id.
type Pending = Arc<Mutex<HashMap<String, mpsc::Sender<PermissionDecision>>>>;

/// One open session: a host on a granted folder, and its channel to the webview.
struct Session {
    project_id: String,
    host: ToolHost,
    permissions: Pending,
    calls: Mutex<HashMap<String, Cancel>>,
    subscription: u64,
}

/// Managed state.
pub struct LocalMode {
    grants: Mutex<Option<GrantFile>>,
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    counter: AtomicU64,
}

impl Default for LocalMode {
    fn default() -> Self {
        Self {
            grants: Mutex::new(None),
            sessions: Mutex::new(HashMap::new()),
            counter: AtomicU64::new(0),
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
}

fn check_id(id: &str) -> Result<(), LocalError> {
    if id.is_empty() || id.len() > MAX_ID || id.chars().any(char::is_control) {
        return Err(LocalError::Invalid);
    }
    Ok(())
}

fn require_enabled() -> Result<(), LocalError> {
    if enabled() { Ok(()) } else { Err(LocalError::NotEnabled) }
}

fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, LocalError> {
    let dir = app.path().app_data_dir().map_err(|error| {
        log::warn!("local.data_dir.unavailable error={error}");
        LocalError::Failed
    })?;
    std::fs::create_dir_all(&dir).map_err(|error| {
        log::warn!("local.data_dir.create_failed kind={:?}", error.kind());
        LocalError::Failed
    })?;
    Ok(dir)
}

/// A file name for a project's audit log: its id where that is safe, else a stable hash of it.
fn audit_file_name(project_id: &str) -> String {
    if project_id
        .chars()
        .all(|char| char.is_ascii_alphanumeric() || char == '-' || char == '_')
    {
        return format!("{project_id}.jsonl");
    }
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in project_id.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("project-{hash:016x}.jsonl")
}

impl LocalMode {
    fn with_grants<R: Runtime, T>(
        &self,
        app: &AppHandle<R>,
        change: impl FnOnce(&mut GrantFile) -> Result<(T, bool), LocalError>,
    ) -> Result<T, LocalError> {
        let mut guard = self.grants.lock().unwrap_or_else(PoisonError::into_inner);
        let file = data_dir(app)?.join(GRANTS_FILE);
        if guard.is_none() {
            let loaded = std::fs::read_to_string(&file)
                .ok()
                .and_then(|text| serde_json::from_str::<GrantFile>(&text).ok())
                .filter(|grants| grants.version == 1)
                .unwrap_or(GrantFile {
                    version: 1,
                    projects: BTreeMap::new(),
                });
            *guard = Some(loaded);
        }
        let grants = guard.as_mut().ok_or(LocalError::Failed)?;
        let (value, changed) = change(grants)?;
        if changed {
            let text = serde_json::to_string_pretty(grants).map_err(|_| LocalError::Failed)?;
            let temporary = file.with_extension("json.tmp");
            std::fs::write(&temporary, text)
                .and_then(|()| std::fs::rename(&temporary, &file))
                .map_err(|error| {
                    log::warn!("local.grants.write_failed kind={:?}", error.kind());
                    LocalError::Failed
                })?;
        }
        Ok(value)
    }

    fn session(&self, handle: &str) -> Result<Arc<Session>, LocalError> {
        self.sessions
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(handle)
            .cloned()
            .ok_or(LocalError::NoSession)
    }

    fn close_where(&self, keep: impl Fn(&Session) -> bool) {
        let closing: Vec<Arc<Session>> = {
            let mut sessions = self.sessions.lock().unwrap_or_else(PoisonError::into_inner);
            let handles: Vec<String> = sessions
                .iter()
                .filter(|(_, session)| !keep(session))
                .map(|(handle, _)| handle.clone())
                .collect();
            handles.iter().filter_map(|handle| sessions.remove(handle)).collect()
        };
        for session in closing {
            close_session(&session);
        }
    }
}

fn close_session(session: &Session) {
    for cancel in session.calls.lock().unwrap_or_else(PoisonError::into_inner).values() {
        cancel.abort(Abort::Cancelled);
    }
    for (_, sender) in session
        .permissions
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .drain()
    {
        let _ = sender.send(PermissionDecision::Deny);
    }
    session.host.unsubscribe(session.subscription);
    session.host.gate().set_ask(None);
    session.host.dispose();
}

/// The folder the user picks (in E2E builds, `APP_E2E_LOCAL_FOLDER` stands in for the native dialog).
fn pick_folder<R: Runtime>(window: &WebviewWindow<R>, title: &str) -> Option<PathBuf> {
    #[cfg(feature = "e2e")]
    if let Some(folder) = std::env::var_os("APP_E2E_LOCAL_FOLDER") {
        return Some(PathBuf::from(folder));
    }
    window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(title)
        .blocking_pick_folder()
        .and_then(|path| path.into_path().ok())
}

/// A folder too broad to hand to an agent: a filesystem root, or the home folder itself.
fn too_broad<R: Runtime>(app: &AppHandle<R>, folder: &Path) -> bool {
    let home = app
        .path()
        .home_dir()
        .ok()
        .and_then(|home| std::fs::canonicalize(home).ok());
    folder.parent().is_none() || home.as_deref() == Some(folder)
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, LocalError> + Send + 'static,
) -> Result<T, LocalError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .unwrap_or_else(|error| {
            log::warn!("local.task.failed error={error}");
            Err(LocalError::Failed)
        })
}

#[tauri::command]
pub async fn local_folders<R: Runtime>(app: AppHandle<R>) -> Result<Vec<FolderView>, LocalError> {
    require_enabled()?;
    blocking(move || {
        let state = app.state::<LocalMode>();
        state.with_grants(&app, |grants| {
            Ok((
                grants
                    .projects
                    .iter()
                    .map(|(project_id, grant)| view(project_id, grant))
                    .collect(),
                false,
            ))
        })
    })
    .await
}

#[tauri::command]
pub async fn local_grant_folder<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    project_id: String,
    title: String,
) -> Result<Option<FolderView>, LocalError> {
    require_enabled()?;
    check_id(&project_id)?;
    if title.len() > MAX_TEXT {
        return Err(LocalError::Invalid);
    }
    blocking(move || {
        let Some(chosen) = pick_folder(&window, &title) else {
            return Ok(None);
        };
        let folder = std::fs::canonicalize(&chosen).map_err(|_| LocalError::FolderMissing)?;
        if !folder.is_dir() {
            return Err(LocalError::FolderMissing);
        }
        if too_broad(&app, &folder) {
            return Err(LocalError::TooBroad);
        }
        let state = app.state::<LocalMode>();
        // A new folder for the project: its open sessions were on the old one.
        state.close_where(|session| session.project_id != project_id);
        let granted = state.with_grants(&app, |grants| {
            let settings = grants
                .projects
                .get(&project_id)
                .map(|grant| grant.settings.clone())
                .unwrap_or_default();
            let grant = Grant {
                path: folder,
                granted_at: now_ms(),
                settings,
            };
            let shown = view(&project_id, &grant);
            grants.projects.insert(project_id.clone(), grant);
            Ok((shown, true))
        })?;
        log::info!("local.grant");
        Ok(Some(granted))
    })
    .await
}

#[tauri::command]
pub async fn local_revoke_folder<R: Runtime>(app: AppHandle<R>, project_id: String) -> Result<(), LocalError> {
    require_enabled()?;
    check_id(&project_id)?;
    blocking(move || {
        let state = app.state::<LocalMode>();
        state.close_where(|session| session.project_id != project_id);
        state.with_grants(&app, |grants| Ok(((), grants.projects.remove(&project_id).is_some())))?;
        log::info!("local.revoke");
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn local_configure<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
    settings: LocalSettings,
) -> Result<FolderView, LocalError> {
    require_enabled()?;
    check_id(&project_id)?;
    settings.validate()?;
    blocking(move || {
        let state = app.state::<LocalMode>();
        state.with_grants(&app, |grants| {
            let grant = grants.projects.get_mut(&project_id).ok_or(LocalError::NoGrant)?;
            grant.settings = settings;
            Ok((view(&project_id, grant), true))
        })
    })
    .await
}

/// What `local_open` answers: the session's handle and the host's hello.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedSession {
    handle: String,
    hello: Value,
}

/// The session's controller: a `permission` event to the webview, answered by `local_permission_reply`.
fn session_ask(pending: Pending, events: Channel<Value>) -> AskController {
    Arc::new(move |request, cancel| {
        let (sender, receiver) = mpsc::channel();
        let request_id = request.request_id.clone();
        pending
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(request_id.clone(), sender);
        if events
            .send(json!({ "kind": "permission", "request": request }))
            .is_err()
        {
            pending
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&request_id);
            return Ok(PermissionDecision::Deny);
        }
        loop {
            match receiver.recv_timeout(Duration::from_millis(25)) {
                Ok(decision) => return Ok(decision),
                Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(PermissionDecision::Deny),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if cancel.is_aborted() {
                        pending
                            .lock()
                            .unwrap_or_else(PoisonError::into_inner)
                            .remove(&request_id);
                        return Err(Cancelled);
                    }
                }
            }
        }
    })
}

#[tauri::command]
pub async fn local_open<R: Runtime>(
    app: AppHandle<R>,
    project_id: String,
    on_event: Channel<Value>,
) -> Result<OpenedSession, LocalError> {
    require_enabled()?;
    check_id(&project_id)?;
    blocking(move || {
        let state = app.state::<LocalMode>();
        let grant = state.with_grants(&app, |grants| Ok((grants.projects.get(&project_id).cloned(), false)))?;
        let grant = grant.ok_or(LocalError::NoGrant)?;
        if !grant.path.is_dir() {
            return Err(LocalError::FolderMissing);
        }
        let audit_dir = data_dir(&app)?.join(AUDIT_DIR);
        std::fs::create_dir_all(&audit_dir).map_err(|_| LocalError::Failed)?;
        let permissions: Pending = Arc::new(Mutex::new(HashMap::new()));
        let mut config = HostConfig::new(grant.path.clone());
        "desktop-local-host".clone_into(&mut config.name);
        config.mode = grant.settings.mode;
        config.test_command.clone_from(&grant.settings.test_command);
        config.run_git_hooks = grant.settings.run_git_hooks;
        config.protect = vec![".env*".to_owned()];
        config.audit = Some(Arc::new(JsonlAuditSink::new(
            audit_dir.join(audit_file_name(&project_id)),
        )));
        config.ask = Some(session_ask(permissions.clone(), on_event.clone()));
        let host = ToolHost::new(config).map_err(|_| LocalError::FolderMissing)?;
        let events = on_event.clone();
        // Terminal output and exit: `{ kind: 'pty.output' | 'pty.exit', ptyId, … }` on the same channel.
        let subscription = host.subscribe(Arc::new(move |event: &HostEvent| {
            let _ = events.send(serde_json::to_value(event).unwrap_or(Value::Null));
        }));
        let handle = format!("local-{}", state.counter.fetch_add(1, Ordering::Relaxed) + 1);
        let session = Arc::new(Session {
            project_id,
            host,
            permissions,
            calls: Mutex::new(HashMap::new()),
            subscription,
        });
        let hello = serde_json::to_value(session.host.hello()).unwrap_or(Value::Null);
        state
            .sessions
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(handle.clone(), session);
        log::info!("local.session.open");
        Ok(OpenedSession { handle, hello })
    })
    .await
}

/// One tool call from the webview (a `tool.request`'s `call`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCall {
    id: String,
    tool: String,
    #[serde(default)]
    input: Option<Value>,
    #[serde(default)]
    timeout_ms: Option<u64>,
}

#[tauri::command]
pub async fn local_call<R: Runtime>(
    app: AppHandle<R>,
    handle: String,
    call: LocalCall,
    on_event: Channel<Value>,
) -> Result<Value, LocalError> {
    require_enabled()?;
    check_id(&call.id)?;
    if call.tool.len() > MAX_ID {
        return Err(LocalError::Invalid);
    }
    let session = app.state::<LocalMode>().session(&handle)?;
    blocking(move || {
        let cancel = Cancel::new();
        {
            let mut calls = session.calls.lock().unwrap_or_else(PoisonError::into_inner);
            if calls.contains_key(&call.id) {
                return Err(LocalError::Invalid);
            }
            calls.insert(call.id.clone(), cancel.clone());
        }
        let forward = |event: CallEvent| {
            let _ = on_event.send(serde_json::to_value(event).unwrap_or(Value::Null));
        };
        let context = CallContext {
            cancel: Some(cancel),
            on_event: Some(&forward),
            grant: false,
        };
        let result = session
            .host
            .call(&call.id, &call.tool, call.input.as_ref(), call.timeout_ms, &context);
        session
            .calls
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&call.id);
        Ok(match result {
            Ok(output) => json!({ "ok": true, "output": output }),
            Err(error) => json!({ "ok": false, "error": error }),
        })
    })
    .await
}

#[tauri::command]
pub async fn local_cancel(state: State<'_, LocalMode>, handle: String, call_id: String) -> Result<(), LocalError> {
    require_enabled()?;
    let session = state.session(&handle)?;
    if let Some(cancel) = session
        .calls
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(&call_id)
    {
        cancel.abort(Abort::Cancelled);
    }
    Ok(())
}

#[tauri::command]
pub async fn local_permission_reply(
    state: State<'_, LocalMode>,
    handle: String,
    request_id: String,
    decision: PermissionDecision,
) -> Result<(), LocalError> {
    require_enabled()?;
    let session = state.session(&handle)?;
    if let Some(sender) = session
        .permissions
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(&request_id)
    {
        let _ = sender.send(decision);
    }
    Ok(())
}

#[tauri::command]
pub async fn local_set_mode(
    state: State<'_, LocalMode>,
    handle: String,
    mode: PermissionMode,
) -> Result<(), LocalError> {
    require_enabled()?;
    let session = state.session(&handle)?;
    session.host.gate().set_mode(mode).map_err(|_| LocalError::Invalid)
}

#[tauri::command]
pub async fn local_audit(state: State<'_, LocalMode>, handle: String) -> Result<Vec<AuditEntry>, LocalError> {
    require_enabled()?;
    Ok(state.session(&handle)?.host.audit())
}

#[tauri::command]
pub async fn local_close(state: State<'_, LocalMode>, handle: String) -> Result<(), LocalError> {
    require_enabled()?;
    let session = state
        .sessions
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(&handle);
    if let Some(session) = session {
        close_session(&session);
        log::info!("local.session.close");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_codes_are_content_free() {
        assert_eq!(serde_json::to_string(&LocalError::TooBroad).unwrap(), "\"too-broad\"");
        assert_eq!(LocalError::NotEnabled.to_string(), "not-enabled");
    }

    #[test]
    fn settings_never_allow_bypass() {
        let mut settings = LocalSettings::default();
        assert!(settings.validate().is_ok());
        settings.mode = PermissionMode::Bypass;
        assert_eq!(settings.validate(), Err(LocalError::Invalid));
        settings.mode = PermissionMode::AcceptEdits;
        settings.test_command = Some("  ".into());
        assert_eq!(settings.validate(), Err(LocalError::Invalid));
        let parsed: LocalSettings =
            serde_json::from_str(r#"{"mode":"plan","testCommand":"pnpm test","runGitHooks":true}"#).unwrap();
        assert_eq!(parsed.mode, PermissionMode::Plan);
    }

    #[test]
    fn audit_files_never_take_a_path_from_an_id() {
        assert_eq!(audit_file_name("proj_1-a"), "proj_1-a.jsonl");
        let odd = audit_file_name("../../etc/passwd");
        assert!(odd.starts_with("project-") && !odd.contains('/'));
        assert!(check_id("").is_err());
        assert!(check_id("a\nb").is_err());
        assert!(check_id(&"x".repeat(201)).is_err());
    }

    #[test]
    fn the_switch_reads_from_brand_gen_json() {
        let generated: BrandGen = serde_json::from_str(BRAND_GEN_JSON).unwrap();
        assert_eq!(enabled(), cfg!(feature = "e2e") || generated.local_mode);
    }
}
