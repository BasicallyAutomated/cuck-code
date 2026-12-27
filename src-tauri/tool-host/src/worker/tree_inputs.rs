//! Local inputs of a working tree on the Rust worker (devices D7), the mirror of
//! `packages/tool-host/src/node/tree-inputs.ts`: the gitignored paths a project declares its trees need, linked (or
//! copied) into a NEW tree from a source folder. The built-in worker keeps no sources of its own (no CLI): the
//! server keeps them and sends one with each `tree.create` (`TreeCreateMessage.source`), never stored here.
//!
//! Rules (the TypeScript linker's, plus the device's own refusal of what the server sent):
//!  - A declared path is relative to the repository's root (no `..`, never `.git`); globs (`*`, `?`, `**`) expand
//!    against the SOURCE folder, each match linked at the same relative place. A match is never descended into.
//!  - A path the source does not hold, a glob with no match, no source at all, or a location the deny list refuses
//!    is MISSING: reported, never an error, and the tree is made anyway.
//!  - Every folder the server sent (`root`, each `paths` folder) and every resolved location under them is checked
//!    with [`crate::input_sources`] on the path as sent AND its real path (symlinks resolved): a source pointing at
//!    `/etc`, at a `.ssh`, or at this worker's own data folder never reaches a tree, whatever the server checked.
//!    A folder linked WHOLE (a `paths` folder, each `<root>/<input>`) is also refused when it HOLDS such a folder
//!    (`/var`, a home, `C:\ProgramData`; or any folder with a `.ssh`, keyring or browser profile in it or one level
//!    down): [`SourceRules::allows_location`] (review F1).
//!  - A path the tree already holds is left as it is and counts as provided.
//!  - `link` makes a symlink to the source, `copy` copies it (symlinks inside kept as symlinks). Parents are made one
//!    at a time, refusing a symlinked or non-folder parent (a tracked `games -> ~/.config` would otherwise carry the
//!    link outside the tree): that input is missing.
//!  - Each link is written to the tree's `.git/info/exclude`, anchored, without a trailing slash (git treats a
//!    symlink as a file, so `.gitignore`'s `RawAssets/` would not cover the LINK and the tree would never be clean).

use std::fs::{self, OpenOptions};
use std::io::Write as _;
use std::path::{Path, PathBuf};

use crate::input_sources::{InputSourcePlatform, held_runs, input_location_refusal, input_source_refusal};
use crate::protocol15::{TreeInputMode, TreeInputOrder, TreeInputSourceOrder};

const DEFAULT_MAX_ENTRIES: i64 = 100_000;

/// What the device refuses as a source location: its platform and its own data folders.
#[derive(Debug, Clone)]
pub struct SourceRules {
    pub platform: InputSourcePlatform,
    pub own_data_dirs: Vec<String>,
}

impl SourceRules {
    /// This device's rules: its platform, and the folders it must never link from.
    #[must_use]
    pub fn for_this_device(own_data_dirs: &[PathBuf]) -> Self {
        Self {
            platform: InputSourcePlatform::current(),
            own_data_dirs: own_data_dirs
                .iter()
                .map(|dir| dir.to_string_lossy().into_owned())
                .collect(),
        }
    }

    /// Whether `location` may be read: allowed on the path as written AND on its real path (when it exists).
    #[must_use]
    pub fn allows(&self, location: &Path) -> bool {
        let written = location.to_string_lossy();
        if input_source_refusal(&written, self.platform, &self.own_data_dirs).is_some() {
            return false;
        }
        match fs::canonicalize(location) {
            Ok(real) => input_source_refusal(&real.to_string_lossy(), self.platform, &self.own_data_dirs).is_none(),
            // Not there (yet): nothing to launder through.
            Err(_) => true,
        }
    }

    /// Whether `location` may be linked (or copied) into a tree WHOLE (review F1): a per-input folder and each
    /// `<root>/<input>`. Refused when it is refused or holds a refused folder, on the path as written and on its real
    /// path (`input_location_refusal`), and when the folder holds a credential, keyring or browser folder itself or
    /// one level down whatever its name (a home under `/srv/users/riley`, the folder of homes).
    #[must_use]
    pub fn allows_location(&self, location: &Path) -> bool {
        // Everything a source refuses first (the same check a root gets), then what only a linked folder must not hold.
        if !self.allows(location) {
            return false;
        }
        let written = location.to_string_lossy();
        if input_location_refusal(&written, self.platform, &self.own_data_dirs).is_some() {
            return false;
        }
        match fs::canonicalize(location) {
            Ok(real) => {
                input_location_refusal(&real.to_string_lossy(), self.platform, &self.own_data_dirs).is_none()
                    && !holds_forbidden(&real)
            }
            Err(_) => true,
        }
    }
}

/// The most child folders [`holds_forbidden`] looks into (a folder with more is checked for its first ones only).
const HELD_CHILDREN_MAX: usize = 4_096;

/// Whether folder `dir` holds a credential, keyring or browser folder (`.ssh`, `.local/share/keyrings`,
/// `.config/google-chrome`, …) directly or in one of its child folders: what a home looks like, wherever it is.
fn holds_forbidden(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let runs = held_runs();
    let holds = |at: &Path| {
        runs.iter()
            .any(|run| exists(&run.iter().fold(at.to_path_buf(), |path, part| path.join(part))))
    };
    if holds(dir) {
        return true;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|child| child.is_dir())
        .take(HELD_CHILDREN_MAX)
        .any(|child| holds(&child))
}

/// What a tree got: declared inputs provided (linked, copied or already there) and those it could not get.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct InputsOutcome {
    pub linked: Vec<String>,
    pub missing: Vec<String>,
}

/// A declared path is safe to place in a tree (the contract's `isWorktreeInputPath`).
#[must_use]
pub fn is_safe_input_path(value: &str) -> bool {
    if value.is_empty() || value.chars().count() > 400 || value.contains('\0') || value.contains('\\') {
        return false;
    }
    let bytes = value.as_bytes();
    if value.starts_with('/') || (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':') {
        return false;
    }
    let mut parts = value.split('/');
    let first_ok = parts.clone().next() != Some(".git");
    first_ok && parts.all(|part| !part.is_empty() && part != "." && part != "..")
}

fn is_glob(value: &str) -> bool {
    value.contains('*') || value.contains('?')
}

/// One glob segment (`*`, `?`, literals) against a whole name.
fn segment_matches(pattern: &[char], name: &[char]) -> bool {
    match (pattern.first(), name.first()) {
        (None, None) => true,
        (Some('*'), _) => {
            segment_matches(&pattern[1..], name) || (!name.is_empty() && segment_matches(pattern, &name[1..]))
        }
        (Some('?'), Some(_)) => segment_matches(&pattern[1..], &name[1..]),
        (Some(want), Some(have)) if want == have => segment_matches(&pattern[1..], &name[1..]),
        _ => false,
    }
}

fn exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

fn list(dir: &Path, budget: &mut i64) -> Vec<(String, bool)> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out: Vec<(String, bool)> = entries
        .flatten()
        .map(|entry| {
            let is_dir = entry.file_type().is_ok_and(|kind| kind.is_dir());
            (entry.file_name().to_string_lossy().into_owned(), is_dir)
        })
        .collect();
    *budget -= out.len() as i64;
    out.sort();
    out
}

/// The relative paths under `root` matching `pattern` (`**` = any number of folders). `.git` is never entered, a match
/// is never descended into, and the walk stops when the budget is spent.
fn expand(root: &Path, pattern: &[&str], budget: &mut i64) -> Vec<String> {
    fn walk(dir: &Path, rel: &[String], rest: &[&str], budget: &mut i64, found: &mut Vec<String>) {
        let Some((head, tail)) = rest.split_first() else {
            found.push(rel.join("/"));
            return;
        };
        if *head == "**" {
            walk(dir, rel, tail, budget, found);
            for (name, is_dir) in list(dir, budget) {
                if *budget <= 0 {
                    return;
                }
                if is_dir && name != ".git" {
                    let mut next = rel.to_vec();
                    next.push(name.clone());
                    walk(&dir.join(&name), &next, rest, budget, found);
                }
            }
            return;
        }
        if !is_glob(head) {
            if exists(&dir.join(head)) {
                let mut next = rel.to_vec();
                next.push((*head).to_owned());
                walk(&dir.join(head), &next, tail, budget, found);
            }
            return;
        }
        let pattern: Vec<char> = head.chars().collect();
        for (name, is_dir) in list(dir, budget) {
            if *budget <= 0 {
                return;
            }
            let chars: Vec<char> = name.chars().collect();
            if name == ".git" || !segment_matches(&pattern, &chars) || (!tail.is_empty() && !is_dir) {
                continue;
            }
            let mut next = rel.to_vec();
            next.push(name.clone());
            walk(&dir.join(&name), &next, tail, budget, found);
        }
    }
    let mut found = Vec::new();
    walk(root, &[], pattern, budget, &mut found);
    found.sort();
    found.dedup();
    let unique = found.clone();
    // A match inside another match is covered by the outer one (linked whole).
    found
        .into_iter()
        .filter(|candidate| {
            !unique
                .iter()
                .any(|other| other != candidate && candidate.starts_with(&format!("{other}/")))
        })
        .collect()
}

fn join_rel(base: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(base.to_path_buf(), |path, part| path.join(part))
}

/// The source places of one declared input: (relative place in the tree, absolute source) pairs, each allowed.
/// `None` when the input cannot be provided at all.
fn sources_of(
    input: &str,
    source: &TreeInputSourceOrder,
    root: Option<&Path>,
    rules: &SourceRules,
) -> Option<Vec<(String, PathBuf)>> {
    if let Some(own) = source.paths.get(input) {
        let own = PathBuf::from(own);
        return (!is_glob(input) && exists(&own) && rules.allows_location(&own)).then(|| vec![(input.to_owned(), own)]);
    }
    let root = root?;
    let found = if is_glob(input) {
        let segments: Vec<&str> = input.split('/').collect();
        let mut budget = DEFAULT_MAX_ENTRIES;
        expand(root, &segments, &mut budget)
            .into_iter()
            .map(|rel| {
                let at = join_rel(root, &rel);
                (rel, at)
            })
            .collect::<Vec<_>>()
    } else {
        let at = join_rel(root, input);
        if exists(&at) {
            vec![(input.to_owned(), at)]
        } else {
            Vec::new()
        }
    };
    // Every resolved location is checked (a project declaring `.ssh` must not reach `<source>/.ssh`; a link inside
    // the source must not launder `/etc`): one refused location makes the input missing.
    if found.is_empty() || found.iter().any(|(_, at)| !rules.allows_location(at)) {
        return None;
    }
    Some(found)
}

/// Makes the tree's own folders down to `target`'s parent, one at a time; false when one that exists is a symlink or
/// not a folder.
fn own_parents(tree: &Path, rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    let mut at = tree.to_path_buf();
    for part in &parts[..parts.len().saturating_sub(1)] {
        at.push(part);
        match fs::symlink_metadata(&at) {
            Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {}
            Ok(_) => return false,
            Err(_) => {
                if fs::create_dir(&at).is_err() {
                    return false;
                }
            }
        }
    }
    true
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(from)?;
    if meta.file_type().is_symlink() {
        return make_link(&fs::read_link(from)?, to, from.is_dir());
    }
    if meta.is_dir() {
        fs::create_dir(to)?;
        for entry in fs::read_dir(from)?.flatten() {
            copy_tree(&entry.path(), &to.join(entry.file_name()))?;
        }
        return Ok(());
    }
    if exists(to) {
        return Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "exists"));
    }
    fs::copy(from, to).map(|_| ())
}

#[cfg(unix)]
fn make_link(target: &Path, at: &Path, _is_dir: bool) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, at)
}

#[cfg(windows)]
fn make_link(target: &Path, at: &Path, is_dir: bool) -> std::io::Result<()> {
    if is_dir {
        std::os::windows::fs::symlink_dir(target, at)
    } else {
        std::os::windows::fs::symlink_file(target, at)
    }
}

#[cfg(not(any(unix, windows)))]
fn make_link(_target: &Path, _at: &Path, _is_dir: bool) -> std::io::Result<()> {
    Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "no symlinks"))
}

/// Places one source at `rel` in the tree: `Ok(true)` placed, `Ok(false)` already there, `Err` not placed.
fn place(tree: &Path, rel: &str, from: &Path, mode: TreeInputMode) -> Result<bool, ()> {
    if !is_safe_input_path(rel) {
        return Err(());
    }
    let target = join_rel(tree, rel);
    if exists(&target) {
        return Ok(false);
    }
    if !own_parents(tree, rel) {
        return Err(());
    }
    let done = match mode {
        TreeInputMode::Copy => copy_tree(from, &target),
        TreeInputMode::Link => make_link(from, &target, from.is_dir()),
    };
    done.map(|()| true).map_err(|_| ())
}

/// Appends the links to the tree's `.git/info/exclude` (a real `.git` folder: the tree is its own repository).
fn add_excludes(tree: &Path, places: &[String]) {
    if places.is_empty() {
        return;
    }
    let git = tree.join(".git");
    if !fs::symlink_metadata(&git).is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink()) {
        return;
    }
    let info = git.join("info");
    match fs::symlink_metadata(&info) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {}
        Ok(_) => return,
        Err(_) => {
            if fs::create_dir(&info).is_err() {
                return;
            }
        }
    }
    let file = info.join("exclude");
    if fs::symlink_metadata(&file).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return;
    }
    let current = fs::read_to_string(&file).unwrap_or_default();
    let have: std::collections::HashSet<&str> = current.lines().map(str::trim).collect();
    let lines: Vec<String> = places
        .iter()
        .map(|place| format!("/{place}"))
        .filter(|line| !have.contains(line.as_str()))
        .collect();
    if lines.is_empty() {
        return;
    }
    let lead = if current.is_empty() || current.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    if let Ok(mut out) = OpenOptions::new().create(true).append(true).open(&file) {
        let _ = write!(out, "{lead}# cuck: local inputs (devices D7)\n{}\n", lines.join("\n"));
    }
}

/// Provides a new tree's declared inputs from the source the server sent (links first, then copies, as the
/// TypeScript worker does). Never fails: a gap is in `missing`.
#[must_use]
pub fn link_tree_inputs(
    tree: &Path,
    orders: &[TreeInputOrder],
    source: Option<&TreeInputSourceOrder>,
    rules: &SourceRules,
) -> InputsOutcome {
    let mut outcome = InputsOutcome::default();
    let mut excludes = Vec::new();
    // The root is a source only when the device allows it (as sent and as resolved).
    let root = source
        .and_then(|source| source.root.as_deref())
        .map(PathBuf::from)
        .filter(|root| rules.allows(root));
    for mode in [TreeInputMode::Link, TreeInputMode::Copy] {
        for order in orders.iter().filter(|order| order.mode == mode) {
            let input = order.path.as_str();
            let Some(source) = source.filter(|_| is_safe_input_path(input)) else {
                outcome.missing.push(input.to_owned());
                continue;
            };
            let Some(places) = sources_of(input, source, root.as_deref(), rules) else {
                outcome.missing.push(input.to_owned());
                continue;
            };
            let mut provided = true;
            for (rel, from) in places {
                match place(tree, &rel, &from, mode) {
                    Ok(true) if mode == TreeInputMode::Link => excludes.push(rel),
                    Ok(_) => {}
                    Err(()) => provided = false,
                }
            }
            if provided {
                outcome.linked.push(input.to_owned());
            } else {
                outcome.missing.push(input.to_owned());
            }
        }
    }
    add_excludes(tree, &excludes);
    outcome
}

/// The declared inputs a tree lacks NOW: a plain path that is not there (a dangling link counts as not there), or a
/// glob with no match in the tree.
#[must_use]
pub fn missing_tree_inputs(tree: &Path, inputs: &[String]) -> Vec<String> {
    inputs
        .iter()
        .filter(|input| {
            if !is_safe_input_path(input) {
                return true;
            }
            if !is_glob(input) {
                return fs::metadata(join_rel(tree, input)).is_err();
            }
            let segments: Vec<&str> = input.split('/').collect();
            let mut budget = DEFAULT_MAX_ENTRIES;
            expand(tree, &segments, &mut budget).is_empty()
        })
        .cloned()
        .collect()
}

#[cfg(test)]
#[path = "tree_inputs_tests.rs"]
mod tests;
