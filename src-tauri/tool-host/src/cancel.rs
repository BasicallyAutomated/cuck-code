//! Cancellation: a shared token a call's work checks (the Rust twin of an `AbortSignal` with a reason). The first
//! reason wins; waiting is a condition variable, so a waiting call wakes the moment it is cancelled. Tokens form a
//! tree: aborting one aborts its children (a call's token under the host's lifetime and the caller's cancel; a
//! command's own token under its call's).

use std::sync::{Arc, Condvar, Mutex, PoisonError, Weak};
use std::time::{Duration, Instant};

/// Why work stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Abort {
    Cancelled,
    Timeout,
    OutputLimit,
}

impl Abort {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Cancelled => "cancelled",
            Self::Timeout => "timeout",
            Self::OutputLimit => "output_limit",
        }
    }
}

type Shared = (Mutex<State>, Condvar);

#[derive(Debug, Default)]
struct State {
    reason: Option<Abort>,
    children: Vec<Weak<Shared>>,
}

/// A cancellation token (cheap to clone; clones share the state).
#[derive(Debug, Clone, Default)]
pub struct Cancel {
    inner: Arc<Shared>,
}

impl Cancel {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Aborts with `reason` unless already aborted (the first reason wins), then the children.
    pub fn abort(&self, reason: Abort) {
        let children = {
            let (lock, condvar) = &*self.inner;
            let mut state = lock.lock().unwrap_or_else(PoisonError::into_inner);
            if state.reason.is_some() {
                return;
            }
            state.reason = Some(reason);
            condvar.notify_all();
            std::mem::take(&mut state.children)
        };
        for child in children.iter().filter_map(Weak::upgrade) {
            Self { inner: child }.abort(reason);
        }
    }

    /// Makes `child` abort when this token does (at once, if it already has).
    pub fn adopt(&self, child: &Self) {
        let reason = {
            let mut state = self.inner.0.lock().unwrap_or_else(PoisonError::into_inner);
            if state.reason.is_none() {
                state.children.retain(|weak| weak.strong_count() > 0);
                state.children.push(Arc::downgrade(&child.inner));
            }
            state.reason
        };
        if let Some(reason) = reason {
            child.abort(reason);
        }
    }

    /// A new token that aborts when this one does.
    #[must_use]
    pub fn child(&self) -> Self {
        let child = Self::new();
        self.adopt(&child);
        child
    }

    #[must_use]
    pub fn reason(&self) -> Option<Abort> {
        self.inner.0.lock().unwrap_or_else(PoisonError::into_inner).reason
    }

    #[must_use]
    pub fn is_aborted(&self) -> bool {
        self.reason().is_some()
    }

    /// Waits up to `timeout` for an abort; answers the reason, or None when the time ran out first.
    #[must_use]
    pub fn wait(&self, timeout: Duration) -> Option<Abort> {
        let (lock, condvar) = &*self.inner;
        let deadline = Instant::now() + timeout;
        let mut state = lock.lock().unwrap_or_else(PoisonError::into_inner);
        while state.reason.is_none() {
            let now = Instant::now();
            if now >= deadline {
                return None;
            }
            state = condvar
                .wait_timeout(state, deadline - now)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        state.reason
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_reason_wins_and_wakes_waiters() {
        let token = Cancel::new();
        assert_eq!(token.wait(Duration::from_millis(5)), None);
        let other = token.clone();
        let waiter = std::thread::spawn(move || other.wait(Duration::from_secs(5)));
        std::thread::sleep(Duration::from_millis(20));
        token.abort(Abort::Timeout);
        token.abort(Abort::Cancelled);
        assert_eq!(waiter.join().unwrap(), Some(Abort::Timeout));
        assert_eq!(token.reason(), Some(Abort::Timeout));
    }

    #[test]
    fn children_follow_their_parents() {
        let lifetime = Cancel::new();
        let outer = Cancel::new();
        let call = lifetime.child();
        outer.adopt(&call);
        let command = call.child();
        command.abort(Abort::OutputLimit);
        assert_eq!(call.reason(), None);
        outer.abort(Abort::Cancelled);
        assert_eq!(call.reason(), Some(Abort::Cancelled));
        assert_eq!(command.reason(), Some(Abort::OutputLimit));
        let late = outer.child();
        assert_eq!(late.reason(), Some(Abort::Cancelled));
        assert_eq!(lifetime.reason(), None);
    }
}
