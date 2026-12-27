//! Working trees end to end against real git in temporary folders: a tree is created from a bundle (its inputs
//! linked), listed, pushed with its uncommitted files on a wip branch, synced, and wiped only when it is safe; a
//! forged wipe (a folder without `cuck.tree`, a tree outside the trees folder reached through a symlink, a symlinked
//! tree) deletes nothing.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::*;
use crate::protocol15::{TreeRefusal, TreeResultMessage};

pub(super) fn temp(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("cc-trees-{tag}-{}-{nanos}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    fs::canonicalize(dir).unwrap()
}

/// git for the test's own setup (an identity, no hooks), panicking on failure.
pub(super) fn sh_git(cwd: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .args([
            "-c",
            "user.name=T",
            "-c",
            "user.email=t@t.invalid",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .current_dir(cwd)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_owned()
}

/// A canonical repository with one commit on `feature/x`.
fn canonical() -> (PathBuf, String) {
    let repo = temp("canonical");
    sh_git(&repo, &["init", "-q", "-b", "feature/x"]);
    fs::write(repo.join("README.md"), "hello\n").unwrap();
    fs::write(repo.join(".gitignore"), "RawAssets/\n").unwrap();
    sh_git(&repo, &["add", "-A"]);
    sh_git(&repo, &["commit", "-q", "-m", "one"]);
    let head = sh_git(&repo, &["rev-parse", "HEAD"]);
    (repo, head)
}

fn bundle_of(repo: &Path, range: &[&str]) -> Vec<u8> {
    let out = repo.join(format!("b-{}.bundle", super::super::transfers::bundle_name()));
    let mut args = vec!["bundle", "create", "--quiet"];
    let path = out.to_string_lossy().into_owned();
    args.push(&path);
    args.extend(range);
    sh_git(repo, &args);
    let bytes = fs::read(&out).unwrap();
    fs::remove_file(out).unwrap();
    bytes
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// The hub's transfer endpoint, in memory.
#[derive(Default)]
pub(super) struct FakeHub {
    downloads: Mutex<HashMap<String, Vec<u8>>>,
    pub(super) uploads: Mutex<Vec<(String, Vec<u8>)>>,
}

impl FakeHub {
    fn serve(&self, path: &str, bytes: Vec<u8>) {
        self.downloads.lock().unwrap().insert(path.to_owned(), bytes);
    }
}

impl HubTransport for FakeHub {
    fn download(&self, path: &str, token: &str, _size: u64, out: &mut File) -> Result<(), String> {
        assert!(token.len() >= 32);
        let bytes = self.downloads.lock().unwrap().get(path).cloned().ok_or("404")?;
        out.write_all(&bytes).map_err(|error| error.to_string())
    }
    fn upload(&self, path: &str, _token: &str, input: &mut File, size: u64) -> Result<(), String> {
        use std::io::Seek as _;
        input.seek(std::io::SeekFrom::Start(0)).unwrap();
        let mut bytes = Vec::new();
        input.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes.len() as u64, size);
        self.uploads.lock().unwrap().push((path.to_owned(), bytes));
        Ok(())
    }
}

const TOKEN: &str = "tttttttttttttttttttttttttttttttttttttttt";
const PROJECT: &str = "0b2c6f9e-3d41-4f5a-9c1e-7a8b9c0d1e2f";

fn order(value: Value) -> Map<String, Value> {
    let Value::Object(map) = value else { panic!("an object") };
    map
}

fn never_busy(_: &Path) -> bool {
    false
}

fn ok(result: &TreeResultMessage) -> &TreeDone {
    match result {
        TreeResultMessage::Done { done, .. } => done,
        TreeResultMessage::Failed { reason, error, .. } => panic!("refused: {reason:?} {error}"),
    }
}

fn refusal(result: &TreeResultMessage) -> TreeRefusal {
    match result {
        TreeResultMessage::Failed { reason, .. } => *reason,
        TreeResultMessage::Done { .. } => panic!("expected a refusal"),
    }
}

pub(super) fn device(work: &Path, hub: Option<Arc<FakeHub>>) -> DeviceTrees {
    DeviceTrees::open(&TreeConfig {
        trees_root: work.join("trees"),
        own_data_dirs: vec![work.to_path_buf()],
        transport: hub.map(|hub| hub as Arc<dyn HubTransport>),
    })
    .unwrap()
}

fn create_order(base: &str, head: &str, bytes: &[u8], source: Option<Value>) -> Map<String, Value> {
    let mut create = json!({
        "type": "tree.create", "id": "op-1", "treeId": "tree-1", "projectId": PROJECT,
        "folder": format!("{PROJECT}/feature_x"), "branch": "feature/x", "base": base, "head": head,
        "path": "/v1/machines/transfers/create0001", "token": TOKEN, "size": bytes.len(), "sha256": sha(bytes),
        "inputs": [{ "path": "RawAssets", "mode": "link" }, { "path": "assets/*.bin", "mode": "copy" },
                   { "path": "absent", "mode": "link" }],
    });
    if let Some(source) = source {
        create["source"] = source;
    }
    order(create)
}

#[test]
fn a_tree_is_created_listed_pushed_synced_and_wiped() {
    let work = temp("work");
    let (repo, base) = canonical();
    let hub = Arc::new(FakeHub::default());
    let trees = device(&work, Some(Arc::clone(&hub)));
    // The local inputs live outside the work root, as a person's checkout would.
    let source = temp("source");
    fs::create_dir_all(source.join("RawAssets")).unwrap();
    fs::write(source.join("RawAssets/disc1.iso"), "disc").unwrap();
    fs::create_dir_all(source.join("assets")).unwrap();
    fs::write(source.join("assets/a.bin"), "A").unwrap();
    fs::write(source.join("assets/b.txt"), "B").unwrap();

    // create: cloned at the commit named, config recorded, inputs linked/copied, the missing one reported.
    let bytes = bundle_of(&repo, &["refs/heads/feature/x"]);
    hub.serve("/v1/machines/transfers/create0001", bytes.clone());
    let created = trees.run(
        &create_order(
            &base,
            &base,
            &bytes,
            Some(json!({ "root": source.display().to_string(), "paths": {} })),
        ),
        &never_busy,
    );
    let done = ok(&created);
    let report = done.tree.as_ref().unwrap();
    assert_eq!(report.tree_id.as_deref(), Some("tree-1"));
    assert_eq!(report.project_id.as_deref(), Some(PROJECT));
    assert_eq!(report.head.as_deref(), Some(base.as_str()));
    assert_eq!(report.synced_commit.as_deref(), Some(base.as_str()));
    assert_eq!(report.branch.as_deref(), Some("feature/x"));
    assert_eq!(report.missing_inputs, vec!["absent".to_owned()]);
    assert_eq!(
        done.linked_inputs.as_deref(),
        Some(&["RawAssets".to_owned(), "assets/*.bin".to_owned()][..])
    );
    let folder = trees.root().join(PROJECT).join("feature_x");
    assert!(
        fs::symlink_metadata(folder.join("RawAssets"))
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert!(
        !fs::symlink_metadata(folder.join("assets/a.bin"))
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert!(fs::symlink_metadata(folder.join("assets/b.txt")).is_err());
    assert_eq!(sh_git(&folder, &["config", "--local", "--get", "cuck.tree"]), "tree-1");
    // The link is excluded (a symlink is a file to git): the copied asset is the only untracked change.
    assert_eq!(report.dirty_files, 1);
    assert!(fs::read_dir(trees.root().join(".transfers")).unwrap().next().is_none());
    // A second create of the same tree, or into the same folder, is refused.
    hub.serve("/v1/machines/transfers/create0001", bytes.clone());
    assert_eq!(
        refusal(&trees.run(&create_order(&base, &base, &bytes, None), &never_busy)),
        TreeRefusal::Exists
    );

    // inventory: the one tree, complete, no sources of its own.
    let inventory = trees.inventory();
    assert!(inventory.complete && inventory.input_sources.is_empty());
    assert_eq!(inventory.trees.len(), 1);
    assert_eq!(inventory.trees[0].folder, folder.display().to_string());

    // push with wip: the uncommitted files go on wip/feature/x, the tree's own branch and files stay as they were.
    fs::write(folder.join("README.md"), "hello, edited\n").unwrap();
    let push = order(json!({
        "type": "tree.push", "id": "op-3", "treeId": "tree-1", "branch": "feature/x", "base": base,
        "maxBytes": 1_048_576, "path": "/v1/machines/transfers/push00001", "token": TOKEN,
        "wip": { "branch": "wip/feature/x", "message": "Work in progress" }
    }));
    let pushed = trees.run(&push, &never_busy);
    let done = ok(&pushed);
    assert_eq!(done.branch.as_deref(), Some("wip/feature/x"));
    let (path, uploaded) = hub.uploads.lock().unwrap().pop().unwrap();
    assert_eq!(path, "/v1/machines/transfers/push00001");
    assert_eq!(done.size, Some(uploaded.len() as u64));
    assert_eq!(done.sha256.as_deref(), Some(sha(&uploaded).as_str()));
    assert_eq!(sh_git(&folder, &["rev-parse", "HEAD"]), base);
    assert_eq!(fs::read_to_string(folder.join("README.md")).unwrap(), "hello, edited\n");
    // The canonical repository takes the bundle: the wip commit holds the edit.
    let landed = repo.join("pushed.bundle");
    fs::write(&landed, &uploaded).unwrap();
    sh_git(
        &repo,
        &[
            "fetch",
            "-q",
            landed.to_str().unwrap(),
            "+refs/heads/wip/feature/x:refs/heads/saved",
        ],
    );
    assert_eq!(sh_git(&repo, &["show", "saved:README.md"]), "hello, edited");
    // Over its bound: too_large.
    let mut small = push.clone();
    small.insert("id".into(), json!("op-3b"));
    small.insert("maxBytes".into(), json!(10));
    small.insert("wip".into(), json!({ "branch": "wip/2/feature/x", "message": "m" }));
    assert_eq!(refusal(&trees.run(&small, &never_busy)), TreeRefusal::TooLarge);

    // sync: a new canonical commit fetched into refs/cuck/canonical/<branch>; a dirty tree is not fast-forwarded.
    fs::write(repo.join("NEW.md"), "new\n").unwrap();
    sh_git(&repo, &["add", "NEW.md"]);
    sh_git(&repo, &["commit", "-q", "-m", "two"]);
    let next = sh_git(&repo, &["rev-parse", "HEAD"]);
    let increment = bundle_of(&repo, &["refs/heads/feature/x", &format!("^{base}")]);
    hub.serve("/v1/machines/transfers/sync00001", increment.clone());
    let sync = order(json!({
        "type": "tree.sync", "id": "op-2", "treeId": "tree-1", "branch": "feature/x", "from": base, "head": next,
        "path": "/v1/machines/transfers/sync00001", "token": TOKEN, "size": increment.len(),
        "sha256": sha(&increment), "fastForward": true
    }));
    let synced = trees.run(&sync, &never_busy);
    let done = ok(&synced);
    assert_eq!(done.fetched, Some(1));
    assert_eq!(done.fast_forwarded, Some(false));
    let report = done.tree.as_ref().unwrap();
    assert_eq!(report.synced_commit.as_deref(), Some(next.as_str()));
    assert_eq!(sh_git(&folder, &["rev-parse", "refs/cuck/canonical/feature/x"]), next);
    // The same sync again: the tree's synced commit moved, so the hub's `from` is stale.
    assert_eq!(refusal(&trees.run(&sync, &never_busy)), TreeRefusal::Changed);

    // wipe: dirty without discard → dirty; a head other than expectHead → changed even WITH discard (A-F1);
    // a session in it → busy; then the real one.
    let wipe = |discard: bool, expect: Option<&str>| {
        order(
            json!({ "type": "tree.wipe", "id": "op-4", "treeId": "tree-1", "discard": discard,
                      "expectHead": expect }),
        )
    };
    assert_eq!(refusal(&trees.run(&wipe(false, None), &never_busy)), TreeRefusal::Dirty);
    assert_eq!(
        refusal(&trees.run(&wipe(true, Some(&next)), &never_busy)),
        TreeRefusal::Changed
    );
    let busy = |at: &Path| at == folder.as_path();
    assert_eq!(refusal(&trees.run(&wipe(true, Some(&base)), &busy)), TreeRefusal::Busy);
    assert!(folder.exists());
    let wiped = trees.run(&wipe(true, Some(&base)), &never_busy);
    assert!(ok(&wiped).tree.is_none());
    assert!(!folder.exists());
    // The source the link pointed at is untouched.
    assert!(source.join("RawAssets/disc1.iso").exists());
    assert_eq!(trees.inventory().trees.len(), 0);
    // A wipe of a tree no longer here: not_cuck_tree.
    assert_eq!(
        refusal(&trees.run(&wipe(true, None), &never_busy)),
        TreeRefusal::NotCuckTree
    );
    for dir in [work, repo, source] {
        let _ = fs::remove_dir_all(dir);
    }
}

#[cfg(unix)]
#[test]
fn a_forged_wipe_deletes_nothing() {
    use std::os::unix::fs::symlink;
    let work = temp("forged");
    let trees = device(&work, None);
    let root = trees.root().to_path_buf();
    let wipe = |tree: &str| {
        order(
            json!({ "type": "tree.wipe", "id": "op-9", "treeId": tree, "discard": true, "expectHead": null,
                      "folder": "/etc", "path": "/etc" }),
        )
    };

    // 1. A repository in the trees folder WITHOUT cuck.tree (a lane-less clone someone made by hand).
    let plain = root.join("p1").join("plain");
    fs::create_dir_all(&plain).unwrap();
    sh_git(&plain, &["init", "-q"]);
    assert_eq!(
        refusal(&trees.run(&wipe("plain"), &never_busy)),
        TreeRefusal::NotCuckTree
    );
    assert!(plain.join(".git").exists());

    // 2. A repository OUTSIDE the trees folder that says cuck.tree = outside-1, reached through a symlinked project
    //    folder and through a symlinked tree folder.
    let outside_parent = temp("outside");
    let outside = outside_parent.join("victim");
    fs::create_dir_all(&outside).unwrap();
    sh_git(&outside, &["init", "-q"]);
    sh_git(&outside, &["config", "--local", "cuck.tree", "outside-1"]);
    fs::write(outside.join("precious.txt"), "keep me").unwrap();
    symlink(&outside_parent, root.join("linked-project")).unwrap();
    fs::create_dir_all(root.join("p2")).unwrap();
    symlink(&outside, root.join("p2").join("linked-tree")).unwrap();
    assert_eq!(
        refusal(&trees.run(&wipe("outside-1"), &never_busy)),
        TreeRefusal::NotCuckTree
    );
    assert!(outside.join("precious.txt").exists());
    // None of them is listed either.
    assert_eq!(trees.inventory().trees.len(), 0);

    // 3. A tree whose `.git` is a link to another repository's (a worktree-style gitfile is not a tree of ours).
    let gitlink = root.join("p3").join("gitlink");
    fs::create_dir_all(&gitlink).unwrap();
    symlink(outside.join(".git"), gitlink.join(".git")).unwrap();
    assert_eq!(
        refusal(&trees.run(&wipe("outside-1"), &never_busy)),
        TreeRefusal::NotCuckTree
    );
    assert!(outside.join(".git").exists());

    // 4. A malformed id never reaches the disk.
    assert_eq!(refusal(&trees.run(&wipe("../../etc"), &never_busy)), TreeRefusal::Error);
    let _ = fs::remove_dir_all(work);
    let _ = fs::remove_dir_all(outside_parent);
}

#[test]
fn orders_that_move_bytes_need_a_transport_and_a_well_formed_order() {
    let work = temp("orders");
    let (repo, base) = canonical();
    let bytes = bundle_of(&repo, &["refs/heads/feature/x"]);
    // No transport: create is refused (and not announced), nothing is made.
    let frames_only = device(&work, None);
    assert!(!frames_only.moves_bytes());
    assert_eq!(
        refusal(&frames_only.run(&create_order(&base, &base, &bytes, None), &never_busy)),
        TreeRefusal::Error
    );
    assert!(fs::read_dir(frames_only.root()).unwrap().next().is_none());
    // With one: every malformed field is refused before anything is fetched.
    let hub = Arc::new(FakeHub::default());
    let trees = device(&work, Some(Arc::clone(&hub)));
    for (key, value) in [
        ("path", json!("/v1/elsewhere/x")),
        ("path", json!("https://evil.example/v1/machines/transfers/abcdefgh")),
        ("token", json!("short")),
        ("branch", json!("-x")),
        ("folder", json!(format!("{PROJECT}/../x"))),
        ("folder", json!("other-project/feature_x")),
        ("folder", json!(format!("{PROJECT}/a/b"))),
        ("head", json!("HEAD")),
        ("size", json!(0)),
        ("sha256", json!("zz")),
        ("projectId", json!("../p")),
    ] {
        let mut bad_order = create_order(&base, &base, &bytes, None);
        bad_order.insert(key.to_owned(), value.clone());
        let result = trees.run(&bad_order, &never_busy);
        assert_eq!(refusal(&result), TreeRefusal::Error, "{key} = {value}");
    }
    assert!(hub.uploads.lock().unwrap().is_empty());
    // A bundle that does not match its hash is refused and leaves no folder.
    hub.serve("/v1/machines/transfers/create0001", b"not the bundle".to_vec());
    let mut wrong = create_order(&base, &base, &bytes, None);
    wrong.insert("size".into(), json!(14));
    assert_eq!(refusal(&trees.run(&wrong, &never_busy)), TreeRefusal::Error);
    assert!(!trees.root().join(PROJECT).join("feature_x").exists());
    // A clone that lands elsewhere than `head` is refused and removed.
    hub.serve("/v1/machines/transfers/create0001", bytes.clone());
    let other = "a".repeat(40);
    assert_eq!(
        refusal(&trees.run(&create_order(&base, &other, &bytes, None), &never_busy)),
        TreeRefusal::Error
    );
    assert!(!trees.root().join(PROJECT).join("feature_x").exists());
    let _ = fs::remove_dir_all(work);
    let _ = fs::remove_dir_all(repo);
}

#[test]
fn a_lane_clones_and_pushes_over_the_hubs_https_through_the_transport() {
    use super::super::transfers::{TransferConfig, collect_https, finish_clone_https, prepare_clone_https};
    let session = temp("session");
    let (repo, base) = canonical();
    let hub = FakeHub::default();
    let config = TransferConfig {
        data_folder: ".cuck".to_owned(),
    };
    let bytes = bundle_of(&repo, &["refs/heads/feature/x"]);
    hub.serve("/v1/machines/transfers/lane00001", bytes.clone());
    let clone = order(json!({
        "type": "lane.clone", "id": "t1", "laneId": "l1", "path": "/v1/machines/transfers/lane00001",
        "token": TOKEN, "branch": "feature/x", "folder": "lane-a", "base": base, "head": base,
        "size": bytes.len(), "sha256": sha(&bytes)
    }));
    let prepared = prepare_clone_https(&hub, &config, &session, &clone, Some("lane-a")).unwrap();
    let head = finish_clone_https(&config, &session, &clone, &prepared, Some(("lane-a", "l1"))).unwrap();
    assert_eq!(head, base);
    let lane = session.join(".cuck/lanes/lane-a");
    assert_eq!(sh_git(&lane, &["config", "--local", "--get", "cuck.lane"]), "l1");
    assert!(fs::read_dir(session.join(".cuck/sync")).unwrap().next().is_none());
    // A commit in the lane goes back as base..branch over the same road.
    fs::write(lane.join("x.txt"), "x").unwrap();
    sh_git(&lane, &["add", "x.txt"]);
    sh_git(&lane, &["commit", "-q", "-m", "lane work"]);
    let push = order(json!({
        "type": "lane.push", "id": "t2", "laneId": "l1", "path": "/v1/machines/transfers/lane00002",
        "token": TOKEN, "branch": "feature/x", "base": base, "maxBytes": 1_048_576
    }));
    let collected = collect_https(&hub, &config, &session, &push, Some("l1")).unwrap();
    let (path, uploaded) = hub.uploads.lock().unwrap().pop().unwrap();
    assert_eq!(path, "/v1/machines/transfers/lane00002");
    assert_eq!(collected.sent, Some((uploaded.len() as u64, sha(&uploaded))));
    // A path that is not the hub's transfer endpoint, a short token or a forged bundle is refused.
    let mut elsewhere = clone.clone();
    elsewhere.insert("path".into(), json!("https://evil.example/x"));
    assert!(prepare_clone_https(&hub, &config, &session, &elsewhere, Some("lane-b")).is_err());
    let mut short = push.clone();
    short.insert("token".into(), json!("t"));
    assert!(collect_https(&hub, &config, &session, &short, Some("l1")).is_err());
    hub.serve("/v1/machines/transfers/lane00001", b"forged".to_vec());
    assert!(prepare_clone_https(&hub, &config, &session, &clone, Some("lane-c")).is_err());
    assert!(fs::read_dir(session.join(".cuck/sync")).unwrap().next().is_none());
    let _ = fs::remove_dir_all(session);
    let _ = fs::remove_dir_all(repo);
}
