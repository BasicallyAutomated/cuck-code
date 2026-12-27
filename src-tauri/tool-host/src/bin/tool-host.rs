//! `tool-host` — serves the Rust tool host on stdin/stdout (NDJSON, protocol v1) for a project folder. The same
//! flags as the Node host's CLI (`packages/tool-host/src/node/cli.ts`), plus:
//!
//!   --no-prompt       nobody answers permission requests: actions that need permission are denied (`no_prompt`)
//!   --limits <json>   lower limits, e.g. `{"maxOutputBytes":10000}`
//!   --run-git-hooks   run the repository's commit hooks (default: skipped)
//!   --pass-env <name> pass a host variable to commands as it is (repeatable)
//!   --check-config    validate the flags (e.g. `--mode bypass` needs `--allow-bypass`) and exit: 0 valid, 2 not
//!   --lsp-server <json>  a language server for the `lsp.*` tools (protocol 1.4, repeatable):
//!                     `{"id":"typescript","extensions":[".ts"],"command":["typescript-language-server","--stdio"]}`
//!   --lsp-detect      add the servers the project can use (`typescript-language-server` in `node_modules/.bin` or `PATH`)
//!
//! Permission requests go to the client (`permission.request` frames). Diagnostics go to stderr, never stdout.
//!
//! Worker mode (protocol 1.2): `--worker-stdio --worker-root <dir>… [--worker-journal <file>]` serves the worker
//! wire on stdin/stdout instead (`app_tool_host::worker::stdio`): each `session.open` gets its own host, with these
//! flags, for a root inside one of the `--worker-root` folders (symlinks resolved), in the session's mode.
//! `--worker-data-folder <name>` (L.20) also serves sync, collect and lanes, their bundles in frames, under `<name>`.
//! `--worker-trees <dir>` (protocol 1.5) keeps working trees in `<dir>` (the built-in worker's `<work root>/trees`),
//! their bytes moved by this process's parent over the hub's HTTPS (`app_tool_host::worker::stdio_transport`), with
//! `--worker-own-data <dir>`… the folders a local-input source may never be. Worker mode first writes one `I` line:
//! the frames it serves, whether it places sandbox sessions, and the sandboxes it detected.

use std::io::BufReader;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use app_tool_host::sandbox::SandboxSupport;
use app_tool_host::worker::journal::{FileJournal, Journal, MemoryJournal, SessionRecord};
use app_tool_host::worker::side::WorkerSide;
use app_tool_host::worker::stdio;
use app_tool_host::worker::stdio_transport::StdioTransport;
use app_tool_host::worker::transfers::{HubTransport, TransferConfig};
use app_tool_host::worker::trees::{DeviceTrees, TreeConfig};
use app_tool_host::{HostConfig, JsonlAuditSink, PermissionMode, ToolHost, enforce, wire};

const USAGE: &str = "usage: tool-host --root <dir> [--mode ask|acceptEdits|plan|auto|bypass] [--allow-bypass] \
[--allow <pattern>]… [--deny <pattern>]… [--protect <glob>]… [--test-command <cmd>] [--junit <path>] \
[--audit <file>] [--no-pty] [--no-git] [--no-prompt] [--run-git-hooks] [--pass-env <name>]… [--limits <json>] \
[--check-config] [--lsp-server <json>]… [--lsp-detect]\n       tool-host --worker-stdio --worker-root <dir>… [--worker-journal <file>] [--worker-data-folder <name>] [--worker-trees <dir> [--worker-own-data <dir>]…] [the flags above but --root]\n";

struct Args {
    config: HostConfig,
    prompt: bool,
    check: bool,
    worker: Option<WorkerArgs>,
}

#[derive(Default)]
struct WorkerArgs {
    roots: Vec<PathBuf>,
    journal: Option<PathBuf>,
    /// The project data folder (`.cuck`): sync, collect and lanes in frames are served when it is named.
    data_folder: Option<String>,
    /// Protocol 1.5: the trees folder; unset, no tree order is served.
    trees: Option<PathBuf>,
    /// Folders a local-input source may never be (the worker's own data).
    own_data: Vec<PathBuf>,
}

fn parse(argv: &[String]) -> Result<Args, String> {
    let mut root: Option<PathBuf> = None;
    let mut config = HostConfig::new(PathBuf::new());
    let mut prompt = true;
    let mut check = false;
    let mut detect_lsp = false;
    let mut worker: Option<WorkerArgs> = None;
    let mut iter = argv.iter();
    while let Some(flag) = iter.next() {
        let mut value = || iter.next().cloned().ok_or_else(|| format!("{flag} needs a value"));
        match flag.as_str() {
            "--root" => root = Some(PathBuf::from(value()?)),
            "--mode" => {
                let mode = value()?;
                config.mode = PermissionMode::parse(&mode).ok_or_else(|| format!("unknown mode {mode}"))?;
            }
            "--allow-bypass" => config.allow_bypass = true,
            "--allow" => config.allow.push(value()?),
            "--deny" => config.deny.push(value()?),
            "--protect" => config.protect.push(value()?),
            "--test-command" => config.test_command = Some(value()?),
            "--junit" => config.junit_path = Some(value()?),
            "--audit" => {
                let path = PathBuf::from(value()?);
                let path = if path.is_absolute() {
                    path
                } else {
                    std::env::current_dir().map_err(|error| error.to_string())?.join(path)
                };
                config.audit = Some(Arc::new(JsonlAuditSink::new(path)));
            }
            "--no-pty" => config.pty = false,
            "--no-git" => config.git = false,
            "--no-prompt" => prompt = false,
            "--run-git-hooks" => config.run_git_hooks = true,
            "--pass-env" => config.env_passthrough.push(value()?),
            "--limits" => {
                let text = value()?;
                let overrides: serde_json::Value =
                    serde_json::from_str(&text).map_err(|error| format!("--limits: {error}"))?;
                let overrides = overrides.as_object().ok_or("--limits: expected a JSON object")?;
                config.limits = config.limits.with_overrides(overrides)?;
            }
            "--check-config" => check = true,
            "--lsp-server" => config
                .lsp_servers
                .push(app_tool_host::lsp::LspServerSpec::from_json(&value()?)?),
            "--lsp-detect" => detect_lsp = true,
            "--stdio" => {}
            "--worker-stdio" => {
                worker.get_or_insert_with(WorkerArgs::default);
            }
            "--worker-root" => worker
                .get_or_insert_with(WorkerArgs::default)
                .roots
                .push(PathBuf::from(value()?)),
            "--worker-journal" => {
                worker.get_or_insert_with(WorkerArgs::default).journal = Some(PathBuf::from(value()?));
            }
            "--worker-data-folder" => {
                worker.get_or_insert_with(WorkerArgs::default).data_folder = Some(value()?);
            }
            "--worker-trees" => {
                worker.get_or_insert_with(WorkerArgs::default).trees = Some(PathBuf::from(value()?));
            }
            "--worker-own-data" => worker
                .get_or_insert_with(WorkerArgs::default)
                .own_data
                .push(PathBuf::from(value()?)),
            other => return Err(format!("unknown flag {other}")),
        }
    }
    if let Some(worker) = &worker {
        if worker.roots.is_empty() {
            return Err("--worker-stdio needs at least one --worker-root".to_owned());
        }
        config.root = root.unwrap_or_default();
    } else {
        config.root = root.ok_or("--root is required")?;
    }
    if detect_lsp {
        let found = app_tool_host::lsp::detect_language_servers(&config.root, &config.host_env, true);
        config.lsp_servers.extend(found);
    }
    Ok(Args {
        config,
        prompt,
        check,
        worker,
    })
}

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if argv.iter().any(|arg| arg == "--help" || arg == "-h") {
        eprint!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    let parsed = match parse(&argv) {
        Ok(parsed) => parsed,
        Err(message) => {
            eprint!("tool-host: {message}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    if let Some(worker) = parsed.worker {
        return serve_worker(parsed.config, worker, parsed.prompt);
    }
    let host = match ToolHost::new(parsed.config) {
        Ok(host) => host,
        Err(message) => {
            eprintln!("tool-host: {message}");
            return ExitCode::from(2);
        }
    };
    if parsed.check {
        return ExitCode::SUCCESS;
    }
    let mut input = BufReader::new(std::io::stdin());
    wire::serve(host, &mut input, Box::new(std::io::stdout()), parsed.prompt);
    ExitCode::SUCCESS
}

/// Worker mode: the worker wire on stdin/stdout, a host per session inside the allowed roots.
fn serve_worker(template: HostConfig, worker: WorkerArgs, prompt: bool) -> ExitCode {
    let roots: Vec<PathBuf> = worker
        .roots
        .iter()
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .collect();
    if roots.len() != worker.roots.len() {
        eprintln!("tool-host: a --worker-root does not exist");
        return ExitCode::from(2);
    }
    let journal: Box<dyn Journal> = match worker.journal {
        Some(path) => match FileJournal::open(path) {
            Ok(journal) => Box::new(journal),
            Err(error) => {
                eprintln!("tool-host: the journal cannot be read: {error}");
                return ExitCode::from(2);
            }
        },
        None => Box::new(MemoryJournal::default()),
    };
    let create = move |open: &SessionRecord| {
        let root = std::fs::canonicalize(&open.root).map_err(|error| error.to_string())?;
        if !roots.iter().any(|allowed| root.starts_with(allowed)) {
            return Err("the root is outside this worker's folders".to_owned());
        }
        let mut config = template.clone();
        config.root = root;
        config.mode = PermissionMode::parse(&open.permission_mode).ok_or("unknown permission mode")?;
        // The lease's limits (A3.9): each command in its own Job Object on Windows; malformed ones refuse the session.
        config.job_limits = enforce::session_limits(open.limits.as_ref())?;
        ToolHost::new(config)
    };
    let side = match WorkerSide::start(journal, Box::new(create), prompt) {
        // Sync, collect and lanes in frames (L.20) when a data folder is named.
        Ok(side) => match worker.data_folder {
            Some(data_folder) => side.with_transfers(TransferConfig { data_folder }),
            None => side,
        },
        Err(error) => {
            eprintln!("tool-host: the journal cannot be written: {error}");
            return ExitCode::from(2);
        }
    };
    let out = stdio::output(Box::new(std::io::stdout()));
    // Protocol 1.5 trees, their bytes through this process's parent (the hub's HTTPS is the parent's connection).
    let (side, transport) = match worker.trees {
        Some(trees_root) => {
            let opened =
                StdioTransport::new(std::sync::Arc::clone(&out), trees_root.join(".transfers")).and_then(|t| {
                    let transport = std::sync::Arc::new(t);
                    let hub: std::sync::Arc<dyn HubTransport> = transport.clone();
                    let trees = DeviceTrees::open(&TreeConfig {
                        trees_root,
                        own_data_dirs: worker.own_data,
                        transport: Some(std::sync::Arc::clone(&hub)),
                    })?;
                    Ok((side.with_hub(hub).with_trees(trees), Some(transport)))
                });
            match opened {
                Ok(pair) => pair,
                Err(error) => {
                    eprintln!("tool-host: the trees folder cannot be used: {error}");
                    return ExitCode::from(2);
                }
            }
        }
        None => (side, None),
    };
    let support = SandboxSupport::detect();
    let info = serde_json::json!({
        "frames": side.frames(),
        "sandboxes": support.announced(),
        "detected": { "bubblewrap": support.bubblewrap.is_some(), "docker": support.docker.is_some() },
    });
    if stdio::write_line(&out, b'I', &info.to_string()).is_err() {
        return ExitCode::from(2);
    }
    let mut input = BufReader::new(std::io::stdin());
    stdio::run_with(&side, &mut input, &out, transport.as_deref());
    ExitCode::SUCCESS
}
