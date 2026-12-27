//! What this machine could sandbox with, and what a Rust worker announces about it.
//!
//! Detection mirrors the TypeScript side's own checks:
//!  - bubblewrap: `runner/src/hermetic/isolation.ts › namespaceTool` (Linux only; a `bwrap` that really makes a
//!    namespace here: `bwrap --ro-bind / / --unshare-net --die-with-parent -- /bin/true` succeeds within 10 s; a
//!    kernel or `AppArmor` that refuses user namespaces, or a container, makes it absent). Looked for on `PATH` and in
//!    `/usr/bin`, `/bin`, `/usr/local/bin`.
//!  - docker: a `docker` on `PATH` (or the usual places) whose `docker version --format {{.Server.Version}}` answers,
//!    i.e. a client that reaches a running engine.
//!
//! The announcement (`WorkerSelfReport.sandboxes`) is NOT the detection. In the TypeScript worker `sandboxes` means "I
//! PLACE sandbox sessions" (`placement: 'sandbox'`, A3.6): it is true only when `cuck worker` drives a runner
//! (`--sandbox-config`, a container engine with the runner's template), never because docker or bubblewrap is
//! installed; bubblewrap there serves hermetic runs, not worker sessions. This crate places no sandbox sessions yet
//! (the worker side refuses a `placement: 'sandbox'` session rather than run it directly), so [`SandboxSupport::announced`]
//! is false whatever is installed: a hub that read `true` would send Sandbox leases that this worker would run with
//! none of a sandbox's guarantees. What was found is still reported (`bubblewrap`, `docker`) for the embedder's
//! status and logs.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// How long one probe may take.
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
/// Where the TypeScript probe looks for bubblewrap besides `PATH`.
pub const BWRAP_CANDIDATES: [&str; 3] = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"];
/// The usual places of a docker client besides `PATH`.
pub const DOCKER_CANDIDATES: [&str; 2] = ["/usr/bin/docker", "/usr/local/bin/docker"];

/// What this machine could sandbox with.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SandboxSupport {
    /// A bubblewrap that makes a namespace here.
    pub bubblewrap: Option<PathBuf>,
    /// A docker client that reaches a running engine.
    pub docker: Option<PathBuf>,
}

impl SandboxSupport {
    /// This machine, with this process's `PATH`.
    #[must_use]
    pub fn detect() -> Self {
        let path = std::env::var_os("PATH");
        Self::detect_in(path.as_deref(), &BWRAP_CANDIDATES, &DOCKER_CANDIDATES)
    }

    /// With `path` as the search path and the fixed candidates given (tests pass none).
    #[must_use]
    pub fn detect_in(path: Option<&OsStr>, bwrap_fixed: &[&str], docker_fixed: &[&str]) -> Self {
        let bubblewrap = if cfg!(target_os = "linux") {
            candidates(path, "bwrap", bwrap_fixed).into_iter().find(|bwrap| {
                probe(
                    bwrap,
                    &[
                        "--ro-bind",
                        "/",
                        "/",
                        "--unshare-net",
                        "--die-with-parent",
                        "--",
                        "/bin/true",
                    ],
                )
            })
        } else {
            None
        };
        let docker_name = if cfg!(windows) { "docker.exe" } else { "docker" };
        let docker = candidates(path, docker_name, docker_fixed)
            .into_iter()
            .find(|docker| probe(docker, &["version", "--format", "{{.Server.Version}}"]));
        Self { bubblewrap, docker }
    }

    /// What a worker over this crate announces as `sandboxes`: whether it PLACES sandbox sessions. False: this crate
    /// places none yet (see the module's header), whatever [`Self::bubblewrap`] and [`Self::docker`] found.
    #[must_use]
    pub const fn announced(&self) -> bool {
        false
    }
}

/// `name` in each `path` folder, then the fixed places; each once, only existing files.
fn candidates(path: Option<&OsStr>, name: &str, fixed: &[&str]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let from_path = path.map(|path| {
        std::env::split_paths(path)
            .map(|dir| dir.join(name))
            .collect::<Vec<_>>()
    });
    for candidate in from_path
        .unwrap_or_default()
        .into_iter()
        .chain(fixed.iter().map(PathBuf::from))
    {
        if candidate.is_absolute() && candidate.is_file() && !out.contains(&candidate) {
            out.push(candidate);
        }
    }
    out
}

/// Runs `program args` with nothing in or out; true when it exits 0 within [`PROBE_TIMEOUT`]. A start refused with
/// "text file busy" (a file written a moment ago, its write handle still held by a process another thread is forking)
/// is tried again a few times rather than read as "absent".
fn probe(program: &Path, args: &[&str]) -> bool {
    let spawn = || {
        Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
    };
    let mut started = spawn();
    for _ in 0..20 {
        match &started {
            Err(error) if error.kind() == std::io::ErrorKind::ExecutableFileBusy => {
                std::thread::sleep(Duration::from_millis(25));
                started = spawn();
            }
            _ => break,
        }
    }
    let Ok(mut child) = started else {
        return false;
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if started.elapsed() < PROBE_TIMEOUT => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt as _;

    fn script(dir: &Path, name: &str, body: &str) {
        let file = dir.join(name);
        std::fs::write(&file, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn temp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cc-sandbox-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_working_bwrap_and_docker_on_path_are_found_but_not_announced() {
        let dir = temp("present");
        // The probe's own arguments must reach it: a bwrap that refuses anything else is not found.
        script(
            &dir,
            "bwrap",
            r#"[ "$1 $2 $3 $4 $5 $6 $7" = "--ro-bind / / --unshare-net --die-with-parent -- /bin/true" ] || exit 1"#,
        );
        script(&dir, "docker", r#"[ "$1" = version ] || exit 1"#);
        let found = SandboxSupport::detect_in(Some(dir.as_os_str()), &[], &[]);
        if cfg!(target_os = "linux") {
            assert_eq!(found.bubblewrap.as_deref(), Some(dir.join("bwrap").as_path()));
        }
        assert_eq!(found.docker.as_deref(), Some(dir.join("docker").as_path()));
        // Found is not placed: this crate runs no sandbox sessions, so it never tells a hub it does.
        assert!(!found.announced());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn absent_or_refusing_tools_are_not_found() {
        let empty = temp("absent");
        let none = SandboxSupport::detect_in(Some(empty.as_os_str()), &[], &[]);
        assert_eq!(none, SandboxSupport::default());
        assert!(!none.announced());
        // A bwrap whose kernel refuses the namespace, and a docker with no engine, are absent too.
        let refusing = temp("refusing");
        script(
            &refusing,
            "bwrap",
            "echo 'bwrap: No permissions to create new namespace' >&2; exit 1",
        );
        script(
            &refusing,
            "docker",
            "echo 'Cannot connect to the Docker daemon' >&2; exit 1",
        );
        assert_eq!(
            SandboxSupport::detect_in(Some(refusing.as_os_str()), &[], &[]),
            SandboxSupport::default()
        );
        // No PATH at all: only the fixed places, which here hold nothing.
        assert_eq!(SandboxSupport::detect_in(None, &[], &[]), SandboxSupport::default());
        let _ = std::fs::remove_dir_all(empty);
        let _ = std::fs::remove_dir_all(refusing);
    }
}
