//! Turns between sessions on the one worker socket (protocol 1.2, A3.1), as the TypeScript `FrameScheduler`
//! (`packages/tool-host/src/wire/worker-mux.ts`): each session has a queue, the connection's own frames go first,
//! and the sender takes ONE frame (or one chunk of a big one) per session per turn, so a session moving a megabyte
//! delays another's call by one 64 KiB chunk, not by the megabyte. Frames stay queued while no socket is attached;
//! a half-sent one starts again from its first chunk on the next socket.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread;

use super::{Outgoing, frames_for};

/// The part of a WebSocket the worker wire needs (a real socket, the stdio transport, a test pair).
pub trait WorkerSocket: Send + Sync {
    /// Writes one text frame.
    ///
    /// # Errors
    /// The socket is closed.
    fn send_text(&self, text: &str) -> std::io::Result<()>;
    /// Writes one binary frame.
    ///
    /// # Errors
    /// The socket is closed.
    fn send_binary(&self, bytes: &[u8]) -> std::io::Result<()>;
    fn close(&self);
}

/// The connection's own queue (control frames: `resume`, `session.close`, ...).
type Key = Option<String>;

struct Item {
    key: Key,
    id: String,
    text: String,
    /// The frames cut for the current socket and how many went out.
    frames: Option<(Vec<Frame>, usize)>,
}

enum Frame {
    Text(String),
    Binary(Vec<u8>),
}

struct State {
    queues: HashMap<Key, VecDeque<Item>>,
    turns: VecDeque<Key>,
    socket: Option<(u64, Arc<dyn WorkerSocket>)>,
    stopped: bool,
}

/// One sender thread for the connection.
pub struct Scheduler {
    shared: Arc<(Mutex<State>, Condvar)>,
    max: usize,
}

impl Scheduler {
    /// Starts the sender thread; `max` is the largest frame (default: the shared 64 KiB cap).
    #[must_use]
    pub fn start(max: Option<usize>) -> Self {
        let shared = Arc::new((
            Mutex::new(State {
                queues: HashMap::new(),
                turns: VecDeque::new(),
                socket: None,
                stopped: false,
            }),
            Condvar::new(),
        ));
        let max = max.unwrap_or(crate::protocol::worker_limits::MAX_SHARED_FRAME_BYTES);
        let pump = Arc::clone(&shared);
        thread::spawn(move || run(&pump, max));
        Self { shared, max }
    }

    #[must_use]
    pub fn max_frame_bytes(&self) -> usize {
        self.max
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.shared.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Queues one JSON frame (`s` None: the connection's own, which goes before any session's).
    pub fn enqueue(&self, s: Option<&str>, id: &str, text: String) {
        let key: Key = s.map(str::to_owned);
        let mut state = self.lock();
        let queue = state.queues.entry(key.clone()).or_default();
        let was_empty = queue.is_empty();
        queue.push_back(Item {
            key: key.clone(),
            id: id.to_owned(),
            text,
            frames: None,
        });
        if was_empty {
            state.turns.push_back(key);
        }
        self.shared.1.notify_all();
    }

    /// A new socket (its generation): queued frames start going out.
    pub fn attach(&self, generation: u64, socket: Arc<dyn WorkerSocket>) {
        let mut state = self.lock();
        state.socket = Some((generation, socket));
        self.shared.1.notify_all();
    }

    /// The socket of `generation` is gone: frames stay queued, half-sent ones restart from their first chunk.
    pub fn detach(&self, generation: u64) {
        let mut state = self.lock();
        if state.socket.as_ref().is_some_and(|(current, _)| *current == generation) {
            state.socket = None;
            reset(&mut state);
        }
    }

    pub fn stop(&self) {
        let mut state = self.lock();
        state.stopped = true;
        self.shared.1.notify_all();
    }
}

impl Drop for Scheduler {
    fn drop(&mut self) {
        self.stop();
    }
}

fn reset(state: &mut State) {
    for queue in state.queues.values_mut() {
        for item in queue {
            item.frames = None;
        }
    }
}

fn run(shared: &Arc<(Mutex<State>, Condvar)>, max: usize) {
    let (lock, ready) = &**shared;
    loop {
        let mut state = lock.lock().unwrap_or_else(PoisonError::into_inner);
        while !state.stopped && (state.socket.is_none() || !state.queues.values().any(|queue| !queue.is_empty())) {
            state = ready.wait(state).unwrap_or_else(PoisonError::into_inner);
        }
        if state.stopped {
            return;
        }
        // The connection's own frames first; otherwise the next session in turn.
        let key = if state.queues.get(&None).is_some_and(|queue| !queue.is_empty()) {
            state.turns.retain(Option::is_some);
            None
        } else {
            state.turns.pop_front().unwrap_or(None)
        };
        let Some((generation, socket)) = state.socket.clone() else {
            continue;
        };
        let Some(mut item) = state.queues.get_mut(&key).and_then(VecDeque::pop_front) else {
            continue;
        };
        drop(state);

        let (frames, sent) = item.frames.get_or_insert_with(|| {
            let cut = match frames_for(item.key.as_deref().unwrap_or("-"), &item.id, &item.text, Some(max)) {
                Outgoing::Text(text) => vec![Frame::Text(text)],
                Outgoing::Binary(chunks) => chunks.into_iter().map(Frame::Binary).collect(),
            };
            (cut, 0)
        });
        let written = match &frames[*sent] {
            Frame::Text(text) => socket.send_text(text),
            Frame::Binary(bytes) => socket.send_binary(bytes),
        };
        let finished = written.is_ok() && *sent + 1 == frames.len();
        if written.is_ok() {
            *sent += 1;
        }

        let mut state = lock.lock().unwrap_or_else(PoisonError::into_inner);
        if written.is_err() && state.socket.as_ref().is_some_and(|(current, _)| *current == generation) {
            state.socket = None;
            socket.close();
        }
        if written.is_err() {
            item.frames = None;
        }
        let queue = state.queues.entry(key.clone()).or_default();
        if !finished {
            queue.push_front(item);
        }
        let more = !queue.is_empty();
        if written.is_err() {
            reset(&mut state);
        }
        if more && key.is_some() && !state.turns.contains(&key) {
            state.turns.push_back(key);
        }
    }
}
