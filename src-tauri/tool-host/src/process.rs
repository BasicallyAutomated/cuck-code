//! Commands (`packages/tool-host/src/node/process.ts`): `/bin/sh -c` (POSIX) or `cmd.exe /d /s /c` (Windows) in its
//! own process group, so a cancel, a timeout or the output cap kills the whole tree (SIGTERM, then SIGKILL after a
//! grace period; `taskkill /T /F` on Windows). stdin is written and closed (or closed at once), so a command never
//! waits for a terminal. Output arrives in chunks through `on_output` as it is produced.

use std::collections::BTreeMap;
use std::io::{Read, Write as _};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use crate::enforce::JobLimits;
use crate::protocol::{ErrorCode, ToolError, ToolResult};

const KILL_GRACE: Duration = Duration::from_secs(2);
const POLL: Duration = Duration::from_millis(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stream {
    Stdout,
    Stderr,
}

impl Stream {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stdout => "stdout",
            Self::Stderr => "stderr",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessExit {
    pub exit_code: Option<i32>,
    pub signal: Option<String>,
}

/// Quotes one argument for this host's shell.
#[must_use]
pub fn quote(argument: &str) -> String {
    if cfg!(windows) {
        format!("\"{}\"", argument.replace('"', "\"\""))
    } else {
        format!("'{}'", argument.replace('\'', "'\\''"))
    }
}

#[cfg(windows)]
fn shell_command(command: &str, env: &BTreeMap<String, String>) -> Command {
    use std::os::windows::process::CommandExt as _;
    let shell = env
        .get("ComSpec")
        .or_else(|| env.get("COMSPEC"))
        .map_or("cmd.exe", String::as_str);
    let mut cmd = Command::new(shell);
    // CREATE_NO_WINDOW: no console flashes up for a background command.
    cmd.creation_flags(0x0800_0000);
    cmd.raw_arg(format!("/d /s /c \"{command}\""));
    cmd
}

#[cfg(not(windows))]
fn shell_command(command: &str, _env: &BTreeMap<String, String>) -> Command {
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c").arg(command);
    cmd
}

/// Signals the child's whole process group (POSIX); the tree on Windows.
fn kill_tree(child: &Child, hard: bool) {
    #[cfg(unix)]
    {
        use nix::sys::signal::{Signal, killpg};
        use nix::unistd::Pid;
        let pid = Pid::from_raw(child.id() as i32);
        let _ = killpg(pid, if hard { Signal::SIGKILL } else { Signal::SIGTERM });
    }
    #[cfg(windows)]
    {
        let _ = hard;
        let _ = Command::new("taskkill")
            .args(["/pid", &child.id().to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

fn signal_name(status: std::process::ExitStatus) -> Option<String> {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt as _;
        status.signal().map(|number| {
            nix::sys::signal::Signal::try_from(number).map_or_else(|_| number.to_string(), |s| s.as_str().to_owned())
        })
    }
    #[cfg(not(unix))]
    {
        let _ = status;
        None
    }
}

enum Message {
    Chunk(Stream, Vec<u8>),
    Closed,
}

fn pump(mut reader: impl Read + Send + 'static, stream: Stream, sender: mpsc::Sender<Message>) {
    std::thread::spawn(move || {
        let mut buffer = vec![0u8; 16 * 1024];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(read) => {
                    if sender.send(Message::Chunk(stream, buffer[..read].to_vec())).is_err() {
                        break;
                    }
                }
            }
        }
        let _ = sender.send(Message::Closed);
    });
}

/// What a run needs: the command line, a confined absolute cwd, the complete scrubbed environment, stdin.
pub struct Spec<'a> {
    pub command: &'a str,
    pub cwd: &'a Path,
    pub env: &'a BTreeMap<String, String>,
    pub stdin: Option<&'a str>,
    /// The job's limits (A3.9, a worker lease's request): on Windows the command runs in its own Job Object, killed
    /// as a whole tree; elsewhere the Rust host does not cap (its report says `none`; Linux direct jobs are the Node
    /// host's).
    pub job: Option<&'a JobLimits>,
}

/// The job's Job Object, made BEFORE the command starts so a refusal means the command never runs uncapped.
#[cfg(windows)]
fn job_object(limits: Option<&JobLimits>) -> ToolResult<Option<crate::enforce::JobObject>> {
    limits
        .map(|limits| {
            crate::enforce::JobObject::create(limits).map_err(|error| {
                ToolError::new(
                    ErrorCode::IoError,
                    format!("cannot hold the command to its limits: {error}"),
                )
            })
        })
        .transpose()
}

/// Runs a command until it exits; `should_stop` is polled (cancel, timeout, output cap) and kills the tree when it
/// answers true. Returns once the process (and its output) is done, also after a kill.
///
/// # Errors
/// `io_error` when the shell cannot be started.
pub fn run(
    spec: &Spec<'_>,
    should_stop: &mut dyn FnMut() -> bool,
    on_output: &mut dyn FnMut(Stream, &[u8]),
) -> ToolResult<ProcessExit> {
    let mut command = shell_command(spec.command, spec.env);
    command
        .current_dir(spec.cwd)
        .env_clear()
        .envs(spec.env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt as _;
        command.process_group(0);
    }
    #[cfg(windows)]
    let job = job_object(spec.job)?;
    #[cfg(not(windows))]
    let _ = spec.job;
    let mut child = command
        .spawn()
        .map_err(|error| ToolError::new(ErrorCode::IoError, format!("cannot start the shell: {error}")))?;
    #[cfg(windows)]
    if let Some(job) = &job
        && let Err(error) = job.assign(&child)
    {
        // Not in its job: it must not run on uncapped.
        kill_tree(&child, true);
        let _ = child.wait();
        return Err(ToolError::new(
            ErrorCode::IoError,
            format!("cannot hold the command to its limits: {error}"),
        ));
    }
    // The whole job at once when the command is in one (everything it started, wherever it was started from).
    let stop = |child: &Child, hard: bool| {
        #[cfg(windows)]
        if let Some(job) = &job {
            let _ = job.kill();
            return;
        }
        kill_tree(child, hard);
    };
    let input = spec.stdin.unwrap_or("").to_owned();
    if let Some(mut stdin) = child.stdin.take() {
        std::thread::spawn(move || {
            // The command may exit without reading its input: nothing to do then.
            let _ = stdin.write_all(input.as_bytes());
        });
    }
    let (sender, receiver) = mpsc::channel();
    if let Some(stdout) = child.stdout.take() {
        pump(stdout, Stream::Stdout, sender.clone());
    }
    if let Some(stderr) = child.stderr.take() {
        pump(stderr, Stream::Stderr, sender.clone());
    }
    drop(sender);
    let mut open_streams = 2;
    let mut status = None;
    let mut killed_at: Option<Instant> = None;
    let mut hard_killed = false;
    loop {
        match receiver.recv_timeout(POLL) {
            Ok(Message::Chunk(stream, bytes)) => on_output(stream, &bytes),
            Ok(Message::Closed) => open_streams -= 1,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                open_streams = 0;
                // Both pipes are closed but the process still runs: poll it at the same pace.
                std::thread::sleep(POLL);
            }
        }
        if status.is_none() {
            status = child.try_wait().ok().flatten();
        }
        if killed_at.is_none() && should_stop() {
            stop(&child, false);
            killed_at = Some(Instant::now());
        }
        if let Some(at) = killed_at
            && !hard_killed
            && at.elapsed() >= KILL_GRACE
        {
            stop(&child, true);
            hard_killed = true;
        }
        if status.is_some() && open_streams == 0 {
            break;
        }
        // Killed, and something that escaped the group still holds the pipes: stop waiting for it.
        if status.is_some() && hard_killed && killed_at.is_some_and(|at| at.elapsed() >= KILL_GRACE * 2) {
            break;
        }
    }
    // The group may outlive the shell (a background job): it goes with its command.
    stop(&child, true);
    let status = match status {
        Some(status) => status,
        None => child
            .wait()
            .map_err(|error| ToolError::new(ErrorCode::IoError, error.to_string()))?,
    };
    Ok(ProcessExit {
        exit_code: status.code(),
        signal: signal_name(status),
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn env() -> BTreeMap<String, String> {
        [("PATH".to_owned(), std::env::var("PATH").unwrap_or_default())]
            .into_iter()
            .collect()
    }

    #[test]
    fn runs_streams_and_reports_the_exit() {
        let env = env();
        let cwd = std::env::temp_dir();
        let mut out = Vec::new();
        let exit = run(
            &Spec {
                command: "echo hi && echo oops 1>&2 && exit 3",
                cwd: &cwd,
                env: &env,
                stdin: None,
                job: None,
            },
            &mut || false,
            &mut |stream, bytes| out.push((stream, bytes.to_vec())),
        )
        .unwrap();
        assert_eq!(exit.exit_code, Some(3));
        assert!(out.contains(&(Stream::Stdout, b"hi\n".to_vec())));
        assert!(out.contains(&(Stream::Stderr, b"oops\n".to_vec())));
    }

    #[test]
    fn stops_the_whole_group() {
        let env = env();
        let cwd = std::env::temp_dir();
        let started = Instant::now();
        let exit = run(
            &Spec {
                command: "sleep 5 & sleep 5; wait",
                cwd: &cwd,
                env: &env,
                stdin: None,
                job: None,
            },
            &mut || started.elapsed() > Duration::from_millis(100),
            &mut |_, _| {},
        )
        .unwrap();
        assert!(started.elapsed() < Duration::from_secs(4));
        assert_eq!(exit.exit_code, None);
        assert_eq!(exit.signal.as_deref(), Some("SIGTERM"));
    }

    #[test]
    fn passes_stdin() {
        let env = env();
        let cwd = std::env::temp_dir();
        let mut out = Vec::new();
        run(
            &Spec {
                command: "cat",
                cwd: &cwd,
                env: &env,
                stdin: Some("piped\n"),
                job: None,
            },
            &mut || false,
            &mut |_, bytes| {
                out.extend_from_slice(bytes);
            },
        )
        .unwrap();
        assert_eq!(out, b"piped\n");
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use crate::enforce::JobLimits;

    /// PowerShell allocating 1 GiB in one array, then exiting 0 (any error stops it with a failure).
    const ALLOCATE: &str = "powershell.exe -NoProfile -Command \"$ErrorActionPreference = 'Stop'; \
        $b = New-Object byte[] (1GB); $b[0] = 1; $b[1GB - 1] = 1; exit 0\"";

    fn run_with(job: Option<&JobLimits>) -> ProcessExit {
        let env: BTreeMap<String, String> = std::env::vars().collect();
        let cwd = std::env::temp_dir();
        run(
            &Spec {
                command: ALLOCATE,
                cwd: &cwd,
                env: &env,
                stdin: None,
                job,
            },
            &mut || false,
            &mut |_, _| {},
        )
        .expect("the command runs")
    }

    #[test]
    fn a_command_with_limits_runs_in_its_job_object() {
        // A worker lease's request (A3.9): 400 MiB for the whole job, so the 1 GiB array fails inside it.
        let limits = JobLimits {
            memory_bytes: 400 * 1024 * 1024,
            cores: 1.0,
            processes: Some(32),
        };
        assert_ne!(
            run_with(Some(&limits)).exit_code,
            Some(0),
            "the allocation past the lease's request must fail"
        );
        // Negative control: the same command with no limits allocates its 1 GiB and exits 0.
        assert_eq!(
            run_with(None).exit_code,
            Some(0),
            "without limits the same allocation succeeds"
        );
    }
}
