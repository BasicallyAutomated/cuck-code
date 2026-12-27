//! Terminals through portable-pty (MIT, from wezterm): a real PTY on Linux and macOS (`openpty`) and Windows
//! (`ConPTY`) — colours, line editing, full-screen programs, resize. Output is decoded as UTF-8 (a character split
//! across reads is kept for the next one) and pushed to the host's listeners as `pty.output`; the exit as `pty.exit`.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::Duration;

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

use crate::text::StreamDecoder;

pub type DataListener = Box<dyn Fn(String) + Send + Sync>;
pub type ExitListener = Box<dyn Fn(Option<i32>) + Send + Sync>;

/// The user's shell: `SHELL` (POSIX), `ComSpec` (Windows), else the platform default.
#[must_use]
pub fn default_shell(env: &BTreeMap<String, String>) -> String {
    if cfg!(windows) {
        env.get("ComSpec")
            .or_else(|| env.get("COMSPEC"))
            .cloned()
            .unwrap_or_else(|| "cmd.exe".to_owned())
    } else {
        env.get("SHELL").cloned().unwrap_or_else(|| "/bin/sh".to_owned())
    }
}

/// The cursor-position request `ConPTY` sends at start-up and waits on (`ESC [ 6 n`), and the answer it needs.
const CPR_QUERY: &str = "\u{1b}[6n";
const CPR_REPLY: &str = "\u{1b}[1;1R";

/// Removes `ConPTY`'s cursor-position requests from `text` and says how many there were. A query split across two
/// reads is held in `carry` until its rest arrives, so it is never forwarded half-way. The host answers them itself
/// (a headless host has no terminal to ask, and until it answers, `ConPTY` prints nothing at all); the terminal
/// that shows the output never sees one, so it cannot answer a second time and type the reply into the shell.
fn take_cpr_queries(carry: &mut String, text: &str) -> (String, usize) {
    let mut pending = std::mem::take(carry);
    pending.push_str(text);
    let mut clean = String::with_capacity(pending.len());
    let mut found = 0;
    let mut rest = pending.as_str();
    while let Some(at) = rest.find(CPR_QUERY) {
        clean.push_str(&rest[..at]);
        found += 1;
        rest = &rest[at + CPR_QUERY.len()..];
    }
    // Hold back a tail that could still become the query.
    let hold = (1..CPR_QUERY.len())
        .rev()
        .find(|len| {
            rest.len() >= *len
                && rest.is_char_boundary(rest.len() - len)
                && CPR_QUERY.starts_with(&rest[rest.len() - len..])
        })
        .unwrap_or(0);
    clean.push_str(&rest[..rest.len() - hold]);
    carry.push_str(&rest[rest.len() - hold..]);
    (clean, found)
}

type ExitState = Arc<(Mutex<Option<Option<i32>>>, Condvar)>;

/// One open terminal.
pub struct Pty {
    pub shell: String,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    exit: ExitState,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl Pty {
    /// Starts `shell` in `cwd` with exactly `env` (already scrubbed).
    ///
    /// # Errors
    /// When the PTY cannot be opened or the shell cannot start.
    pub fn spawn(
        shell: &str,
        cwd: &Path,
        cols: u16,
        rows: u16,
        env: &BTreeMap<String, String>,
        on_data: DataListener,
        on_exit: ExitListener,
    ) -> Result<Self, String> {
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|error| error.to_string())?;
        let mut command = CommandBuilder::new(shell);
        command.cwd(cwd);
        command.env_clear();
        for (name, value) in env {
            command.env(name, value);
        }
        if !env.contains_key("TERM") {
            command.env("TERM", "xterm-256color");
        }
        let mut child = pair.slave.spawn_command(command).map_err(|error| error.to_string())?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|error| error.to_string())?;
        let writer: Arc<Mutex<Box<dyn Write + Send>>> = Arc::new(Mutex::new(
            pair.master.take_writer().map_err(|error| error.to_string())?,
        ));
        let reply_writer = writer.clone();
        let killer = child.clone_killer();
        let exit: ExitState = Arc::new((Mutex::new(None), Condvar::new()));
        let (done, reader_done) = std::sync::mpsc::channel::<()>();
        std::thread::spawn(move || {
            let mut decoder = StreamDecoder::default();
            let mut carry = String::new();
            let mut buffer = vec![0u8; 8 * 1024];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) | Err(_) => break,
                    Ok(read) => {
                        let mut text = decoder.write(&buffer[..read]);
                        if cfg!(windows) {
                            let (clean, queries) = take_cpr_queries(&mut carry, &text);
                            text = clean;
                            for _ in 0..queries {
                                let mut writer = reply_writer.lock().unwrap_or_else(PoisonError::into_inner);
                                let _ = writer.write_all(CPR_REPLY.as_bytes());
                                let _ = writer.flush();
                            }
                        }
                        if !text.is_empty() {
                            on_data(text);
                        }
                    }
                }
            }
            let mut rest = decoder.end();
            rest.insert_str(0, &std::mem::take(&mut carry));
            if !rest.is_empty() {
                on_data(rest);
            }
            let _ = done.send(());
        });
        let state = exit.clone();
        std::thread::spawn(move || {
            let code = child.wait().ok().map(|status| status.exit_code() as i32);
            // Output the shell wrote before it exited goes out before its exit (the reader ends at EOF/EIO), unless
            // something it started keeps the terminal open.
            let _ = reader_done.recv_timeout(Duration::from_millis(500));
            let (lock, condvar) = &*state;
            *lock.lock().unwrap_or_else(PoisonError::into_inner) = Some(code);
            condvar.notify_all();
            on_exit(code);
        });
        Ok(Self {
            shell: shell.to_owned(),
            master: Mutex::new(pair.master),
            writer,
            killer: Mutex::new(killer),
            exit,
        })
    }

    /// # Errors
    /// When the terminal is gone.
    pub fn write(&self, data: &str) -> std::io::Result<()> {
        let mut writer = self.writer.lock().unwrap_or_else(PoisonError::into_inner);
        writer.write_all(data.as_bytes())?;
        writer.flush()
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let _ = self
            .master
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .resize(size(cols, rows));
    }

    pub fn kill(&self) {
        let _ = self.killer.lock().unwrap_or_else(PoisonError::into_inner).kill();
    }

    /// Waits up to `timeout` for the exit; `Some(code)` once it exited.
    #[must_use]
    pub fn wait_exit(&self, timeout: Duration) -> Option<Option<i32>> {
        let (lock, condvar) = &*self.exit;
        let state = lock.lock().unwrap_or_else(PoisonError::into_inner);
        let (state, _) = condvar
            .wait_timeout_while(state, timeout, |exit| exit.is_none())
            .unwrap_or_else(PoisonError::into_inner);
        *state
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    fn host_env() -> BTreeMap<String, String> {
        let mut env: BTreeMap<String, String> = std::env::vars().collect();
        env.insert("CONPTY_PROBE".to_owned(), "says-hi".to_owned());
        env
    }

    fn wait_for(output: &Arc<Mutex<String>>, needle: &str) -> bool {
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            if output.lock().unwrap_or_else(PoisonError::into_inner).contains(needle) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        false
    }

    /// A real terminal: `ConPTY` on Windows, `openpty` elsewhere. The probe is expanded by the shell, so seeing
    /// `conpty-says-hi` proves the shell ran our input (the echo of the typed text holds only `$CONPTY_PROBE`).
    #[test]
    fn a_terminal_runs_input_resizes_and_exits() {
        let env = host_env();
        let output = Arc::new(Mutex::new(String::new()));
        let sink = output.clone();
        let pty = Pty::spawn(
            &default_shell(&env),
            &std::env::temp_dir(),
            80,
            24,
            &env,
            Box::new(move |data| sink.lock().unwrap_or_else(PoisonError::into_inner).push_str(&data)),
            Box::new(|_| ()),
        )
        .expect("a terminal");
        let echo = if cfg!(windows) {
            "echo conpty-%CONPTY_PROBE%\r"
        } else {
            "echo conpty-$CONPTY_PROBE\r"
        };
        pty.write(echo).expect("write");
        assert!(
            wait_for(&output, "conpty-says-hi"),
            "the shell did not answer: {:?}",
            output.lock().ok()
        );
        pty.resize(100, 30);
        pty.write("exit\r").expect("write exit");
        if pty.wait_exit(Duration::from_secs(10)).is_none() {
            pty.kill();
            panic!("the shell did not exit after `exit`");
        }
    }

    #[test]
    fn cursor_position_requests_are_answered_by_the_host_not_forwarded() {
        let mut carry = String::new();
        let (clean, found) = take_cpr_queries(&mut carry, "a\u{1b}[6nb\u{1b}[6nc");
        assert_eq!((clean.as_str(), found), ("abc", 2));
        // Split across two reads: held, then recognised.
        let (first, none) = take_cpr_queries(&mut carry, "x\u{1b}[");
        assert_eq!((first.as_str(), none), ("x", 0));
        let (second, one) = take_cpr_queries(&mut carry, "6ny");
        assert_eq!((second.as_str(), one), ("y", 1));
        // A different escape sequence is left alone.
        let (kept, zero) = take_cpr_queries(&mut carry, "\u{1b}[31mred\u{1b}[0m");
        assert_eq!((kept.as_str(), zero), ("\u{1b}[31mred\u{1b}[0m", 0));
        assert_eq!(carry, "");
    }

    #[test]
    fn kill_ends_a_terminal() {
        let env = host_env();
        let pty = Pty::spawn(
            &default_shell(&env),
            &std::env::temp_dir(),
            80,
            24,
            &env,
            Box::new(|_| ()),
            Box::new(|_| ()),
        )
        .expect("a terminal");
        pty.kill();
        assert!(
            pty.wait_exit(Duration::from_secs(10)).is_some(),
            "kill did not end the shell"
        );
    }
}
