//! Input validation, mirroring `packages/tool-host/src/protocol/validate.ts` field for field: the inputs come from
//! a model through a server (untrusted), so every field is type- and range-checked and an unknown field is refused
//! (`invalid_input` with `details.path`, e.g. `input.edits.0.oldText`). Lengths count UTF-16 code units, as the
//! TypeScript reference does. Paths are only type-checked here; confinement is the host's job.

use std::collections::{BTreeMap, HashSet};

use serde_json::{Map, Value};

use crate::lsp::LspInput;
use crate::lsp::convert::{MAX_DIAGNOSTIC_PATHS, MAX_LOCATIONS, MAX_POSITION, MAX_WAIT_MS};
use crate::protocol::{ErrorCode, ToolError, ToolResult, category_of};

pub const MAX_FIELD_LENGTH: usize = 32_768;
pub const MAX_PATH_LENGTH: usize = 4_096;
const MAX_EDITS: usize = 100;
const MAX_PATHS: usize = 1_000;
const MAX_ENV: usize = 100;
const MAX_TERMINAL: i64 = 1_000;
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;
const DAY_MS: i64 = 24 * 3_600_000;

fn invalid(path: &str, message: &str) -> ToolError {
    ToolError::new(ErrorCode::InvalidInput, format!("{path}: {message}")).with("path", path)
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// Reads the fields of one input object; `done()` refuses the ones nobody read.
struct Fields<'a> {
    raw: &'a Map<String, Value>,
    path: String,
    seen: HashSet<&'a str>,
}

/// `{ min, max }` for string fields (`max: None` = file content: any length, NUL allowed).
#[derive(Clone, Copy)]
struct Len {
    min: usize,
    max: Option<usize>,
}

const CONTENT: Len = Len { min: 0, max: None };

const fn len(min: usize, max: usize) -> Len {
    Len { min, max: Some(max) }
}

impl<'a> Fields<'a> {
    fn new(raw: &'a Value, path: &str) -> ToolResult<Self> {
        match raw {
            Value::Object(map) => Ok(Self {
                raw: map,
                path: path.to_owned(),
                seen: HashSet::new(),
            }),
            _ => Err(invalid(path, "expected an object")),
        }
    }

    fn get(&mut self, key: &'static str) -> Option<&'a Value> {
        self.seen.insert(key);
        self.raw.get(key)
    }

    fn at(&self, key: &str) -> String {
        format!("{}.{key}", self.path)
    }

    fn check_str(&self, key: &str, value: &'a Value, limits: Len) -> ToolResult<&'a str> {
        let Value::String(text) = value else {
            return Err(invalid(&self.at(key), "expected a string"));
        };
        let length = utf16_len(text);
        if length < limits.min {
            return Err(invalid(&self.at(key), "too short"));
        }
        if let Some(max) = limits.max {
            if length > max {
                return Err(invalid(&self.at(key), "too long"));
            }
            if text.contains('\0') {
                return Err(invalid(&self.at(key), "contains NUL"));
            }
        }
        Ok(text)
    }

    fn str(&mut self, key: &'static str, limits: Len) -> ToolResult<String> {
        match self.get(key) {
            Some(value) => self.check_str(key, value, limits).map(str::to_owned),
            None => Err(invalid(&self.at(key), "expected a string")),
        }
    }

    fn opt_str(&mut self, key: &'static str, limits: Len) -> ToolResult<Option<String>> {
        match self.get(key) {
            None => Ok(None),
            Some(value) => self.check_str(key, value, limits).map(|text| Some(text.to_owned())),
        }
    }

    fn path(&mut self, key: &'static str) -> ToolResult<String> {
        self.str(key, len(1, MAX_PATH_LENGTH))
    }

    fn opt_path(&mut self, key: &'static str) -> ToolResult<Option<String>> {
        self.opt_str(key, len(1, MAX_PATH_LENGTH))
    }

    fn check_int(&self, key: &str, value: &Value, min: i64, max: i64) -> ToolResult<i64> {
        // JSON numbers like 1.0 are integers to JavaScript (`Number.isInteger`) too.
        let number = value
            .as_f64()
            .filter(|number| number.is_finite() && number.fract() == 0.0);
        let Some(number) = number else {
            return Err(invalid(&self.at(key), "expected an integer"));
        };
        if number < min as f64 || number > max as f64 {
            return Err(invalid(&self.at(key), &format!("out of range {min}–{max}")));
        }
        Ok(number as i64)
    }

    fn int(&mut self, key: &'static str, min: i64, max: i64) -> ToolResult<i64> {
        match self.get(key) {
            Some(value) => self.check_int(key, value, min, max),
            None => Err(invalid(&self.at(key), "expected an integer")),
        }
    }

    fn opt_int(&mut self, key: &'static str, min: i64, max: i64) -> ToolResult<Option<i64>> {
        match self.get(key) {
            None => Ok(None),
            Some(value) => self.check_int(key, value, min, max).map(Some),
        }
    }

    fn opt_bool(&mut self, key: &'static str) -> ToolResult<Option<bool>> {
        match self.get(key) {
            None => Ok(None),
            Some(Value::Bool(value)) => Ok(Some(*value)),
            Some(_) => Err(invalid(&self.at(key), "expected a boolean")),
        }
    }

    fn opt_enum(&mut self, key: &'static str, values: &[&'static str]) -> ToolResult<Option<&'static str>> {
        match self.get(key) {
            None => Ok(None),
            Some(Value::String(text)) => match values.iter().find(|candidate| **candidate == text) {
                Some(found) => Ok(Some(found)),
                None => Err(invalid(
                    &self.at(key),
                    &format!("expected one of {}", values.join(", ")),
                )),
            },
            Some(_) => Err(invalid(
                &self.at(key),
                &format!("expected one of {}", values.join(", ")),
            )),
        }
    }

    fn opt_paths(&mut self, key: &'static str) -> ToolResult<Option<Vec<String>>> {
        let Some(value) = self.get(key) else { return Ok(None) };
        let Value::Array(items) = value else {
            return Err(invalid(&self.at(key), "expected an array of paths"));
        };
        if items.len() > MAX_PATHS {
            return Err(invalid(&self.at(key), "expected an array of paths"));
        }
        items
            .iter()
            .enumerate()
            .map(|(index, item)| match item {
                Value::String(text)
                    if !text.is_empty() && utf16_len(text) <= MAX_PATH_LENGTH && !text.contains('\0') =>
                {
                    Ok(text.clone())
                }
                _ => Err(invalid(&format!("{}.{index}", self.at(key)), "expected a path")),
            })
            .collect::<ToolResult<Vec<_>>>()
            .map(Some)
    }

    fn opt_env(&mut self, key: &'static str) -> ToolResult<Option<BTreeMap<String, String>>> {
        let Some(value) = self.get(key) else { return Ok(None) };
        let at = self.at(key);
        let Value::Object(map) = value else {
            return Err(invalid(&at, "expected an object"));
        };
        if map.len() > MAX_ENV {
            return Err(invalid(&at, "too many variables"));
        }
        let mut out = BTreeMap::new();
        for (name, item) in map {
            if !is_variable_name(name) {
                return Err(invalid(&format!("{at}.{name}"), "not a variable name"));
            }
            match item {
                Value::String(text) if utf16_len(text) <= MAX_FIELD_LENGTH && !text.contains('\0') => {
                    out.insert(name.clone(), text.clone());
                }
                Value::String(text) if text.contains('\0') && utf16_len(text) <= MAX_FIELD_LENGTH => {
                    return Err(invalid(&format!("{at}.{name}"), "contains NUL"));
                }
                Value::String(_) => return Err(invalid(&format!("{at}.{name}"), "too long")),
                _ => return Err(invalid(&format!("{at}.{name}"), "expected a string")),
            }
        }
        Ok(Some(out))
    }

    /// `fs.write`'s `baseEtag`: absent, null, or an etag.
    fn base_etag(&mut self, key: &'static str) -> ToolResult<BaseEtag> {
        match self.get(key) {
            None => Ok(BaseEtag::Any),
            Some(Value::Null) => Ok(BaseEtag::MustNotExist),
            Some(value) => self
                .check_str(key, value, len(1, 200))
                .map(|text| BaseEtag::Is(text.to_owned())),
        }
    }

    fn raw(&mut self, key: &'static str) -> Option<&'a Value> {
        self.get(key)
    }

    fn done(&self) -> ToolResult<()> {
        for key in self.raw.keys() {
            if !self.seen.contains(key.as_str()) {
                return Err(invalid(&self.at(key), "unknown field"));
            }
        }
        Ok(())
    }
}

fn is_variable_name(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphabetic() || first == '_')
        && chars.all(|char| char.is_ascii_alphanumeric() || char == '_')
}

// ── typed inputs ────────────────────────────────────────────────────────────────────────────────────────

/// `fs.write`'s precondition: absent (write whatever is there), null (the file must not exist yet), an etag.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BaseEtag {
    Any,
    MustNotExist,
    Is(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextEdit {
    pub old_text: String,
    pub new_text: String,
    pub replace_all: bool,
}

/// A validated call's input, one variant per tool.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Input {
    FsRead {
        path: String,
        offset: Option<i64>,
        limit: Option<i64>,
        base64: bool,
        /// `byteOffset` and `byteLength` (base64 only): a part of the file's bytes.
        byte_offset: Option<i64>,
        byte_length: Option<i64>,
    },
    FsWrite {
        path: String,
        content: String,
        base_etag: BaseEtag,
        encoding: Option<&'static str>,
        line_ending: Option<&'static str>,
        create_dirs: Option<bool>,
    },
    FsEdit {
        path: String,
        base_etag: String,
        edits: Option<Vec<TextEdit>>,
        patch: Option<String>,
    },
    FsList {
        path: Option<String>,
        depth: Option<i64>,
        include_hidden: Option<bool>,
        respect_gitignore: Option<bool>,
    },
    FsGlob {
        pattern: String,
        path: Option<String>,
        include_hidden: Option<bool>,
        respect_gitignore: Option<bool>,
        limit: Option<i64>,
    },
    FsGrep {
        pattern: String,
        path: Option<String>,
        glob: Option<String>,
        ignore_case: bool,
        literal: bool,
        context: Option<i64>,
        output_mode: Option<&'static str>,
        include_hidden: Option<bool>,
        limit: Option<i64>,
    },
    FsStat {
        path: String,
    },
    FsMove {
        from: String,
        to: String,
        overwrite: bool,
    },
    FsDelete {
        path: String,
        recursive: bool,
    },
    CmdRun {
        command: String,
        cwd: Option<String>,
        timeout_ms: Option<i64>,
        env: Option<BTreeMap<String, String>>,
        stdin: Option<String>,
    },
    PtyOpen {
        cols: i64,
        rows: i64,
        cwd: Option<String>,
        shell: Option<String>,
        env: Option<BTreeMap<String, String>>,
    },
    PtyInput {
        pty_id: String,
        data: String,
    },
    PtyResize {
        pty_id: String,
        cols: i64,
        rows: i64,
    },
    ProcSpawn {
        command: String,
        cwd: Option<String>,
        env: Option<BTreeMap<String, String>>,
        label: Option<String>,
    },
    ProcRead {
        proc_id: String,
        offset: Option<i64>,
        limit: Option<i64>,
    },
    ProcKill {
        proc_id: String,
        tree: bool,
    },
    FsReadImage {
        path: String,
        max_edge: Option<u32>,
    },
    PtyClose {
        pty_id: String,
    },
    GitStatus,
    GitDiff {
        path: Option<String>,
        staged: bool,
        base: Option<String>,
        context_lines: Option<i64>,
    },
    GitCommit {
        message: String,
        paths: Option<Vec<String>>,
        allow_empty: bool,
    },
    GitBranchList,
    GitBranchCreate {
        name: String,
        from: Option<String>,
        switch: bool,
    },
    GitBranchSwitch {
        name: String,
    },
    GitLog {
        limit: Option<i64>,
        path: Option<String>,
        git_ref: Option<String>,
    },
    TestRun {
        command: Option<String>,
        filter: Option<String>,
        cwd: Option<String>,
        timeout_ms: Option<i64>,
    },
    CheckpointCreate {
        label: Option<String>,
        paths: Option<Vec<String>>,
    },
    CheckpointRestore {
        checkpoint_id: String,
    },
    CheckpointList,
    SysStats,
    /// Protocol 1.4's language-server tools (`crate::lsp`).
    Lsp(crate::lsp::LspInput),
}

const ENCODINGS: [&str; 4] = ["utf-8", "utf-8-bom", "utf-16le", "utf-16be"];
const LINE_ENDINGS: [&str; 2] = ["lf", "crlf"];
const READ_ENCODINGS: [&str; 2] = ["text", "base64"];
const GREP_MODES: [&str; 3] = ["matches", "files", "count"];

fn edits(raw: &Value, path: &str) -> ToolResult<Vec<TextEdit>> {
    let Value::Array(items) = raw else {
        return Err(invalid(path, "expected 1–100 edits"));
    };
    if items.is_empty() || items.len() > MAX_EDITS {
        return Err(invalid(path, "expected 1–100 edits"));
    }
    items
        .iter()
        .enumerate()
        .map(|(index, item)| {
            let at = format!("{path}.{index}");
            let mut fields = Fields::new(item, &at)?;
            let edit = TextEdit {
                old_text: fields.str("oldText", CONTENT)?,
                new_text: fields.str("newText", CONTENT)?,
                replace_all: fields.opt_bool("replaceAll")?.unwrap_or(false),
            };
            if edit.old_text.is_empty() {
                return Err(invalid(&format!("{at}.oldText"), "empty"));
            }
            fields.done()?;
            Ok(edit)
        })
        .collect()
}

fn read_input(tool: &str, f: &mut Fields<'_>) -> ToolResult<Input> {
    Ok(match tool {
        "fs.read" => Input::FsRead {
            path: f.path("path")?,
            offset: f.opt_int("offset", 1, MAX_SAFE_INTEGER)?,
            limit: f.opt_int("limit", 1, MAX_SAFE_INTEGER)?,
            base64: f.opt_enum("encoding", &READ_ENCODINGS)? == Some("base64"),
            byte_offset: f.opt_int("byteOffset", 0, MAX_SAFE_INTEGER)?,
            byte_length: f.opt_int("byteLength", 1, MAX_SAFE_INTEGER)?,
        },
        "fs.write" => Input::FsWrite {
            path: f.path("path")?,
            content: f.str("content", CONTENT)?,
            base_etag: f.base_etag("baseEtag")?,
            encoding: f.opt_enum("encoding", &ENCODINGS)?,
            line_ending: f.opt_enum("lineEnding", &LINE_ENDINGS)?,
            create_dirs: f.opt_bool("createDirs")?,
        },
        "fs.edit" => {
            let path = f.path("path")?;
            let base_etag = f.str("baseEtag", len(1, 200))?;
            let text_edits = match f.raw("edits") {
                None => None,
                Some(raw) => Some(edits(raw, "input.edits")?),
            };
            let unified = f.opt_str("patch", Len { min: 1, max: None })?;
            if text_edits.is_none() == unified.is_none() {
                return Err(invalid("input", "exactly one of edits and patch"));
            }
            Input::FsEdit {
                path,
                base_etag,
                edits: text_edits,
                patch: unified,
            }
        }
        "fs.list" => Input::FsList {
            path: f.opt_path("path")?,
            depth: f.opt_int("depth", 1, 5)?,
            include_hidden: f.opt_bool("includeHidden")?,
            respect_gitignore: f.opt_bool("respectGitignore")?,
        },
        "fs.glob" => Input::FsGlob {
            pattern: f.str("pattern", len(1, 1_000))?,
            path: f.opt_path("path")?,
            include_hidden: f.opt_bool("includeHidden")?,
            respect_gitignore: f.opt_bool("respectGitignore")?,
            limit: f.opt_int("limit", 1, 100_000)?,
        },
        "fs.grep" => Input::FsGrep {
            pattern: f.str("pattern", len(1, 1_000))?,
            path: f.opt_path("path")?,
            glob: f.opt_str("glob", len(1, 1_000))?,
            ignore_case: f.opt_bool("ignoreCase")?.unwrap_or(false),
            literal: f.opt_bool("literal")?.unwrap_or(false),
            context: f.opt_int("context", 0, 10)?,
            output_mode: f.opt_enum("outputMode", &GREP_MODES)?,
            include_hidden: f.opt_bool("includeHidden")?,
            limit: f.opt_int("limit", 1, 100_000)?,
        },
        "fs.stat" => Input::FsStat { path: f.path("path")? },
        "fs.move" => Input::FsMove {
            from: f.path("from")?,
            to: f.path("to")?,
            overwrite: f.opt_bool("overwrite")?.unwrap_or(false),
        },
        "fs.delete" => Input::FsDelete {
            path: f.path("path")?,
            recursive: f.opt_bool("recursive")?.unwrap_or(false),
        },
        "cmd.run" => Input::CmdRun {
            command: f.str("command", len(1, MAX_FIELD_LENGTH))?,
            cwd: f.opt_path("cwd")?,
            timeout_ms: f.opt_int("timeoutMs", 1, DAY_MS)?,
            env: f.opt_env("env")?,
            stdin: f.opt_str("stdin", CONTENT)?,
        },
        "pty.open" => Input::PtyOpen {
            cols: f.int("cols", 1, MAX_TERMINAL)?,
            rows: f.int("rows", 1, MAX_TERMINAL)?,
            cwd: f.opt_path("cwd")?,
            shell: f.opt_str("shell", len(1, 1_000))?,
            env: f.opt_env("env")?,
        },
        "pty.input" => Input::PtyInput {
            pty_id: f.str("ptyId", len(1, 200))?,
            data: f.str("data", len(0, 1_000_000))?,
        },
        "pty.resize" => Input::PtyResize {
            pty_id: f.str("ptyId", len(1, 200))?,
            cols: f.int("cols", 1, MAX_TERMINAL)?,
            rows: f.int("rows", 1, MAX_TERMINAL)?,
        },
        "pty.close" => Input::PtyClose {
            pty_id: f.str("ptyId", len(1, 200))?,
        },
        "git.status" => Input::GitStatus,
        "git.diff" => Input::GitDiff {
            path: f.opt_path("path")?,
            staged: f.opt_bool("staged")?.unwrap_or(false),
            base: f.opt_str("base", len(1, 250))?,
            context_lines: f.opt_int("contextLines", 0, 20)?,
        },
        "git.commit" => Input::GitCommit {
            message: f.str("message", len(1, 10_000))?,
            paths: f.opt_paths("paths")?,
            allow_empty: f.opt_bool("allowEmpty")?.unwrap_or(false),
        },
        "git.branch.list" => Input::GitBranchList,
        "git.branch.create" => Input::GitBranchCreate {
            name: f.str("name", len(1, 250))?,
            from: f.opt_str("from", len(1, 250))?,
            switch: f.opt_bool("switch")?.unwrap_or(false),
        },
        "git.branch.switch" => Input::GitBranchSwitch {
            name: f.str("name", len(1, 250))?,
        },
        "git.log" => Input::GitLog {
            limit: f.opt_int("limit", 1, 200)?,
            path: f.opt_path("path")?,
            git_ref: f.opt_str("ref", len(1, 250))?,
        },
        "test.run" => Input::TestRun {
            command: f.opt_str("command", len(1, MAX_FIELD_LENGTH))?,
            filter: f.opt_str("filter", len(1, 1_000))?,
            cwd: f.opt_path("cwd")?,
            timeout_ms: f.opt_int("timeoutMs", 1, DAY_MS)?,
        },
        "checkpoint.create" => Input::CheckpointCreate {
            label: f.opt_str("label", len(0, 200))?,
            paths: f.opt_paths("paths")?,
        },
        "checkpoint.restore" => Input::CheckpointRestore {
            checkpoint_id: f.str("checkpointId", len(1, 200))?,
        },
        "checkpoint.list" => Input::CheckpointList,
        "sys.stats" => Input::SysStats,
        "proc.spawn" => Input::ProcSpawn {
            command: f.str("command", len(1, MAX_FIELD_LENGTH))?,
            cwd: f.opt_path("cwd")?,
            env: f.opt_env("env")?,
            label: f.opt_str("label", len(1, 100))?,
        },
        "proc.read" => Input::ProcRead {
            proc_id: f.str("procId", len(1, 200))?,
            offset: f.opt_int("offset", 0, MAX_SAFE_INTEGER)?,
            limit: f.opt_int("limit", 1, MAX_SAFE_INTEGER)?,
        },
        "proc.kill" => Input::ProcKill {
            proc_id: f.str("procId", len(1, 200))?,
            tree: f.opt_bool("tree")?.unwrap_or(true),
        },
        "fs.readImage" => {
            let path = f.path("path")?;
            let max_edge = f.opt_int("maxEdge", 16, 16_384)?.map(|edge| edge as u32);
            Input::FsReadImage { path, max_edge }
        }
        "lsp.definition" | "lsp.hover" => {
            let (path, line, column) = lsp_position(f)?;
            Input::Lsp(if tool == "lsp.hover" {
                LspInput::Hover { path, line, column }
            } else {
                LspInput::Definition { path, line, column }
            })
        }
        "lsp.references" => {
            let (path, line, column) = lsp_position(f)?;
            Input::Lsp(LspInput::References {
                path,
                line,
                column,
                include_declaration: f.opt_bool("includeDeclaration")?.unwrap_or(true),
                limit: f.opt_int("limit", 1, MAX_LOCATIONS as i64)?,
            })
        }
        "lsp.symbols" => Input::Lsp(LspInput::Symbols { path: f.path("path")? }),
        "lsp.diagnostics" => {
            let paths = f.opt_paths("paths")?.unwrap_or_default();
            if paths.is_empty() || paths.len() > MAX_DIAGNOSTIC_PATHS {
                return Err(invalid(
                    "input.paths",
                    &format!("expected 1–{MAX_DIAGNOSTIC_PATHS} paths"),
                ));
            }
            Input::Lsp(LspInput::Diagnostics {
                paths,
                wait_ms: f.opt_int("waitMs", 0, MAX_WAIT_MS)?,
            })
        }
        _ => unreachable!("validate_call checks the tool name first"),
    })
}

fn lsp_position(f: &mut Fields<'_>) -> ToolResult<(String, i64, i64)> {
    Ok((
        f.path("path")?,
        f.int("line", 1, MAX_POSITION)?,
        f.int("column", 1, MAX_POSITION)?,
    ))
}

/// Checks a tool's input (`validateInput`): `invalid_input`, or `unknown_tool` for a name outside v1.
///
/// # Errors
/// `unknown_tool` or `invalid_input` (with `details.path`).
pub fn validate_call(tool: &str, input: Option<&Value>) -> ToolResult<Input> {
    if category_of(tool).is_none() {
        let shown: String = tool.chars().take(100).collect();
        return Err(ToolError::new(ErrorCode::UnknownTool, format!("no tool named {shown}")));
    }
    let empty = Value::Object(Map::new());
    let raw = match input {
        None | Some(Value::Null) => &empty,
        Some(value) => value,
    };
    let mut fields = Fields::new(raw, "input")?;
    let value = read_input(tool, &mut fields)?;
    fields.done()?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn code(tool: &str, input: &Value) -> Option<String> {
        validate_call(tool, Some(input))
            .err()
            .map(|error| error.code.as_str().to_owned())
    }

    #[test]
    fn refuses_unknown_tools_fields_and_types() {
        assert_eq!(code("fs.nope", &json!({})).as_deref(), Some("unknown_tool"));
        assert_eq!(
            code("fs.read", &json!({ "path": "README.md", "extra": 1 })).as_deref(),
            Some("invalid_input")
        );
        assert_eq!(code("fs.read", &json!({})).as_deref(), Some("invalid_input"));
        assert_eq!(
            code("fs.read", &json!({ "path": 42 })).as_deref(),
            Some("invalid_input")
        );
        assert_eq!(
            code("fs.read", &json!({ "path": "README.md", "offset": 0 })).as_deref(),
            Some("invalid_input")
        );
        assert_eq!(
            code("fs.edit", &json!({ "path": "README.md", "baseEtag": "x" })).as_deref(),
            Some("invalid_input")
        );
        assert_eq!(
            code("fs.read", &json!({ "path": "a\u{0}b" })).as_deref(),
            Some("invalid_input")
        );
    }

    #[test]
    fn names_the_failing_field() {
        let error = validate_call(
            "fs.edit",
            Some(&json!({ "path": "a", "baseEtag": "e", "edits": [{ "oldText": "", "newText": "x" }] })),
        )
        .unwrap_err();
        assert_eq!(error.details.unwrap()["path"], "input.edits.0.oldText");
    }

    #[test]
    fn accepts_valid_inputs() {
        assert_eq!(
            validate_call("fs.read", Some(&json!({ "path": "a", "offset": 2.0 }))).unwrap(),
            Input::FsRead {
                path: "a".into(),
                offset: Some(2),
                limit: None,
                base64: false,
                byte_offset: None,
                byte_length: None
            }
        );
        assert!(validate_call("git.status", None).is_ok());
        assert!(validate_call("cmd.run", Some(&json!({ "command": "ls", "env": { "A_1": "x" } }))).is_ok());
        assert_eq!(
            code("cmd.run", &json!({ "command": "ls", "env": { "1A": "x" } })).as_deref(),
            Some("invalid_input")
        );
        assert!(
            validate_call(
                "fs.write",
                Some(&json!({ "path": "a", "content": "x\u{0}", "baseEtag": null }))
            )
            .is_ok()
        );
    }
}
