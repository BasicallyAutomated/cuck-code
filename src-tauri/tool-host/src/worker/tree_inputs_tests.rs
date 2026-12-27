//! A new tree's local inputs: linked or copied from the source the server sent, a symlinked parent refused, and every
//! source the deny list refuses (as sent, or through a symlink) reported missing with nothing linked.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::protocol15::{TreeInputMode, TreeInputOrder, TreeInputSourceOrder};

fn temp(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("cc-inputs-{tag}-{}-{nanos}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    fs::canonicalize(dir).unwrap()
}

fn link(path: &str) -> TreeInputOrder {
    TreeInputOrder {
        path: path.to_owned(),
        mode: TreeInputMode::Link,
    }
}

fn source(root: &Path) -> TreeInputSourceOrder {
    TreeInputSourceOrder {
        root: Some(root.display().to_string()),
        paths: BTreeMap::new(),
    }
}

fn rules(own: &[&Path]) -> SourceRules {
    SourceRules::for_this_device(&own.iter().map(|dir| dir.to_path_buf()).collect::<Vec<_>>())
}

/// A tree folder that is its own repository (so the exclude file has somewhere to go).
fn new_tree() -> PathBuf {
    let tree = temp("tree");
    fs::create_dir_all(tree.join(".git").join("info")).unwrap();
    tree
}

#[test]
fn inputs_are_linked_globbed_copied_and_excluded() {
    let src = temp("src");
    fs::create_dir_all(src.join("RawAssets")).unwrap();
    fs::write(src.join("RawAssets/d.iso"), "d").unwrap();
    fs::create_dir_all(src.join("games/a/disc")).unwrap();
    fs::create_dir_all(src.join("games/b/c/disc")).unwrap();
    fs::write(src.join("games/a/disc/x"), "x").unwrap();
    let elsewhere = temp("own-path");
    fs::write(elsewhere.join("big.pak"), "p").unwrap();
    let tree = new_tree();
    let mut sent = source(&src);
    sent.paths.insert(
        "data/big.pak".to_owned(),
        elsewhere.join("big.pak").display().to_string(),
    );
    let orders = [
        link("RawAssets"),
        link("games/**/disc"),
        link("data/big.pak"),
        TreeInputOrder {
            path: "RawAssets/d.iso".to_owned(),
            mode: TreeInputMode::Copy,
        },
        link("nothing-here"),
        link("../escape"),
        link(".git/hooks"),
    ];
    let outcome = link_tree_inputs(&tree, &orders, Some(&sent), &rules(&[]));
    assert_eq!(
        outcome.linked,
        vec!["RawAssets", "games/**/disc", "data/big.pak", "RawAssets/d.iso"]
    );
    assert_eq!(outcome.missing, vec!["nothing-here", "../escape", ".git/hooks"]);
    assert_eq!(fs::read_link(tree.join("RawAssets")).unwrap(), src.join("RawAssets"));
    assert_eq!(
        fs::read_link(tree.join("games/a/disc")).unwrap(),
        src.join("games/a/disc")
    );
    assert_eq!(
        fs::read_link(tree.join("games/b/c/disc")).unwrap(),
        src.join("games/b/c/disc")
    );
    assert_eq!(
        fs::read_link(tree.join("data/big.pak")).unwrap(),
        elsewhere.join("big.pak")
    );
    // The copy found its place already provided by the link (it lives under it): left as it is, still provided.
    let exclude = fs::read_to_string(tree.join(".git/info/exclude")).unwrap();
    for line in ["/RawAssets", "/games/a/disc", "/games/b/c/disc", "/data/big.pak"] {
        assert!(exclude.lines().any(|have| have == line), "{line} in {exclude}");
    }
    // Missing now: none of the provided; a dangling link counts as missing.
    let declared: Vec<String> = ["RawAssets", "games/**/disc", "nothing-here"].map(str::to_owned).to_vec();
    assert_eq!(missing_tree_inputs(&tree, &declared), vec!["nothing-here"]);
    fs::remove_dir_all(src.join("RawAssets")).unwrap();
    assert_eq!(missing_tree_inputs(&tree, &declared), vec!["RawAssets", "nothing-here"]);
    // No source at all: everything missing, nothing made.
    let bare = tree_dir_without_inputs();
    let none = link_tree_inputs(&bare, &[link("RawAssets")], None, &rules(&[]));
    assert_eq!(none.missing, vec!["RawAssets"]);
    assert!(fs::symlink_metadata(bare.join("RawAssets")).is_err());
    for dir in [src, elsewhere, tree, bare] {
        let _ = fs::remove_dir_all(dir);
    }
}

fn tree_dir_without_inputs() -> PathBuf {
    new_tree()
}

#[test]
fn a_copy_keeps_inner_symlinks_and_never_overwrites() {
    let src = temp("copy-src");
    fs::create_dir_all(src.join("assets/sub")).unwrap();
    fs::write(src.join("assets/sub/f"), "f").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink("sub/f", src.join("assets/alias")).unwrap();
    let tree = new_tree();
    fs::write(tree.join("kept"), "mine").unwrap();
    fs::write(src.join("kept"), "theirs").unwrap();
    let copy = |path: &str| TreeInputOrder {
        path: path.to_owned(),
        mode: TreeInputMode::Copy,
    };
    let outcome = link_tree_inputs(&tree, &[copy("assets"), copy("kept")], Some(&source(&src)), &rules(&[]));
    assert_eq!(outcome.linked, vec!["assets", "kept"]);
    assert_eq!(fs::read_to_string(tree.join("assets/sub/f")).unwrap(), "f");
    #[cfg(unix)]
    assert_eq!(
        fs::read_link(tree.join("assets/alias")).unwrap(),
        PathBuf::from("sub/f")
    );
    assert_eq!(fs::read_to_string(tree.join("kept")).unwrap(), "mine");
    // A copy is not a link: nothing excluded.
    assert!(
        !fs::read_to_string(tree.join(".git/info/exclude"))
            .unwrap_or_default()
            .contains("/assets")
    );
    let _ = fs::remove_dir_all(src);
    let _ = fs::remove_dir_all(tree);
}

#[cfg(unix)]
#[test]
fn a_symlinked_parent_in_the_tree_refuses_the_input() {
    let src = temp("parent-src");
    fs::create_dir_all(src.join("games/disc")).unwrap();
    let elsewhere = temp("parent-elsewhere");
    let tree = new_tree();
    // A tracked `games -> <elsewhere>` in the repository: linking games/disc would land OUTSIDE the tree.
    std::os::unix::fs::symlink(&elsewhere, tree.join("games")).unwrap();
    let outcome = link_tree_inputs(&tree, &[link("games/disc")], Some(&source(&src)), &rules(&[]));
    assert_eq!(outcome.missing, vec!["games/disc"]);
    assert!(fs::read_dir(&elsewhere).unwrap().next().is_none());
    // A FILE where a folder must be refuses it too.
    let tree2 = new_tree();
    fs::write(tree2.join("games"), "a file").unwrap();
    let outcome = link_tree_inputs(&tree2, &[link("games/disc")], Some(&source(&src)), &rules(&[]));
    assert_eq!(outcome.missing, vec!["games/disc"]);
    for dir in [src, elsewhere, tree, tree2] {
        let _ = fs::remove_dir_all(dir);
    }
}

#[cfg(target_os = "linux")]
#[test]
fn a_denied_source_is_refused_on_the_device_whatever_the_server_sent() {
    let tree = new_tree();
    let worker_data = temp("worker-data");
    fs::create_dir_all(worker_data.join("keys")).unwrap();
    fs::write(worker_data.join("keys/device.key"), "secret").unwrap();
    let laundering = temp("launder");
    std::os::unix::fs::symlink("/etc", laundering.join("RawAssets")).unwrap();
    std::os::unix::fs::symlink(&worker_data, laundering.join("assets")).unwrap();
    let home = temp("home");
    fs::create_dir_all(home.join(".ssh")).unwrap();
    fs::write(home.join(".ssh/id_ed25519"), "key").unwrap();
    let homes = temp("homes");
    fs::create_dir_all(homes.join("riley/.config/google-chrome")).unwrap();
    let rules = rules(&[&worker_data]);
    let cases: Vec<(TreeInputSourceOrder, &str)> = vec![
        // The source root itself, as sent: a system folder, the worker's own data folder.
        (
            TreeInputSourceOrder {
                root: Some("/etc".to_owned()),
                paths: BTreeMap::new(),
            },
            "ssh",
        ),
        (source(&worker_data), "keys"),
        // A per-path folder the deny list refuses.
        (
            TreeInputSourceOrder {
                root: None,
                paths: BTreeMap::from([("RawAssets".to_owned(), "/root".to_owned())]),
            },
            "RawAssets",
        ),
        // An allowed root whose declared input is a credential folder (`<source>/.ssh`).
        (source(&home), ".ssh"),
        // An allowed root whose input is a symlink to /etc, or to the worker's data: refused by its REAL path.
        (source(&laundering), "RawAssets"),
        (source(&laundering), "assets"),
        // The same, globbed.
        (source(&laundering), "Orig*"),
        // Review F1: a per-input folder that HOLDS a refused one is linked whole: the folder of homes, an ancestor of
        // /var/lib, the worker data's parent, a home anywhere (its `.ssh` one level down or right in it).
        (
            TreeInputSourceOrder {
                root: None,
                paths: BTreeMap::from([("cache".to_owned(), "/var".to_owned())]),
            },
            "cache",
        ),
        (
            TreeInputSourceOrder {
                root: None,
                paths: BTreeMap::from([("cache".to_owned(), worker_data.parent().unwrap().display().to_string())]),
            },
            "cache",
        ),
        (
            TreeInputSourceOrder {
                root: None,
                paths: BTreeMap::from([("cache".to_owned(), home.display().to_string())]),
            },
            "cache",
        ),
        (
            TreeInputSourceOrder {
                root: None,
                paths: BTreeMap::from([("cache".to_owned(), homes.display().to_string())]),
            },
            "cache",
        ),
        // The same through a root: `<homes>/<input>` is a home, `<homes>/*` matches one.
        (source(&homes), "riley"),
        (source(&homes), "*"),
    ];
    for (sent, input) in cases {
        let outcome = link_tree_inputs(&tree, &[link(input)], Some(&sent), &rules);
        assert_eq!(outcome.missing, vec![input.to_owned()], "{sent:?} {input}");
        assert_eq!(outcome.linked.len(), 0);
        let first = input.split('/').next().unwrap().trim_end_matches('*');
        assert!(
            fs::read_dir(&tree)
                .unwrap()
                .flatten()
                .all(|entry| !entry.file_name().to_string_lossy().starts_with(first) || first.is_empty()),
            "{input} reached the tree"
        );
    }
    // The same folders are fine when nothing forbids them: the rule is the deny list, not the symlink.
    let open = link_tree_inputs(
        &tree,
        &[link("keys")],
        Some(&source(&worker_data)),
        &SourceRules::for_this_device(&[]),
    );
    assert_eq!(open.linked, vec!["keys"]);
    // A plain folder of files, and a home's own game folder, are still linked.
    let discs = temp("discs");
    fs::create_dir_all(discs.join("RawAssets/disc1")).unwrap();
    let plain = link_tree_inputs(&tree, &[link("RawAssets")], Some(&source(&discs)), &rules);
    assert_eq!(plain.linked, vec!["RawAssets"]);
    for dir in [tree, worker_data, laundering, home, homes, discs] {
        let _ = fs::remove_dir_all(dir);
    }
}

#[test]
fn input_paths_follow_the_contract() {
    assert!(is_safe_input_path("RawAssets"));
    assert!(is_safe_input_path("games/**/disc"));
    for bad in [
        "",
        "/abs",
        "C:/x",
        "a/../b",
        "./a",
        ".git",
        ".git/hooks",
        "a\\b",
        "a//b",
    ] {
        assert!(!is_safe_input_path(bad), "{bad}");
    }
}
