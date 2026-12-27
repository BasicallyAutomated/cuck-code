//! Walking the project the way ripgrep does by default (`packages/tool-host/src/host/walk.ts`): `.git` never
//! entered, hidden entries skipped unless asked, `.gitignore` files honoured (each applies below its directory; `!`
//! re-includes, a trailing `/` matches directories only, a `/` inside anchors the pattern), symlinks not followed.
//! Depth first, directories before files, each level sorted by name.

use regex::Regex;

use crate::cancel::Cancel;
use crate::fs::{EntryKind, RootFs};
use crate::glob::glob_to_regex;
use crate::policy::join_relative;
use crate::protocol::ToolResult;
use crate::text::decode_text;

#[derive(Debug, Clone)]
struct IgnoreRule {
    base: String,
    regex: Regex,
    negate: bool,
    dir_only: bool,
    anchored: bool,
}

fn parse_gitignore(text: &str, base: &str) -> Vec<IgnoreRule> {
    let mut rules = Vec::new();
    for raw in text.split('\n') {
        let raw = raw.strip_suffix('\r').unwrap_or(raw);
        // Trailing whitespace unless escaped.
        let mut line = raw.trim_end().to_owned();
        if raw.len() > line.len() && line.ends_with('\\') {
            raw[..=line.len()].clone_into(&mut line);
        }
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let negate = line.starts_with('!');
        if negate {
            line.remove(0);
        }
        if line.starts_with("\\#") || line.starts_with("\\!") {
            line.remove(0);
        }
        let dir_only = line.ends_with('/');
        if dir_only {
            line.pop();
        }
        let anchored = line.contains('/');
        if let Some(stripped) = line.strip_prefix('/') {
            line = stripped.to_string();
        }
        if line.is_empty() {
            continue;
        }
        rules.push(IgnoreRule {
            base: base.to_owned(),
            regex: glob_to_regex(&line),
            negate,
            dir_only,
            anchored,
        });
    }
    rules
}

#[derive(Debug, Clone, Default)]
struct IgnoreStack {
    rules: Vec<IgnoreRule>,
}

impl IgnoreStack {
    fn with(&self, rules: Vec<IgnoreRule>) -> Self {
        if rules.is_empty() {
            return self.clone();
        }
        let mut all = self.rules.clone();
        all.extend(rules);
        Self { rules: all }
    }

    fn ignored(&self, rel: &str, is_dir: bool) -> bool {
        let mut ignored = false;
        for rule in &self.rules {
            if rule.dir_only && !is_dir {
                continue;
            }
            let from_base = if rule.base == "." {
                Some(rel)
            } else {
                rel.strip_prefix(&rule.base).and_then(|rest| rest.strip_prefix('/'))
            };
            let Some(from_base) = from_base else { continue };
            let subject = if rule.anchored {
                from_base
            } else {
                from_base.rsplit('/').next().unwrap_or(from_base)
            };
            if rule.regex.is_match(subject) {
                ignored = !rule.negate;
            }
        }
        ignored
    }
}

fn read_ignore(fs: &RootFs, dir: &str) -> Vec<IgnoreRule> {
    let file = join_relative(dir, ".gitignore");
    match fs.lstat(&file) {
        Ok(Some(stat)) if stat.kind == EntryKind::File => {}
        _ => return Vec::new(),
    }
    match fs.read_file(&file).ok().as_deref().and_then(decode_text) {
        Some(decoded) => parse_gitignore(&decoded.text, dir),
        None => Vec::new(),
    }
}

/// Loads the .gitignore files from the root down to `dir` (so a walk starting below the root honours them).
fn ignores_above(fs: &RootFs, dir: &str) -> IgnoreStack {
    let mut stack = IgnoreStack::default();
    let parts: Vec<&str> = if dir == "." {
        Vec::new()
    } else {
        dir.split('/').collect()
    };
    for index in 0..parts.len() {
        let base = if index == 0 {
            ".".to_owned()
        } else {
            parts[..index].join("/")
        };
        stack = stack.with(read_ignore(fs, &base));
    }
    stack
}

#[derive(Debug, Clone, Copy)]
pub struct WalkOptions {
    pub include_hidden: bool,
    pub respect_gitignore: bool,
    /// Levels below `start` (1 = its own entries); None = unlimited.
    pub max_depth: Option<usize>,
    /// Yield directories and symlinks too (listing); default files only.
    pub all_kinds: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WalkEntry {
    pub rel: String,
    pub name: String,
    pub kind: EntryKind,
}

/// Walks below `start`, calling `visit` for each entry until it answers false (stop). Stops at a cancel too.
///
/// # Errors
/// What reading a directory fails with.
pub fn walk(
    fs: &RootFs,
    start: &str,
    options: WalkOptions,
    cancel: &Cancel,
    visit: &mut dyn FnMut(&WalkEntry) -> ToolResult<bool>,
) -> ToolResult<()> {
    let initial = if options.respect_gitignore {
        ignores_above(fs, start)
    } else {
        IgnoreStack::default()
    };
    walk_dir(fs, start, 1, &initial, options, cancel, visit).map(|_| ())
}

fn walk_dir(
    fs: &RootFs,
    dir: &str,
    depth: usize,
    inherited: &IgnoreStack,
    options: WalkOptions,
    cancel: &Cancel,
    visit: &mut dyn FnMut(&WalkEntry) -> ToolResult<bool>,
) -> ToolResult<bool> {
    if cancel.is_aborted() {
        return Ok(false);
    }
    let ignores = if options.respect_gitignore {
        inherited.with(read_ignore(fs, dir))
    } else {
        inherited.clone()
    };
    let mut entries = fs.read_dir(dir)?;
    entries.sort_by(|a, b| {
        let a_dir = a.kind == EntryKind::Dir;
        let b_dir = b.kind == EntryKind::Dir;
        b_dir.cmp(&a_dir).then_with(|| a.name.cmp(&b.name))
    });
    for entry in entries {
        if entry.name == ".git" {
            continue;
        }
        if !options.include_hidden && entry.name.starts_with('.') {
            continue;
        }
        let rel = join_relative(dir, &entry.name);
        if options.respect_gitignore && ignores.ignored(&rel, entry.kind == EntryKind::Dir) {
            continue;
        }
        let item = WalkEntry {
            rel: rel.clone(),
            name: entry.name.clone(),
            kind: entry.kind,
        };
        if entry.kind == EntryKind::Dir {
            if options.all_kinds && !visit(&item)? {
                return Ok(false);
            }
            if (options.max_depth.is_none_or(|max| depth < max))
                && !walk_dir(fs, &rel, depth + 1, &ignores, options, cancel, visit)?
            {
                return Ok(false);
            }
            continue;
        }
        if (entry.kind == EntryKind::File || options.all_kinds) && !visit(&item)? {
            return Ok(false);
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gitignore_rules_apply_below_their_directory() {
        let stack = IgnoreStack::default()
            .with(parse_gitignore(
                "ignored/\n*.log\n!keep.log\n/top.txt\n# comment\n",
                ".",
            ))
            .with(parse_gitignore("local.txt\n", "sub"));
        assert!(stack.ignored("ignored", true));
        assert!(!stack.ignored("ignored", false));
        assert!(stack.ignored("debug.log", false));
        assert!(stack.ignored("a/b/debug.log", false));
        assert!(!stack.ignored("keep.log", false));
        assert!(stack.ignored("top.txt", false));
        assert!(!stack.ignored("a/top.txt", false));
        assert!(stack.ignored("sub/local.txt", false));
        assert!(!stack.ignored("local.txt", false));
    }
}
