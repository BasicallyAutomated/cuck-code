//! Desktop auto-update (CAPABILITIES.lifecycle.autoUpdate; docs/recipes/ship-desktop-updates.md): four commands
//! over tauri-plugin-updater, so the update FEED stays in Rust's hands while the webview only names a channel.
//!
//!  - `update_check(channel)`: asks the channel's feed for a newer, signed release; remembers it.
//!  - `update_download(onEvent)`: downloads it (progress through an IPC channel) and verifies its minisign
//!    signature against the public key in tauri.conf.json; keeps the verified bytes in memory.
//!  - `update_install()`: installs the verified bytes (Windows: runs the installer, which exits the app).
//!  - `update_restart()`: restarts into the new version.
//!
//! The feed comes from tauri.conf.json `plugins.updater.endpoints`, where `{{channel}}` stands for the channel
//! (`stable` | `beta`): a webview can pick a channel, never a URL. Without a public key (the template's default),
//! the plugin is not registered at all and every command answers `not-configured`.
//!
//! Errors reach the webview as a content-free code (`UpdateError` below); the detail goes to the log.

use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize, Serializer};
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// What a feed URL template writes where the channel goes.
const CHANNEL_PLACEHOLDER: &str = "{{channel}}";
/// The plugin's name in tauri.conf.json `plugins`.
const PLUGIN: &str = "updater";

/// Release channels: what the user may choose in settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    Stable,
    Beta,
}

impl UpdateChannel {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Beta => "beta",
        }
    }
}

/// The feed URL templates of a configured updater (`plugins.updater` with a public key and endpoints).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateFeeds {
    templates: Vec<String>,
}

impl UpdateFeeds {
    /// Reads `plugins.updater` of the app config: `None` (updates off) without a non-empty `pubkey` or without
    /// endpoints.
    #[must_use]
    pub fn from_plugin_config(updater: Option<&serde_json::Value>) -> Option<Self> {
        let updater = updater?;
        let pubkey = updater.get("pubkey").and_then(serde_json::Value::as_str).unwrap_or("");
        if pubkey.trim().is_empty() {
            return None;
        }
        let templates: Vec<String> = updater
            .get("endpoints")?
            .as_array()?
            .iter()
            .filter_map(|endpoint| endpoint.as_str().map(str::to_owned))
            .collect();
        if templates.is_empty() {
            None
        } else {
            Some(Self { templates })
        }
    }

    /// The channel's feed URLs, in order (the updater uses the first that answers with a release).
    ///
    /// # Errors
    /// `UpdateError::Feed` when a template does not make a URL.
    pub fn for_channel(&self, channel: UpdateChannel) -> Result<Vec<Url>, UpdateError> {
        self.templates
            .iter()
            .map(|template| {
                Url::parse(&template.replace(CHANNEL_PLACEHOLDER, channel.as_str())).map_err(|error| {
                    log::warn!("update.feed.invalid error={error}");
                    UpdateError::Feed
                })
            })
            .collect()
    }
}

/// Whether the updater plugin should be registered: only with a usable configuration, and never inside a Flatpak
/// sandbox (Flathub updates those; the bundled updater would try to install the .deb it was repackaged from).
#[must_use]
pub fn feeds_from_config(config: &tauri::Config) -> Option<UpdateFeeds> {
    if in_flatpak() {
        log::info!("update.disabled reason=flatpak");
        return None;
    }
    UpdateFeeds::from_plugin_config(config.plugins.0.get(PLUGIN))
}

/// Flatpak sets `FLATPAK_ID` and mounts `/.flatpak-info` in every sandbox.
fn in_flatpak() -> bool {
    cfg!(target_os = "linux")
        && (std::env::var_os("FLATPAK_ID").is_some() || std::path::Path::new("/.flatpak-info").exists())
}

/// What `update_check` tells the webview about an available release.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    /// The feed's `pub_date` (RFC 3339), when it has one.
    date: Option<String>,
    /// The feed's release notes, when it has them (plain text from the release's author).
    notes: Option<String>,
}

impl From<&Update> for UpdateInfo {
    fn from(update: &Update) -> Self {
        Self {
            version: update.version.clone(),
            current_version: update.current_version.clone(),
            date: update
                .raw_json
                .get("pub_date")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned),
            notes: update.body.clone(),
        }
    }
}

/// Download progress, streamed to the webview.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum DownloadEvent {
    Started { content_length: Option<u64> },
    Progress { chunk_length: usize },
    Finished,
}

/// Why an update command failed, as the webview sees it: a code, never a message (details are logged).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdateError {
    /// No public key or feed in tauri.conf.json: updates are off in this build.
    NotConfigured,
    /// A feed URL template is not a URL.
    Feed,
    /// `update_download` / `update_install` without a checked (or downloaded) update.
    NothingPending,
    /// The check, the download, the signature or the installation failed.
    Failed,
}

impl UpdateError {
    const fn code(self) -> &'static str {
        match self {
            Self::NotConfigured => "not-configured",
            Self::Feed => "feed",
            Self::NothingPending => "nothing-pending",
            Self::Failed => "failed",
        }
    }
}

impl std::fmt::Display for UpdateError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.code())
    }
}

impl std::error::Error for UpdateError {}

impl Serialize for UpdateError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.code())
    }
}

impl From<tauri_plugin_updater::Error> for UpdateError {
    fn from(error: tauri_plugin_updater::Error) -> Self {
        // Content-free: feed URLs and versions at most (never user data).
        log::warn!("update.failed error={error}");
        Self::Failed
    }
}

/// The update found by the last check, and its verified bytes once downloaded.
struct Pending {
    update: Update,
    bytes: Option<Vec<u8>>,
}

/// Managed state: the feeds (None = updates off) and the pending update.
pub struct Updates {
    feeds: Option<UpdateFeeds>,
    pending: Mutex<Option<Pending>>,
}

impl Updates {
    #[must_use]
    pub const fn new(feeds: Option<UpdateFeeds>) -> Self {
        Self {
            feeds,
            pending: Mutex::new(None),
        }
    }

    fn pending(&self) -> MutexGuard<'_, Option<Pending>> {
        // A panic while holding the lock leaves plain data behind: still usable.
        self.pending.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Asks the channel's feed for a newer release. `None`: this is the latest.
///
/// # Errors
/// `not-configured`, `feed` or `failed` (see `UpdateError`).
#[tauri::command]
pub async fn update_check<R: Runtime>(
    app: AppHandle<R>,
    updates: State<'_, Updates>,
    channel: UpdateChannel,
) -> Result<Option<UpdateInfo>, UpdateError> {
    let feeds = updates.feeds.as_ref().ok_or(UpdateError::NotConfigured)?;
    let feed = app.updater_builder().endpoints(feeds.for_channel(channel)?)?.build()?;
    let update = match feed.check().await {
        Ok(update) => update,
        // The release has no build for this platform (a feed that ships macOS and Windows only): nothing newer here.
        Err(tauri_plugin_updater::Error::TargetNotFound(_) | tauri_plugin_updater::Error::TargetsNotFound(_)) => {
            log::info!("update.check channel={} no_build_for_this_platform", channel.as_str());
            None
        }
        Err(error) => return Err(error.into()),
    };
    let info = update.as_ref().map(UpdateInfo::from);
    *updates.pending() = update.map(|update| Pending { update, bytes: None });
    log::info!("update.check channel={} available={}", channel.as_str(), info.is_some());
    Ok(info)
}

/// Downloads the checked update and verifies its signature; progress goes to `on_event`.
///
/// # Errors
/// `nothing-pending` without a checked update; `failed` when the download or the signature fails.
#[tauri::command]
pub async fn update_download(updates: State<'_, Updates>, on_event: Channel<DownloadEvent>) -> Result<(), UpdateError> {
    let update = updates
        .pending()
        .as_ref()
        .map(|pending| pending.update.clone())
        .ok_or(UpdateError::NothingPending)?;
    let mut started = false;
    let bytes = update
        .download(
            |chunk_length, content_length| {
                // The webview may be gone (reload): progress is best effort.
                if !started {
                    started = true;
                    let _ = on_event.send(DownloadEvent::Started { content_length });
                }
                let _ = on_event.send(DownloadEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(DownloadEvent::Finished);
            },
        )
        .await?;
    let mut pending = updates.pending();
    match pending.as_mut() {
        // Still the same release (no other check replaced it meanwhile).
        Some(current) if current.update.version == update.version => current.bytes = Some(bytes),
        _ => return Err(UpdateError::NothingPending),
    }
    log::info!("update.downloaded version={}", update.version);
    Ok(())
}

/// Installs the downloaded update. Windows: the installer takes over and the app exits.
///
/// # Errors
/// `nothing-pending` before a finished download; `failed` when the installation fails.
#[tauri::command]
pub async fn update_install(updates: State<'_, Updates>) -> Result<(), UpdateError> {
    let (update, bytes) = match updates.pending().take() {
        Some(Pending {
            update,
            bytes: Some(bytes),
        }) => (update, bytes),
        other => {
            *updates.pending() = other;
            return Err(UpdateError::NothingPending);
        }
    };
    log::info!("update.install version={}", update.version);
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|error| {
            log::warn!("update.install.join error={error}");
            UpdateError::Failed
        })??;
    Ok(())
}

/// Restarts the app (into the installed update).
#[tauri::command]
pub async fn update_restart<R: Runtime>(app: AppHandle<R>) {
    log::info!("update.restart");
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn needs_a_public_key_and_an_endpoint() {
        assert_eq!(UpdateFeeds::from_plugin_config(None), None);
        let endpoints = json!(["https://updates.example.com/{{channel}}/latest.json"]);
        assert_eq!(
            UpdateFeeds::from_plugin_config(Some(&json!({ "pubkey": "", "endpoints": endpoints }))),
            None
        );
        assert_eq!(
            UpdateFeeds::from_plugin_config(Some(&json!({ "pubkey": "  ", "endpoints": endpoints }))),
            None
        );
        assert_eq!(
            UpdateFeeds::from_plugin_config(Some(&json!({ "pubkey": "key", "endpoints": [] }))),
            None
        );
        assert_eq!(UpdateFeeds::from_plugin_config(Some(&json!({ "pubkey": "key" }))), None);
        assert!(UpdateFeeds::from_plugin_config(Some(&json!({ "pubkey": "key", "endpoints": endpoints }))).is_some());
    }

    #[test]
    fn fills_the_channel_into_every_feed() {
        let feeds = UpdateFeeds::from_plugin_config(Some(&json!({
            "pubkey": "key",
            "endpoints": ["https://a.example.com/{{channel}}/latest.json", "https://b.example.com/latest-{{channel}}.json"],
        })))
        .expect("configured");
        let urls = |channel| -> Vec<String> {
            feeds
                .for_channel(channel)
                .expect("urls")
                .iter()
                .map(ToString::to_string)
                .collect()
        };
        assert_eq!(
            urls(UpdateChannel::Stable),
            [
                "https://a.example.com/stable/latest.json",
                "https://b.example.com/latest-stable.json"
            ]
        );
        assert_eq!(
            urls(UpdateChannel::Beta),
            [
                "https://a.example.com/beta/latest.json",
                "https://b.example.com/latest-beta.json"
            ]
        );
    }

    #[test]
    fn a_feed_without_the_placeholder_serves_every_channel() {
        let feeds = UpdateFeeds::from_plugin_config(Some(&json!({
            "pubkey": "key",
            "endpoints": ["https://updates.example.com/latest.json"],
        })))
        .expect("configured");
        assert_eq!(
            feeds.for_channel(UpdateChannel::Beta),
            feeds.for_channel(UpdateChannel::Stable)
        );
    }

    #[test]
    fn a_broken_template_is_a_feed_error() {
        let feeds = UpdateFeeds::from_plugin_config(Some(&json!({ "pubkey": "key", "endpoints": ["not a url"] })))
            .expect("configured");
        assert_eq!(feeds.for_channel(UpdateChannel::Stable), Err(UpdateError::Feed));
    }

    #[test]
    fn errors_and_events_serialize_content_free() {
        assert_eq!(
            serde_json::to_value(UpdateError::NotConfigured).unwrap(),
            json!("not-configured")
        );
        assert_eq!(serde_json::to_value(UpdateError::Failed).unwrap(), json!("failed"));
        assert_eq!(
            serde_json::to_value(DownloadEvent::Started {
                content_length: Some(3)
            })
            .unwrap(),
            json!({ "event": "started", "contentLength": 3 })
        );
        assert_eq!(
            serde_json::to_value(DownloadEvent::Progress { chunk_length: 2 }).unwrap(),
            json!({ "event": "progress", "chunkLength": 2 })
        );
        assert_eq!(
            serde_json::to_value(DownloadEvent::Finished).unwrap(),
            json!({ "event": "finished" })
        );
    }

    #[test]
    fn channels_parse_from_their_names_only() {
        assert_eq!(
            serde_json::from_value::<UpdateChannel>(json!("beta")).unwrap(),
            UpdateChannel::Beta
        );
        assert!(serde_json::from_value::<UpdateChannel>(json!("https://evil.example.com")).is_err());
    }
}
