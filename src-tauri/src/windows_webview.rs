//! `WebView2` (Windows) release-build hardening.
//!
//! `WebView2` ships browser accelerator keys that make no sense in an app and can destroy state mid-stream:
//! F5 / Ctrl+R reload (losing the streaming reply and the draft), Ctrl+P prints, Ctrl+F opens the
//! browser's find bar, Ctrl+Shift+I opens the developer tools… Release builds turn them all off. That also
//! removes `WebView2`'s own Ctrl+Plus/Minus zoom: the app's zoom shortcuts (shortcut registry + Settings →
//! Appearance → Zoom) replace it. Debug builds keep them so the developer tools stay one keystroke away.
//!
//! Tauri 2.12 exposes no setting for this, so it goes through the `WebView2` COM API directly
//! (`webview2-com` / `windows-core` pinned to the versions wry uses, so the types unify).
//!
//! Compiled only for Windows release builds; linted from Linux by `docker/run.sh cargo-check-targets` and on
//! Windows by the native.yml `windows` job (`cargo clippy --release`).

use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
use windows_core::Interface as _;

/// Disables `WebView2` browser accelerator keys for the window's webview. Failures are logged, not fatal:
/// the app works either way, it is only less protected against an accidental reload.
pub fn disable_browser_accelerator_keys(window: &WebviewWindow) {
    let scheduled = window.with_webview(|webview| {
        // SAFETY: plain COM method calls on interfaces obtained from the live controller, on the UI thread
        // `with_webview` runs us on; every call's HRESULT is checked through windows_core::Result.
        #[allow(unsafe_code)]
        let outcome = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.Settings())
                .and_then(|settings| settings.cast::<ICoreWebView2Settings3>())
                .and_then(|settings| settings.SetAreBrowserAcceleratorKeysEnabled(false))
        };
        if let Err(error) = outcome {
            log::warn!("webview2.accelerators.disable_failed hresult={:#010x}", error.code().0);
        }
    });
    if let Err(error) = scheduled {
        log::warn!("webview2.accelerators.unavailable error={error}");
    }
}
