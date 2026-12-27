//! Line diffs (`packages/tool-host/src/lib/diff.ts`): Myers' O(ND) algorithm over lines (after trimming the common
//! head and tail), hunks with context in unified-diff form, strict patch application (no fuzz) and a unified-diff
//! parser for git's output. Same hunks as the TypeScript reference, line for line.

use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

use crate::text::split_lines;

/// One hunk; `lines` keep their prefix: ` ` context, `-` removed, `+` added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub old_start: usize,
    pub old_lines: usize,
    pub new_start: usize,
    pub new_lines: usize,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Same,
    Del,
    Add,
}

#[derive(Debug, Clone)]
struct Op<'a> {
    kind: Kind,
    text: &'a str,
}

fn diff_lines<'a>(a: &[&'a str], b: &[&'a str]) -> Vec<Op<'a>> {
    let mut head = 0;
    while head < a.len() && head < b.len() && a[head] == b[head] {
        head += 1;
    }
    let mut tail = 0;
    while tail < a.len() - head && tail < b.len() - head && a[a.len() - 1 - tail] == b[b.len() - 1 - tail] {
        tail += 1;
    }
    let mut ops: Vec<Op<'a>> = a[..head].iter().map(|text| Op { kind: Kind::Same, text }).collect();
    ops.extend(myers(&a[head..a.len() - tail], &b[head..b.len() - tail]));
    ops.extend(a[a.len() - tail..].iter().map(|text| Op { kind: Kind::Same, text }));
    ops
}

// Myers' notation (a, b, n, m, x, y, k, d, v) keeps the algorithm checkable against the paper and the reference.
#[allow(clippy::many_single_char_names)]
fn myers<'a>(a: &[&'a str], b: &[&'a str]) -> Vec<Op<'a>> {
    let (n, m) = (a.len() as isize, b.len() as isize);
    if n == 0 {
        return b.iter().map(|text| Op { kind: Kind::Add, text }).collect();
    }
    if m == 0 {
        return a.iter().map(|text| Op { kind: Kind::Del, text }).collect();
    }
    let max = n + m;
    let offset = max;
    let width = (2 * max + 2) as usize;
    let mut v = vec![0isize; width];
    let mut trace: Vec<Vec<isize>> = Vec::new();
    let at = |vector: &[isize], k: isize| vector.get((offset + k) as usize).copied().unwrap_or(0);
    let mut found = false;
    let mut d = 0;
    while d <= max && !found {
        trace.push(v.clone());
        let mut k = -d;
        while k <= d {
            let mut x = if k == -d || (k != d && at(&v, k - 1) < at(&v, k + 1)) {
                at(&v, k + 1)
            } else {
                at(&v, k - 1) + 1
            };
            let mut y = x - k;
            while x < n && y < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            v[(offset + k) as usize] = x;
            if x >= n && y >= m {
                found = true;
                break;
            }
            k += 2;
        }
        d += 1;
    }
    let mut ops: Vec<Op<'a>> = Vec::new();
    let (mut x, mut y) = (n, m);
    for d in (0..trace.len() as isize).rev() {
        let vd = &trace[d as usize];
        let k = x - y;
        let prev_k = if k == -d || (k != d && at(vd, k - 1) < at(vd, k + 1)) {
            k + 1
        } else {
            k - 1
        };
        let prev_x = at(vd, prev_k);
        let prev_y = prev_x - prev_k;
        while x > prev_x && y > prev_y {
            x -= 1;
            y -= 1;
            ops.push(Op {
                kind: Kind::Same,
                text: a[x as usize],
            });
        }
        if d > 0 {
            if x == prev_x {
                y -= 1;
                ops.push(Op {
                    kind: Kind::Add,
                    text: b[y as usize],
                });
            } else {
                x -= 1;
                ops.push(Op {
                    kind: Kind::Del,
                    text: a[x as usize],
                });
            }
        }
    }
    ops.reverse();
    ops
}

/// Hunks of the change from `before` to `after` (`\n` texts), with `context` lines around each change.
#[must_use]
pub fn diff_hunks(before: &str, after: &str, context: usize) -> Vec<DiffHunk> {
    let a = split_lines(before);
    let b = split_lines(after);
    let ops = diff_lines(&a, &b);
    let mut positions = Vec::with_capacity(ops.len());
    let (mut old_line, mut new_line) = (1usize, 1usize);
    for op in &ops {
        positions.push((old_line, new_line));
        if op.kind != Kind::Add {
            old_line += 1;
        }
        if op.kind != Kind::Del {
            new_line += 1;
        }
    }
    let mut hunks = Vec::new();
    let mut index = 0;
    while index < ops.len() {
        while index < ops.len() && ops[index].kind == Kind::Same {
            index += 1;
        }
        if index >= ops.len() {
            break;
        }
        let start = index.saturating_sub(context);
        let mut end = index;
        loop {
            while end < ops.len() && ops[end].kind != Kind::Same {
                end += 1;
            }
            let mut next = end;
            while next < ops.len() && ops[next].kind == Kind::Same {
                next += 1;
            }
            if next < ops.len() && next - end <= context * 2 {
                end = next;
            } else {
                end = ops.len().min(end + context);
                break;
            }
        }
        let slice = &ops[start..end];
        let (at_old, at_new) = positions.get(start).copied().unwrap_or((1, 1));
        let old_lines = slice.iter().filter(|op| op.kind != Kind::Add).count();
        let new_lines = slice.iter().filter(|op| op.kind != Kind::Del).count();
        hunks.push(DiffHunk {
            old_start: if old_lines == 0 { at_old - 1 } else { at_old },
            old_lines,
            new_start: if new_lines == 0 { at_new - 1 } else { at_new },
            new_lines,
            lines: slice
                .iter()
                .map(|op| {
                    let prefix = match op.kind {
                        Kind::Same => ' ',
                        Kind::Del => '-',
                        Kind::Add => '+',
                    };
                    format!("{prefix}{}", op.text)
                })
                .collect(),
        });
        index = end;
    }
    hunks
}

static HUNK_HEADER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@").expect("hunk header"));

/// The hunks of a one-file unified diff (headers before the first `@@` ignored); None when it does not parse.
#[must_use]
pub fn parse_hunks(patch: &str) -> Option<Vec<DiffHunk>> {
    let mut hunks: Vec<DiffHunk> = Vec::new();
    let mut current: Option<DiffHunk> = None;
    let normalized = patch.replace("\r\n", "\n");
    for line in normalized.split('\n') {
        if let Some(header) = HUNK_HEADER.captures(line) {
            if let Some(done) = current.take() {
                hunks.push(done);
            }
            let number = |index: usize, default: usize| {
                header
                    .get(index)
                    .map_or(Some(default), |found| found.as_str().parse::<usize>().ok())
            };
            current = Some(DiffHunk {
                old_start: number(1, 0)?,
                old_lines: number(2, 1)?,
                new_start: number(3, 0)?,
                new_lines: number(4, 1)?,
                lines: Vec::new(),
            });
            continue;
        }
        let Some(hunk) = current.as_mut() else { continue };
        if line.starts_with(' ') || line.starts_with('-') || line.starts_with('+') {
            hunk.lines.push(line.to_owned());
        } else if line.is_empty() {
            hunk.lines.push(" ".to_owned());
        }
    }
    if let Some(done) = current {
        hunks.push(done);
    }
    for hunk in &mut hunks {
        let count = |lines: &[String], prefix: char| lines.iter().filter(|line| line.starts_with(prefix)).count();
        while count(&hunk.lines, ' ') + count(&hunk.lines, '-') > hunk.old_lines
            && hunk.lines.last().map(String::as_str) == Some(" ")
        {
            hunk.lines.pop();
        }
        if count(&hunk.lines, ' ') + count(&hunk.lines, '-') != hunk.old_lines
            || count(&hunk.lines, ' ') + count(&hunk.lines, '+') != hunk.new_lines
        {
            return None;
        }
    }
    if hunks.is_empty() { None } else { Some(hunks) }
}

/// Applies hunks to `\n` text strictly; None when any context or removed line differs.
#[must_use]
pub fn apply_hunks(text: &str, hunks: &[DiffHunk]) -> Option<String> {
    let lines = split_lines(text);
    let mut out: Vec<&str> = Vec::new();
    let mut cursor = 0usize;
    for hunk in hunks {
        let start = if hunk.old_lines == 0 {
            hunk.old_start
        } else {
            hunk.old_start.checked_sub(1)?
        };
        if start < cursor || start > lines.len() {
            return None;
        }
        out.extend_from_slice(&lines[cursor..start]);
        let mut at = start;
        for line in &hunk.lines {
            let body = line.get(1..).unwrap_or("");
            if line.starts_with('+') {
                out.push(body);
            } else {
                if lines.get(at).copied() != Some(body) {
                    return None;
                }
                if line.starts_with(' ') {
                    out.push(body);
                }
                at += 1;
            }
        }
        cursor = at;
    }
    out.extend_from_slice(&lines[cursor.min(lines.len())..]);
    let trailing_newline = text.is_empty() || text.ends_with('\n');
    if out.is_empty() {
        return Some(String::new());
    }
    let mut joined = out.join("\n");
    if trailing_newline {
        joined.push('\n');
    }
    Some(joined)
}

/// One file of git's `diff --git` output.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedDiffFile {
    pub old_path: Option<String>,
    pub new_path: Option<String>,
    pub binary: bool,
    pub hunks: Vec<DiffHunk>,
}

static GIT_HEADER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^a/(.+) b/(.+)$").expect("git header"));

/// Splits `git diff` output per file. Paths come from the `---`/`+++` lines (`/dev/null` → None).
#[must_use]
pub fn parse_unified_diff(text: &str) -> Vec<ParsedDiffFile> {
    // Sections start at `diff --git ` at the start of a line; what comes before the first is dropped.
    let mut starts: Vec<usize> = Vec::new();
    if text.starts_with("diff --git ") {
        starts.push(0);
    }
    let mut search = 0;
    while let Some(found) = text[search..].find("\ndiff --git ") {
        starts.push(search + found + 1);
        search += found + 1;
    }
    let sections: Vec<&str> = starts
        .iter()
        .enumerate()
        .map(|(index, start)| &text[start + "diff --git ".len()..starts.get(index + 1).copied().unwrap_or(text.len())])
        .collect();
    sections
        .into_iter()
        .map(|section| {
            let lines: Vec<&str> = section.split('\n').collect();
            let header = lines.first().copied().unwrap_or("");
            let names = GIT_HEADER.captures(header);
            let mut old_path = names.as_ref().map(|found| found[1].to_owned());
            let mut new_path = names.as_ref().map(|found| found[2].to_owned());
            let mut binary = false;
            for line in &lines {
                if line.starts_with("@@") {
                    break;
                }
                if let Some(path) = line.strip_prefix("--- ") {
                    old_path = if *line == "--- /dev/null" {
                        None
                    } else {
                        Some(path.strip_prefix("a/").unwrap_or(path).to_owned())
                    };
                }
                if let Some(path) = line.strip_prefix("+++ ") {
                    new_path = if *line == "+++ /dev/null" {
                        None
                    } else {
                        Some(path.strip_prefix("b/").unwrap_or(path).to_owned())
                    };
                }
                if line.starts_with("new file mode") {
                    old_path = None;
                }
                if line.starts_with("deleted file mode") {
                    new_path = None;
                }
                if line.starts_with("Binary files ") {
                    binary = true;
                }
            }
            let hunks = section
                .find("\n@@")
                .and_then(|start| parse_hunks(&section[start + 1..]))
                .unwrap_or_default();
            ParsedDiffFile {
                old_path,
                new_path,
                binary,
                hunks,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hunks_match_the_reference() {
        let hunks = diff_hunks(
            "export const a = 1;\nexport const b = 2;\n",
            "export const a = 1;\nexport const b = 3;\n",
            3,
        );
        assert_eq!(
            hunks,
            vec![DiffHunk {
                old_start: 1,
                old_lines: 2,
                new_start: 1,
                new_lines: 2,
                lines: vec![
                    " export const a = 1;".into(),
                    "-export const b = 2;".into(),
                    "+export const b = 3;".into()
                ],
            }]
        );
        let added = diff_hunks("", "new\n", 3);
        assert_eq!((added[0].old_start, added[0].old_lines, added[0].new_start), (0, 0, 1));
    }

    #[test]
    fn patches_apply_strictly() {
        let text = "export const a = 1;\nexport const b = 2;\n";
        let patch = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,3 @@\n export const a = 1;\n+export const c = 0;\n export const b = 2;\n";
        let hunks = parse_hunks(patch).unwrap();
        assert_eq!(
            apply_hunks(text, &hunks).unwrap(),
            "export const a = 1;\nexport const c = 0;\nexport const b = 2;\n"
        );
        let stale =
            parse_hunks("@@ -1,2 +1,2 @@\n-export const a = 9;\n+export const a = 2;\n export const c = 0;\n").unwrap();
        assert_eq!(apply_hunks(text, &stale), None);
        assert_eq!(parse_hunks("no hunks"), None);
    }

    #[test]
    fn round_trips_random_edits() {
        let before = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n";
        let after = "a\nB\nc\nd\ne\nf\ng\nh\nI\nj\nk\n";
        let hunks = diff_hunks(before, after, 1);
        assert_eq!(apply_hunks(before, &hunks).unwrap(), after);
    }

    #[test]
    fn parses_git_diff_output() {
        let raw = "diff --git a/x.txt b/x.txt\nindex 1..2 100644\n--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1 @@\n+n\n";
        let files = parse_unified_diff(raw);
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].old_path.as_deref(), Some("x.txt"));
        assert_eq!(files[0].hunks[0].lines, vec!["-a", "+b"]);
        assert_eq!(files[1].old_path, None);
        assert_eq!(files[1].new_path.as_deref(), Some("n.txt"));
    }
}
