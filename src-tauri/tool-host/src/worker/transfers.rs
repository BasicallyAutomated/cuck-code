//! Sync, collect and lanes on the Rust worker (A3.5, A3.13; ledger L.20, cc232), the same git as the TypeScript
//! worker (`packages/cli/src/worker/sync.ts`, `lanes.ts`). Two roads for the bundle:
//!
//! * FRAMES (`./xfer.rs`, `road: "frames"`): a lease relayed through `AutoHUB` carries nothing but frames;
//! * the hub's HTTPS (the order's `path` + one-transfer `token`, the TypeScript worker's road): this crate has no
//!   HTTPS client, so it goes through the embedder's [`HubTransport`] (the `AutoHUB` agent's pinned TLS to the paired
//!   app's worker gateway, `WorkerSide::with_hub`). Without one an HTTPS order is refused by name.
//!
//! * clone: only into a session folder that holds no repository yet (init, fetch the branch from the bundle, check it
//!   out), and only at the commit the hub named.
//! * collect: `base..branch` as a bundle (nothing past `base` → nothing sent); the hub decides whether its branch
//!   moves.
//! * lanes: a folder of its own under `<data folder>/lanes/<folder>` (a NAME, never a path), recording which lane and
//!   branch it holds (`cuck.lane`, `cuck.laneBranch`); a push only from the folder holding THAT lane, its own branch.
//!
//! git runs as this process's user in the session's folder (the Rust worker places no sandbox), with a scrubbed
//! environment. Bundles wait in `<data folder>/sync/` and `<data folder>/collect/`, never followed through a symlink.

use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use super::sched::Scheduler;
use super::xfer::{Expect, Xfer};

/// How long a clone's bundle may take to arrive in frames.
pub const RECEIVE_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const BASE_ARGS: [&str; 7] = [
    "-c",
    "core.quotepath=off",
    "-c",
    "color.ui=false",
    "-c",
    "core.fsmonitor=false",
    "--no-pager",
];

/// Moves a bundle over the hub's HTTPS (the hub this worker paired with: its transfer endpoint, the order's one-transfer
/// bearer token). Retries, resume and certificate pinning are the transport's; a download's size and SHA-256 are
/// checked again by the caller, whatever the transport did. Used by sync, collect and lanes on the HTTPS road and by the
/// working trees (`super::trees`).
pub trait HubTransport: Send + Sync {
    /// `GET <path>` with `Authorization: Bearer <token>`: the bundle's `size` bytes, written to `out` from its start.
    ///
    /// # Errors
    /// Why the bytes could not be fetched (a status, the network, too many attempts).
    fn download(&self, path: &str, token: &str, size: u64, out: &mut File) -> Result<(), String>;

    /// `PUT <path>?offset=N` in parts with `Authorization: Bearer <token>`: the `size` bytes of `input`, from its start.
    ///
    /// # Errors
    /// Why the bytes could not be sent (a status, the network, too many attempts).
    fn upload(&self, path: &str, token: &str, input: &mut File, size: u64) -> Result<(), String>;
}

/// The hub's transfer endpoint: the only path an order may name (`TRANSFER_PATH`).
#[must_use]
pub fn transfer_path_ok(value: &str) -> bool {
    value.strip_prefix("/v1/machines/transfers/").is_some_and(|id| {
        (8..=64).contains(&id.len())
            && id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    })
}

/// A one-transfer bearer token (at least 32 characters, as the TypeScript worker checks; bounded).
#[must_use]
pub fn token_ok(value: &str) -> bool {
    (32..=4096).contains(&value.chars().count())
}

/// The size and SHA-256 of a file, read from its start.
///
/// # Errors
/// The file cannot be read.
pub fn sha256_of(file: &mut File) -> std::io::Result<(u64, String)> {
    use std::io::{Read as _, Seek as _};
    file.seek(std::io::SeekFrom::Start(0))?;
    let mut hash = Sha256::new();
    let mut size = 0u64;
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
        size += read as u64;
    }
    Ok((size, format!("{:x}", hash.finalize())))
}

/// An HTTPS-road order's `path` and `token`, checked.
fn https_of(message: &Map<String, Value>) -> Result<(String, String), String> {
    let path = str_of(message, "path")
        .filter(|path| transfer_path_ok(path))
        .ok_or_else(|| bad("path"))?;
    let token = str_of(message, "token")
        .filter(|token| token_ok(token))
        .ok_or_else(|| bad("token"))?;
    Ok((path.to_owned(), token.to_owned()))
}

/// What the worker needs to sync: the project data folder the hub's brand names (`.cuck`), relative to a session's root.
#[derive(Debug, Clone)]
pub struct TransferConfig {
    pub data_folder: String,
}

fn str_of<'a>(message: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    message.get(key).and_then(Value::as_str)
}

fn bad(what: &str) -> String {
    format!("the order is malformed ({what})")
}

#[must_use]
#[allow(clippy::case_sensitive_file_extension_comparisons)] // git's `.lock` rule is case-sensitive, as the TypeScript side's
pub fn branch_ok(branch: &str) -> bool {
    !branch.is_empty()
        && branch.len() <= 200
        && !branch.starts_with('-')
        && !branch.ends_with('.')
        && !branch.ends_with('/')
        && !branch.contains("..")
        && !branch.contains("//")
        && !branch.contains("@{")
        && !branch.split('/').any(|part| part.ends_with(".lock"))
        && branch
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'/' | b'-'))
}

#[must_use]
pub fn commit_ok(commit: &str) -> bool {
    (commit.len() == 40 || commit.len() == 64)
        && commit
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn sha256_ok(sha: &str) -> bool {
    sha.len() == 64 && commit_ok(sha)
}

#[must_use]
pub fn folder_ok(folder: &str) -> bool {
    let mut bytes = folder.bytes();
    folder.len() <= 100
        && bytes.next().is_some_and(|first| first.is_ascii_alphanumeric())
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

/// `root/<segments…>`, made if missing, every step a real directory (never a symlink a session planted).
fn confined_dir(root: &Path, segments: &[&str]) -> Result<PathBuf, String> {
    let mut dir = root.to_path_buf();
    for segment in segments {
        dir.push(segment);
        match fs::symlink_metadata(&dir) {
            Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {}
            Ok(_) => return Err(format!("{} is not a plain folder", dir.display())),
            Err(_) => fs::create_dir(&dir).map_err(|error| format!("{}: {error}", dir.display()))?,
        }
    }
    Ok(dir)
}

pub(super) fn bundle_name() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |at| at.as_nanos());
    let seed = format!(
        "{nanos}:{}:{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    );
    format!("{}.bundle", &format!("{:x}", Sha256::digest(seed.as_bytes()))[..24])
}

fn new_file(dir: &Path, name: &str) -> Result<File, String> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dir.join(name))
        .map_err(|error| error.to_string())
}

/// git in `cwd` as this process's user, with a scrubbed environment: its stdout, or why it failed.
fn git(cwd: &Path, step: &str, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    command.args(BASE_ARGS).args(args).current_dir(cwd).stdin(Stdio::null());
    command.env_clear();
    for name in ["PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "TMPDIR", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C");
    let output = command.output().map_err(|error| format!("git {step}: {error}"))?;
    if !output.status.success() {
        let stderr: String = String::from_utf8_lossy(&output.stderr)
            .trim()
            .chars()
            .take(300)
            .collect();
        return Err(format!("git {step} failed: {stderr}"));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn has_repo(folder: &Path) -> bool {
    fs::symlink_metadata(folder.join(".git")).is_ok()
}

fn own_repo(folder: &Path) -> bool {
    fs::symlink_metadata(folder.join(".git")).is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink())
}

/// A clone's preparation, on the reading thread (its chunks follow the order at once): the bundle file, expected.
pub struct Prepared {
    dir: PathBuf,
    name: String,
}

/// Prepares a clone (`transfer` kind `clone`, or `lane.clone` with `lane_folder`): checks the order, makes the bundle's
/// file and registers it with `xfer`, so the chunks that follow have somewhere to go.
///
/// # Errors
/// A malformed order, a folder that already holds a repository (or a lane folder that exists), a bad data folder.
pub fn prepare_clone(
    xfer: &Xfer,
    config: &TransferConfig,
    root: &Path,
    s: &str,
    id: &str,
    message: &Map<String, Value>,
    lane_folder: Option<&str>,
) -> Result<Prepared, String> {
    let (dir, name, size, sha256) = checked_clone(config, root, message, lane_folder)?;
    let file = new_file(&dir, &name)?;
    xfer.expect(
        s,
        id,
        Expect {
            max_bytes: size,
            size: Some(size),
            sha256: Some(sha256),
        },
        file,
    );
    Ok(Prepared { dir, name })
}

/// Prepares a clone on the HTTPS road: checks the order (its `path` and `token` too), fetches the bundle through `hub`
/// and checks its size and hash; the clone itself is [`finish_clone_https`].
///
/// # Errors
/// A malformed order, a folder that already holds a repository, the bundle could not be fetched or does not match.
pub fn prepare_clone_https(
    hub: &dyn HubTransport,
    config: &TransferConfig,
    root: &Path,
    message: &Map<String, Value>,
    lane_folder: Option<&str>,
) -> Result<Prepared, String> {
    let (path, token) = https_of(message)?;
    let (dir, name, size, sha256) = checked_clone(config, root, message, lane_folder)?;
    let fetched = (|| {
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(dir.join(&name))
            .map_err(|error| error.to_string())?;
        hub.download(&path, &token, size, &mut file)
            .map_err(|error| format!("the bundle could not be fetched: {error}"))?;
        let (got, hash) = sha256_of(&mut file).map_err(|error| error.to_string())?;
        if got != size || hash != sha256 {
            return Err("the bundle does not match its size and hash".to_owned());
        }
        Ok(())
    })();
    if let Err(error) = fetched {
        let _ = fs::remove_file(dir.join(&name));
        return Err(error);
    }
    Ok(Prepared { dir, name })
}

/// A clone order's checks: the bundle's folder and name, its size and hash.
fn checked_clone(
    config: &TransferConfig,
    root: &Path,
    message: &Map<String, Value>,
    lane_folder: Option<&str>,
) -> Result<(PathBuf, String, u64, String), String> {
    let size = message
        .get("size")
        .and_then(Value::as_u64)
        .filter(|size| *size > 0)
        .ok_or_else(|| bad("size"))?;
    let sha256 = str_of(message, "sha256")
        .filter(|sha| sha256_ok(sha))
        .ok_or_else(|| bad("sha256"))?;
    if !str_of(message, "branch").is_some_and(branch_ok) {
        return Err(bad("branch"));
    }
    if !str_of(message, "head").is_some_and(commit_ok) {
        return Err(bad("head"));
    }
    match lane_folder {
        None if has_repo(root) => return Err("the folder already holds a repository".to_owned()),
        None => {}
        Some(folder) => {
            if !folder_ok(folder) {
                return Err(bad("folder"));
            }
            let lanes = confined_dir(root, &[&config.data_folder, "lanes"])?;
            if fs::symlink_metadata(lanes.join(folder)).is_ok() {
                return Err(format!("the lane folder {folder} exists already"));
            }
        }
    }
    let dir = confined_dir(root, &[&config.data_folder, "sync"])?;
    Ok((dir, bundle_name(), size, sha256.to_owned()))
}

/// Finishes a clone: waits for its bundle, then makes the folder (the session's, or the lane's) a clone of it.
///
/// # Errors
/// The bundle failed (its check), git failed, or the clone is not at the commit ordered.
#[allow(clippy::too_many_arguments)] // the order's connection, scheduler, config, root, `s`, `id` and message, plus the prepared bundle and lane
pub fn finish_clone(
    xfer: &Xfer,
    sched: &Scheduler,
    config: &TransferConfig,
    root: &Path,
    s: &str,
    id: &str,
    message: &Map<String, Value>,
    prepared: &Prepared,
    lane: Option<(&str, &str)>,
) -> Result<String, String> {
    let bundle_path = prepared.dir.join(&prepared.name);
    let outcome = xfer
        .wait(sched, s, id, RECEIVE_TIMEOUT)
        .and_then(|_| land_clone(config, root, message, prepared, lane));
    let _ = fs::remove_file(bundle_path);
    outcome
}

/// Finishes a clone whose bundle came over the HTTPS road ([`prepare_clone_https`]).
///
/// # Errors
/// git failed, or the clone is not at the commit ordered.
pub fn finish_clone_https(
    config: &TransferConfig,
    root: &Path,
    message: &Map<String, Value>,
    prepared: &Prepared,
    lane: Option<(&str, &str)>,
) -> Result<String, String> {
    let outcome = land_clone(config, root, message, prepared, lane);
    let _ = fs::remove_file(prepared.dir.join(&prepared.name));
    outcome
}

/// Makes the folder (the session's, or the lane's) a clone of the prepared bundle, at the commit ordered.
fn land_clone(
    config: &TransferConfig,
    root: &Path,
    message: &Map<String, Value>,
    prepared: &Prepared,
    lane: Option<(&str, &str)>,
) -> Result<String, String> {
    let branch = str_of(message, "branch").unwrap_or_default();
    let expected = str_of(message, "head").unwrap_or_default();
    let (cwd, bundle) = match lane {
        None => (
            root.to_path_buf(),
            format!("{}/sync/{}", config.data_folder, prepared.name),
        ),
        Some((folder, _)) => {
            let lanes = confined_dir(root, &[&config.data_folder, "lanes"])?;
            let tree = lanes.join(folder);
            fs::create_dir(&tree).map_err(|error| error.to_string())?;
            (tree, format!("../../sync/{}", prepared.name))
        }
    };
    git(&cwd, "init", &["init", "-q"])?;
    git(
        &cwd,
        "fetch",
        &["fetch", "-q", "--no-tags", &bundle, &format!("refs/heads/{branch}")],
    )?;
    git(&cwd, "checkout", &["checkout", "-q", "-B", branch, "FETCH_HEAD"])?;
    if let Some((_, lane_id)) = lane {
        git(&cwd, "config", &["config", "--local", "cuck.lane", lane_id])?;
        git(&cwd, "config", &["config", "--local", "cuck.laneBranch", branch])?;
    }
    let head = git(&cwd, "rev-parse", &["rev-parse", "HEAD"])?.trim().to_owned();
    if head != expected {
        return Err(format!("the clone landed at {head}, not {expected}"));
    }
    Ok(head)
}

/// What a collect or a lane push answers: the branch's commit, and the bundle sent (size 0, no hash, when none).
pub struct Collected {
    pub head: String,
    pub sent: Option<(u64, String)>,
}

/// The lane folder holding `lane_id` in this session and the branch it was cloned for.
fn find_lane(config: &TransferConfig, root: &Path, lane_id: &str) -> Option<(PathBuf, String)> {
    let lanes = root.join(&config.data_folder).join("lanes");
    for entry in fs::read_dir(&lanes).ok()?.flatten() {
        let path = entry.path();
        let plain = fs::symlink_metadata(&path).is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink());
        if !plain || !own_repo(&path) {
            continue;
        }
        let held = git(&path, "config", &["config", "--local", "--get", "cuck.lane"]).ok();
        if held.as_deref().map(str::trim) != Some(lane_id) {
            continue;
        }
        let branch = git(&path, "config", &["config", "--local", "--get", "cuck.laneBranch"]).unwrap_or_default();
        return Some((path, branch.trim().to_owned()));
    }
    None
}

/// A collect (`lane`: None) or a lane push (`lane`: its id): bundles `base..branch` and sends it in frames.
///
/// # Errors
/// A malformed order, no repository or branch, a bundle over `maxBytes`, git failed, or the hub refused the bytes.
#[allow(clippy::too_many_arguments)] // the order's connection, scheduler, config, root, `s`, `id` and message, plus the lane
pub fn collect(
    xfer: &Xfer,
    sched: &Scheduler,
    config: &TransferConfig,
    root: &Path,
    s: &str,
    id: &str,
    message: &Map<String, Value>,
    lane: Option<&str>,
) -> Result<Collected, String> {
    collect_with(config, root, message, lane, &mut |file| xfer.send(sched, s, id, file))
}

/// A collect or a lane push on the HTTPS road: the bundle uploaded through `hub` to the order's `path`.
///
/// # Errors
/// As [`collect`], or the order's `path` / `token` is malformed, or the upload failed.
pub fn collect_https(
    hub: &dyn HubTransport,
    config: &TransferConfig,
    root: &Path,
    message: &Map<String, Value>,
    lane: Option<&str>,
) -> Result<Collected, String> {
    let (path, token) = https_of(message)?;
    collect_with(config, root, message, lane, &mut |file| {
        let (size, sha256) = sha256_of(file).map_err(|error| error.to_string())?;
        hub.upload(&path, &token, file, size)
            .map_err(|error| format!("the bundle could not be sent: {error}"))?;
        Ok((size, sha256))
    })
}

type SendBundle<'a> = dyn FnMut(&mut File) -> Result<(u64, String), String> + 'a;

fn collect_with(
    config: &TransferConfig,
    root: &Path,
    message: &Map<String, Value>,
    lane: Option<&str>,
    deliver: &mut SendBundle<'_>,
) -> Result<Collected, String> {
    let branch = str_of(message, "branch")
        .filter(|branch| branch_ok(branch))
        .ok_or_else(|| bad("branch"))?;
    let base = str_of(message, "base")
        .filter(|base| commit_ok(base))
        .ok_or_else(|| bad("base"))?;
    let max = message
        .get("maxBytes")
        .and_then(Value::as_u64)
        .filter(|max| *max > 0)
        .ok_or_else(|| bad("maxBytes"))?;
    let cwd = match lane {
        None => {
            if !own_repo(root) {
                return Err("the folder holds no repository".to_owned());
            }
            root.to_path_buf()
        }
        Some(lane_id) => {
            let (folder, held) = find_lane(config, root, lane_id).ok_or_else(|| format!("no lane {lane_id} here"))?;
            if held != branch {
                return Err(format!("lane {lane_id} holds {held}, not {branch}"));
            }
            folder
        }
    };
    let head = git(
        &cwd,
        "rev-parse",
        &[
            "rev-parse",
            "--verify",
            "-q",
            &format!("refs/heads/{branch}^{{commit}}"),
        ],
    )
    .map_err(|_| format!("there is no branch {branch}"))?
    .trim()
    .to_owned();
    if !commit_ok(&head) {
        return Err(format!("there is no branch {branch}"));
    }
    if head == base {
        return Ok(Collected { head, sent: None });
    }
    let dir = confined_dir(root, &[&config.data_folder, "collect"])?;
    let name = bundle_name();
    let target = if lane.is_some() {
        format!("../../collect/{name}")
    } else {
        format!("{}/collect/{name}", config.data_folder)
    };
    let outcome = (|| {
        git(
            &cwd,
            "bundle",
            &[
                "bundle",
                "create",
                "--quiet",
                &target,
                &format!("refs/heads/{branch}"),
                &format!("^{base}"),
            ],
        )?;
        let size = fs::metadata(dir.join(&name)).map_err(|error| error.to_string())?.len();
        if size > max {
            return Err(format!("the bundle is {size} bytes, more than {max}"));
        }
        let mut file = File::open(dir.join(&name)).map_err(|error| error.to_string())?;
        let sent = deliver(&mut file)?;
        Ok(Collected {
            head: head.clone(),
            sent: Some(sent),
        })
    })();
    let _ = fs::remove_file(dir.join(&name));
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_are_checked_like_the_typescript_worker() {
        assert!(branch_ok("lane/x"));
        assert!(!branch_ok("-x"));
        assert!(!branch_ok("a..b"));
        assert!(!branch_ok("a/b.lock"));
        assert!(!branch_ok("a b"));
        assert!(commit_ok(&"a".repeat(40)));
        assert!(!commit_ok(&"A".repeat(40)));
        assert!(folder_ok("lane-1"));
        assert!(!folder_ok("../x"));
        assert!(!folder_ok(".x"));
    }
}
