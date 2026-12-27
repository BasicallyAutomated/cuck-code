//! Navigation policy for the main webview.
//!
//! Every URL the page asks for gets one [`Route`] from [`AppOrigins::route`]:
//!  - [`Route::App`]: the app's own page — the origin this platform's webview serves the app from
//!    ([`AppProtocol`]), plus the Vite dev server origin under `tauri dev`. Navigations load it in place;
//!    a new-window request for it is dropped, because handing it to the OS would open the app's own origin
//!    (or the dev server) in the system browser.
//!  - [`Route::External`]: may be handed to the OS (system browser / mail client) — [`is_external_allowed`]:
//!    only `http`, `https` and `mailto`, the lists in `config/app.config.ts` that the TypeScript adapters use
//!    for `openExternal` (a unit test keeps the two in sync). URLs carrying credentials are refused, and a
//!    `mailto:` is rebuilt from its address, `subject` and `body` only (no `cc`/`bcc`/`attach`/…).
//!  - [`Route::Refused`]: everything else (`file:`, `smb:`, `javascript:`, `data:`, `search-ms:`, custom
//!    protocol handlers, …) never reaches the opener: on Windows a crafted `search-ms:` or `smb:` link is a
//!    known code-execution path.
//!
//! The webview never leaves the app and never opens a second webview, whatever the route.
//!
//! Logging policy: content-free. A refusal is logged as `navigation.refused via=<navigation|new_window>
//! reason=<not_allowed|app_url> scheme=<scheme>` — never the URL (it may carry conversation ids, tokens or
//! message text). The native E2E suite (tests/native) asserts on these lines.

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use tauri::{AppHandle, Runtime, Url};
use tauri_plugin_opener::OpenerExt;

/// Schemes that may leave the app. Mirrors `EXTERNAL_URL_SCHEMES` in `config/app.config.ts`.
pub const EXTERNAL_URL_SCHEMES: [&str; 3] = ["https", "http", "mailto"];

/// `mailto:` query parameters that survive. Mirrors `MAILTO_ALLOWED_PARAMS` in `config/app.config.ts`.
pub const MAILTO_ALLOWED_PARAMS: [&str; 2] = ["subject", "body"];

/// The characters JavaScript's `encodeURIComponent` leaves unescaped. Re-encoding decoded `mailto:`
/// values with exactly this set makes the rebuilt URL byte-identical to the one the TypeScript adapter
/// builds (`+` stays a literal plus, as RFC 6068 requires — form-encoding would turn it into a space).
const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

/// Where this platform's webview serves the app — the same rule as Tauri's own custom-protocol origin
/// (`tauri::protocol::origin("tauri", use_https)`), so exactly one origin is "the app" on each platform.
/// Anything else that merely looks local (`http://tauri.localhost` on Linux/macOS is whatever listens on
/// loopback port 80; `https://` while `useHttpsScheme` is off is a network request on Windows) is not.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppProtocol {
    /// `tauri://localhost` — macOS, iOS, Linux.
    CustomScheme,
    /// `http://tauri.localhost`, or `https://tauri.localhost` with `useHttpsScheme` — Windows and Android,
    /// whose webviews can only intercept http(s) requests.
    LocalhostHost {
        /// The window's `useHttpsScheme` (sticky: it decides the storage origin, docs/native-builds.md).
        https: bool,
    },
}

impl AppProtocol {
    /// The protocol for the platform this binary was built for. `cfg!` rather than `#[cfg]`, so both
    /// variants compile (and are unit-tested) everywhere.
    #[must_use]
    pub fn for_this_platform(use_https_scheme: bool) -> Self {
        if cfg!(any(windows, target_os = "android")) {
            Self::LocalhostHost {
                https: use_https_scheme,
            }
        } else {
            Self::CustomScheme
        }
    }

    fn serves(self, url: &Url) -> bool {
        let (scheme, host) = match self {
            Self::CustomScheme => ("tauri", "localhost"),
            Self::LocalhostHost { https: true } => ("https", "tauri.localhost"),
            Self::LocalhostHost { https: false } => ("http", "tauri.localhost"),
        };
        // `port()` is None for the scheme's default port, so `http://tauri.localhost:80/` still matches.
        url.scheme() == scheme && url.host_str() == Some(host) && url.port().is_none()
    }
}

/// What the shell does with a URL the page asked for (see the module docs).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Route {
    /// The app's own page.
    App,
    /// May leave the app: hand this (sanitized) URL to the OS.
    External(Url),
    /// Neither: dropped.
    Refused,
}

/// The origins the main webview may navigate within.
#[derive(Clone, Debug)]
pub struct AppOrigins {
    app: AppProtocol,
    /// The Vite dev server (`build.devUrl`), only set for `tauri dev` builds.
    dev: Option<Url>,
}

impl AppOrigins {
    /// `dev_url` is honoured only when the caller passes it (the shell does so under `cfg(dev)` only), so
    /// release builds never treat any `localhost` page as the app.
    #[must_use]
    pub fn new(app: AppProtocol, dev_url: Option<Url>) -> Self {
        Self { app, dev: dev_url }
    }

    /// True for URLs of the app itself:
    ///  - the platform's app origin ([`AppProtocol`]),
    ///  - the dev server origin (scheme + host + port) when configured,
    ///  - `about:blank`, which some engines load before the first real navigation.
    #[must_use]
    pub fn is_app_url(&self, url: &Url) -> bool {
        if self.app.serves(url) || url.as_str() == "about:blank" {
            return true;
        }
        // Only tuple origins compare equal (`tauri:` and other custom schemes have opaque origins).
        matches!(url.scheme(), "http" | "https") && self.dev.as_ref().is_some_and(|dev| dev.origin() == url.origin())
    }

    /// The [`Route`] for `url`.
    #[must_use]
    pub fn route(&self, url: &Url) -> Route {
        if self.is_app_url(url) {
            return Route::App;
        }
        is_external_allowed(url).map_or(Route::Refused, Route::External)
    }
}

/// Returns the URL to hand to the OS, or `None` when it must not leave the app.
///
/// `Url` has already lower-cased the scheme (`HTTPS://` and `https://` are the same URL), so the checks
/// below are case-insensitive by construction.
#[must_use]
pub fn is_external_allowed(url: &Url) -> Option<Url> {
    if !EXTERNAL_URL_SCHEMES.contains(&url.scheme()) {
        return None;
    }
    if url.scheme() == "mailto" {
        return sanitize_mailto(url);
    }
    // `https://trusted.example@evil.example` reads as the trusted host; browsers warn on it, we refuse.
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    // http(s) always parse with a host; a defensive check costs nothing.
    url.host_str()?;
    Some(url.clone())
}

/// Rebuilds a `mailto:` from its address part plus the allowed parameters (names lower-cased, values
/// decoded and re-encoded). Parameters whose value is not valid percent-encoded UTF-8 are dropped.
fn sanitize_mailto(url: &Url) -> Option<Url> {
    let address = url.path();
    // A percent-encoded CR/LF (or any control character) in the address could smuggle extra headers
    // into a naive mail client; a real address never contains one.
    let decoded_address = percent_decode_str(address).decode_utf8().ok()?;
    if decoded_address.chars().any(char::is_control) {
        return None;
    }
    let kept: Vec<String> = url
        .query()
        .unwrap_or_default()
        .split('&')
        .filter_map(|pair| {
            let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
            let name = name.to_ascii_lowercase();
            if !MAILTO_ALLOWED_PARAMS.contains(&name.as_str()) {
                return None;
            }
            let value = percent_decode_str(value).decode_utf8().ok()?;
            Some(format!("{name}={}", utf8_percent_encode(&value, URI_COMPONENT)))
        })
        .collect();
    let mut rebuilt = format!("mailto:{address}");
    if !kept.is_empty() {
        rebuilt.push('?');
        rebuilt.push_str(&kept.join("&"));
    }
    Url::parse(&rebuilt).ok()
}

/// `on_navigation`: true (load in place) only for the app's own pages. Anything else is cancelled; an
/// allowed external URL is handed to the OS instead.
pub fn allow_navigation<R: Runtime>(app: &AppHandle<R>, origins: &AppOrigins, url: &Url) -> bool {
    match origins.route(url) {
        Route::App => true,
        Route::External(allowed) => {
            open_external(app, "navigation", &allowed);
            false
        }
        Route::Refused => {
            log_refused("navigation", "not_allowed", url);
            false
        }
    }
}

/// `on_new_window` (`window.open`, `target=_blank`): the caller always denies the second webview; an allowed
/// external URL goes to the OS handler, an app URL is dropped (see [`Route::App`]).
pub fn handle_new_window<R: Runtime>(app: &AppHandle<R>, origins: &AppOrigins, url: &Url) {
    match origins.route(url) {
        Route::App => log_refused("new_window", "app_url", url),
        Route::External(allowed) => open_external(app, "new_window", &allowed),
        Route::Refused => log_refused("new_window", "not_allowed", url),
    }
}

fn log_refused(via: &str, reason: &str, url: &Url) {
    log::warn!("navigation.refused via={via} reason={reason} scheme={}", url.scheme());
}

/// Opens an already-allowed URL with the OS default handler.
fn open_external<R: Runtime>(app: &AppHandle<R>, via: &str, allowed: &Url) {
    match app.opener().open_url(allowed.as_str(), None::<&str>) {
        Ok(()) => log::info!("navigation.external.opened via={via} scheme={}", allowed.scheme()),
        Err(error) => log::warn!(
            "navigation.external.failed via={via} scheme={} error={error}",
            allowed.scheme()
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(raw: &str) -> Url {
        Url::parse(raw).unwrap_or_else(|error| panic!("test URL {raw:?} must parse: {error}"))
    }

    fn external(raw: &str) -> Option<String> {
        is_external_allowed(&url(raw)).map(String::from)
    }

    // ── app origins ───────────────────────────────────────────────────────────────────────────────

    const CUSTOM_SCHEME: AppProtocol = AppProtocol::CustomScheme;
    const LOCALHOST_HTTP: AppProtocol = AppProtocol::LocalhostHost { https: false };
    const LOCALHOST_HTTPS: AppProtocol = AppProtocol::LocalhostHost { https: true };

    fn shipped(app: AppProtocol) -> AppOrigins {
        AppOrigins::new(app, None)
    }

    #[test]
    fn this_platform_uses_tauris_own_app_origin() {
        let expected_http = if cfg!(any(windows, target_os = "android")) {
            LOCALHOST_HTTP
        } else {
            CUSTOM_SCHEME
        };
        assert_eq!(AppProtocol::for_this_platform(false), expected_http);
        let expected_https = if cfg!(any(windows, target_os = "android")) {
            LOCALHOST_HTTPS
        } else {
            CUSTOM_SCHEME
        };
        assert_eq!(AppProtocol::for_this_platform(true), expected_https);
    }

    #[test]
    fn custom_scheme_platforms_serve_the_app_from_tauri_localhost_only() {
        let origins = shipped(CUSTOM_SCHEME);
        for raw in ["tauri://localhost", "tauri://localhost/chat/42?x=1#y", "about:blank"] {
            assert!(origins.is_app_url(&url(raw)), "{raw} is the app");
        }
        // On macOS/Linux these are whatever listens on loopback, never the app.
        for raw in ["http://tauri.localhost/", "https://tauri.localhost/settings"] {
            assert!(!origins.is_app_url(&url(raw)), "{raw} is not the app here");
        }
    }

    #[test]
    fn localhost_host_platforms_serve_the_app_from_the_configured_scheme_only() {
        let http = shipped(LOCALHOST_HTTP);
        assert!(http.is_app_url(&url("http://tauri.localhost/settings")));
        assert!(http.is_app_url(&url("http://tauri.localhost:80/")));
        assert!(!http.is_app_url(&url("https://tauri.localhost/settings")));
        assert!(!http.is_app_url(&url("tauri://localhost/")));

        let https = shipped(LOCALHOST_HTTPS);
        assert!(https.is_app_url(&url("https://tauri.localhost/settings")));
        assert!(!https.is_app_url(&url("http://tauri.localhost/settings")));
    }

    #[test]
    fn everything_else_is_not_the_app() {
        for app in [CUSTOM_SCHEME, LOCALHOST_HTTP, LOCALHOST_HTTPS] {
            let origins = shipped(app);
            for raw in [
                "tauri://evil.example/",
                "tauri://localhost:8080/",
                "http://tauri.localhost:8080/",
                "http://localhost:1420/",
                "http://tauri.localhost.evil.example/",
                "https://example.com/",
                "about:srcdoc",
                "file:///etc/passwd",
                "data:text/html,hi",
                "blob:tauri://localhost/0b5f",
                "javascript:alert(1)",
            ] {
                assert!(!origins.is_app_url(&url(raw)), "{raw} is not the app ({app:?})");
            }
        }
    }

    #[test]
    fn dev_server_counts_only_with_the_exact_origin() {
        let origins = AppOrigins::new(CUSTOM_SCHEME, Some(url("http://localhost:1420")));
        assert!(origins.is_app_url(&url("http://localhost:1420/chat")));
        assert!(!origins.is_app_url(&url("http://localhost:1421/")));
        assert!(!origins.is_app_url(&url("https://localhost:1420/")));
        assert!(!origins.is_app_url(&url("http://127.0.0.1:1420/")));
    }

    // ── routes (what on_navigation / on_new_window do) ────────────────────────────────────────────

    #[test]
    fn app_pages_route_to_the_app_so_a_new_window_request_never_reaches_the_os() {
        // `window.open('/settings')` or an in-app target=_blank link resolves to the app origin: it must
        // not be handed to the opener (which would show the app's origin in the system browser).
        assert_eq!(
            shipped(CUSTOM_SCHEME).route(&url("tauri://localhost/settings")),
            Route::App
        );
        assert_eq!(
            shipped(LOCALHOST_HTTP).route(&url("http://tauri.localhost/settings")),
            Route::App
        );
        // Same for the dev server under `tauri dev`.
        let dev = AppOrigins::new(CUSTOM_SCHEME, Some(url("http://localhost:1420")));
        assert_eq!(dev.route(&url("http://localhost:1420/library")), Route::App);
    }

    #[test]
    fn allowed_external_urls_route_to_the_os_sanitized() {
        assert_eq!(
            shipped(CUSTOM_SCHEME).route(&url("https://example.com/docs")),
            Route::External(url("https://example.com/docs"))
        );
        assert_eq!(
            shipped(CUSTOM_SCHEME).route(&url("mailto:a@example.com?bcc=x@example.com&subject=Hi")),
            Route::External(url("mailto:a@example.com?subject=Hi"))
        );
        // A look-alike of another platform's app origin is just a web URL here.
        assert_eq!(
            shipped(CUSTOM_SCHEME).route(&url("http://tauri.localhost/")),
            Route::External(url("http://tauri.localhost/"))
        );
    }

    #[test]
    fn everything_else_is_refused() {
        for raw in [
            "file:///etc/passwd",
            "smb://server/share",
            "https://user:secret@example.com/",
            "javascript:alert(1)",
            "tauri://evil.example/",
        ] {
            assert_eq!(shipped(CUSTOM_SCHEME).route(&url(raw)), Route::Refused, "{raw}");
        }
        // The custom scheme is not the app where the app is served over http(s).
        assert_eq!(
            shipped(LOCALHOST_HTTP).route(&url("tauri://localhost/")),
            Route::Refused
        );
    }

    // ── external allowlist ────────────────────────────────────────────────────────────────────────

    #[test]
    fn web_links_pass_unchanged() {
        assert_eq!(
            external("https://example.com/a/b?c=d#e").as_deref(),
            Some("https://example.com/a/b?c=d#e")
        );
        assert_eq!(external("http://example.com").as_deref(), Some("http://example.com/"));
    }

    #[test]
    fn uppercase_schemes_are_the_same_scheme() {
        assert_eq!(
            external("HTTPS://EXAMPLE.COM/x").as_deref(),
            Some("https://example.com/x")
        );
        assert_eq!(external("HtTp://example.com").as_deref(), Some("http://example.com/"));
        assert_eq!(external("FILE:///etc/passwd"), None);
        assert_eq!(external("JAVASCRIPT:alert(1)"), None);
        assert_eq!(
            external("MAILTO:a@example.com").as_deref(),
            Some("mailto:a@example.com")
        );
    }

    #[test]
    fn dangerous_and_unknown_schemes_are_refused() {
        for raw in [
            "file:///C:/Windows/System32/calc.exe",
            "file://server/share/x.lnk",
            "smb://server/share",
            "javascript:alert(document.cookie)",
            "data:text/html,<script>alert(1)</script>",
            "search-ms:query=invoice&crumb=location:\\\\evil.example\\share",
            "ms-settings:privacy",
            "vbscript:msgbox(1)",
            "tel:+15550100",
            "ftp://example.com/",
            "ws://example.com/",
            "tauri://localhost/",
            "about:blank",
        ] {
            assert_eq!(external(raw), None, "{raw} must not leave the app");
        }
    }

    #[test]
    fn credentials_in_web_links_are_refused() {
        assert_eq!(external("https://user:secret@example.com/"), None);
        assert_eq!(external("https://example.com@evil.example/"), None);
        assert_eq!(external("http://:pw@example.com/"), None);
    }

    #[test]
    fn mailto_keeps_only_address_subject_and_body() {
        assert_eq!(
            external("mailto:a@example.com?subject=Hi&cc=x@example.com&bcc=y@example.com&attach=/etc/passwd&body=Yo")
                .as_deref(),
            Some("mailto:a@example.com?subject=Hi&body=Yo")
        );
        assert_eq!(
            external("mailto:a@example.com?cc=x@example.com").as_deref(),
            Some("mailto:a@example.com")
        );
    }

    #[test]
    fn mailto_parameter_names_are_case_insensitive() {
        assert_eq!(
            external("mailto:A@Example.com?SUBJECT=x&Body=y").as_deref(),
            Some("mailto:A@Example.com?subject=x&body=y")
        );
    }

    #[test]
    fn mailto_values_are_re_encoded_like_encode_uri_component() {
        // `+` is a literal plus in mailto (RFC 6068), a newline stays encoded, spaces become %20.
        assert_eq!(
            external("mailto:a@example.com?subject=a+b&body=line%0Anext%20line").as_deref(),
            Some("mailto:a@example.com?subject=a%2Bb&body=line%0Anext%20line")
        );
        assert_eq!(
            external("mailto:a@example.com?subject=caf%C3%A9").as_deref(),
            Some("mailto:a@example.com?subject=caf%C3%A9")
        );
    }

    #[test]
    fn mailto_drops_parameters_that_are_not_utf8() {
        assert_eq!(
            external("mailto:a@example.com?subject=%FF&body=ok").as_deref(),
            Some("mailto:a@example.com?body=ok")
        );
    }

    #[test]
    fn mailto_without_an_address_keeps_its_allowed_parameters() {
        assert_eq!(
            external("mailto:?subject=x&to=a@example.com").as_deref(),
            Some("mailto:?subject=x")
        );
    }

    #[test]
    fn mailto_with_control_characters_in_the_address_is_refused() {
        assert_eq!(external("mailto:a@example.com%0D%0ABcc:evil@example.com"), None);
        assert_eq!(external("mailto:a@example.com%00"), None);
    }

    // ── config mirror ─────────────────────────────────────────────────────────────────────────────

    const APP_CONFIG_TS: &str = include_str!("../../config/app.config.ts");

    /// The string literals of `export const <name> = [ ... ]` in config/app.config.ts.
    fn ts_string_array(name: &str) -> Vec<String> {
        let start = APP_CONFIG_TS
            .find(&format!("export const {name} = ["))
            .unwrap_or_else(|| panic!("config/app.config.ts no longer declares `{name}` as an array literal"));
        let rest = &APP_CONFIG_TS[start..];
        let open = rest.find('[').unwrap_or_default();
        let close = rest
            .find(']')
            .unwrap_or_else(|| panic!("`{name}` has no closing bracket"));
        rest[open + 1..close]
            .split(',')
            .map(|item| item.trim().trim_matches(|c| c == '\'' || c == '"').to_owned())
            .filter(|item| !item.is_empty())
            .collect()
    }

    fn sorted(mut items: Vec<String>) -> Vec<String> {
        items.sort();
        items
    }

    #[test]
    fn schemes_mirror_config_app_config_ts() {
        let ts: Vec<String> = ts_string_array("EXTERNAL_URL_SCHEMES")
            .into_iter()
            .map(|scheme| scheme.trim_end_matches(':').to_owned())
            .collect();
        let rust: Vec<String> = EXTERNAL_URL_SCHEMES.iter().map(|s| (*s).to_owned()).collect();
        assert_eq!(
            sorted(ts),
            sorted(rust),
            "update EXTERNAL_URL_SCHEMES in src-tauri/src/navigation.rs"
        );
    }

    #[test]
    fn mailto_params_mirror_config_app_config_ts() {
        let ts = ts_string_array("MAILTO_ALLOWED_PARAMS");
        let rust: Vec<String> = MAILTO_ALLOWED_PARAMS.iter().map(|s| (*s).to_owned()).collect();
        assert_eq!(
            sorted(ts),
            sorted(rust),
            "update MAILTO_ALLOWED_PARAMS in src-tauri/src/navigation.rs"
        );
    }
}
