//! The wire (`packages/tool-host/src/wire/server.ts` + `protocol/validate.ts › parseClientMessage`): a host served
//! over NDJSON — one JSON message per line on stdin/stdout. The hello exchange, calls (each on its own thread)
//! with their events and exactly one result, cancels, permission requests answered by the client, terminal events,
//! and `shutdown`. One client per host at a time (it answers the host's permission requests).

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::Duration;

use serde_json::{Map, Value, json};

use crate::cancel::{Abort, Cancel};
use crate::gate::{AskController, Cancelled};
use crate::host::{CallContext, ToolHost};
use crate::protocol::{
    CallEvent, ErrorCode, HostEvent, PROTOCOL_MAJOR, PermissionDecision, ToolError, parse_version, protocol_version,
};

/// A parsed client frame (`ClientMessage`).
#[derive(Debug, Clone, PartialEq)]
pub enum ClientMessage {
    Hello {
        protocol: String,
    },
    Call {
        id: String,
        tool: String,
        input: Option<Value>,
        timeout_ms: Option<u64>,
    },
    Cancel {
        id: String,
    },
    PermissionReply {
        request_id: String,
        decision: PermissionDecision,
    },
    Shutdown,
}

fn protocol_error(message: &str) -> ToolError {
    ToolError::new(ErrorCode::ProtocolError, message)
}

/// Parses one client frame — a host's first line of defence.
///
/// # Errors
/// `protocol_error`.
pub fn parse_client_message(text: &str) -> Result<ClientMessage, ToolError> {
    let json: Value = serde_json::from_str(text).map_err(|_| protocol_error("frame is not JSON"))?;
    let Value::Object(frame) = json else {
        return Err(protocol_error("frame is not an object"));
    };
    let kind = frame.get("type").and_then(Value::as_str).unwrap_or("");
    let id = frame.get("id").and_then(Value::as_str);
    let parsed = match kind {
        "hello" => {
            let protocol = frame.get("protocol").and_then(Value::as_str);
            let named = frame
                .get("client")
                .and_then(|client| client.get("name"))
                .and_then(Value::as_str)
                .is_some();
            match protocol {
                Some(protocol) if named => Some(ClientMessage::Hello {
                    protocol: protocol.to_owned(),
                }),
                _ => None,
            }
        }
        "call" => {
            let tool = frame.get("tool").and_then(Value::as_str);
            let timeout = frame.get("timeoutMs");
            let timeout_ok =
                timeout.is_none_or(|value| value.as_f64().is_some_and(|ms| ms.fract() == 0.0 && ms >= 1.0));
            match (id, tool) {
                (Some(id), Some(tool)) if !id.is_empty() && id.chars().count() <= 200 && timeout_ok => {
                    Some(ClientMessage::Call {
                        id: id.to_owned(),
                        tool: tool.to_owned(),
                        input: frame.get("input").cloned(),
                        timeout_ms: timeout.and_then(Value::as_f64).map(|ms| ms as u64),
                    })
                }
                _ => None,
            }
        }
        "cancel" => id.map(|id| ClientMessage::Cancel { id: id.to_owned() }),
        "permission.reply" => {
            let request_id = frame.get("requestId").and_then(Value::as_str);
            let decision = frame
                .get("decision")
                .and_then(Value::as_str)
                .and_then(PermissionDecision::parse);
            match (request_id, decision) {
                (Some(request_id), Some(decision)) => Some(ClientMessage::PermissionReply {
                    request_id: request_id.to_owned(),
                    decision,
                }),
                _ => None,
            }
        }
        "shutdown" => Some(ClientMessage::Shutdown),
        _ => return Err(protocol_error("unknown message type")),
    };
    parsed.ok_or_else(|| protocol_error(&format!("malformed {kind} message")))
}

struct Server {
    host: ToolHost,
    out: Mutex<Box<dyn Write + Send>>,
    calls: Mutex<HashMap<String, Cancel>>,
    permissions: Mutex<HashMap<String, mpsc::Sender<PermissionDecision>>>,
    ready: AtomicBool,
    closed: AtomicBool,
    max_frame_bytes: usize,
}

impl Server {
    fn send(&self, message: &Value) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        let Ok(mut frame) = serde_json::to_string(message) else {
            return;
        };
        if frame.len() > self.max_frame_bytes && message["type"] == "result" {
            let error = ToolError::new(ErrorCode::TooLarge, "the result exceeds maxFrameBytes")
                .with("limit", self.max_frame_bytes);
            frame = json!({ "type": "result", "id": message["id"], "ok": false, "error": error }).to_string();
        }
        let mut out = self.out.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = out.write_all(frame.as_bytes());
        let _ = out.write_all(b"\n");
        let _ = out.flush();
    }

    fn send_error(&self, error: &ToolError) {
        self.send(&json!({ "type": "error", "error": error }));
    }

    fn shutdown(&self) {
        if self.closed.swap(true, Ordering::SeqCst) {
            return;
        }
        for cancel in self.calls.lock().unwrap_or_else(PoisonError::into_inner).values() {
            cancel.abort(Abort::Cancelled);
        }
        for (_, sender) in self.permissions.lock().unwrap_or_else(PoisonError::into_inner).drain() {
            let _ = sender.send(PermissionDecision::Deny);
        }
        self.host.gate().set_ask(None);
        self.host.dispose();
    }

    /// Answers a frame; false when the connection should close.
    fn handle(self: &Arc<Self>, message: ClientMessage) -> bool {
        if let ClientMessage::Hello { protocol } = &message {
            let compatible = parse_version(protocol).is_some_and(|(major, _)| major == PROTOCOL_MAJOR);
            if !compatible {
                let error = ToolError::new(
                    ErrorCode::ProtocolError,
                    format!("protocol {protocol} is not supported"),
                )
                .with("supported", protocol_version());
                self.send_error(&error);
                return false;
            }
            self.ready.store(true, Ordering::SeqCst);
            let mut hello = serde_json::to_value(self.host.hello()).unwrap_or_else(|_| Value::Object(Map::new()));
            hello["type"] = json!("hello");
            self.send(&hello);
            return true;
        }
        if !self.ready.load(Ordering::SeqCst) {
            self.send_error(&protocol_error("hello first"));
            return true;
        }
        match message {
            ClientMessage::Hello { .. } => true,
            ClientMessage::Call {
                id,
                tool,
                input,
                timeout_ms,
            } => {
                let cancel = Cancel::new();
                {
                    let mut calls = self.calls.lock().unwrap_or_else(PoisonError::into_inner);
                    if calls.contains_key(&id) {
                        drop(calls);
                        let error = protocol_error("duplicate call id");
                        self.send(&json!({ "type": "result", "id": id, "ok": false, "error": error }));
                        return true;
                    }
                    calls.insert(id.clone(), cancel.clone());
                }
                let server = self.clone();
                std::thread::spawn(move || {
                    let events = server.clone();
                    let event_id = id.clone();
                    let on_event = move |event: CallEvent| {
                        events.send(&json!({ "type": "event", "id": event_id, "event": event }));
                    };
                    let context = CallContext {
                        cancel: Some(cancel),
                        on_event: Some(&on_event),
                        grant: false,
                    };
                    let result = server.host.call(&id, &tool, input.as_ref(), timeout_ms, &context);
                    server.calls.lock().unwrap_or_else(PoisonError::into_inner).remove(&id);
                    server.send(&match result {
                        Ok(output) => json!({ "type": "result", "id": id, "ok": true, "output": output }),
                        Err(error) => json!({ "type": "result", "id": id, "ok": false, "error": error }),
                    });
                });
                true
            }
            ClientMessage::Cancel { id } => {
                if let Some(cancel) = self.calls.lock().unwrap_or_else(PoisonError::into_inner).get(&id) {
                    cancel.abort(Abort::Cancelled);
                }
                true
            }
            ClientMessage::PermissionReply { request_id, decision } => {
                if let Some(sender) = self
                    .permissions
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .remove(&request_id)
                {
                    let _ = sender.send(decision);
                }
                true
            }
            ClientMessage::Shutdown => false,
        }
    }
}

/// The controller over the wire: a `permission.request` frame, answered by the client's `permission.reply`.
fn wire_ask(server: Weak<Server>) -> AskController {
    Arc::new(move |request, cancel| {
        let Some(server) = server.upgrade() else {
            return Ok(PermissionDecision::Deny);
        };
        let (sender, receiver) = mpsc::channel();
        let request_id = request.request_id.clone();
        server
            .permissions
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(request_id.clone(), sender);
        server.send(&json!({ "type": "permission.request", "request": request }));
        loop {
            match receiver.recv_timeout(Duration::from_millis(20)) {
                Ok(decision) => return Ok(decision),
                Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(PermissionDecision::Deny),
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if cancel.is_aborted() {
                        server
                            .permissions
                            .lock()
                            .unwrap_or_else(PoisonError::into_inner)
                            .remove(&request_id);
                        return Err(Cancelled);
                    }
                }
            }
        }
    })
}

/// Reads one `\n`-terminated frame of at most `max` bytes. `Ok(None)` at the end of input; `Err(())` for a frame
/// that grew past the limit (the rest of that line is skipped).
fn read_frame(input: &mut dyn BufRead, max: usize) -> std::io::Result<Option<Result<String, ()>>> {
    let mut line: Vec<u8> = Vec::new();
    let mut too_large = false;
    loop {
        let buffer = input.fill_buf()?;
        if buffer.is_empty() {
            return Ok(if line.is_empty() && !too_large {
                None
            } else {
                Some(Ok(String::from_utf8_lossy(&line).into_owned()))
            });
        }
        let (chunk, done) = match buffer.iter().position(|byte| *byte == b'\n') {
            Some(at) => (&buffer[..at], Some(at + 1)),
            None => (buffer, None),
        };
        if !too_large {
            if line.len() + chunk.len() > max {
                too_large = true;
                line.clear();
            } else {
                line.extend_from_slice(chunk);
            }
        }
        let consumed = done.unwrap_or(buffer.len());
        input.consume(consumed);
        if done.is_some() {
            return Ok(Some(if too_large {
                Err(())
            } else {
                Ok(String::from_utf8_lossy(&line).into_owned())
            }));
        }
    }
}

/// Serves `host` on `input`/`output` until the client shuts it down or the input ends. `ask`: whether permission
/// requests go to the client (false: nobody is asked, so actions that need permission are denied, `no_prompt`).
pub fn serve(host: ToolHost, input: &mut dyn BufRead, output: Box<dyn Write + Send>, ask: bool) {
    let max_frame_bytes = host.hello().limits.max_frame_bytes;
    let server = Arc::new(Server {
        host,
        out: Mutex::new(output),
        calls: Mutex::new(HashMap::new()),
        permissions: Mutex::new(HashMap::new()),
        ready: AtomicBool::new(false),
        closed: AtomicBool::new(false),
        max_frame_bytes,
    });
    if ask {
        server.host.gate().set_ask(Some(wire_ask(Arc::downgrade(&server))));
    }
    let events = Arc::downgrade(&server);
    let subscription = server.host.subscribe(Arc::new(move |event: &HostEvent| {
        if let Some(server) = events.upgrade() {
            let mut frame = serde_json::to_value(event).unwrap_or(Value::Null);
            if let Value::Object(map) = &mut frame {
                let kind = map.remove("kind").unwrap_or(Value::Null);
                map.insert("type".to_owned(), kind);
            }
            server.send(&frame);
        }
    }));
    loop {
        match read_frame(input, max_frame_bytes) {
            Ok(None) | Err(_) => break,
            Ok(Some(Err(()))) => server.send_error(&protocol_error("frame too large")),
            Ok(Some(Ok(line))) => {
                let line = line.strip_suffix('\r').unwrap_or(&line);
                if line.is_empty() {
                    continue;
                }
                match parse_client_message(line) {
                    Ok(message) => {
                        if !server.handle(message) {
                            break;
                        }
                    }
                    Err(error) => server.send_error(&error),
                }
            }
        }
    }
    server.host.unsubscribe(subscription);
    server.shutdown();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frames_like_the_reference() {
        assert_eq!(
            parse_client_message(r#"{"type":"hello","protocol":"1.0","client":{"name":"t"}}"#).unwrap(),
            ClientMessage::Hello { protocol: "1.0".into() }
        );
        let code = |text: &str| parse_client_message(text).unwrap_err().message;
        assert_eq!(code("nope"), "frame is not JSON");
        assert_eq!(code("[]"), "frame is not an object");
        assert_eq!(code(r#"{"type":"x"}"#), "unknown message type");
        assert_eq!(
            code(r#"{"type":"call","id":"","tool":"fs.read"}"#),
            "malformed call message"
        );
        assert_eq!(
            code(r#"{"type":"call","id":"a","tool":"fs.read","timeoutMs":0}"#),
            "malformed call message"
        );
        assert!(matches!(
            parse_client_message(r#"{"type":"permission.reply","requestId":"p","decision":"allow_once"}"#),
            Ok(ClientMessage::PermissionReply {
                decision: PermissionDecision::AllowOnce,
                ..
            })
        ));
    }

    #[test]
    fn frames_past_the_limit_are_skipped() {
        let mut input: &[u8] = b"0123456789\nok\n";
        assert_eq!(read_frame(&mut input, 5).unwrap(), Some(Err(())));
        assert_eq!(read_frame(&mut input, 5).unwrap(), Some(Ok("ok".into())));
        assert_eq!(read_frame(&mut input, 5).unwrap(), None);
    }
}
