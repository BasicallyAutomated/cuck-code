//! Protocol 1.4's language-server tools (A5.4): `lsp.definition`, `lsp.references`, `lsp.hover`, `lsp.symbols` and
//! `lsp.diagnostics`, answered by language servers this host starts per project and language (on first use, in the
//! project folder, with the scrubbed environment). The Rust mirror of `packages/tool-host/src/lsp`; both hosts pass
//! the same parity suite (`tests/parity/lsp`). docs/architecture/language-servers.md is the prose.
//!
//! The host (`crate::host`) validates, checks the tool is announced, puts the call through the gate (they are `read`
//! tools) and gives this module its own confinement through `LspHost`: `file_path` refuses a path outside the root
//! or a protected one, `read_text` follows a symlink only inside the root.

pub mod client;
pub mod convert;

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};

use crate::cancel::Cancel;
use crate::protocol::{ErrorCode, ToolError, ToolResult};
use client::Client;
use convert::{
    DEFAULT_WAIT_MS, MAX_DIAGNOSTICS_PER_FILE, MAX_LOCATIONS, RootSpec, diagnostic_of, hover_text, locations_of,
    lsp_position, range_of, symbols_of,
};

/// How long one request (definition, references, hover, symbols) may take.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

/// One configured language server (a host setting, never a model's input).
#[derive(Clone, Debug)]
pub struct LspServerSpec {
    pub id: String,
    /// With the dot, lower case.
    pub extensions: Vec<String>,
    /// The program and its arguments (no shell).
    pub command: Vec<String>,
    pub language_ids: BTreeMap<String, String>,
    pub initialization_options: Value,
}

impl LspServerSpec {
    /// The `--lsp-server` JSON: `{"id", "extensions", "command", "languageIds"?, "initializationOptions"?}`.
    ///
    /// # Errors
    /// When a field is missing or of the wrong type.
    pub fn from_json(text: &str) -> Result<Self, String> {
        let value: Value = serde_json::from_str(text).map_err(|error| format!("--lsp-server: {error}"))?;
        let strings = |key: &str| -> Result<Vec<String>, String> {
            value[key]
                .as_array()
                .ok_or(format!("--lsp-server: {key} must be an array"))?
                .iter()
                .map(|item| {
                    item.as_str()
                        .map(str::to_owned)
                        .ok_or(format!("--lsp-server: {key} holds strings"))
                })
                .collect()
        };
        let id = value["id"].as_str().ok_or("--lsp-server: id is required")?.to_owned();
        let command = strings("command")?;
        if command.is_empty() {
            return Err("--lsp-server: command is empty".to_owned());
        }
        let language_ids = value["languageIds"]
            .as_object()
            .map(|map| {
                map.iter()
                    .filter_map(|(key, item)| Some((key.clone(), item.as_str()?.to_owned())))
                    .collect()
            })
            .unwrap_or_default();
        Ok(Self {
            id,
            extensions: strings("extensions")?
                .into_iter()
                .map(|ext| ext.to_lowercase())
                .collect(),
            command,
            language_ids,
            initialization_options: value.get("initializationOptions").cloned().unwrap_or(Value::Null),
        })
    }

    /// The TypeScript server for a `typescript-language-server` binary.
    #[must_use]
    pub fn typescript(binary: &str) -> Self {
        let ids = [
            (".ts", "typescript"),
            (".mts", "typescript"),
            (".cts", "typescript"),
            (".tsx", "typescriptreact"),
            (".js", "javascript"),
            (".mjs", "javascript"),
            (".cjs", "javascript"),
            (".jsx", "javascriptreact"),
        ];
        Self {
            id: "typescript".to_owned(),
            extensions: ids.iter().map(|(ext, _)| (*ext).to_owned()).collect(),
            command: vec![binary.to_owned(), "--stdio".to_owned()],
            language_ids: ids
                .iter()
                .map(|(ext, id)| ((*ext).to_owned(), (*id).to_owned()))
                .collect(),
            initialization_options: Value::Null,
        }
    }

    fn language_id(&self, extension: &str) -> String {
        self.language_ids
            .get(extension)
            .cloned()
            .unwrap_or_else(|| extension.trim_start_matches('.').to_owned())
    }
}

/// The servers a project can use: `typescript-language-server` from its `node_modules/.bin`, and with `search_path`
/// also from `PATH` (`detectLanguageServers` in the Node host).
#[must_use]
pub fn detect_language_servers(root: &Path, env: &BTreeMap<String, String>, search_path: bool) -> Vec<LspServerSpec> {
    let names: &[&str] = if cfg!(windows) {
        &["typescript-language-server.cmd", "typescript-language-server.exe"]
    } else {
        &["typescript-language-server"]
    };
    let mut folders = vec![root.join("node_modules").join(".bin")];
    if search_path && let Some(path) = env.get("PATH").or_else(|| env.get("Path")) {
        folders.extend(std::env::split_paths(path));
    }
    for folder in folders {
        for name in names {
            let candidate = folder.join(name);
            if candidate.is_file() {
                return vec![LspServerSpec::typescript(&candidate.to_string_lossy())];
            }
        }
    }
    Vec::new()
}

/// One `lsp.*` call's validated input (`crate::validate` parses it).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LspInput {
    Definition {
        path: String,
        line: i64,
        column: i64,
    },
    References {
        path: String,
        line: i64,
        column: i64,
        include_declaration: bool,
        limit: Option<i64>,
    },
    Hover {
        path: String,
        line: i64,
        column: i64,
    },
    Symbols {
        path: String,
    },
    Diagnostics {
        paths: Vec<String>,
        wait_ms: Option<i64>,
    },
}

impl LspInput {
    /// The paths the call names (for the gate's one line).
    #[must_use]
    pub fn paths(&self) -> Vec<&str> {
        match self {
            Self::Definition { path, .. }
            | Self::References { path, .. }
            | Self::Hover { path, .. }
            | Self::Symbols { path } => vec![path.as_str()],
            Self::Diagnostics { paths, .. } => paths.iter().map(String::as_str).collect(),
        }
    }
}

/// What the host lends this module: its own confinement and reads.
pub trait LspHost {
    /// A path the file tools may touch (`outside_root`, `protected_path`).
    ///
    /// # Errors
    /// As the file tools refuse it.
    fn lsp_file_path(&self, path: &str) -> ToolResult<String>;
    /// The file's text now and its etag (`not_found`, `is_a_directory`, `binary_file`, `outside_root`).
    ///
    /// # Errors
    /// As `fs.read` refuses it.
    fn lsp_read_text(&self, rel: &str) -> ToolResult<(String, String)>;
}

fn extension_of(rel: &str) -> String {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    match name.rfind('.') {
        Some(dot) if dot > 0 => name[dot..].to_lowercase(),
        _ => String::new(),
    }
}

/// The project's language servers.
pub struct LanguageServers {
    servers: Vec<LspServerSpec>,
    root_absolute: String,
    root_spec: RootSpec,
    env: BTreeMap<String, String>,
    running: Mutex<HashMap<String, Arc<Client>>>,
    /// Files the host changed since a server last looked, by server id.
    dirty: Mutex<HashMap<String, std::collections::BTreeSet<String>>>,
    /// One start at a time per host (two calls never start two servers of one kind).
    starting: Mutex<()>,
}

struct Prepared {
    client: Arc<Client>,
    rel: String,
    uri: String,
    etag: String,
}

impl LanguageServers {
    /// `None` without a server (the host then does not announce `lsp.*`).
    #[must_use]
    pub fn new(servers: Vec<LspServerSpec>, root: &Path, env: BTreeMap<String, String>) -> Option<Self> {
        if servers.is_empty() {
            return None;
        }
        let given = root.to_string_lossy().into_owned();
        let mut roots = vec![given.clone()];
        if let Ok(resolved) = std::fs::canonicalize(root) {
            let resolved = resolved.to_string_lossy().into_owned();
            let resolved = resolved.strip_prefix(r"\\?\").map_or(resolved.clone(), str::to_owned);
            if resolved != given {
                roots.push(resolved);
            }
        }
        Some(Self {
            servers,
            root_absolute: given,
            root_spec: RootSpec {
                roots,
                case_insensitive: cfg!(windows),
            },
            env,
            running: Mutex::new(HashMap::new()),
            dirty: Mutex::new(HashMap::new()),
            starting: Mutex::new(()),
        })
    }

    fn spec_for(&self, rel: &str) -> Option<&LspServerSpec> {
        let extension = extension_of(rel);
        if extension.is_empty() {
            return None;
        }
        self.servers.iter().find(|spec| spec.extensions.contains(&extension))
    }

    fn client(&self, spec: &LspServerSpec, cancel: &Cancel) -> ToolResult<Arc<Client>> {
        let _one = self.starting.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(client) = self
            .running
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&spec.id)
            && !client.is_dead()
        {
            return Ok(Arc::clone(client));
        }
        let client = Client::spawn(spec, &self.root_absolute, &self.env)?;
        if let Err(failure) = client.initialize(cancel) {
            client.stop();
            if failure.code == ErrorCode::Cancelled {
                return Err(failure);
            }
            return Err(ToolError::new(
                ErrorCode::IoError,
                format!("the {} language server did not initialize", spec.id),
            )
            .with("server", spec.id.clone())
            .with("reason", failure.message));
        }
        self.running
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(spec.id.clone(), Arc::clone(&client));
        Ok(client)
    }

    /// The host wrote, moved or deleted `rel`: its server's next call hands it the new state first.
    pub fn touched(&self, rel: &str) {
        if let Some(spec) = self.spec_for(rel) {
            let id = spec.id.clone();
            self.dirty
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .entry(id)
                .or_default()
                .insert(rel.to_owned());
        }
    }

    /// Every open file and every file the host changed, as they are now (an answer never rests on a stale copy).
    fn refresh(&self, client: &Client, host: &dyn LspHost, except: &str) {
        let open = client.open_documents();
        let touched: Vec<String> = self
            .dirty
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&client.spec.id)
            .unwrap_or_default()
            .into_iter()
            .filter(|rel| !open.contains(rel))
            .take(client::MAX_OPEN_DOCUMENTS.saturating_sub(open.len()))
            .collect();
        for rel in open.iter().chain(touched.iter()) {
            if rel == except {
                continue;
            }
            match host.lsp_read_text(rel) {
                Ok((text, etag)) => {
                    let extension = extension_of(rel);
                    client.sync(rel, &text, &etag, &client.spec.language_id(&extension));
                }
                Err(_) => client.close(rel),
            }
        }
    }

    fn prepare(&self, host: &dyn LspHost, path: &str, cancel: &Cancel) -> ToolResult<Prepared> {
        self.prepare_with(host, path, cancel, true)
    }

    fn prepare_with(&self, host: &dyn LspHost, path: &str, cancel: &Cancel, settle: bool) -> ToolResult<Prepared> {
        let rel = host.lsp_file_path(path)?;
        let extension = extension_of(&rel);
        let Some(spec) = self.spec_for(&rel) else {
            let shown = if extension.is_empty() {
                "this file".to_owned()
            } else {
                extension
            };
            return Err(
                ToolError::new(ErrorCode::Unsupported, format!("no language server handles {shown}")).with("path", rel),
            );
        };
        let (text, etag) = host.lsp_read_text(&rel)?;
        let client = self.client(spec, cancel)?;
        self.refresh(&client, host, &rel);
        let changed = client.sync(&rel, &text, &etag, &spec.language_id(&extension));
        if settle && changed {
            let _ = client.diagnostics(&rel, client::QUERY_SETTLE, cancel);
        }
        let uri = client.uri_of(&rel);
        Ok(Prepared { client, rel, uri, etag })
    }

    fn locations(&self, host: &dyn LspHost, input: &LspInput, cancel: &Cancel) -> ToolResult<Value> {
        let (path, line, column, references) = match input {
            LspInput::Definition { path, line, column } => (path, *line, *column, None),
            LspInput::References {
                path,
                line,
                column,
                include_declaration,
                limit,
            } => (path, *line, *column, Some((*include_declaration, *limit))),
            _ => unreachable!("locations serves definition and references"),
        };
        let prepared = self.prepare(host, path, cancel)?;
        let mut params = json!({ "textDocument": { "uri": prepared.uri }, "position": lsp_position(line, column) });
        let method = if let Some((include, _)) = references {
            params["context"] = json!({ "includeDeclaration": include });
            "textDocument/references"
        } else {
            "textDocument/definition"
        };
        let answer = prepared.client.request(method, &params, cancel, REQUEST_TIMEOUT)?;
        let limit = references
            .and_then(|(_, limit)| limit)
            .and_then(|limit| usize::try_from(limit).ok())
            .unwrap_or(MAX_LOCATIONS)
            .min(MAX_LOCATIONS);
        let (locations, outside, truncated) = locations_of(&answer, &self.root_spec, limit);
        Ok(json!({
            "server": prepared.client.spec.id,
            "locations": locations,
            "outsideRoot": outside,
            "truncated": truncated,
        }))
    }

    fn file_diagnostics(&self, host: &dyn LspHost, path: &str, wait: Duration, cancel: &Cancel) -> ToolResult<Value> {
        let rel = host.lsp_file_path(path)?;
        let Some(spec) = self.spec_for(&rel) else {
            let (_, etag) = host.lsp_read_text(&rel)?;
            return Ok(json!({
                "path": rel, "etag": etag, "server": null, "settled": false, "diagnostics": [], "truncated": false,
            }));
        };
        let id = spec.id.clone();
        let prepared = self.prepare_with(host, &rel, cancel, false)?;
        let (settled, items) = prepared.client.diagnostics(&prepared.rel, wait, cancel);
        if cancel.is_aborted() {
            return Err(ToolError::new(ErrorCode::Cancelled, "the call was cancelled"));
        }
        let all: Vec<Value> = items.iter().filter_map(diagnostic_of).collect();
        let truncated = all.len() > MAX_DIAGNOSTICS_PER_FILE;
        Ok(json!({
            "path": prepared.rel,
            "etag": prepared.etag,
            "server": id,
            "settled": settled,
            "diagnostics": all.into_iter().take(MAX_DIAGNOSTICS_PER_FILE).collect::<Vec<_>>(),
            "truncated": truncated,
        }))
    }

    /// Runs one `lsp.*` call.
    ///
    /// # Errors
    /// The closed set: `outside_root`, `protected_path`, `not_found`, `unsupported` (no server for the file),
    /// `io_error` (the server failed), `timeout`, `cancelled`.
    pub fn run(&self, input: &LspInput, host: &dyn LspHost, cancel: &Cancel) -> ToolResult<Value> {
        match input {
            LspInput::Definition { .. } | LspInput::References { .. } => self.locations(host, input, cancel),
            LspInput::Hover { path, line, column } => {
                let prepared = self.prepare(host, path, cancel)?;
                let params =
                    json!({ "textDocument": { "uri": prepared.uri }, "position": lsp_position(*line, *column) });
                let answer = prepared
                    .client
                    .request("textDocument/hover", &params, cancel, REQUEST_TIMEOUT)?;
                Ok(json!({
                    "server": prepared.client.spec.id,
                    "text": hover_text(&answer),
                    "range": range_of(answer.get("range")),
                }))
            }
            LspInput::Symbols { path } => {
                let prepared = self.prepare(host, path, cancel)?;
                let params = json!({ "textDocument": { "uri": prepared.uri } });
                let answer =
                    prepared
                        .client
                        .request("textDocument/documentSymbol", &params, cancel, REQUEST_TIMEOUT)?;
                let (symbols, truncated) = symbols_of(&answer);
                Ok(json!({
                    "server": prepared.client.spec.id,
                    "path": prepared.rel,
                    "symbols": symbols,
                    "truncated": truncated,
                }))
            }
            LspInput::Diagnostics { paths, wait_ms } => {
                let wait =
                    Duration::from_millis(wait_ms.and_then(|ms| u64::try_from(ms).ok()).unwrap_or(DEFAULT_WAIT_MS));
                let mut unique: Vec<&String> = Vec::new();
                for path in paths {
                    if !unique.contains(&path) {
                        unique.push(path);
                    }
                }
                // Every file is handed to its server first, so they are checked together, then each is waited on.
                for path in &unique {
                    let rel = host.lsp_file_path(path)?;
                    if self.spec_for(&rel).is_some() {
                        self.prepare_with(host, &rel, cancel, false)?;
                    }
                }
                let files = unique
                    .iter()
                    .map(|path| self.file_diagnostics(host, path, wait, cancel))
                    .collect::<ToolResult<Vec<Value>>>()?;
                Ok(json!({ "files": files }))
            }
        }
    }

    /// Stops every server.
    pub fn dispose(&self) {
        let clients: Vec<Arc<Client>> = self
            .running
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .drain()
            .map(|(_, client)| client)
            .collect();
        for client in clients {
            client.stop();
        }
    }
}
