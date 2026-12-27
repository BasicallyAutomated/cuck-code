//! Deep links → the frontend (capability `reach.deepLinks`, src/app/deep-links; docs/recipes/push-and-deep-links.md).
//!
//! tauri-plugin-deep-link registers the app's custom scheme (`<brand-slug>://`, tauri.conf.json
//! `plugins.deep-link.desktop.schemes`, written by brand-sync) with the OS; on Windows and Linux a second launch with
//! a link is forwarded to this instance by tauri-plugin-single-instance (its `deep-link` feature). Each URL the OS
//! hands the app — the ones that started it, then every later one — is delivered to the main window's page.
//!
//! Delivery is a script evaluated in the main window (no IPC command, so no new permission), like panic reports: it
//! appends the URLs to `window.__APP_DEEP_LINKS__` and dispatches `app-deep-link`; the frontend reads the array when
//! its link host starts and listens for later ones (src/platform/tauri/links.ts). Links that arrive before the page
//! has loaded wait for it. Rust decides nothing about a link: the frontend's router accepts only the declared link
//! kinds and opens anything else as the not-found page. Here a URL is only bounded (length, count) and never logged
//! (it may carry ids).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tauri_plugin_deep_link::DeepLinkExt;

/// Longest URL handed on (characters); longer ones are dropped.
const MAX_URL_CHARS: usize = 2048;
/// Most links kept while the page loads.
const MAX_PENDING: usize = 16;

/// Links waiting for the page, and whether it has loaded.
#[derive(Clone, Default)]
pub struct PendingLinks {
    links: Arc<Mutex<Vec<String>>>,
    loaded: Arc<AtomicBool>,
}

impl PendingLinks {
    fn push(&self, urls: impl IntoIterator<Item = String>) {
        let mut links = self.links.lock().unwrap_or_else(PoisonError::into_inner);
        for url in urls {
            if links.len() < MAX_PENDING {
                links.push(url);
            }
        }
    }

    fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.links.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// The page loaded: everything waiting goes to it, and later links go at once.
    pub fn page_loaded<R: Runtime>(&self, window: &WebviewWindow<R>) {
        self.loaded.store(true, Ordering::SeqCst);
        deliver(window, &self.take());
    }
}

/// The URLs worth handing on (bounded; empty ones dropped).
#[must_use]
pub fn bounded(urls: impl IntoIterator<Item = String>) -> Vec<String> {
    urls.into_iter()
        .filter(|url| !url.is_empty() && url.chars().count() <= MAX_URL_CHARS)
        .take(MAX_PENDING)
        .collect()
}

/// The script that hands links to the page.
#[must_use]
pub fn delivery_script(urls: &[String]) -> Option<String> {
    if urls.is_empty() {
        return None;
    }
    // JSON is a valid JS expression (ES2019 allows U+2028/2029 in strings).
    let json = serde_json::to_string(urls).ok()?;
    Some(format!(
        "(function(l){{var w=window;w.__APP_DEEP_LINKS__=(w.__APP_DEEP_LINKS__||[]).concat(l);\
         w.dispatchEvent(new Event('app-deep-link'));}})({json});"
    ))
}

fn deliver<R: Runtime>(window: &WebviewWindow<R>, urls: &[String]) {
    if let Some(script) = delivery_script(urls)
        && let Err(error) = window.eval(script)
    {
        log::warn!("deep_link.deliver_failed error={error}");
    }
}

/// Starts listening: the links that started the app wait for the page; later ones go to it (and bring the window
/// forward). Returns the pending links, which the window's page-load hook releases.
pub fn install<R: Runtime>(app: &AppHandle<R>, window_label: &'static str) -> PendingLinks {
    let pending = PendingLinks::default();
    // Development builds on Windows and Linux: register the scheme for this executable (installers do it for
    // shipped builds).
    #[cfg(all(dev, any(windows, target_os = "linux")))]
    if let Err(error) = app.deep_link().register_all() {
        log::warn!("deep_link.register_failed error={error}");
    }
    match app.deep_link().get_current() {
        Ok(Some(urls)) => pending.push(bounded(urls.into_iter().map(|url| url.to_string()))),
        Ok(None) => {}
        Err(error) => log::warn!("deep_link.current_failed error={error}"),
    }
    let (handle, links) = (app.clone(), pending.clone());
    app.deep_link().on_open_url(move |event| {
        let urls = bounded(event.urls().into_iter().map(|url| url.to_string()));
        if !links.loaded.load(Ordering::SeqCst) {
            links.push(urls);
            return;
        }
        if let Some(window) = handle.get_webview_window(window_label) {
            deliver(&window, &urls);
            focus(&window);
        }
    });
    pending
}

/// Brings the window forward (a link opened from elsewhere, a second launch). Mobile has no minimized window
/// (Tauri has `unminimize` on desktop only).
pub fn focus<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(desktop)]
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_and_drops() {
        let long = "a".repeat(MAX_URL_CHARS + 1);
        let urls = bounded(vec![String::new(), long, "some-app://conversation/c-1".into()]);
        assert_eq!(urls, vec![String::from("some-app://conversation/c-1")]);
        let many = bounded((0..40).map(|index| format!("some-app://conversation/{index}")));
        assert_eq!(many.len(), MAX_PENDING);
    }

    #[test]
    fn script_appends_and_dispatches() {
        assert_eq!(delivery_script(&[]), None);
        let script = delivery_script(&["some-app://x/</script>".into()]).unwrap_or_default();
        assert!(script.contains("__APP_DEEP_LINKS__"));
        assert!(script.contains("app-deep-link"));
        assert!(script.contains("\"some-app://x/</script>\""));
    }
}
