//! Rust panics → the frontend's error reporter (capability `lifecycle.errorReporting`, src/app/lifecycle/errors).
//!
//! A panic hook (chained before the previous one, so the default stderr message still prints) does three things:
//!  - logs one content-free line, `rust.panic thread=… location=…` (never the message: it may carry data);
//!  - writes `last-panic.json` (message, location, thread, time) into the app's log directory, so a panic that
//!    takes the process down is reported on the NEXT start;
//!  - best effort, hands it to the running page at once (`deliver`).
//!
//! Delivery is a script evaluated in the main window (no IPC command, so no new permission): it appends the
//! panic to `window.__APP_NATIVE_PANICS__` and dispatches `app-native-panic`; the frontend reads the array when
//! its reporter starts and listens for later ones. The frontend scrubs the message like any error before it
//! reaches `Platform.reportError`. Nothing is evaluated unless the window is the app's own page.
//!
//! No switch here: with `lifecycle.errorReporting` off nobody reads the array (it stays a few bytes in memory).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

/// File name of the panic left by the previous run.
const LAST_PANIC_FILE: &str = "last-panic.json";
/// Longest panic message kept (characters): enough to recognise it, bounded for the report.
const MESSAGE_MAX_CHARS: usize = 300;

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct PanicRecord {
    pub message: String,
    pub location: String,
    pub thread: String,
    /// Seconds since the Unix epoch.
    pub at: u64,
}

/// Panics waiting for the page (the previous run's, read at start), delivered once it has loaded.
#[derive(Clone, Default)]
pub struct PendingPanics(Arc<Mutex<Vec<PanicRecord>>>);

impl PendingPanics {
    fn push(&self, record: PanicRecord) {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).push(record);
    }

    /// Takes everything waiting (the page loaded).
    pub fn take(&self) -> Vec<PanicRecord> {
        std::mem::take(&mut *self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

/// The script that hands panics to the page.
#[must_use]
pub fn delivery_script(records: &[PanicRecord]) -> Option<String> {
    if records.is_empty() {
        return None;
    }
    // JSON is a valid JS expression (ES2019 allows U+2028/2029 in strings), and serde escapes `</script>`-free.
    let json = serde_json::to_string(records).ok()?;
    Some(format!(
        "(function(p){{var w=window;w.__APP_NATIVE_PANICS__=(w.__APP_NATIVE_PANICS__||[]).concat(p);\
         w.dispatchEvent(new Event('app-native-panic'));}})({json});"
    ))
}

/// Hands `records` to the page in `window` (best effort: a window that is gone or not loaded drops them).
pub fn deliver<R: Runtime>(window: &WebviewWindow<R>, records: &[PanicRecord]) {
    if let Some(script) = delivery_script(records)
        && let Err(error) = window.eval(script)
    {
        log::warn!("rust.panic.deliver_failed error={error}");
    }
}

fn truncate(text: &str) -> String {
    text.chars().take(MESSAGE_MAX_CHARS).collect()
}

fn payload_message(info: &std::panic::PanicHookInfo<'_>) -> String {
    let payload = info.payload();
    if let Some(text) = payload.downcast_ref::<&str>() {
        truncate(text)
    } else if let Some(text) = payload.downcast_ref::<String>() {
        truncate(text)
    } else {
        String::from("non-string panic payload")
    }
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

/// Reads and deletes the previous run's panic file.
#[must_use]
pub fn take_last_panic(dir: &Path) -> Option<PanicRecord> {
    let path = dir.join(LAST_PANIC_FILE);
    let text = std::fs::read_to_string(&path).ok()?;
    if let Err(error) = std::fs::remove_file(&path) {
        log::warn!("rust.panic.file_remove_failed error={error}");
    }
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let field = |name: &str| value.get(name).and_then(serde_json::Value::as_str).map(truncate);
    Some(PanicRecord {
        message: field("message")?,
        location: field("location")?,
        thread: field("thread").unwrap_or_default(),
        at: value.get("at").and_then(serde_json::Value::as_u64).unwrap_or(0),
    })
}

fn write_panic_file(dir: &Path, record: &PanicRecord) {
    let Ok(json) = serde_json::to_string(record) else {
        return;
    };
    if std::fs::create_dir_all(dir).is_ok() {
        // Inside a panic hook: a failure here has nowhere to go but the log.
        if let Err(error) = std::fs::write(dir.join(LAST_PANIC_FILE), json) {
            log::warn!("rust.panic.file_write_failed error={error}");
        }
    }
}

/// Installs the panic hook and queues the previous run's panic for the page. Call once, in setup.
pub fn install<R: Runtime>(app: &AppHandle<R>, window_label: &'static str) -> PendingPanics {
    let pending = PendingPanics::default();
    let dir: Option<PathBuf> = app.path().app_log_dir().ok();
    if let Some(record) = dir.as_deref().and_then(take_last_panic) {
        log::info!("rust.panic.previous_run location={}", record.location);
        pending.push(record);
    }
    let handle = app.clone();
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map_or_else(|| String::from("unknown"), |at| format!("{}:{}", at.file(), at.line()));
        let thread = std::thread::current().name().unwrap_or("unnamed").to_owned();
        log::error!("rust.panic thread={thread} location={location}");
        let record = PanicRecord {
            message: payload_message(info),
            location,
            thread,
            at: now_secs(),
        };
        if let Some(dir) = dir.as_deref() {
            write_panic_file(dir, &record);
        }
        if let Some(window) = handle.get_webview_window(window_label) {
            deliver(&window, std::slice::from_ref(&record));
        }
        previous(info);
    }));
    pending
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record() -> PanicRecord {
        PanicRecord {
            message: String::from("index out of bounds"),
            location: String::from("src/lib.rs:10"),
            thread: String::from("main"),
            at: 1,
        }
    }

    #[test]
    fn the_previous_run_panic_is_read_once() {
        let dir = std::env::temp_dir().join(format!("panic-report-{}", std::process::id()));
        write_panic_file(&dir, &record());
        assert_eq!(take_last_panic(&dir), Some(record()));
        assert_eq!(take_last_panic(&dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_delivery_script_carries_the_records_as_json() {
        assert_eq!(delivery_script(&[]), None);
        let script = delivery_script(&[record()]).expect("a script");
        assert!(script.contains(r#""message":"index out of bounds""#));
        assert!(script.contains("app-native-panic"));
    }

    #[test]
    fn long_messages_are_cut() {
        assert_eq!(truncate(&"x".repeat(1_000)).chars().count(), MESSAGE_MAX_CHARS);
    }
}
