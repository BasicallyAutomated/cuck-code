//! Working trees on this device (protocol 1.5, `crate::protocol15`; devices D3–D7), the Rust mirror of
//! `packages/cli/src/worker/trees.ts`. A tree is a git clone of a project branch, made from a bundle the hub serves
//! over its HTTPS, in this device's TREES FOLDER at `<projectId>/<branch, / as _>`. The built-in worker's trees
//! folder is `<work root>/trees` (the `AutoHUB` agent passes `<data_root>/code-worker/work`; no new root).
//!
//!  - The device knows a tree by its own git config: `cuck.tree` (the hub's id), `cuck.project`, `cuck.syncedCommit`
//!    and `cuck.inputs`. An order names a tree by its id ONLY, never a path: the device finds the folder whose
//!    `cuck.tree` is that id, so a forged order can at worst name a tree this device made itself (D6). Nothing
//!    outside the trees folder is touched: a symlinked project folder or tree is never followed, a `.git` that is not
//!    a real folder is not a tree, and a wipe deletes only a real path exactly two levels under the (canonical) trees
//!    folder.
//!  - `inventory` reports every tree (branch, head, uncommitted files, commits past the synced one, missing inputs).
//!  - create: clone into a new folder, check out the branch, record the config, link (or copy) the declared local
//!    inputs from the source the SERVER sent (`crate::worker::tree_inputs`, which refuses system and credential
//!    folders on the device).
//!  - sync: an incremental bundle into `refs/cuck/canonical/<branch>`, the checked-out branch moved when clean and
//!    without commits of its own and the hub asked.
//!  - push: `base..branch` (or, with `wip`, the uncommitted files committed on a new branch without touching the
//!    working files or the tree's own branch) bundled and uploaded.
//!  - wipe: refuses uncommitted files unless told to discard, and a head other than `expectHead` whether or not it
//!    discards (the devices review fix A-F1: a commit made since the hub's save is never lost), and a tree a session
//!    works in (`busy`).
//!
//! The bytes: this crate has no HTTPS client. The embedder hands it a [`HubTransport`] (the `AutoHUB` agent's pinned
//! TLS to the paired app's worker gateway, `GET|PUT /v1/machines/transfers/:id`); without one the device keeps,
//! lists and wipes trees but refuses the three orders that move bytes, and does not announce them
//! (`TREE_TRANSFER_FRAMES`), exactly what a frames-only peer announces in 1.5.

use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fs::{self, File, OpenOptions};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde_json::{Map, Value};

use super::transfers::{HubTransport, branch_ok, bundle_name, sha256_of, token_ok, transfer_path_ok};
use super::tree_inputs::{SourceRules, link_tree_inputs, missing_tree_inputs};
use crate::protocol15::{
    TREE_INVENTORY_MAX, TreeCreate, TreeDone, TreeInventory, TreeOp, TreeOutcome, TreePush, TreeRefusal, TreeReport,
    TreeResultMessage, TreeSync, TreeWipe, git_config,
};

/// Where this device keeps its trees and how it moves their bytes.
#[derive(Clone)]
pub struct TreeConfig {
    /// The trees folder (made if missing): `<work root>/trees` on the built-in worker.
    pub trees_root: PathBuf,
    /// Folders a local-input source may never be (the worker's own data folder, the agent's data root).
    pub own_data_dirs: Vec<PathBuf>,
    /// The hub's HTTPS for create, sync and push; `None`: those three are refused and not announced.
    pub transport: Option<Arc<dyn HubTransport>>,
}

/// Where bundles wait while they move, inside the trees folder (never inside a tree).
const TRANSFERS: &str = ".transfers";
const BASE_ARGS: [&str; 7] = [
    "-c",
    "core.quotepath=off",
    "-c",
    "color.ui=false",
    "-c",
    "core.fsmonitor=false",
    "--no-pager",
];
const WIP_IDENTITY: [(&str, &str); 4] = [
    ("GIT_AUTHOR_NAME", "Cuck Code"),
    ("GIT_AUTHOR_EMAIL", "trees@cuck.invalid"),
    ("GIT_COMMITTER_NAME", "Cuck Code"),
    ("GIT_COMMITTER_EMAIL", "trees@cuck.invalid"),
];
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

type Refused = (TreeRefusal, String);

fn refused<T>(reason: TreeRefusal, message: impl Into<String>) -> Result<T, Refused> {
    Err((reason, message.into()))
}

fn bad<T>(what: &str) -> Result<T, Refused> {
    refused(TreeRefusal::Error, format!("the tree order is malformed ({what})"))
}

fn id_ok(value: &str) -> bool {
    (1..=100).contains(&value.len()) && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn sha_ok(value: &str) -> bool {
    (40..=64).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn sha256_ok(value: &str) -> bool {
    value.len() == 64 && sha_ok(value)
}

fn segment_ok(value: &str) -> bool {
    let mut bytes = value.bytes();
    value.len() <= 200
        && value != ".."
        && bytes.next().is_some_and(|first| first.is_ascii_alphanumeric())
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

fn size_ok(value: u64) -> bool {
    value > 0 && value <= MAX_SAFE_INTEGER
}

struct Run {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

/// git in `cwd` as this process's user, with a scrubbed environment (plus `extra`).
fn git_run(cwd: &Path, args: &[&str], extra: &[(&str, &OsStr)]) -> Result<Run, String> {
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
    for (name, value) in extra {
        command.env(name, value);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        command.creation_flags(0x0800_0000);
    }
    let output = command.output().map_err(|error| format!("git: {error}"))?;
    Ok(Run {
        code: output.status.code(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).chars().take(2000).collect(),
    })
}

fn git_ok(cwd: &Path, step: &str, args: &[&str]) -> Result<String, Refused> {
    git_ok_with(cwd, step, args, &[])
}

fn git_ok_with(cwd: &Path, step: &str, args: &[&str], extra: &[(&str, &OsStr)]) -> Result<String, Refused> {
    let run = git_run(cwd, args, extra).map_err(|error| (TreeRefusal::Error, error))?;
    if run.code != Some(0) {
        let stderr: String = run.stderr.trim().chars().take(300).collect();
        return refused(TreeRefusal::Error, format!("git {step} failed: {stderr}"));
    }
    Ok(run.stdout)
}

fn config_of(folder: &Path, key: &str) -> Option<String> {
    let run = git_run(folder, &["config", "--local", "--get", key], &[]).ok()?;
    let value = run.stdout.trim();
    (run.code == Some(0) && !value.is_empty()).then(|| value.to_owned())
}

fn plain_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink())
}

/// A real directory (not a link) holding its own `.git` directory.
fn own_repo(folder: &Path) -> bool {
    plain_dir(folder) && plain_dir(&folder.join(".git"))
}

/// `root/<segment>`, made if missing, a real directory (never a symlink).
fn confined_dir(root: &Path, segment: &str) -> Result<PathBuf, Refused> {
    let dir = root.join(segment);
    match fs::symlink_metadata(&dir) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => Ok(dir),
        Ok(_) => refused(TreeRefusal::Error, format!("{} is not a plain folder", dir.display())),
        Err(_) => fs::create_dir(&dir)
            .map(|()| dir.clone())
            .map_err(|error| (TreeRefusal::Error, format!("{}: {error}", dir.display()))),
    }
}

fn decode<T: DeserializeOwned>(message: &Map<String, Value>) -> Result<T, Refused> {
    let rest: Map<String, Value> = message
        .iter()
        .filter(|(key, _)| *key != "type")
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    serde_json::from_value(Value::Object(rest))
        .map_err(|error| (TreeRefusal::Error, format!("the tree order is malformed ({error})")))
}

/// A file inside `dir` removed when dropped (a bundle never outlives its order).
struct Bundle(PathBuf);

impl Drop for Bundle {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// This device's trees.
pub struct DeviceTrees {
    root: PathBuf,
    rules: SourceRules,
    transport: Option<Arc<dyn HubTransport>>,
}

impl DeviceTrees {
    /// The trees folder (made if missing, resolved): every tree lives under it.
    ///
    /// # Errors
    /// The folder cannot be made or resolved.
    pub fn open(config: &TreeConfig) -> std::io::Result<Self> {
        fs::create_dir_all(&config.trees_root)?;
        let root = fs::canonicalize(&config.trees_root)?;
        Ok(Self {
            root,
            rules: SourceRules::for_this_device(&config.own_data_dirs),
            transport: config.transport.clone(),
        })
    }

    /// The trees folder (resolved).
    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Whether create, sync and push can move bytes here (they are announced only then).
    #[must_use]
    pub fn moves_bytes(&self) -> bool {
        self.transport.is_some()
    }

    /// Every folder under the trees folder that is a tree this device made (`cuck.tree`) or a lane clone (`cuck.lane`).
    fn folders(&self) -> Vec<(PathBuf, Option<String>)> {
        let mut out = Vec::new();
        let Ok(projects) = fs::read_dir(&self.root) else {
            return out;
        };
        let mut projects: Vec<_> = projects.flatten().map(|entry| entry.file_name()).collect();
        projects.sort();
        for project in projects {
            if project.to_string_lossy().starts_with('.') {
                continue;
            }
            let project_dir = self.root.join(&project);
            if !plain_dir(&project_dir) {
                continue;
            }
            let Ok(names) = fs::read_dir(&project_dir) else {
                continue;
            };
            let mut names: Vec<_> = names.flatten().map(|entry| entry.file_name()).collect();
            names.sort();
            for name in names {
                let folder = project_dir.join(name);
                if !own_repo(&folder) {
                    continue;
                }
                let tree_id = config_of(&folder, git_config::TREE);
                if tree_id.is_some() || config_of(&folder, git_config::LANE).is_some() {
                    out.push((folder, tree_id));
                }
            }
        }
        out
    }

    /// The folder this device made as tree `tree_id` (its `cuck.tree` says so), or `None`.
    fn find(&self, tree_id: &str) -> Option<PathBuf> {
        self.folders()
            .into_iter()
            .find(|(_, id)| id.as_deref() == Some(tree_id))
            .map(|(folder, _)| folder)
    }

    fn report(folder: &Path) -> TreeReport {
        let synced = config_of(folder, git_config::SYNCED_COMMIT);
        let branch = git_run(folder, &["symbolic-ref", "--short", "-q", "HEAD"], &[])
            .ok()
            .filter(|run| run.code == Some(0))
            .map(|run| run.stdout.trim().to_owned())
            .filter(|branch| !branch.is_empty());
        let head = git_run(folder, &["rev-parse", "--verify", "-q", "HEAD^{commit}"], &[])
            .ok()
            .filter(|run| run.code == Some(0))
            .map(|run| run.stdout.trim().to_owned());
        let dirty = git_run(
            folder,
            &[
                "status",
                "--porcelain=v1",
                "-z",
                "--untracked-files=all",
                "--no-renames",
            ],
            &[],
        )
        .map_or(0, |run| {
            run.stdout.split('\0').filter(|line| line.len() > 3).count() as u64
        });
        let ahead = match (&synced, &head) {
            (Some(synced), Some(head)) => git_run(folder, &["rev-list", "--count", &format!("{synced}..{head}")], &[])
                .ok()
                .filter(|run| run.code == Some(0))
                .and_then(|run| run.stdout.trim().parse().ok()),
            _ => None,
        };
        let declared: Vec<String> = config_of(folder, git_config::INPUTS)
            .and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok())
            .map(|values| {
                values
                    .into_iter()
                    .filter_map(|value| value.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        TreeReport {
            tree_id: config_of(folder, git_config::TREE),
            project_id: config_of(folder, git_config::PROJECT),
            lane_id: config_of(folder, git_config::LANE),
            folder: folder.display().to_string(),
            branch,
            head,
            synced_commit: synced,
            dirty_files: dirty,
            ahead_of_synced: ahead,
            missing_inputs: missing_tree_inputs(folder, &declared),
        }
    }

    /// The device's COMPLETE list of trees (at most `TREE_INVENTORY_MAX`: then `complete` is false). The built-in
    /// worker keeps no local-input sources of its own, so `inputSources` is `{}`.
    #[must_use]
    pub fn inventory(&self) -> TreeInventory {
        let folders = self.folders();
        let trees = folders
            .iter()
            .take(TREE_INVENTORY_MAX)
            .map(|(folder, _)| Self::report(folder))
            .collect();
        TreeInventory {
            trees,
            complete: folders.len() <= TREE_INVENTORY_MAX,
            input_sources: BTreeMap::new(),
        }
    }

    /// One hub order (its JSON, `type` included); a refusal is an answer, never a panic. `busy` says whether a session
    /// works in a folder (a wipe of it is refused).
    pub fn run(&self, message: &Map<String, Value>, busy: &dyn Fn(&Path) -> bool) -> TreeResultMessage {
        let text = |key: &str| message.get(key).and_then(Value::as_str).unwrap_or("").to_owned();
        let id = text("id");
        let tree_id = text("treeId");
        let op = TreeOp::of_type(&text("type")).unwrap_or(TreeOp::Wipe);
        let outcome = self.dispatch(message, busy);
        TreeResultMessage::new(&id, &tree_id, op, outcome)
    }

    fn dispatch(&self, message: &Map<String, Value>, busy: &dyn Fn(&Path) -> bool) -> TreeOutcome {
        let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
        let id = message.get("id").and_then(Value::as_str).unwrap_or("");
        let tree_id = message.get("treeId").and_then(Value::as_str).unwrap_or("");
        if !id_ok(id) {
            return bad("id");
        }
        if !id_ok(tree_id) {
            return bad("treeId");
        }
        match TreeOp::of_type(kind) {
            Some(TreeOp::Wipe) => self.wipe(&decode(message)?, busy),
            Some(_) if self.transport.is_none() => refused(
                TreeRefusal::Error,
                "this worker moves no tree bytes (it has no transport to the hub's HTTPS)",
            ),
            Some(TreeOp::Create) => self.create(&decode(message)?),
            Some(TreeOp::Sync) => self.sync(&decode(message)?),
            Some(TreeOp::Push) => self.push(&decode(message)?),
            None => bad("type"),
        }
    }

    fn transport(&self) -> Result<&Arc<dyn HubTransport>, Refused> {
        self.transport
            .as_ref()
            .ok_or_else(|| (TreeRefusal::Error, "this worker moves no tree bytes".to_owned()))
    }

    /// Fetches an order's bundle into `.transfers/` and checks its size and hash.
    fn fetch_bundle(&self, path: &str, token: &str, size: u64, sha256: &str) -> Result<Bundle, Refused> {
        let dir = confined_dir(&self.root, TRANSFERS)?;
        let bundle = Bundle(dir.join(bundle_name()));
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(&bundle.0)
            .map_err(|error| (TreeRefusal::Error, error.to_string()))?;
        self.transport()?
            .download(path, token, size, &mut file)
            .map_err(|error| (TreeRefusal::Error, format!("the bundle could not be fetched: {error}")))?;
        let (got, hash) = sha256_of(&mut file).map_err(|error| (TreeRefusal::Error, error.to_string()))?;
        if got != size || hash != sha256 {
            return refused(TreeRefusal::Error, "the bundle does not match its size and hash");
        }
        Ok(bundle)
    }

    fn create(&self, order: &TreeCreate) -> TreeOutcome {
        if !id_ok(&order.project_id) {
            return bad("projectId");
        }
        let parts: Vec<&str> = order.folder.split('/').collect();
        if parts.len() != 2 || !parts.iter().all(|part| segment_ok(part)) || parts[0] != order.project_id {
            return bad("folder");
        }
        if !transfer_path_ok(&order.path) {
            return bad("path");
        }
        if !token_ok(&order.token) {
            return bad("token");
        }
        if !branch_ok(&order.branch) {
            return bad("branch");
        }
        if !sha_ok(&order.base) || !sha_ok(&order.head) {
            return bad("head");
        }
        if !size_ok(order.size) || !sha256_ok(&order.sha256) {
            return bad("size");
        }
        if order.inputs.len() > 64 {
            return bad("inputs");
        }
        let project_dir = confined_dir(&self.root, parts[0])?;
        let folder = project_dir.join(parts[1]);
        if fs::symlink_metadata(&folder).is_ok() || self.find(&order.tree_id).is_some() {
            return refused(
                TreeRefusal::Exists,
                format!("the tree folder {} exists already", order.folder),
            );
        }
        let bundle = self.fetch_bundle(&order.path, &order.token, order.size, &order.sha256)?;
        fs::create_dir(&folder).map_err(|error| (TreeRefusal::Error, error.to_string()))?;
        let made = (|| {
            let bundle_arg = bundle.0.to_string_lossy().into_owned();
            git_ok(&folder, "init", &["init", "-q"])?;
            git_ok(
                &folder,
                "fetch",
                &[
                    "fetch",
                    "-q",
                    "--no-tags",
                    &bundle_arg,
                    &format!("refs/heads/{}", order.branch),
                ],
            )?;
            git_ok(
                &folder,
                "checkout",
                &["checkout", "-q", "-B", &order.branch, "FETCH_HEAD"],
            )?;
            git_ok(
                &folder,
                "config",
                &["config", "--local", git_config::TREE, &order.tree_id],
            )?;
            git_ok(
                &folder,
                "config",
                &["config", "--local", git_config::PROJECT, &order.project_id],
            )?;
            git_ok(
                &folder,
                "config",
                &["config", "--local", git_config::SYNCED_COMMIT, &order.base],
            )?;
            let declared: Vec<&str> = order.inputs.iter().map(|input| input.path.as_str()).collect();
            let declared = serde_json::to_string(&declared).unwrap_or_else(|_| "[]".to_owned());
            git_ok(&folder, "config", &["config", "--local", git_config::INPUTS, &declared])?;
            let head = git_ok(&folder, "rev-parse", &["rev-parse", "HEAD"])?.trim().to_owned();
            if head != order.head {
                return refused(
                    TreeRefusal::Error,
                    format!("the clone landed at {head}, not {}", order.head),
                );
            }
            Ok(())
        })();
        drop(bundle);
        if let Err(error) = made {
            let _ = fs::remove_dir_all(&folder);
            return Err(error);
        }
        // D7: from the source the server sent, each location checked on this device; a gap is reported, not an error.
        let inputs = link_tree_inputs(&folder, &order.inputs, order.source.as_ref(), &self.rules);
        Ok(TreeDone {
            tree: Some(Self::report(&folder)),
            linked_inputs: Some(inputs.linked),
            ..TreeDone::default()
        })
    }

    fn sync(&self, order: &TreeSync) -> TreeOutcome {
        if !transfer_path_ok(&order.path) {
            return bad("path");
        }
        if !token_ok(&order.token) {
            return bad("token");
        }
        if !branch_ok(&order.branch) {
            return bad("branch");
        }
        if !sha_ok(&order.from) || !sha_ok(&order.head) {
            return bad("head");
        }
        if !size_ok(order.size) || !sha256_ok(&order.sha256) {
            return bad("size");
        }
        let folder = self.find(&order.tree_id).ok_or_else(|| not_cuck(&order.tree_id))?;
        if config_of(&folder, git_config::SYNCED_COMMIT).as_deref() != Some(order.from.as_str()) {
            return refused(
                TreeRefusal::Changed,
                "the tree changed since the hub's look (cuck.syncedCommit)",
            );
        }
        let bundle = self.fetch_bundle(&order.path, &order.token, order.size, &order.sha256)?;
        let reference = format!("refs/cuck/canonical/{}", order.branch);
        git_ok(
            &folder,
            "fetch",
            &[
                "fetch",
                "-q",
                "--no-tags",
                &bundle.0.to_string_lossy(),
                &format!("+refs/heads/{}:{reference}", order.branch),
            ],
        )?;
        drop(bundle);
        let landed = git_ok(&folder, "rev-parse", &["rev-parse", &reference])?
            .trim()
            .to_owned();
        if landed != order.head {
            return refused(
                TreeRefusal::Error,
                format!("the sync landed at {landed}, not {}", order.head),
            );
        }
        let fetched: u64 = git_ok(
            &folder,
            "rev-list",
            &["rev-list", "--count", &format!("{}..{}", order.from, order.head)],
        )?
        .trim()
        .parse()
        .unwrap_or(0);
        let mut fast_forwarded = false;
        if order.fast_forward {
            let before = Self::report(&folder);
            // Clean, and nothing of its own past the synced commit: the branch can follow the canonical one.
            if before.dirty_files == 0 && before.head.as_deref() == Some(order.from.as_str()) && fetched > 0 {
                git_ok(&folder, "merge", &["merge", "-q", "--ff-only", &reference])?;
                fast_forwarded = true;
            }
        }
        git_ok(
            &folder,
            "config",
            &["config", "--local", git_config::SYNCED_COMMIT, &order.head],
        )?;
        Ok(TreeDone {
            tree: Some(Self::report(&folder)),
            fetched: Some(fetched),
            fast_forwarded: Some(fast_forwarded),
            ..TreeDone::default()
        })
    }

    /// Commits the tree's uncommitted files on a new branch without touching its index, files or own branch.
    fn wip_commit(folder: &Path, branch: &str, message: &str) -> Result<(), Refused> {
        let exists = git_run(
            folder,
            &["rev-parse", "--verify", "-q", &format!("refs/heads/{branch}")],
            &[],
        )
        .is_ok_and(|run| run.code == Some(0));
        if exists {
            return refused(TreeRefusal::Error, format!("the branch {branch} exists already"));
        }
        let index = folder.join(".git").join("cuck-wip-index");
        let _ = fs::remove_file(&index);
        let mut extra: Vec<(&str, &OsStr)> = vec![("GIT_INDEX_FILE", index.as_os_str())];
        extra.extend(WIP_IDENTITY.iter().map(|(name, value)| (*name, OsStr::new(*value))));
        let outcome = (|| {
            git_ok_with(folder, "read-tree", &["read-tree", "HEAD"], &extra)?;
            git_ok_with(folder, "add", &["add", "-A", "--", "."], &extra)?;
            let tree = git_ok_with(folder, "write-tree", &["write-tree"], &extra)?
                .trim()
                .to_owned();
            let commit = git_ok_with(
                folder,
                "commit-tree",
                &["commit-tree", &tree, "-p", "HEAD", "-m", message],
                &extra,
            )?
            .trim()
            .to_owned();
            let zero = "0".repeat(commit.len());
            git_ok(
                folder,
                "update-ref",
                &["update-ref", &format!("refs/heads/{branch}"), &commit, &zero],
            )?;
            Ok(())
        })();
        let _ = fs::remove_file(&index);
        outcome
    }

    fn push(&self, order: &TreePush) -> TreeOutcome {
        if !transfer_path_ok(&order.path) {
            return bad("path");
        }
        if !token_ok(&order.token) {
            return bad("token");
        }
        if !branch_ok(&order.branch) {
            return bad("branch");
        }
        if !sha_ok(&order.base) {
            return bad("base");
        }
        if !size_ok(order.max_bytes) {
            return bad("maxBytes");
        }
        if let Some(wip) = &order.wip
            && (!branch_ok(&wip.branch) || !wip.branch.starts_with("wip/") || wip.message.len() > 2000)
        {
            return bad("wip");
        }
        let folder = self.find(&order.tree_id).ok_or_else(|| not_cuck(&order.tree_id))?;
        let current = git_run(&folder, &["symbolic-ref", "--short", "-q", "HEAD"], &[])
            .map(|run| run.stdout.trim().to_owned())
            .unwrap_or_default();
        // A tree pushes only its own branch (or the wip branch of it): never another branch it happens to hold.
        let own = order
            .wip
            .as_ref()
            .map_or(order.branch.as_str(), |wip| wip.branch.as_str());
        if current != order.branch
            || order
                .wip
                .as_ref()
                .is_some_and(|wip| !wip.branch.ends_with(&format!("/{current}")))
        {
            return refused(
                TreeRefusal::Error,
                format!("tree {} holds {current}, not {own}", order.tree_id),
            );
        }
        if let Some(wip) = &order.wip {
            Self::wip_commit(&folder, &wip.branch, &wip.message)?;
        }
        let head = git_ok(&folder, "rev-parse", &["rev-parse", &format!("refs/heads/{own}")])?
            .trim()
            .to_owned();
        if head == order.base {
            return Ok(TreeDone {
                tree: Some(Self::report(&folder)),
                size: Some(0),
                branch: Some(own.to_owned()),
                ..TreeDone::default()
            });
        }
        let dir = confined_dir(&self.root, TRANSFERS)?;
        let bundle = Bundle(dir.join(bundle_name()));
        git_ok(
            &folder,
            "bundle",
            &[
                "bundle",
                "create",
                "--quiet",
                &bundle.0.to_string_lossy(),
                &format!("refs/heads/{own}"),
                &format!("^{}", order.base),
            ],
        )?;
        let mut file = File::open(&bundle.0).map_err(|error| (TreeRefusal::Error, error.to_string()))?;
        let (size, sha256) = sha256_of(&mut file).map_err(|error| (TreeRefusal::Error, error.to_string()))?;
        if size > order.max_bytes {
            return refused(
                TreeRefusal::TooLarge,
                format!("the bundle is {size} bytes, more than {}", order.max_bytes),
            );
        }
        self.transport()?
            .upload(&order.path, &order.token, &mut file, size)
            .map_err(|error| (TreeRefusal::Error, format!("the bundle could not be sent: {error}")))?;
        Ok(TreeDone {
            tree: Some(Self::report(&folder)),
            size: Some(size),
            sha256: Some(sha256),
            branch: Some(own.to_owned()),
            ..TreeDone::default()
        })
    }

    fn wipe(&self, order: &TreeWipe, busy: &dyn Fn(&Path) -> bool) -> TreeOutcome {
        if order.expect_head.as_deref().is_some_and(|head| !sha_ok(head)) {
            return bad("expectHead");
        }
        // Not made here as that tree: refused (D6), whatever folder the hub thinks it is.
        let folder = self.find(&order.tree_id).ok_or_else(|| not_cuck(&order.tree_id))?;
        // Inside the trees folder, a real directory exactly two levels down: the last check before anything goes.
        let real = fs::canonicalize(&folder).map_err(|_| not_cuck(&order.tree_id))?;
        let inside = real.strip_prefix(&self.root).is_ok_and(|relative| {
            relative.components().count() == 2 && relative.components().all(|part| matches!(part, Component::Normal(_)))
        });
        if !inside || !own_repo(&real) {
            return Err(not_cuck(&order.tree_id));
        }
        if busy(&real) {
            return refused(TreeRefusal::Busy, "a session is working in this tree");
        }
        // `discard` lets uncommitted files go; a named `expectHead` is checked EITHER way (A-F1: a save sends it with
        // discard, and a commit made since the save must not be lost).
        if !order.discard || order.expect_head.is_some() {
            let now = Self::report(&real);
            if !order.discard && now.dirty_files > 0 {
                return refused(
                    TreeRefusal::Dirty,
                    format!("the tree holds {} uncommitted files", now.dirty_files),
                );
            }
            if let Some(expected) = &order.expect_head
                && now.head.as_deref() != Some(expected.as_str())
            {
                return refused(TreeRefusal::Changed, "the tree changed since the hub's look (HEAD)");
            }
        }
        fs::remove_dir_all(&real).map_err(|error| (TreeRefusal::Error, error.to_string()))?;
        Ok(TreeDone::default())
    }
}

fn not_cuck(tree_id: &str) -> Refused {
    (
        TreeRefusal::NotCuckTree,
        format!("tree {tree_id} is not a working tree this device made"),
    )
}

#[cfg(test)]
#[path = "trees_tests.rs"]
mod tests;
