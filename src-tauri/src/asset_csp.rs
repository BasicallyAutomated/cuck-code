//! Content-Security-Policy on every app response, the worker scripts included.
//!
//! Tauri 2 sends the configured policy (`app.security.csp`, which `pnpm brand:sync` writes into
//! tauri.conf.json from config/csp.ts, the single source) with `.html` assets only, adding the bundle's
//! script and style hashes there. Under CSP3 a dedicated worker loaded from a URL takes its policy from its
//! OWN script response, not from the document that created it: without a header, api.worker (where
//! `HttpBackend`'s `fetch` runs) and markdown.worker would run unrestricted, and `connect-src` would never
//! govern API traffic in the app. So the webview's resource hook (lib.rs) gives every app response that has
//! no policy the configured one. Responses that already carry one — the HTML documents, with Tauri's
//! hashes — keep it.
//!
//! `tauri dev` loads the Vite dev server directly, so the hook never sees those responses: the policy is
//! verified on built apps (tests/native/specs/csp.e2e.ts in the E2E build).

use tauri::http::header::{CONTENT_SECURITY_POLICY, InvalidHeaderValue};
use tauri::http::{HeaderValue, Response};
use tauri::utils::config::{Csp, SecurityConfig};

/// The configured policy, ready to be set as a response header.
#[derive(Clone, Debug)]
pub struct AssetCsp(HeaderValue);

impl AssetCsp {
    /// The policy Tauri puts on this build's HTML assets — `devCsp` (else `csp`) under `tauri dev`, `csp`
    /// otherwise, exactly as tauri's own asset manager picks it — or `None` when none is configured.
    ///
    /// # Errors
    /// When the configured policy is not a valid header value (Tauri could not send it with the HTML either).
    pub fn for_build(security: &SecurityConfig) -> Result<Option<Self>, InvalidHeaderValue> {
        let csp = if cfg!(dev) {
            security.dev_csp.as_ref().or(security.csp.as_ref())
        } else {
            security.csp.as_ref()
        };
        csp.map(Self::new).transpose()
    }

    fn new(csp: &Csp) -> Result<Self, InvalidHeaderValue> {
        HeaderValue::from_str(&csp.to_string()).map(Self)
    }

    /// Sets the policy on `response` unless it already has one.
    pub fn apply<B>(&self, response: &mut Response<B>) {
        response
            .headers_mut()
            .entry(CONTENT_SECURITY_POLICY)
            .or_insert_with(|| self.0.clone());
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, HashMap};

    use tauri::http::header::CONTENT_TYPE;
    use tauri::utils::config::CspDirectiveSources;

    use super::*;

    /// The app's own security config, as generated from config/csp.ts.
    fn configured() -> SecurityConfig {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json must parse");
        serde_json::from_value(conf["app"]["security"].clone()).expect("app.security must parse")
    }

    /// Directive → sources, comparable whichever form (string or map) the policy was written in.
    fn directives(csp: Csp) -> BTreeMap<String, Vec<String>> {
        let map: HashMap<String, CspDirectiveSources> = csp.into();
        map.into_iter().map(|(name, sources)| (name, sources.into())).collect()
    }

    fn header_directives(policy: &str) -> BTreeMap<String, Vec<String>> {
        directives(Csp::Policy(policy.to_owned()))
    }

    fn response(content_type: &str) -> Response<Vec<u8>> {
        Response::builder()
            .header(CONTENT_TYPE, content_type)
            .body(Vec::new())
            .expect("valid response")
    }

    fn policy_of<B>(response: &Response<B>) -> Option<&str> {
        response
            .headers()
            .get(CONTENT_SECURITY_POLICY)
            .map(|value| value.to_str().expect("ASCII policy"))
    }

    #[test]
    fn a_worker_script_gets_the_configured_policy() {
        let security = configured();
        let asset_csp = AssetCsp::for_build(&security)
            .expect("valid policy")
            .expect("tauri.conf.json configures a CSP");
        let mut worker = response("text/javascript");
        asset_csp.apply(&mut worker);
        assert_eq!(
            header_directives(policy_of(&worker).expect("a policy header")),
            directives(security.csp.expect("csp"))
        );
    }

    #[test]
    fn the_worker_policy_restricts_connections() {
        // The point of the hook: a worker's fetch is bound by connect-src, and nothing falls back to "*".
        let asset_csp = AssetCsp::for_build(&configured()).expect("valid").expect("configured");
        let mut worker = response("text/javascript");
        asset_csp.apply(&mut worker);
        let policy = header_directives(policy_of(&worker).expect("a policy header"));
        let connect = policy.get("connect-src").expect("connect-src");
        assert!(connect.contains(&"'self'".to_owned()), "connect-src {connect:?}");
        let default = policy.get("default-src").expect("default-src");
        for sources in [connect, default] {
            assert!(
                !sources.iter().any(|source| source == "*"),
                "wildcard source in {sources:?}"
            );
        }
    }

    #[test]
    fn an_html_document_keeps_the_policy_tauri_built_for_it() {
        let asset_csp = AssetCsp::for_build(&configured()).expect("valid").expect("configured");
        let mut html = response("text/html");
        let with_hashes = "default-src 'self'; script-src 'self' 'sha256-AAAA'";
        html.headers_mut()
            .insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(with_hashes));
        asset_csp.apply(&mut html);
        assert_eq!(policy_of(&html), Some(with_hashes));
        assert_eq!(html.headers().get_all(CONTENT_SECURITY_POLICY).iter().count(), 1);
    }

    #[test]
    fn no_configured_policy_means_no_hook() {
        assert!(
            AssetCsp::for_build(&SecurityConfig::default())
                .expect("valid")
                .is_none()
        );
    }

    #[test]
    fn a_policy_that_is_no_header_value_is_an_error() {
        let security = SecurityConfig {
            csp: Some(Csp::Policy("default-src 'self'\n".to_owned())),
            ..SecurityConfig::default()
        };
        assert!(AssetCsp::for_build(&security).is_err());
    }
}
