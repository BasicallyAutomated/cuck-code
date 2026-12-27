//! The worker wire over a pipe instead of a WebSocket (protocol 1.2, A3.1): what lets a hub drive the Rust host's
//! worker side as a child process, and what the conformance suite does
//! (`packages/tool-host/conformance/worker-rust.test.ts`). One line per event, both directions:
//!
//!   `A`            (in)  a new socket is attached (the worker sends `resume` on it)
//!   `X`            (in)  the socket closed (a dropped connection)
//!   `T<json>`      a text frame
//!   `B<base64>`    a binary frame (a chunk of a frame over the 64 KiB cap)
//!
//!   `h<json>`      (in)  the parent's answer to a transfer request (`./stdio_transport.rs`, `--worker-trees`)
//!   `H<json>`      (out) a transfer request to the parent
//!   `I<json>`      (out) once, first: what this worker serves (`frames`, `sandboxes`, the sandboxes it detected)
//!
//! The end of input stops the worker: every session ends and every host is disposed.

use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;

use super::sched::WorkerSocket;
use super::side::WorkerSide;
pub use super::stdio_transport::Output;
use super::stdio_transport::StdioTransport;

/// The pipe's output, shared by the socket frames and a [`StdioTransport`].
#[must_use]
pub fn output(writer: Box<dyn Write + Send>) -> Output {
    Arc::new(Mutex::new(writer))
}

/// Writes one `tag` line to `out` (the `I` line, before any socket is attached).
///
/// # Errors
/// The pipe is gone.
pub fn write_line(out: &Output, tag: u8, body: &str) -> std::io::Result<()> {
    let mut out = out.lock().unwrap_or_else(PoisonError::into_inner);
    out.write_all(&[tag])?;
    out.write_all(body.as_bytes())?;
    out.write_all(b"\n")?;
    out.flush()
}

/// One attached "socket" on the pipe; it refuses frames once the hub said it closed.
struct PipeSocket {
    out: Output,
    open: AtomicBool,
}

impl PipeSocket {
    fn write_line(&self, tag: u8, body: &[u8]) -> std::io::Result<()> {
        if !self.open.load(Ordering::SeqCst) {
            return Err(std::io::Error::new(std::io::ErrorKind::NotConnected, "socket closed"));
        }
        let mut out = self.out.lock().unwrap_or_else(PoisonError::into_inner);
        out.write_all(&[tag])?;
        out.write_all(body)?;
        out.write_all(b"\n")?;
        out.flush()
    }
}

impl WorkerSocket for PipeSocket {
    fn send_text(&self, text: &str) -> std::io::Result<()> {
        self.write_line(b'T', text.as_bytes())
    }
    fn send_binary(&self, bytes: &[u8]) -> std::io::Result<()> {
        self.write_line(b'B', STANDARD.encode(bytes).as_bytes())
    }
    fn close(&self) {
        self.open.store(false, Ordering::SeqCst);
    }
}

/// Serves `side` on `input`/`output` until the input ends.
pub fn run(side: &WorkerSide, input: &mut dyn BufRead, output: Box<dyn Write + Send>) {
    run_with(side, input, &self::output(output), None);
}

/// Serves `side` on `input`/`out` until the input ends; `transport` (when the side keeps trees over this pipe) gets the
/// parent's `h` answers.
pub fn run_with(side: &WorkerSide, input: &mut dyn BufRead, out: &Output, transport: Option<&StdioTransport>) {
    let mut current: Option<(u64, Arc<PipeSocket>)> = None;
    let mut line = String::new();
    loop {
        line.clear();
        match input.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let text = line.trim_end_matches(['\n', '\r']);
        let (tag, body) = text.split_at(text.len().min(1));
        match tag {
            "A" => {
                if let Some((generation, socket)) = current.take() {
                    socket.close();
                    side.detach(generation);
                }
                let socket = Arc::new(PipeSocket {
                    out: Arc::clone(out),
                    open: AtomicBool::new(true),
                });
                let generation = side.attach(Arc::clone(&socket) as Arc<dyn WorkerSocket>);
                current = Some((generation, socket));
            }
            "X" => {
                if let Some((generation, socket)) = current.take() {
                    socket.close();
                    side.detach(generation);
                }
            }
            "T" => {
                if let Some((generation, _)) = &current {
                    side.receive_text(*generation, body);
                }
            }
            "B" => {
                if let (Some((generation, _)), Ok(bytes)) = (&current, STANDARD.decode(body)) {
                    side.receive_binary(*generation, &bytes);
                }
            }
            "h" => {
                if let Some(transport) = transport {
                    transport.answer(body);
                }
            }
            _ => {}
        }
    }
    if let Some(transport) = transport {
        transport.close();
    }
    side.close();
    // Let the `session.close` frames go out before the process ends.
    std::thread::sleep(std::time::Duration::from_millis(100));
}
