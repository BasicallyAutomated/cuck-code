//! git through the `git` binary (`packages/tool-host/src/node/git.ts`), for parity with the Node host (and no
//! libgit2: its GPL-with-linking-exception licence is not on this template's list). An argument array, never a
//! shell; the scrubbed environment; no pager, no prompts, optional locks off. Refs are validated by the dispatcher
//! (never an option) and paths go after `--`. Commits skip the repository's hooks unless the host opts in
//! (`run_hooks`): hooks are code from the repository.

use std::collections::BTreeMap;
use std::io::{Read, Write as _};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};

use crate::cancel::Cancel;
use crate::diff::{DiffHunk, diff_hunks, parse_unified_diff};
use crate::fs::RootFs;
use crate::protocol::{ErrorCode, ToolError, ToolResult};
use crate::text::decode_text;

const STDERR_CAP: usize = 2_000;

#[derive(Debug, Clone)]
pub struct GitOptions {
    pub binary: String,
    /// The scrubbed environment git runs with.
    pub env: BTreeMap<String, String>,
    pub max_output_bytes: usize,
    /// Run the repository's commit hooks (default false: `--no-verify`).
    pub run_hooks: bool,
}

pub struct Git {
    fs: RootFs,
    options: GitOptions,
}

struct Run {
    stdout: String,
    stderr: String,
    code: Option<i32>,
}

fn state(code: char) -> &'static str {
    match code {
        '.' => "unmodified",
        'A' => "added",
        'D' => "deleted",
        'R' => "renamed",
        'C' => "copied",
        'U' => "conflicted",
        _ => "modified",
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Commit {
    sha: String,
    short_sha: String,
    subject: String,
    body: String,
    author: String,
    date: String,
}

impl Git {
    #[must_use]
    pub fn new(fs: RootFs, options: GitOptions) -> Self {
        Self { fs, options }
    }

    fn run(&self, args: &[String], cancel: &Cancel, stdin: Option<&str>) -> ToolResult<Run> {
        let mut command = Command::new(&self.options.binary);
        command
            .args(["-c", "core.quotepath=off", "-c", "color.ui=false", "--no-pager"])
            .args(args)
            .current_dir(self.fs.root())
            .env_clear()
            .envs(&self.options.env)
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt as _;
            command.creation_flags(0x0800_0000);
        }
        let mut child = command.spawn().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                ToolError::new(ErrorCode::Unsupported, "git is not installed on this host")
            } else {
                ToolError::new(ErrorCode::IoError, format!("cannot start git: {error}"))
            }
        })?;
        let input = stdin.unwrap_or("").to_owned();
        if let Some(mut pipe) = child.stdin.take() {
            std::thread::spawn(move || {
                let _ = pipe.write_all(input.as_bytes());
            });
        }
        let cap = self.options.max_output_bytes.saturating_mul(4);
        let stdout = child.stdout.take().map(|mut pipe| {
            std::thread::spawn(move || {
                let mut kept = Vec::new();
                let mut buffer = vec![0u8; 16 * 1024];
                while let Ok(read) = pipe.read(&mut buffer) {
                    if read == 0 {
                        break;
                    }
                    if kept.len() < cap {
                        kept.extend_from_slice(&buffer[..read]);
                    }
                }
                kept
            })
        });
        let stderr = child.stderr.take().map(|mut pipe| {
            std::thread::spawn(move || {
                let mut kept = Vec::new();
                let _ = pipe.read_to_end(&mut kept);
                kept
            })
        });
        let status = loop {
            if let Some(status) = child
                .try_wait()
                .map_err(|error| ToolError::new(ErrorCode::IoError, error.to_string()))?
            {
                break status;
            }
            if cancel.wait(Duration::from_millis(15)).is_some() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(ToolError::new(ErrorCode::Cancelled, "the call was cancelled"));
            }
        };
        let stdout = stdout.and_then(|handle| handle.join().ok()).unwrap_or_default();
        let stderr = stderr.and_then(|handle| handle.join().ok()).unwrap_or_default();
        let stderr: String = String::from_utf8_lossy(&stderr).chars().take(STDERR_CAP).collect();
        Ok(Run {
            stdout: String::from_utf8_lossy(&stdout).into_owned(),
            stderr,
            code: status.code(),
        })
    }

    fn git(&self, args: &[&str], cancel: &Cancel, stdin: Option<&str>) -> ToolResult<String> {
        let owned: Vec<String> = args.iter().map(|arg| (*arg).to_owned()).collect();
        self.git_owned(&owned, cancel, stdin)
    }

    fn git_owned(&self, args: &[String], cancel: &Cancel, stdin: Option<&str>) -> ToolResult<String> {
        let run = self.run(args, cancel, stdin)?;
        if run.code == Some(0) {
            return Ok(run.stdout);
        }
        if run.stderr.to_lowercase().contains("not a git repository") {
            return Err(ToolError::new(
                ErrorCode::NotARepository,
                "the project root is not inside a git repository",
            ));
        }
        Err(ToolError::new(
            ErrorCode::GitError,
            format!("git {} failed", args.first().map_or("", String::as_str)),
        )
        .with("stderr", run.stderr.trim())
        .with("exitCode", run.code.unwrap_or(-1)))
    }

    /// # Errors
    /// `not_a_repository`, `git_error`, `unsupported`, `cancelled`.
    pub fn status(&self, cancel: &Cancel) -> ToolResult<Value> {
        let raw = self.git(
            &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"],
            cancel,
            None,
        )?;
        let mut branch: Option<String> = None;
        let mut head: Option<String> = None;
        let mut upstream: Option<String> = None;
        let (mut ahead, mut behind) = (0i64, 0i64);
        let mut files: Vec<Value> = Vec::new();
        let records: Vec<&str> = raw.split('\0').collect();
        let mut i = 0;
        while i < records.len() {
            let record = records[i];
            if let Some(oid) = record.strip_prefix("# branch.oid ") {
                head = (oid != "(initial)").then(|| oid.to_owned());
            } else if let Some(name) = record.strip_prefix("# branch.head ") {
                branch = (name != "(detached)").then(|| name.to_owned());
            } else if let Some(name) = record.strip_prefix("# branch.upstream ") {
                upstream = Some(name.to_owned());
            } else if let Some(counts) = record.strip_prefix("# branch.ab ") {
                let mut parts = counts.split(' ');
                ahead = parts
                    .next()
                    .and_then(|part| part.trim_start_matches('+').parse().ok())
                    .unwrap_or(0);
                behind = parts
                    .next()
                    .and_then(|part| part.trim_start_matches('-').parse().ok())
                    .unwrap_or(0);
            } else if record.starts_with("1 ") || record.starts_with("2 ") || record.starts_with("u ") {
                let parts: Vec<&str> = record.split(' ').collect();
                let xy: Vec<char> = parts.get(1).copied().unwrap_or("..").chars().collect();
                let field_count = if record.starts_with("1 ") {
                    8
                } else if record.starts_with("2 ") {
                    9
                } else {
                    10
                };
                let path = parts.get(field_count..).map(|rest| rest.join(" ")).unwrap_or_default();
                let conflicted = record.starts_with("u ");
                let mut entry = json!({
                    "path": path,
                    "index": if conflicted { "conflicted" } else { state(xy.first().copied().unwrap_or('.')) },
                    "worktree": if conflicted { "conflicted" } else { state(xy.get(1).copied().unwrap_or('.')) },
                });
                if record.starts_with("2 ") {
                    entry["oldPath"] = json!(records.get(i + 1).copied().unwrap_or(""));
                    i += 1;
                }
                files.push(entry);
            } else if let Some(path) = record.strip_prefix("? ") {
                files.push(json!({ "path": path, "index": "untracked", "worktree": "untracked" }));
            }
            i += 1;
        }
        let clean = files.is_empty();
        Ok(json!({
            "branch": branch, "head": head, "upstream": upstream,
            "ahead": ahead, "behind": behind, "files": files, "clean": clean,
        }))
    }

    /// # Errors
    /// As `status`.
    pub fn diff(
        &self,
        path: Option<&str>,
        staged: bool,
        base: Option<&str>,
        context_lines: usize,
        cancel: &Cancel,
    ) -> ToolResult<Value> {
        let mut args: Vec<String> = ["diff", "--no-color", "--no-ext-diff", "-M"]
            .iter()
            .map(|arg| (*arg).to_owned())
            .collect();
        args.push(format!("-U{context_lines}"));
        if staged {
            args.push("--cached".to_owned());
        } else if let Some(base) = base {
            args.push(base.to_owned());
        }
        args.push("--".to_owned());
        let path = path.filter(|path| *path != ".");
        if let Some(path) = path {
            args.push(path.to_owned());
        }
        let raw = self.git_owned(&args, cancel, None)?;
        let truncated = raw.len() > self.options.max_output_bytes;
        let text = if truncated {
            cut_at_char(&raw, self.options.max_output_bytes)
        } else {
            raw.as_str()
        };
        let mut files: Vec<Value> = parse_unified_diff(text)
            .into_iter()
            .map(|file| {
                let status = match (&file.old_path, &file.new_path) {
                    (None, _) => "added",
                    (_, None) => "deleted",
                    (Some(old), Some(new)) if old != new => "renamed",
                    _ => "modified",
                };
                let path = file
                    .new_path
                    .clone()
                    .or_else(|| file.old_path.clone())
                    .unwrap_or_default();
                let mut entry = json!({ "path": path, "status": status, "binary": file.binary, "hunks": file.hunks });
                if status == "renamed" {
                    entry["oldPath"] = json!(file.old_path);
                }
                entry
            })
            .collect();
        if !staged && base.is_none() {
            let mut args = vec!["ls-files", "--others", "--exclude-standard", "-z", "--"];
            if let Some(path) = path {
                args.push(path);
            }
            let untracked = self.git(&args, cancel, None)?;
            for path in untracked.split('\0').filter(|path| !path.is_empty()) {
                let bytes = self.fs.read_file(path).unwrap_or_default();
                let decoded = decode_text(&bytes);
                let hunks: Vec<DiffHunk> = decoded
                    .as_ref()
                    .map(|text| diff_hunks("", &text.text, context_lines))
                    .unwrap_or_default();
                files.push(json!({ "path": path, "status": "added", "binary": decoded.is_none(), "hunks": hunks }));
            }
        }
        Ok(json!({ "files": files, "truncated": truncated }))
    }

    /// # Errors
    /// As `status`.
    pub fn commit(
        &self,
        message: &str,
        paths: Option<&[String]>,
        allow_empty: bool,
        cancel: &Cancel,
    ) -> ToolResult<Value> {
        let mut add: Vec<String> = vec!["add".into(), "-A".into(), "--".into()];
        add.extend(paths.unwrap_or_default().iter().cloned());
        self.git_owned(&add, cancel, None)?;
        let mut args: Vec<&str> = vec!["commit"];
        if !self.options.run_hooks {
            args.push("--no-verify");
        }
        args.push("--file=-");
        if allow_empty {
            args.push("--allow-empty");
        }
        self.git(&args, cancel, Some(message))?;
        let commits = self.log_commits(None, None, 1, cancel)?;
        let Some(commit) = commits.into_iter().next() else {
            return Err(ToolError::new(ErrorCode::GitError, "the commit is not in the log"));
        };
        let status = self.status(cancel)?;
        Ok(json!({ "commit": commit, "branch": status["branch"] }))
    }

    /// # Errors
    /// As `status`.
    pub fn branches(&self, cancel: &Cancel) -> ToolResult<Value> {
        let raw = self.git(
            &[
                "for-each-ref",
                "--format=%(refname:short)%00%(objectname)%00%(HEAD)",
                "refs/heads",
            ],
            cancel,
            None,
        )?;
        let branches: Vec<Value> = raw
            .split('\n')
            .filter(|line| !line.is_empty())
            .map(|line| {
                let mut parts = line.split('\0');
                let name = parts.next().unwrap_or("");
                let head = parts.next().unwrap_or("");
                let mark = parts.next().unwrap_or("");
                json!({ "name": name, "current": mark == "*", "head": head })
            })
            .collect();
        let current = branches
            .iter()
            .find(|branch| branch["current"] == true)
            .map(|branch| branch["name"].clone());
        Ok(json!({ "current": current, "branches": branches }))
    }

    /// # Errors
    /// As `status`.
    pub fn create_branch(&self, name: &str, from: Option<&str>, switch: bool, cancel: &Cancel) -> ToolResult<Value> {
        let mut args = vec!["branch", "--no-track", name];
        if let Some(from) = from {
            args.push(from);
        }
        self.git(&args, cancel, None)?;
        if switch {
            return self.switch_branch(name, cancel);
        }
        let reference = format!("refs/heads/{name}");
        let head = self.git(&["rev-parse", "--verify", &reference], cancel, None)?;
        Ok(json!({ "name": name, "head": head.trim(), "current": false }))
    }

    /// # Errors
    /// As `status`.
    pub fn switch_branch(&self, name: &str, cancel: &Cancel) -> ToolResult<Value> {
        self.git(&["switch", "--no-guess", name], cancel, None)?;
        let head = self.git(&["rev-parse", "--verify", "HEAD"], cancel, None)?;
        Ok(json!({ "name": name, "head": head.trim(), "current": true }))
    }

    fn log_commits(
        &self,
        git_ref: Option<&str>,
        path: Option<&str>,
        limit: usize,
        cancel: &Cancel,
    ) -> ToolResult<Vec<Commit>> {
        let mut args: Vec<String> = vec![
            "log".into(),
            format!("-n{limit}"),
            "--format=%H%x00%h%x00%an <%ae>%x00%aI%x00%s%x00%b%x1e".into(),
        ];
        if let Some(git_ref) = git_ref {
            args.push(git_ref.to_owned());
        }
        args.push("--".into());
        if let Some(path) = path.filter(|path| *path != ".") {
            args.push(path.to_owned());
        }
        let raw = match self.git_owned(&args, cancel, None) {
            Ok(raw) => raw,
            Err(error)
                if error
                    .details
                    .as_ref()
                    .and_then(|details| details.get("stderr"))
                    .and_then(Value::as_str)
                    .is_some_and(|stderr| stderr.contains("does not have any commits")) =>
            {
                return Ok(Vec::new());
            }
            Err(error) => return Err(error),
        };
        Ok(raw
            .split('\u{1e}')
            .map(|record| record.strip_prefix('\n').unwrap_or(record))
            .filter(|record| !record.is_empty())
            .map(|record| {
                let mut parts = record.split('\0');
                let mut next = || parts.next().unwrap_or("").to_owned();
                let (sha, short_sha, author, date, subject) = (next(), next(), next(), next(), next());
                let body = next().trim().to_owned();
                Commit {
                    sha,
                    short_sha,
                    subject,
                    body,
                    author,
                    date,
                }
            })
            .collect())
    }

    /// # Errors
    /// As `status`.
    pub fn log(&self, git_ref: Option<&str>, path: Option<&str>, limit: usize, cancel: &Cancel) -> ToolResult<Value> {
        Ok(json!({ "commits": self.log_commits(git_ref, path, limit, cancel)? }))
    }

    /// The binary's path as configured (diagnostics).
    #[must_use]
    pub fn binary(&self) -> PathBuf {
        PathBuf::from(&self.options.binary)
    }
}

fn cut_at_char(text: &str, max: usize) -> &str {
    let mut end = max.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Valid branch and ref names (git check-ref-format, plus: never an option) — `isSafeRefName`. git's own
/// `.lock` check is case-sensitive too.
#[must_use]
#[allow(clippy::case_sensitive_file_extension_comparisons)]
pub fn is_safe_ref_name(name: &str) -> bool {
    !name.starts_with('-')
        && !name.starts_with('/')
        && !name.ends_with('/')
        && !name.ends_with('.')
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("//")
        && !name.contains("@{")
        && name != "@"
        && !name
            .chars()
            .any(|char| char <= ' ' || char == '\u{7f}' || "~^:?*[\\".contains(char))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ref_names_that_could_be_options_are_refused() {
        assert!(is_safe_ref_name("feature/x"));
        assert!(is_safe_ref_name("main"));
        for bad in [
            "-D", "--orphan", "a..b", "a b", "a~1", "x.lock", "@", "a@{1}", "/a", "a/", "a//b", "a:b",
        ] {
            assert!(!is_safe_ref_name(bad), "{bad}");
        }
    }
}
