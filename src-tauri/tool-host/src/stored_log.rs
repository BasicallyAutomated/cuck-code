//! Stored logs (ledger A3.27), the Rust host's side of `packages/tool-host/src/node/stored-log.ts`: a command whose
//! output must outlive whoever started it. Its stdout and stderr go straight to a FILE (the child's own handles, never
//! a pipe to this process), it is detached from its parent, and its exit code is written beside the log when it ends.
//! So when the owner dies (the host, its session, the whole process) the command keeps running, nothing it writes is
//! lost, and whoever re-attaches reads the result with `read_stored_log` by its id. The files are the Node host's:
//! `<id>.log`, `<id>.exit` (written whole, by a rename), so either host reads the other's.
//!
//! - POSIX: `/bin/sh -c` in a process group of its own (`<id>.pid` holds its id); `stop_stored` signals the group,
//!   TERM then KILL after the grace.
//! - Windows: a batch file of its own (`<id>.cmd`) run by `cmd.exe`, broken away from the parent's job and placed in
//!   a NAMED Job Object of its own (`Local\cc-stored-<id>`) without kill-on-close, so the job outlives the host that
//!   made it; `stop_stored` opens the job by its name and terminates the whole tree at once. A command that runs
//!   `exit` without `/b` ends the batch before it writes the exit code (its state then stays `running` until it is
//!   stopped); `exit /b <n>` is recorded.
//!
//! The fleet decides what an orphan is and when its grace ends (server/features/fleet/orphans.ts); this is what lets
//! a result outlive its owner and lets an owner-serving job be stopped by someone other than its parent.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read as _, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::protocol::{ErrorCode, ToolError};

/// How much one read returns at most (the Node host's `STORED_READ_LIMIT`).
pub const STORED_READ_LIMIT: usize = 256 * 1024;

/// What to start.
#[derive(Debug, Clone)]
pub struct StoredSpawn {
    /// The command: `/bin/sh -c` on POSIX, a batch file's body on Windows.
    pub command: String,
    pub cwd: PathBuf,
    /// The whole environment it runs with (nothing of this process's is passed on).
    pub env: BTreeMap<String, String>,
    /// Where logs are kept (created when missing).
    pub dir: PathBuf,
    /// The log's id: letters, digits, `_` and `-` (at most 80).
    pub id: String,
}

/// A started command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredProcess {
    pub id: String,
    pub pid: u32,
    pub log_path: PathBuf,
    pub exit_path: PathBuf,
}

/// `running` until the exit code is written; `unknown` when there is no log at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoredState {
    Running,
    Exited,
    Unknown,
}

/// A piece of a stored log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredRead {
    /// Where `text` starts in the log (bytes).
    pub offset: usize,
    pub text: String,
    /// Bytes in the log now.
    pub total: usize,
    pub state: StoredState,
    pub exit_code: Option<i32>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The log and exit files of `id` under `dir`.
///
/// # Errors
/// `invalid_input` for an id that is not letters, digits, `_` and `-`.
pub fn stored_paths(dir: &Path, id: &str) -> Result<(PathBuf, PathBuf), ToolError> {
    if !valid_id(id) {
        return Err(ToolError::new(
            ErrorCode::InvalidInput,
            "a stored log id is letters, digits, _ and - only",
        ));
    }
    Ok((dir.join(format!("{id}.log")), dir.join(format!("{id}.exit"))))
}

fn io_error(what: &str, error: &std::io::Error) -> ToolError {
    ToolError::new(ErrorCode::IoError, format!("{what}: {error}"))
}

/// Starts `spec` detached, its output in its stored log.
///
/// # Errors
/// `invalid_input` for a bad id; `io_error` when the log or the process cannot be made.
pub fn spawn_stored(spec: &StoredSpawn) -> Result<StoredProcess, ToolError> {
    let (log_path, exit_path) = stored_paths(&spec.dir, &spec.id)?;
    fs::create_dir_all(&spec.dir).map_err(|e| io_error("the log folder could not be made", &e))?;
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|e| io_error("the log could not be opened", &e))?;
    let err = log
        .try_clone()
        .map_err(|e| io_error("the log could not be opened", &e))?;
    let pid = platform::spawn(spec, &exit_path, log, err)?;
    Ok(StoredProcess {
        id: spec.id.clone(),
        pid,
        log_path,
        exit_path,
    })
}

/// Reads a stored log from `offset` (any process can, the one that started it or not).
///
/// # Errors
/// `invalid_input` for a bad id; `io_error` when the log exists and cannot be read.
pub fn read_stored_log(dir: &Path, id: &str, offset: usize, limit: usize) -> Result<StoredRead, ToolError> {
    let (log_path, exit_path) = stored_paths(dir, id)?;
    let Ok(mut file) = File::open(&log_path) else {
        return Ok(StoredRead {
            offset: 0,
            text: String::new(),
            total: 0,
            state: StoredState::Unknown,
            exit_code: None,
        });
    };
    let total = file
        .metadata()
        .map_err(|e| io_error("the log could not be read", &e))?
        .len() as usize;
    let start = offset.min(total);
    let length = limit.min(STORED_READ_LIMIT).min(total - start);
    let mut buffer = vec![0; length];
    file.seek(SeekFrom::Start(start as u64))
        .map_err(|e| io_error("the log could not be read", &e))?;
    file.read_exact(&mut buffer)
        .map_err(|e| io_error("the log could not be read", &e))?;
    let exit_code = fs::read_to_string(&exit_path)
        .ok()
        .and_then(|text| text.trim().parse::<i32>().ok());
    Ok(StoredRead {
        offset: start,
        text: String::from_utf8_lossy(&buffer).into_owned(),
        total,
        state: if exit_code.is_some() {
            StoredState::Exited
        } else {
            StoredState::Running
        },
        exit_code,
    })
}

/// Whether anything `id` started is still running (its process group, or the processes in its Job Object).
#[must_use]
pub fn stored_running(dir: &Path, id: &str) -> bool {
    platform::running(dir, id)
}

/// Stops what `id` started, its whole tree, from any process (the owner may be long gone): POSIX asks it to end and
/// kills it after `grace`; a Job Object is terminated at once. True when something was running and now nothing is.
///
/// # Errors
/// `invalid_input` for a bad id.
pub fn stop_stored(dir: &Path, id: &str, grace: Duration) -> Result<bool, ToolError> {
    stored_paths(dir, id)?;
    if !platform::running(dir, id) {
        return Ok(false);
    }
    platform::stop(dir, id, grace);
    let deadline = Instant::now() + Duration::from_secs(5);
    while platform::running(dir, id) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(25));
    }
    Ok(!platform::running(dir, id))
}

#[cfg(unix)]
mod platform {
    use std::fs;
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    use nix::sys::signal::{Signal, killpg};
    use nix::unistd::Pid;

    use super::{File, StoredSpawn, ToolError, io_error};

    /// The shell that runs the command and records its exit (the Node host's runner): the command and the exit file
    /// come in the environment, the command runs in a subshell (its own `exit` ends only itself), and the exit file
    /// is written whole by a rename.
    const RUNNER: &str = r#"( eval "$CC_STORED_COMMAND" ); code=$?; printf "%s" "$code" > "$CC_STORED_EXIT.tmp"; mv "$CC_STORED_EXIT.tmp" "$CC_STORED_EXIT"; exit "$code""#;

    fn pid_path(dir: &Path, id: &str) -> std::path::PathBuf {
        dir.join(format!("{id}.pid"))
    }

    pub fn spawn(spec: &StoredSpawn, exit_path: &Path, out: File, err: File) -> Result<u32, ToolError> {
        use std::os::unix::process::CommandExt as _;
        let mut command = Command::new("/bin/sh");
        command
            .args(["-c", RUNNER])
            .current_dir(&spec.cwd)
            .env_clear()
            .envs(&spec.env)
            .env("CC_STORED_COMMAND", &spec.command)
            .env("CC_STORED_EXIT", exit_path)
            .stdin(Stdio::null())
            .stdout(Stdio::from(out))
            .stderr(Stdio::from(err))
            // A process group of its own: the parent's death, its signals and its pipes never reach it.
            .process_group(0);
        let child = command
            .spawn()
            .map_err(|e| io_error("the command could not start", &e))?;
        let pid = child.id();
        fs::write(pid_path(&spec.dir, &spec.id), pid.to_string())
            .map_err(|e| io_error("the pid could not be kept", &e))?;
        // Reaped here while this process lives (so a finished job is never a zombie that still "runs"); when this
        // process dies first, init reaps it.
        let mut child = child;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(pid)
    }

    fn group(dir: &Path, id: &str) -> Option<Pid> {
        let text = fs::read_to_string(pid_path(dir, id)).ok()?;
        text.trim()
            .parse::<i32>()
            .ok()
            .filter(|pid| *pid > 1)
            .map(Pid::from_raw)
    }

    pub fn running(dir: &Path, id: &str) -> bool {
        group(dir, id).is_some_and(|pid| killpg(pid, None).is_ok())
    }

    pub fn stop(dir: &Path, id: &str, grace: Duration) {
        let Some(pid) = group(dir, id) else { return };
        let _ = killpg(pid, Signal::SIGTERM);
        let deadline = Instant::now() + grace;
        while killpg(pid, None).is_ok() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(25));
        }
        let _ = killpg(pid, Signal::SIGKILL);
    }
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod platform {
    use std::fs;
    use std::os::windows::io::AsRawHandle as _;
    use std::os::windows::process::CommandExt as _;
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::time::Duration;

    use windows_sys::Win32::Foundation::{CloseHandle, DUPLICATE_SAME_ACCESS, DuplicateHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
        JobObjectBasicAccountingInformation, OpenJobObjectW, QueryInformationJobObject, TerminateJobObject,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    use super::{File, StoredSpawn, ToolError, io_error};
    use crate::protocol::ErrorCode;

    /// Job Object access rights (winnt.h): query its accounting, terminate it.
    const JOB_OBJECT_QUERY: u32 = 0x0004;
    const JOB_OBJECT_TERMINATE: u32 = 0x0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const ERROR_ACCESS_DENIED: i32 = 5;

    fn job_name(id: &str) -> Vec<u16> {
        format!("Local\\cc-stored-{id}").encode_utf16().chain(Some(0)).collect()
    }

    /// The batch file: the command under a label, its exit code recorded whole (a rename) when it returns.
    fn script(command: &str, exit_path: &Path) -> String {
        let exit = exit_path.display();
        format!(
            "@echo off\r\ncall :cc_run\r\nset CC_STORED_CODE=%errorlevel%\r\n>\"{exit}.tmp\" echo %CC_STORED_CODE%\r\nmove /y \"{exit}.tmp\" \"{exit}\" >nul\r\nexit /b %CC_STORED_CODE%\r\n:cc_run\r\n{command}\r\nexit /b\r\n"
        )
    }

    struct Job(HANDLE);
    impl Drop for Job {
        fn drop(&mut self) {
            // SAFETY: the handle came from CreateJobObjectW / OpenJobObjectW and is closed once. Closing it does not end
            // the job (no kill-on-close): the job lives as long as a process is in it.
            unsafe { CloseHandle(self.0) };
        }
    }

    fn open(id: &str, access: u32) -> Option<Job> {
        let name = job_name(id);
        // SAFETY: `name` is a NUL-terminated UTF-16 string that outlives the call; the result is checked.
        let handle = unsafe { OpenJobObjectW(access, 0, name.as_ptr()) };
        (!handle.is_null()).then_some(Job(handle))
    }

    pub fn spawn(spec: &StoredSpawn, exit_path: &Path, out: File, err: File) -> Result<u32, ToolError> {
        let batch = spec.dir.join(format!("{}.cmd", spec.id));
        fs::write(&batch, script(&spec.command, exit_path))
            .map_err(|e| io_error("the batch file could not be made", &e))?;
        let name = job_name(&spec.id);
        // SAFETY: default security; `name` is NUL-terminated and outlives the call; the result is checked.
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), name.as_ptr()) };
        if handle.is_null() {
            return Err(io_error(
                "the job object could not be made",
                &std::io::Error::last_os_error(),
            ));
        }
        let job = Job(handle);
        let start = |flags: u32, out: File, err: File| {
            let mut command = Command::new("cmd.exe");
            command
                .raw_arg(format!("/d /c \"{}\"", batch.display()))
                .current_dir(&spec.cwd)
                .env_clear()
                .envs(&spec.env)
                .stdin(Stdio::null())
                .stdout(Stdio::from(out))
                .stderr(Stdio::from(err))
                .creation_flags(flags);
            command.spawn()
        };
        let detached = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
        let (out2, err2) = (
            out.try_clone()
                .map_err(|e| io_error("the log could not be opened", &e))?,
            err.try_clone()
                .map_err(|e| io_error("the log could not be opened", &e))?,
        );
        // Out of the parent's job when it allows that (so the parent's job ending cannot take it); inside it otherwise
        // (a job that forbids breakaway), still in a job of its own beside it.
        let child = match start(detached | CREATE_BREAKAWAY_FROM_JOB, out, err) {
            Ok(child) => child,
            Err(error) if error.raw_os_error() == Some(ERROR_ACCESS_DENIED) => {
                start(detached, out2, err2).map_err(|e| io_error("the command could not start", &e))?
            }
            Err(error) => return Err(io_error("the command could not start", &error)),
        };
        // SAFETY: both handles are live (the job above, the child's process handle until `child` drops).
        if unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle().cast()) } == 0 {
            let error = std::io::Error::last_os_error();
            return Err(ToolError::new(
                ErrorCode::IoError,
                format!("the job object could not take the command: {error}"),
            ));
        }
        // The job's NAME lasts only while someone holds a handle to it (a process inside a job does not count), and this
        // process may die first: the command itself is given one, so `stop_stored` can find the job by name for as long
        // as the command runs.
        let mut kept: HANDLE = std::ptr::null_mut();
        // SAFETY: all three handles are live; `kept` receives a handle valid in the child process only (never used here).
        let duplicated = unsafe {
            DuplicateHandle(
                GetCurrentProcess(),
                job.0,
                child.as_raw_handle().cast(),
                &raw mut kept,
                0,
                0,
                DUPLICATE_SAME_ACCESS,
            )
        };
        if duplicated == 0 {
            let error = std::io::Error::last_os_error();
            return Err(ToolError::new(
                ErrorCode::IoError,
                format!("the job could not be handed to the command: {error}"),
            ));
        }
        let pid = child.id();
        // Neither waited for nor killed: dropping the handles leaves the command and its job running.
        drop(child);
        drop(job);
        Ok(pid)
    }

    pub fn running(_dir: &Path, id: &str) -> bool {
        let Some(job) = open(id, JOB_OBJECT_QUERY) else {
            return false;
        };
        let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        // SAFETY: the pointer and size describe `info`, which outlives the call.
        let ok = unsafe {
            QueryInformationJobObject(
                job.0,
                JobObjectBasicAccountingInformation,
                std::ptr::from_mut(&mut info).cast(),
                std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                std::ptr::null_mut(),
            )
        };
        ok != 0 && info.ActiveProcesses > 0
    }

    pub fn stop(_dir: &Path, id: &str, _grace: Duration) {
        let Some(job) = open(id, JOB_OBJECT_TERMINATE) else {
            return;
        };
        // SAFETY: a live job handle opened with terminate access.
        unsafe { TerminateJobObject(job.0, 1) };
    }
}

#[cfg(not(any(unix, windows)))]
mod platform {
    use std::path::Path;
    use std::time::Duration;

    use super::{File, StoredSpawn, ToolError};
    use crate::protocol::ErrorCode;

    pub fn spawn(_spec: &StoredSpawn, _exit: &Path, _out: File, _err: File) -> Result<u32, ToolError> {
        Err(ToolError::new(
            ErrorCode::Unsupported,
            "stored logs need POSIX or Windows",
        ))
    }
    pub fn running(_dir: &Path, _id: &str) -> bool {
        false
    }
    pub fn stop(_dir: &Path, _id: &str, _grace: Duration) {}
}

/// The environment a stored command gets in the tests: just enough to find its programs.
#[cfg(test)]
fn test_env() -> BTreeMap<String, String> {
    ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "ComSpec", "TEMP", "TMP"]
        .iter()
        .filter_map(|key| std::env::var(key).ok().map(|value| ((*key).to_owned(), value)))
        .collect()
}

/// Starts `command` stored, from a PARENT process that exits at once (this test binary run again, in
/// `parent_mode`): what the owner's death means for the job is what the tests check.
#[cfg(test)]
fn spawn_from_dying_parent(dir: &Path, id: &str, command: &str) -> u32 {
    use std::io::{BufRead as _, BufReader};
    use std::process::{Command, Stdio};
    let exe = std::env::current_exe().expect("the test binary");
    let mut parent = Command::new(exe)
        .args([
            "--exact",
            "stored_log::tests::parent_mode",
            "--nocapture",
            "--test-threads=1",
        ])
        .env("CC_STORED_PARENT_DIR", dir)
        .env("CC_STORED_PARENT_ID", id)
        .env("CC_STORED_PARENT_COMMAND", command)
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .expect("the parent");
    let stdout = parent.stdout.take().expect("its stdout");
    let mut pid = None;
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        // libtest prints the test's name on the same line first.
        if let Some((_, rest)) = line.split_once("CC_STORED_PID=") {
            pid = rest.trim().parse::<u32>().ok();
            break;
        }
    }
    // The owner is gone: it exits right after starting the job (and is reaped here).
    let status = parent.wait().expect("the parent ends");
    assert!(status.success(), "the parent failed: {status}");
    pid.expect("the parent printed the job's pid")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cc-stored-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("a scratch folder");
        dir
    }

    fn wait_for(mut done: impl FnMut() -> bool, ms: u64) -> bool {
        let deadline = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < deadline {
            if done() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        done()
    }

    /// Not a test of its own: the parent the other tests start (does nothing unless they set its environment).
    #[test]
    fn parent_mode() {
        let (Ok(dir), Ok(id), Ok(command)) = (
            std::env::var("CC_STORED_PARENT_DIR"),
            std::env::var("CC_STORED_PARENT_ID"),
            std::env::var("CC_STORED_PARENT_COMMAND"),
        ) else {
            return;
        };
        let started = spawn_stored(&StoredSpawn {
            command,
            cwd: PathBuf::from(&dir),
            env: test_env(),
            dir: PathBuf::from(&dir),
            id,
        })
        .expect("the stored job starts");
        println!("CC_STORED_PID={}", started.pid);
        // The owner dies at once, mid-run: nothing waits for the job, no handle to it is kept.
        std::process::exit(0);
    }

    #[cfg(unix)]
    const RESULT: &str = r#"sleep 1; echo "result: 42""#;
    #[cfg(windows)]
    const RESULT: &str = "ping -n 2 127.0.0.1 >nul\r\necho result: 42";
    #[cfg(unix)]
    const SERVER: &str = "sleep 60";
    #[cfg(windows)]
    const SERVER: &str = "ping -n 60 127.0.0.1 >nul";

    #[test]
    fn a_result_outlives_its_owner_and_is_read_by_another_process() {
        let dir = scratch("result");
        spawn_from_dying_parent(&dir, "result-job", RESULT);
        assert!(
            wait_for(
                || read_stored_log(&dir, "result-job", 0, STORED_READ_LIMIT)
                    .is_ok_and(|r| r.state == StoredState::Exited),
                15_000
            ),
            "the job never recorded its exit"
        );
        let read = read_stored_log(&dir, "result-job", 0, STORED_READ_LIMIT).expect("readable");
        assert_eq!(read.exit_code, Some(0));
        assert!(read.text.contains("result: 42"), "log: {:?}", read.text);
        // The runner records the exit just before its own shell returns: the group is gone a moment after.
        assert!(
            wait_for(|| !stored_running(&dir, "result-job"), 5_000),
            "the job still runs after its exit was recorded"
        );
        // Reading from an offset returns only what follows it.
        let tail = read_stored_log(&dir, "result-job", read.total - 4, STORED_READ_LIMIT).expect("readable");
        assert_eq!(tail.offset, read.total - 4);
        assert_eq!(tail.text.len(), 4);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_owner_serving_job_outlives_its_parent_until_stopped_after_the_grace() {
        let dir = scratch("server");
        spawn_from_dying_parent(&dir, "dev-server", SERVER);
        // The owner is dead and the job still runs (a detached job outlives its parent) through the grace.
        std::thread::sleep(Duration::from_millis(800));
        assert!(stored_running(&dir, "dev-server"), "the job died with its parent");
        assert!(stop_stored(&dir, "dev-server", Duration::from_millis(500)).expect("a valid id"));
        assert!(!stored_running(&dir, "dev-server"), "the job outlived the stop");
        // Stopped, never exited by itself: no exit code was written.
        let read = read_stored_log(&dir, "dev-server", 0, STORED_READ_LIMIT).expect("readable");
        assert_eq!(read.exit_code, None);
        // A second stop finds nothing running.
        assert!(!stop_stored(&dir, "dev-server", Duration::from_millis(100)).expect("a valid id"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_exit_code_is_recorded_and_an_unknown_log_says_so() {
        let dir = scratch("exit");
        #[cfg(unix)]
        let command = "echo out; echo err >&2; exit 3";
        #[cfg(windows)]
        let command = "echo out\r\necho err 1>&2\r\nexit /b 3";
        spawn_stored(&StoredSpawn {
            command: command.to_owned(),
            cwd: dir.clone(),
            env: test_env(),
            dir: dir.clone(),
            id: "exit-3".to_owned(),
        })
        .expect("starts");
        assert!(wait_for(
            || read_stored_log(&dir, "exit-3", 0, STORED_READ_LIMIT).is_ok_and(|r| r.state == StoredState::Exited),
            10_000
        ));
        let read = read_stored_log(&dir, "exit-3", 0, STORED_READ_LIMIT).expect("readable");
        assert_eq!(read.exit_code, Some(3));
        assert!(
            read.text.contains("out") && read.text.contains("err"),
            "log: {:?}",
            read.text
        );
        let none = read_stored_log(&dir, "never-started", 0, STORED_READ_LIMIT).expect("readable");
        assert_eq!(none.state, StoredState::Unknown);
        assert!(stored_paths(&dir, "../escape").is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
