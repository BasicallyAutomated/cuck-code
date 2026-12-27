//! The virtual channel a worker session's host is served over (`crate::wire::serve` reads and writes NDJSON):
//! what the hub sent the session comes in as lines; each line the host writes goes into the session's envelope,
//! and a result is journalled `done` and held until the hub's `ack` (`super::side`).

use std::io::{BufRead, Read, Write};
use std::sync::mpsc::Receiver;
use std::sync::{PoisonError, Weak};

use serde_json::Value;

use super::envelope;
use super::side::Inner;

/// What `serve` writes for one session: each line goes into the envelope; a result is journalled `done` and held.
pub(super) struct EnvelopeWriter {
    s: String,
    token: u64,
    side: Weak<Inner>,
    buffer: Vec<u8>,
}

impl EnvelopeWriter {
    pub(super) fn new(s: String, token: u64, side: Weak<Inner>) -> Self {
        Self {
            s,
            token,
            side,
            buffer: Vec::new(),
        }
    }

    fn line(&self, inner: &Inner, line: &[u8]) {
        let state = inner.state.lock().unwrap_or_else(PoisonError::into_inner);
        if state
            .sessions
            .get(&self.s)
            .is_none_or(|session| session.token != self.token)
        {
            return;
        }
        drop(state);
        let Ok(message) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        let Ok(frame) = envelope(&self.s, &message) else { return };
        let id = message.get("id").and_then(Value::as_str).unwrap_or("-").to_owned();
        if message.get("type").and_then(Value::as_str) == Some("result") && id != "-" {
            let key = (self.s.clone(), id.clone());
            inner
                .state
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .held
                .insert(key, frame.clone());
            let _ = inner
                .journal
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .done(&self.s, &id);
        }
        inner.sched.enqueue(Some(&self.s), &id, frame);
    }
}

impl Write for EnvelopeWriter {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.buffer.extend_from_slice(bytes);
        let Some(inner) = self.side.upgrade() else {
            return Ok(bytes.len());
        };
        while let Some(end) = self.buffer.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = self.buffer.drain(..=end).collect();
            self.line(&inner, &line[..line.len() - 1]);
        }
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// What `serve` reads for one session: the lines the hub sent it; the end of input when the session closes.
pub(super) struct ChannelReader {
    lines: Receiver<Vec<u8>>,
    buffer: Vec<u8>,
    at: usize,
}

impl ChannelReader {
    pub(super) fn new(lines: Receiver<Vec<u8>>) -> Self {
        Self {
            lines,
            buffer: Vec::new(),
            at: 0,
        }
    }
}

impl Read for ChannelReader {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        let available = self.fill_buf()?;
        let count = available.len().min(out.len());
        out[..count].copy_from_slice(&available[..count]);
        self.consume(count);
        Ok(count)
    }
}

impl BufRead for ChannelReader {
    fn fill_buf(&mut self) -> std::io::Result<&[u8]> {
        if self.at >= self.buffer.len() {
            match self.lines.recv() {
                Ok(line) => {
                    self.buffer = line;
                    self.at = 0;
                }
                Err(_) => return Ok(&[]),
            }
        }
        Ok(&self.buffer[self.at..])
    }
    fn consume(&mut self, count: usize) {
        self.at += count;
    }
}
