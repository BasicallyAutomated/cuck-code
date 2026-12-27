//! "A server" (docs/recipes/connect-the-desktop-app-to-a-server.md): the desktop app's window on another
//! computer's engine instead of this one's. The window keeps its own page (`tauri://localhost`, with its IPC,
//! capabilities, CSP and navigation guard unchanged); what changes is the sidecar the engine supervisor runs. With a
//! server chosen it runs the RELAY (server/core/remote/main.ts) in place of the local engine: on the loopback, with a
//! launch token, it says `engine-ready port=<n>` the way the engine does, so `local_engine` and the web app's API
//! worker need nothing new, and it relays to the server over HTTPS pinned to the certificate the person checked.
//!
//!  - The choice (the server's address and its certificate's SHA-256) is a small file in the app's config folder,
//!    written only here. The webview never stores it.
//!  - The password is never stored. `remote_connect` hands it to a short-lived Node process on its stdin, which signs
//!    in and writes the server's own session cookie to an owner-only file in the app's data folder
//!    (server/core/remote/session-file.ts); the relay sends that cookie. When the server forgets the session (it
//!    restarted), the relay says `signed-out` and the person signs in again.
//!  - A certificate other than the pinned one is refused, by the probe-less sign-in and by the relay alike. There is
//!    no "accept any certificate": a new one means connecting again and checking its fingerprint.
//!
//! Logs are codes only: never the address, the fingerprint, the password or the session.

use std::io::{BufRead, BufReader, Write as _};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

use crate::engine::{self, Engine, EngineError, LaunchSpec, RemoteTarget};

/// The choice, in the app's config folder.
pub const CHOICE_FILE: &str = "server.json";
/// The server's session cookie, in the app's data folder (owner-only; written by the Node side).
pub const SESSION_FILE: &str = "server-session";

const PROBE_TIMEOUT: Duration = Duration::from_secs(20);
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(30);
const SIGN_OUT_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_URL: usize = 255;
const MAX_PASSWORD: usize = 200;

/// The server the person chose: its origin and the certificate they checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteChoice {
    pub url: String,
    pub fingerprint: String,
}

/// What the relay last saw (`relay-state <state>` on its stdout).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RemoteState {
    Connecting,
    Ready,
    SignedOut,
    PinMismatch,
    Unreachable,
}

/// Why a server command failed, as a code (never a message, an address or a path).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteError {
    NotEnabled,
    InvalidAddress,
    PlainHttp,
    InvalidFingerprint,
    Unreachable,
    NotTls,
    WrongPassword,
    Locked,
    PinMismatch,
    NotAServer,
    EngineMissing,
    Failed,
}

impl RemoteError {
    pub const fn code(self) -> &'static str {
        match self {
            Self::NotEnabled => "not-enabled",
            Self::InvalidAddress => "invalid-address",
            Self::PlainHttp => "plain-http",
            Self::InvalidFingerprint => "invalid-fingerprint",
            Self::Unreachable => "unreachable",
            Self::NotTls => "not-tls",
            Self::WrongPassword => "wrong-password",
            Self::Locked => "locked",
            Self::PinMismatch => "pin-mismatch",
            Self::NotAServer => "not-a-server",
            Self::EngineMissing => "engine-missing",
            Self::Failed => "failed",
        }
    }

    fn from_code(code: &str) -> Self {
        match code {
            "invalid-address" => Self::InvalidAddress,
            "plain-http" => Self::PlainHttp,
            "invalid-pin" => Self::InvalidFingerprint,
            "unreachable" => Self::Unreachable,
            "not-tls" => Self::NotTls,
            "wrong-password" => Self::WrongPassword,
            "locked" => Self::Locked,
            "pin-mismatch" => Self::PinMismatch,
            "not-a-server" => Self::NotAServer,
            _ => Self::Failed,
        }
    }
}

impl Serialize for RemoteError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

impl From<EngineError> for RemoteError {
    fn from(error: EngineError) -> Self {
        match error {
            EngineError::NotEnabled => Self::NotEnabled,
            EngineError::Missing => Self::EngineMissing,
            EngineError::Unavailable => Self::Failed,
        }
    }
}

/// `https://host[:port]` (lowercase, no path, query, fragment or credentials) from an address, or why not. The Node
/// side (server/core/remote/address.ts) parses what the person typed; this re-checks what reaches the config file.
pub fn check_url(text: &str) -> Result<String, RemoteError> {
    let text = text.trim();
    if text.is_empty() || text.len() > MAX_URL || text.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(RemoteError::InvalidAddress);
    }
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("http://") {
        return Err(RemoteError::PlainHttp);
    }
    let authority = if let Some(rest) = lower.strip_prefix("https://") {
        rest
    } else if lower.contains("://") {
        return Err(RemoteError::InvalidAddress);
    } else {
        lower.as_str()
    };
    let authority = authority.strip_suffix('/').unwrap_or(authority);
    // A name or an IPv4 address, and a port: no IPv6 literal (`[…]`), no credentials, no path.
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (authority, None),
    };
    let host_ok = !host.is_empty()
        && !host.starts_with(['.', '-'])
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'));
    let port_ok = port.is_none_or(|port| {
        !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) && port.parse::<u16>().is_ok_and(|port| port != 0)
    });
    if !host_ok || !port_ok {
        return Err(RemoteError::InvalidAddress);
    }
    // The default port is left out, as a URL's origin leaves it out.
    let authority = authority.strip_suffix(":443").unwrap_or(authority);
    Ok(format!("https://{authority}"))
}

/// A SHA-256 fingerprint as 64 lowercase hex (colons, spaces and a `sha256:` prefix dropped), as
/// packages/cli/src/worker/pin.ts `normalizePin` makes it.
pub fn check_fingerprint(text: &str) -> Result<String, RemoteError> {
    let trimmed = text.trim();
    let bare = trimmed
        .strip_prefix("sha256:")
        .or_else(|| trimmed.strip_prefix("SHA256:"))
        .unwrap_or(trimmed);
    let hex: String = bare
        .chars()
        .filter(|c| *c != ':' && !c.is_whitespace())
        .collect::<String>()
        .to_ascii_lowercase();
    if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(hex)
    } else {
        Err(RemoteError::InvalidFingerprint)
    }
}

/// The stored choice, if there is a valid one.
pub fn load_choice(config_dir: &Path) -> Option<RemoteChoice> {
    let text = std::fs::read_to_string(config_dir.join(CHOICE_FILE)).ok()?;
    let choice: RemoteChoice = serde_json::from_str(&text).ok()?;
    Some(RemoteChoice {
        url: check_url(&choice.url).ok()?,
        fingerprint: check_fingerprint(&choice.fingerprint).ok()?,
    })
}

/// Stores the choice (atomically: a half-written file is never read).
pub fn save_choice(config_dir: &Path, choice: &RemoteChoice) -> std::io::Result<()> {
    std::fs::create_dir_all(config_dir)?;
    let text = serde_json::to_string_pretty(choice).map_err(std::io::Error::other)?;
    let file = config_dir.join(CHOICE_FILE);
    let temporary = file.with_extension("json.tmp");
    std::fs::write(&temporary, text)?;
    std::fs::rename(&temporary, &file)
}

/// Forgets the choice and the session: the next launch (and the restart now) is "This computer".
pub fn clear_choice(config_dir: &Path, data_dir: &Path) {
    let _ = std::fs::remove_file(config_dir.join(CHOICE_FILE));
    let _ = std::fs::remove_file(data_dir.join(SESSION_FILE));
}

/// The relay's state from one of its stdout lines, if the line is one.
pub fn parse_state_line(line: &str) -> Option<RemoteState> {
    match line.trim().strip_prefix("relay-state ")? {
        "connecting" => Some(RemoteState::Connecting),
        "ready" => Some(RemoteState::Ready),
        "signed-out" => Some(RemoteState::SignedOut),
        "pin-mismatch" => Some(RemoteState::PinMismatch),
        "unreachable" => Some(RemoteState::Unreachable),
        _ => None,
    }
}

/// A one-shot's answer line (`remote-<role> …`): `Ok(value)` for `fingerprint=<hex>`, `ok` or `done`, the error's
/// code otherwise. None: not that role's line.
pub fn parse_answer(role: &str, line: &str) -> Option<Result<String, RemoteError>> {
    let rest = line
        .trim()
        .strip_prefix("remote-")?
        .strip_prefix(role)?
        .strip_prefix(' ')?;
    if let Some(code) = rest.strip_prefix("error=") {
        return Some(Err(RemoteError::from_code(code)));
    }
    if let Some(fingerprint) = rest.strip_prefix("fingerprint=") {
        return Some(check_fingerprint(fingerprint).map_err(|_| RemoteError::Failed));
    }
    matches!(rest, "ok" | "done").then(|| Ok(rest.to_owned()))
}

/// The relay's entry beside the engine's: `<tree>/server/core/remote/main.ts` for the shipped `boot.ts`, and
/// `<server>/core/remote/main.ts` for a debug build's `server/main.ts` (`CUCK_ENGINE_ENTRY`).
pub fn relay_entry(engine_entry: &Path) -> Option<PathBuf> {
    let parent = engine_entry.parent()?;
    let tree = if engine_entry.file_name()? == "boot.ts" {
        parent.join("server")
    } else {
        parent.to_path_buf()
    };
    Some(tree.join("core").join("remote").join("main.ts"))
}

/// The relay target for a chosen server: its entry and where its session file lives.
pub fn target_for(spec_args: &[PathBuf], data_dir: &Path, choice: RemoteChoice) -> Option<RemoteTarget> {
    let entry = relay_entry(spec_args.first()?)?;
    Some(RemoteTarget {
        args: vec![entry],
        url: choice.url,
        fingerprint: choice.fingerprint,
        session_file: data_dir.join(SESSION_FILE),
    })
}

/// The environment of a one-shot (and, with the token and origins added, of the relay).
pub fn one_shot_env(url: &str, fingerprint: &str, session_file: &Path) -> Vec<(&'static str, String)> {
    vec![
        ("REMOTE_URL", url.to_owned()),
        ("REMOTE_PIN", fingerprint.to_owned()),
        ("REMOTE_SESSION_FILE", session_file.display().to_string()),
        ("NODE_ENV", "production".to_owned()),
    ]
}

/// Runs the relay's entry once in `role`, with `stdin` written and closed, and answers its answer line.
pub fn run_one_shot(
    program: &Path,
    args: &[PathBuf],
    cwd: &Path,
    role: &str,
    env: &[(&'static str, String)],
    stdin: &str,
    timeout: Duration,
) -> Result<String, RemoteError> {
    let mut command = Command::new(program);
    command
        .args(args)
        .arg(role)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    command.env_remove("SERVER_SECRET");
    for (key, value) in env {
        command.env(key, value);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().map_err(|error| {
        log::warn!("remote.spawn_failed kind={:?}", error.kind());
        RemoteError::EngineMissing
    })?;
    if let Some(mut input) = child.stdin.take() {
        // A failed write is the child's early exit: its answer line says why.
        let _ = input.write_all(stdin.as_bytes());
    }
    let stdout = child.stdout.take().ok_or(RemoteError::Failed)?;
    let (tx, rx) = mpsc::channel::<Result<String, RemoteError>>();
    let wanted = role.to_owned();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(answer) = parse_answer(&wanted, &line) {
                let _ = tx.send(answer);
                return;
            }
        }
    });
    let answer = rx.recv_timeout(timeout).unwrap_or(Err(RemoteError::Unreachable));
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_))) {
            break;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let _ = child.kill();
    let _ = child.wait();
    answer
}

/// What the webview learns: which one the window is on, and how it is going.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "mode", rename_all = "kebab-case")]
pub enum RemoteStatus {
    Local,
    Server {
        url: String,
        fingerprint: String,
        state: RemoteState,
    },
}

/// A probe's answer: the address as it will be stored, and the certificate the person checks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RemoteProbe {
    pub url: String,
    pub fingerprint: String,
}

struct Dirs {
    config: PathBuf,
    data: PathBuf,
}

fn dirs<R: Runtime>(app: &AppHandle<R>) -> Result<Dirs, RemoteError> {
    let path = app.path();
    Ok(Dirs {
        config: path.app_config_dir().map_err(|_| RemoteError::Failed)?,
        data: path.app_data_dir().map_err(|_| RemoteError::Failed)?,
    })
}

fn require_enabled() -> Result<(), RemoteError> {
    if crate::local_mode::enabled() {
        Ok(())
    } else {
        Err(RemoteError::NotEnabled)
    }
}

/// The engine spec as the next launch would resolve it, restarted in place now.
fn restart<R: Runtime>(app: &AppHandle<R>) -> Result<(), RemoteError> {
    let spec = engine::resolve_spec(app)?;
    app.state::<Engine>().restart(spec)?;
    Ok(())
}

/// The program, the relay's entry and the folder a one-shot runs with (the same Node the engine runs on).
fn one_shot_spec<R: Runtime>(app: &AppHandle<R>) -> Result<(LaunchSpec, Vec<PathBuf>), RemoteError> {
    let spec = engine::resolve_spec(app)?;
    let entry = relay_entry(spec.args.first().ok_or(RemoteError::EngineMissing)?).ok_or(RemoteError::EngineMissing)?;
    if !entry.is_file() || !spec.program.exists() {
        return Err(RemoteError::EngineMissing);
    }
    Ok((spec, vec![entry]))
}

/// Which one the window is on: this computer, or a server (with what the relay last saw).
#[tauri::command]
pub async fn remote_status<R: Runtime>(app: AppHandle<R>) -> Result<RemoteStatus, RemoteError> {
    require_enabled()?;
    let dirs = dirs(&app)?;
    Ok(match load_choice(&dirs.config) {
        None => RemoteStatus::Local,
        Some(choice) => RemoteStatus::Server {
            url: choice.url,
            fingerprint: choice.fingerprint,
            state: app.state::<Engine>().remote_state().unwrap_or(RemoteState::Connecting),
        },
    })
}

/// The certificate a server presents, before anything is sent to it.
#[tauri::command]
pub async fn remote_probe<R: Runtime>(app: AppHandle<R>, url: String) -> Result<RemoteProbe, RemoteError> {
    require_enabled()?;
    let url = check_url(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (spec, args) = one_shot_spec(&app)?;
        let env = one_shot_env(&url, "", Path::new(""));
        let fingerprint = run_one_shot(&spec.program, &args, &spec.cwd, "probe", &env, "", PROBE_TIMEOUT)?;
        log::info!("remote.probed");
        Ok(RemoteProbe { url, fingerprint })
    })
    .await
    .map_err(|_| RemoteError::Failed)?
}

/// Signs in to the server (the password on a one-shot's stdin, never stored), then puts the window on it.
#[tauri::command]
pub async fn remote_connect<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    fingerprint: String,
    password: String,
) -> Result<(), RemoteError> {
    require_enabled()?;
    let url = check_url(&url)?;
    let fingerprint = check_fingerprint(&fingerprint)?;
    if password.is_empty() || password.len() > MAX_PASSWORD {
        return Err(RemoteError::WrongPassword);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dirs = dirs(&app)?;
        let (spec, args) = one_shot_spec(&app)?;
        std::fs::create_dir_all(&dirs.data).map_err(|_| RemoteError::Failed)?;
        let env = one_shot_env(&url, &fingerprint, &dirs.data.join(SESSION_FILE));
        let signed_in = run_one_shot(
            &spec.program,
            &args,
            &spec.cwd,
            "sign-in",
            &env,
            &password,
            SIGN_IN_TIMEOUT,
        );
        drop(password);
        if let Err(error) = signed_in {
            log::info!("remote.sign_in_failed code={}", error.code());
            return Err(error);
        }
        save_choice(&dirs.config, &RemoteChoice { url, fingerprint }).map_err(|error| {
            log::warn!("remote.choice.write_failed kind={:?}", error.kind());
            RemoteError::Failed
        })?;
        log::info!("remote.connected");
        restart(&app)
    })
    .await
    .map_err(|_| RemoteError::Failed)?
}

/// Back to this computer: the server's session ended (best effort), the choice forgotten, the local engine started.
#[tauri::command]
pub async fn remote_disconnect<R: Runtime>(app: AppHandle<R>) -> Result<(), RemoteError> {
    require_enabled()?;
    tauri::async_runtime::spawn_blocking(move || {
        let dirs = dirs(&app)?;
        if let Some(choice) = load_choice(&dirs.config)
            && let Ok((spec, args)) = one_shot_spec(&app)
        {
            let env = one_shot_env(&choice.url, &choice.fingerprint, &dirs.data.join(SESSION_FILE));
            // Never waits on an unreachable server for long, and never fails the disconnect.
            let _ = run_one_shot(&spec.program, &args, &spec.cwd, "sign-out", &env, "", SIGN_OUT_TIMEOUT);
        }
        clear_choice(&dirs.config, &dirs.data);
        log::info!("remote.disconnected");
        restart(&app)
    })
    .await
    .map_err(|_| RemoteError::Failed)?
}

#[cfg(test)]
#[path = "remote_tests.rs"]
mod tests;
