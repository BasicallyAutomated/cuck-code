//! The local engine (docs/architecture/local-mode.md, "Process model"): the TypeScript engine as a Node sidecar on
//! the app folder's SQLite file (there is one mode since L.13, so no `MODE` switch). The app owns its lifecycle:
//!
//!  - starts it at launch (a background supervisor; the first paint never waits for it),
//!  - restarts it after a crash with a backoff (the token stays; the port may change),
//!  - stops it when the app exits.
//!
//! The webview asks `local_engine()` for `{ port, token }` and then talks to `http://127.0.0.1:<port>` with
//! `Authorization: Bearer <token>`, exactly as it talks to a remote server. The token is minted from the OS random
//! source on each launch, lives in this process's memory (never in a URL; the engine holding the app folder keeps it in the
//! folder's 0600 attach file for later launchers, server/core/app-folder) and reaches the engine through its
//! environment. The engine binds loopback only and refuses to listen without it (server `assertLocalListen`).
//!
//! One engine per app folder (L.10): when the CLI or `cuck serve` already runs the folder's engine, the launched
//! process says so (`engine-attach port=<n> token=<t>`) instead of booting a second one, and the app talks to that
//! engine with ITS token. That launcher lives as long as the holder's engine; when it goes, the supervisor starts
//! the next run, which holds the folder itself.
//!
//! A server instead of this computer (src/remote.rs): the same supervisor runs the relay
//! (server/core/remote/main.ts) in place of the engine, with the same token, loopback and lifeline, so the webview's
//! `local_engine` answers the relay's port and nothing else changes for it. `restart` moves between the two.
//! Logs here are content-free: no paths, tokens or engine output.

use std::fmt::Write as _;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

/// The line the engine prints on stdout once it listens: `engine-ready port=<n>` (server/main.ts).
pub const READY_PREFIX: &str = "engine-ready port=";
/// Environment overrides for the node binary and the server entry. Honoured by debug and E2E builds only: a
/// release build runs only what it ships.
pub const ENV_NODE: &str = "CUCK_NODE";
pub const ENV_ENTRY: &str = "CUCK_ENGINE_ENTRY";
/// Tells the engine's entry that its stdin is the app's lifeline (see `engine_env`).
pub const ENV_PARENT_PIPE: &str = "ENGINE_PARENT_PIPE";

const READY_TIMEOUT: Duration = Duration::from_secs(30);
const BACKOFF_START: Duration = Duration::from_millis(500);
const BACKOFF_MAX: Duration = Duration::from_secs(30);
/// A run that lasted this long was healthy: the next crash starts the backoff over.
const HEALTHY_AFTER: Duration = Duration::from_secs(60);
const POLL: Duration = Duration::from_millis(100);
/// How long a stopped child gets to exit on its own once its lifeline closed, before it is killed.
const STOP_GRACE: Duration = Duration::from_secs(3);
/// How long a restart waits for the old child to be gone.
const RESTART_WAIT: Duration = Duration::from_secs(10);

/// What the webview learns: where the engine listens, the bearer token for it, and the window's press key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EngineEndpoint {
    pub port: u16,
    pub token: String,
    /// The window's press key (hub API 2.3, server/core/auth/person-press.ts): the engine says it once on this pipe,
    /// before `engine-ready`, and the window sends it with every request so a press on a hub card is the person's.
    /// Never stored or logged. None for an engine another launcher holds (only its own app hears its key).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub press: Option<String>,
}

/// Why `local_engine` failed, as a code (never a message or a path).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EngineError {
    /// This build has no local mode (brand switch off).
    NotEnabled,
    /// The node binary or the server entry is not there (a broken install).
    Missing,
    /// The engine did not report ready in time or keeps crashing.
    Unavailable,
}

impl EngineError {
    const fn code(self) -> &'static str {
        match self {
            Self::NotEnabled => "not-enabled",
            Self::Missing => "engine-missing",
            Self::Unavailable => "engine-unavailable",
        }
    }
}

impl Serialize for EngineError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

/// How to start the engine: a program, its arguments, the working folder and the data folder it keeps its
/// database and projects in.
#[derive(Debug, Clone)]
pub struct LaunchSpec {
    pub program: PathBuf,
    pub args: Vec<PathBuf>,
    pub cwd: PathBuf,
    pub data_dir: PathBuf,
    /// The product name (tauri.conf.json `productName`, which `pnpm brand:sync` writes from the brand): the engine's
    /// `APP_NAME`, from which its app secret's keychain service derives (server/core/secrets/app-secret.ts).
    pub app_name: String,
    /// A server the person chose instead of this computer (src/remote.rs): the relay runs in place of the
    /// engine. None: the local engine.
    pub remote: Option<RemoteTarget>,
}

/// The relay's launch (src/remote.rs, server/core/remote/main.ts): its entry, the server, its pin, its session file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTarget {
    /// The relay's entry (and any arguments before its role), run with the engine's own program.
    pub args: Vec<PathBuf>,
    pub url: String,
    pub fingerprint: String,
    pub session_file: PathBuf,
}

/// The line a launcher prints instead when another engine already holds the app folder (L.10, server/main.ts):
/// `engine-attach port=<n> token=<64 hex>`. The app then talks to THAT engine, with its token; the launcher lives as
/// long as that engine does, so the supervisor below starts (or attaches to) the next one when it goes.
pub const ATTACH_PREFIX: &str = "engine-attach ";

/// The endpoint from an attach line, if the line is one (a loopback port and a 32-byte hex token, nothing else).
pub fn parse_attach(line: &str) -> Option<EngineEndpoint> {
    let rest = line.trim().strip_prefix(ATTACH_PREFIX)?;
    let mut port = None;
    let mut token = None;
    for field in rest.split_whitespace() {
        if let Some(value) = field.strip_prefix("port=") {
            port = value.parse::<u16>().ok().filter(|port| *port != 0);
        } else {
            // Any other field is not an attach line.
            let value = field.strip_prefix("token=")?;
            token = Some(value).filter(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()));
        }
    }
    Some(EngineEndpoint {
        port: port?,
        token: token?.to_ascii_lowercase(),
        press: None,
    })
}

/// The line the engine says once, before `engine-ready`, on the app's own pipe: `engine-press key=<64 hex>`.
pub const PRESS_PREFIX: &str = "engine-press key=";

/// The press key from a press line, if the line is one (32 bytes as hex, nothing else).
pub fn parse_press(line: &str) -> Option<String> {
    let key = line.trim().strip_prefix(PRESS_PREFIX)?;
    (key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit())).then(|| key.to_ascii_lowercase())
}

/// The port from a ready line, if the line is one.
pub fn parse_ready(line: &str) -> Option<u16> {
    line.trim()
        .strip_prefix(READY_PREFIX)?
        .trim()
        .parse()
        .ok()
        .filter(|port| *port != 0)
}

/// 32 random bytes, hex: the launch token. (The engine's signing keys derive from the app secret it keeps in the
/// vault under the data folder, made at the first launch: server/core/secrets/app-secret.ts. Only the token is per
/// launch, so a share link, a webhook or a sealed value from the last launch still opens.)
fn random_hex() -> Option<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes.iter().fold(String::with_capacity(64), |mut hex, byte| {
        let _ = write!(hex, "{byte:02x}");
        hex
    }))
}

/// The app's own webview origin, the one page that calls the engine across origins (its API worker, with the launch
/// token): `tauri://localhost` on Linux and macOS, `http://tauri.localhost` on Windows (`WebView2` serves the app over
/// http, `app.windows[].useHttpsScheme` false). No other page can carry either origin.
pub const WEBVIEW_ORIGIN: &str = if cfg!(windows) {
    "http://tauri.localhost"
} else {
    "tauri://localhost"
};

/// The bundle's folder holding the web build the LAN page serves, beside `engine/` (scripts/native/engine-bundle.ts).
pub const WEB_ROOT_DIR: &str = "web";

/// Where the LAN page's web build is (L.17): `<resources>/web/` beside the engine's own folder
/// (`<resources>/engine/boot.ts`), when it holds an `index.html`. None: the page answers "not bundled".
pub fn web_root(spec: &LaunchSpec) -> Option<PathBuf> {
    let root = spec.args.first()?.parent()?.parent()?.join(WEB_ROOT_DIR);
    root.join("index.html").is_file().then_some(root)
}

/// The folder in the app's data folder where the person may put a certificate of their own for the LAN page (L.17):
/// `cert.pem` and `key.pem`, e.g. from their own authority, so phones that trust it open the page with no warning.
pub const LAN_TLS_DIR: &str = "lan-tls";

/// The person's own LAN page certificate and key (L.17), when BOTH files are there: `<data>/lan-tls/cert.pem` and
/// `key.pem`. None (one, or neither): the page serves HTTPS with the app's own pinned certificate. The engine checks
/// that the two belong together (server/core/lan/tls.ts `ownCertificate`); the files are never read here.
pub fn lan_tls_files(spec: &LaunchSpec) -> Option<(PathBuf, PathBuf)> {
    let dir = spec.data_dir.join(LAN_TLS_DIR);
    let (cert, key) = (dir.join("cert.pem"), dir.join("key.pem"));
    (cert.is_file() && key.is_file()).then_some((cert, key))
}

/// The environment the engine runs under (docs/architecture/local-mode.md).
pub fn engine_env(spec: &LaunchSpec, token: &str) -> Vec<(&'static str, String)> {
    let database = spec.data_dir.join("cuck.db");
    let mut env = vec![
        ("HOST", "127.0.0.1".to_owned()),
        ("PORT", "0".to_owned()),
        ("LOCAL_TOKEN", token.to_owned()),
        ("DATABASE_URL", format!("sqlite:{}", database.display())),
        ("PROJECTS_ROOT", spec.data_dir.join("projects").display().to_string()),
        // Uploads and attachments: in the data folder, never the engine's working directory (the default is relative,
        // and the app's install folder is not writable). The same as server/core/app-folder/boot.ts `localEngineEnv`.
        ("STORAGE_LOCAL_DIR", spec.data_dir.join("storage").display().to_string()),
        ("NODE_ENV", "production".to_owned()),
        ("MIGRATE_ON_START", "true".to_owned()),
        // The brand's name: the app secret's keychain service derives from it (`Acme Code` → `acme-code`), the same
        // one the CLI's engine uses (server/core/app-folder/boot.ts `withBrandFolders`). Unset, it was `app`.
        ("APP_NAME", spec.app_name.clone()),
        // The webview is another origin than the engine: CORS for exactly the app's own (server/core/http/cors.ts).
        ("CORS_ORIGINS", WEBVIEW_ORIGIN.to_owned()),
        // The engine's stdin is a pipe the app holds open: when the app dies in any way (even SIGKILL or a crash,
        // which skip `stop`), the pipe closes and the shipped entry shuts the engine down (packaging/engine/boot.ts).
        (ENV_PARENT_PIPE, "1".to_owned()),
    ];
    // The page the LAN gateway serves to a phone (server/core/lan/gateway.ts), when the bundle carries it.
    if let Some(root) = web_root(spec) {
        env.push(("LAN_WEB_ROOT", root.display().to_string()));
    }
    // The person's own certificate for the LAN page (L.17), when they put one in the app folder.
    if let Some((cert, key)) = lan_tls_files(spec) {
        env.push(("LAN_TLS_CERT", cert.display().to_string()));
        env.push(("LAN_TLS_KEY", key.display().to_string()));
    }
    env
}

/// The environment the relay runs under, in place of the engine's: the loopback, the launch token, the webview's
/// origin and the lifeline, as the engine has them, plus the server (src/remote.rs). No database, no folders.
pub fn relay_env(remote: &RemoteTarget, token: &str) -> Vec<(&'static str, String)> {
    let mut env = vec![
        ("HOST", "127.0.0.1".to_owned()),
        ("PORT", "0".to_owned()),
        ("LOCAL_TOKEN", token.to_owned()),
        ("CORS_ORIGINS", WEBVIEW_ORIGIN.to_owned()),
        (ENV_PARENT_PIPE, "1".to_owned()),
    ];
    env.extend(crate::remote::one_shot_env(
        &remote.url,
        &remote.fingerprint,
        &remote.session_file,
    ));
    env
}

#[derive(Default)]
struct State {
    endpoint: Option<EngineEndpoint>,
    gave_up: bool,
    /// What the relay last said (`relay-state …`); None for the local engine.
    remote: Option<crate::remote::RemoteState>,
    /// The supervisor has ended (its child is gone): a restart may start the next one.
    finished: bool,
}

struct Shared {
    state: Mutex<State>,
    changed: Condvar,
    stop: AtomicBool,
}

/// The managed engine: `start` once, `endpoint` whenever the webview asks, `stop` at exit.
#[derive(Default)]
pub struct Engine {
    shared: Mutex<Option<Arc<Shared>>>,
}

impl Engine {
    /// Starts the supervisor (idempotent). Returns at once; the engine reports ready later.
    pub fn start(&self, spec: LaunchSpec) -> Result<(), EngineError> {
        let mut slot = self.shared.lock().unwrap_or_else(PoisonError::into_inner);
        if slot.is_some() {
            return Ok(());
        }
        // The program and every path argument (the server entry) must be there; flags are not paths.
        let args = spec.remote.as_ref().map_or(&spec.args, |remote| &remote.args);
        if !spec.program.exists() || args.iter().any(|arg| arg.is_absolute() && !arg.exists()) {
            return Err(EngineError::Missing);
        }
        std::fs::create_dir_all(spec.data_dir.join("projects")).map_err(|_| EngineError::Unavailable)?;
        let token = random_hex().ok_or(EngineError::Unavailable)?;
        let shared = Arc::new(Shared {
            state: Mutex::new(State {
                remote: spec.remote.as_ref().map(|_| crate::remote::RemoteState::Connecting),
                ..State::default()
            }),
            changed: Condvar::new(),
            stop: AtomicBool::new(false),
        });
        let worker = Arc::clone(&shared);
        let launch_token = token.clone();
        thread::Builder::new()
            .name("engine-supervisor".to_owned())
            .spawn(move || supervise(&worker, &spec, &launch_token))
            .map_err(|_| EngineError::Unavailable)?;
        *slot = Some(shared);
        Ok(())
    }

    /// The engine's endpoint, waiting up to `timeout` for it to be ready.
    pub fn endpoint(&self, timeout: Duration) -> Result<EngineEndpoint, EngineError> {
        let shared = self
            .shared
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .map(Arc::clone)
            .ok_or(EngineError::Unavailable)?;
        let deadline = Instant::now() + timeout;
        let mut state = shared.state.lock().unwrap_or_else(PoisonError::into_inner);
        loop {
            if let Some(endpoint) = &state.endpoint {
                return Ok(endpoint.clone());
            }
            if state.gave_up {
                return Err(EngineError::Unavailable);
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(EngineError::Unavailable);
            }
            state = shared
                .changed
                .wait_timeout(state, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    /// Stops the engine and the supervisor (the app is quitting). Idempotent.
    pub fn stop(&self) {
        let _ = self.stop_taken();
    }

    fn stop_taken(&self) -> Option<Arc<Shared>> {
        let taken = self.shared.lock().unwrap_or_else(PoisonError::into_inner).take();
        if let Some(shared) = &taken {
            shared.stop.store(true, Ordering::SeqCst);
            shared.changed.notify_all();
        }
        taken
    }

    /// Stops what runs (the engine, or the relay), waits until it is gone, and starts `spec`: the window moving between
    /// this computer and a server (src/remote.rs). The webview's next `local_engine` answers the new endpoint.
    pub fn restart(&self, spec: LaunchSpec) -> Result<(), EngineError> {
        if let Some(old) = self.stop_taken() {
            let deadline = Instant::now() + RESTART_WAIT;
            let mut state = old.state.lock().unwrap_or_else(PoisonError::into_inner);
            while !state.finished {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    break;
                }
                state = old
                    .changed
                    .wait_timeout(state, left)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
            }
        }
        self.start(spec)
    }

    /// What the relay last said, when a server is chosen; None for the local engine (or nothing running).
    pub fn remote_state(&self) -> Option<crate::remote::RemoteState> {
        let shared = self
            .shared
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .map(Arc::clone)?;
        let state = shared.state.lock().unwrap_or_else(PoisonError::into_inner);
        state.remote
    }
}

fn set_remote_state(shared: &Shared, remote: crate::remote::RemoteState) {
    let mut state = shared.state.lock().unwrap_or_else(PoisonError::into_inner);
    if state.remote.is_some() {
        state.remote = Some(remote);
    }
}

fn set_finished(shared: &Shared) {
    let mut state = shared.state.lock().unwrap_or_else(PoisonError::into_inner);
    state.finished = true;
    drop(state);
    shared.changed.notify_all();
}

fn set_endpoint(shared: &Shared, endpoint: Option<EngineEndpoint>, gave_up: bool) {
    let mut state = shared.state.lock().unwrap_or_else(PoisonError::into_inner);
    state.endpoint = endpoint;
    state.gave_up = gave_up;
    drop(state);
    shared.changed.notify_all();
}

fn supervise(shared: &Arc<Shared>, spec: &LaunchSpec, token: &str) {
    supervise_runs(shared, spec, token);
    set_finished(shared);
}

fn supervise_runs(shared: &Arc<Shared>, spec: &LaunchSpec, token: &str) {
    let mut backoff = BACKOFF_START;
    let mut failures = 0u32;
    while !shared.stop.load(Ordering::SeqCst) {
        let started = Instant::now();
        match run_once(shared, spec, token) {
            Ok(()) => log::info!("engine.exited"),
            Err(()) => log::warn!("engine.start_failed"),
        }
        set_endpoint(shared, None, false);
        if shared.stop.load(Ordering::SeqCst) {
            break;
        }
        if started.elapsed() >= HEALTHY_AFTER {
            backoff = BACKOFF_START;
            failures = 0;
        } else {
            failures += 1;
            if failures >= 8 {
                log::error!("engine.gave_up");
                set_endpoint(shared, None, true);
                return;
            }
        }
        let until = Instant::now() + backoff;
        while Instant::now() < until && !shared.stop.load(Ordering::SeqCst) {
            thread::sleep(POLL);
        }
        backoff = (backoff * 2).min(BACKOFF_MAX);
        log::info!("engine.restarting");
    }
}

/// One run of the engine: spawn, wait for ready, publish, wait for exit (or stop).
fn run_once(shared: &Arc<Shared>, spec: &LaunchSpec, token: &str) -> Result<(), ()> {
    let mut command = Command::new(&spec.program);
    let args = spec.remote.as_ref().map_or(&spec.args, |remote| &remote.args);
    command
        .args(args)
        .current_dir(&spec.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // Never a SERVER_SECRET from the app's own environment: the engine reads its app secret from the vault.
    command.env_remove("SERVER_SECRET");
    let env = spec
        .remote
        .as_ref()
        .map_or_else(|| engine_env(spec, token), |remote| relay_env(remote, token));
    for (key, value) in env {
        command.env(key, value);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .spawn()
        .map_err(|error| log::warn!("engine.spawn_failed kind={:?}", error.kind()))?;
    // Held until this run ends: dropping it (or the app dying) closes the engine's lifeline.
    let lifeline = child.stdin.take();
    let stdout = child.stdout.take().ok_or(())?;
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<EngineEndpoint>();
    let own_token = token.to_owned();
    let reader_shared = Arc::clone(shared);
    thread::spawn(move || {
        let mut press: Option<String> = None;
        // Reads until the pipe closes: the engine's logs are drained and dropped, never stored or printed; its desktop
        // notes are shown.
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            // A desktop note (L.21, src/notifications.rs): shown, never logged.
            if let Some(note) = crate::notifications::parse_line(&line) {
                crate::notifications::show(&note);
                continue;
            }
            // The relay's view of the server (src/remote.rs): kept for `remote_status`, never logged with detail.
            if let Some(remote) = crate::remote::parse_state_line(&line) {
                set_remote_state(&reader_shared, remote);
                continue;
            }
            // The window's press key, said once before `engine-ready`: kept for the endpoint, never logged.
            if let Some(key) = parse_press(&line) {
                press = Some(key);
                continue;
            }
            let endpoint = parse_ready(&line)
                .map(|port| EngineEndpoint {
                    port,
                    token: own_token.clone(),
                    press: press.clone(),
                })
                // Another launcher holds the app folder: its engine, with its token (L.10).
                .or_else(|| parse_attach(&line));
            if let Some(endpoint) = endpoint {
                let _ = ready_tx.send(endpoint);
            }
        }
    });
    let started = Instant::now();
    let mut published = false;
    let result = loop {
        if shared.stop.load(Ordering::SeqCst) {
            break Ok(());
        }
        if !published {
            if let Ok(endpoint) = ready_rx.try_recv() {
                set_endpoint(shared, Some(endpoint), false);
                log::info!("engine.ready");
                published = true;
            } else if started.elapsed() > READY_TIMEOUT {
                break Err(());
            }
        }
        match child.try_wait() {
            Ok(Some(_)) => break if published { Ok(()) } else { Err(()) },
            Ok(None) => thread::sleep(POLL),
            Err(_) => break Err(()),
        }
    };
    // Closing the lifeline asks the child to stop cleanly (the engine checkpoints SQLite); it gets a moment.
    drop(lifeline);
    terminate(&mut child, STOP_GRACE);
    result
}

fn terminate(child: &mut Child, grace: Duration) {
    let deadline = Instant::now() + grace;
    while Instant::now() < deadline {
        if !matches!(child.try_wait(), Ok(None)) {
            break;
        }
        thread::sleep(POLL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// The engine's entry inside the bundle's resources: `engine/boot.ts` (scripts/native/engine-bundle.ts stages it).
pub const SHIPPED_ENTRY: [&str; 2] = ["engine", "boot.ts"];

/// The shipped Node runtime: `<executable stem>-node[.exe]` next to the app's own executable, where Tauri puts the
/// `externalBin` that scripts/native/engine-bundle.ts stages. Named after the app, so a package never installs a
/// bare `node` (on Linux both land in /usr/bin).
pub fn shipped_node(exe: &std::path::Path) -> Option<PathBuf> {
    let stem = exe.file_stem()?.to_str()?;
    let suffix = if cfg!(windows) { ".exe" } else { "" };
    Some(exe.parent()?.join(format!("{stem}-node{suffix}")))
}

/// A Windows verbatim path (`\\?\C:\…`, `\\?\UNC\server\share\…`) as an ordinary one. Tauri's resource folder
/// can come back verbatim, and Node cannot start a script given that way (it fails in `realpathSync` on `C:`).
/// Anything else is returned unchanged.
pub fn plain_path(path: PathBuf) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path;
    };
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path
    }
}

/// Where the shipped engine lives: node next to the executable (Tauri `externalBin`), the server tree in the
/// bundle's resources. Debug and E2E builds also honour `CUCK_NODE` and `CUCK_ENGINE_ENTRY`.
pub fn resolve_spec<R: Runtime>(app: &AppHandle<R>) -> Result<LaunchSpec, EngineError> {
    let data_dir = app.path().app_data_dir().map_err(|_| EngineError::Unavailable)?;
    let overridable = cfg!(debug_assertions) || cfg!(feature = "e2e");
    let env_path = |name: &str| overridable.then(|| std::env::var_os(name).map(PathBuf::from)).flatten();
    let node = env_path(ENV_NODE).or_else(|| shipped_node(&std::env::current_exe().ok()?));
    let entry = env_path(ENV_ENTRY).or_else(|| {
        Some(
            app.path()
                .resource_dir()
                .ok()?
                .join(SHIPPED_ENTRY[0])
                .join(SHIPPED_ENTRY[1]),
        )
    });
    let (Some(program), Some(entry)) = (node, entry) else {
        return Err(EngineError::Missing);
    };
    let (program, entry) = (plain_path(program), plain_path(entry));
    let cwd = entry.parent().map_or_else(|| data_dir.clone(), PathBuf::from);
    let args = vec![entry];
    // A server the person chose (src/remote.rs): the relay instead of the engine.
    let remote = app
        .path()
        .app_config_dir()
        .ok()
        .and_then(|config| crate::remote::load_choice(&config))
        .and_then(|choice| crate::remote::target_for(&args, &data_dir, choice));
    Ok(LaunchSpec {
        program,
        args,
        cwd,
        data_dir,
        app_name: app.package_info().name.clone(),
        remote,
    })
}

/// Starts the engine when the app is ready, off the UI thread, if this build has local mode. A failure is logged
/// as a code; `local_engine` then answers the same code to the webview.
pub fn start_at_launch<R: Runtime>(app: &AppHandle<R>) {
    if !crate::local_mode::enabled() {
        return;
    }
    let app = app.clone();
    let _ = thread::Builder::new().name("engine-launch".to_owned()).spawn(move || {
        let started = resolve_spec(&app).and_then(|spec| app.state::<Engine>().start(spec));
        if let Err(error) = started {
            log::warn!("engine.launch_failed code={}", error.code());
        }
    });
}

/// `{ port, token }` of the running engine, starting it on first use. The webview calls this after the first paint.
#[tauri::command]
pub async fn local_engine<R: Runtime>(app: AppHandle<R>) -> Result<EngineEndpoint, EngineError> {
    if !crate::local_mode::enabled() {
        return Err(EngineError::NotEnabled);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let engine = app.state::<Engine>();
        engine.start(resolve_spec(&app)?)?;
        engine.endpoint(READY_TIMEOUT)
    })
    .await
    .map_err(|_| EngineError::Unavailable)?
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
