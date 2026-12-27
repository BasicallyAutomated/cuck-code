//! Native shell: plugins, the main window and its guards. No product logic — the app talks to its backend from
//! the web layer (src/api), never through Rust. The only commands are the desktop updater's (updates.rs), desktop
//! local mode's (`local_mode.rs`: the coding agent's tools on a folder the user granted) and the choice between this
//! computer and a server running this app (`remote.rs`).
//!
//! Rule for FUTURE commands (keep the UI thread free): `#[tauri::command] async fn`, blocking or CPU work
//! inside `tauri::async_runtime::spawn_blocking`, streaming to the webview through `tauri::ipc::Channel`,
//! errors as a `thiserror` enum with a hand-written `serde::Serialize`. Every new command needs an
//! explicit permission in capabilities/main.json (and an ACL snapshot update, tests/acl.rs).
//!
//! Shaped like `tauri android|ios init` expects (`mobile_entry_point` on `run`, staticlib/cdylib crate
//! types, desktop-only plugins cfg-gated), so mobile builds need no changes here.

mod appearance;
mod asset_csp;
mod deep_links;

#[cfg(desktop)]
mod engine;
#[cfg(desktop)]
mod file_drop;
#[cfg(desktop)]
mod local_mode;
mod navigation;
#[cfg(desktop)]
mod notifications;
mod panic_report;
#[cfg(desktop)]
mod remote;
#[cfg(desktop)]
mod updates;
#[cfg(all(windows, not(debug_assertions)))]
mod windows_webview;

use asset_csp::AssetCsp;
use navigation::{AppOrigins, AppProtocol};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
// `Manager` (get_webview_window) is only used by the desktop-only plugins below.
#[cfg(desktop)]
use tauri::Manager;
use tauri::{App, Theme, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

/// Label of the one window, configured in tauri.conf.json with `create: false` so it is built here, where
/// the navigation guards can be attached before any content loads.
const MAIN_WINDOW: &str = "main";

/// The frontend reveals the window after its first committed render (src/app/startup.ts). This is the
/// backstop for a frontend that never gets there — including the static boot-error page — so a user is
/// never left with an invisible app.
#[cfg(desktop)]
const REVEAL_FAILSAFE: std::time::Duration = std::time::Duration::from_secs(3);

/// Log files rotate at this size; a few are kept for support. The logging policy (docs/native-builds.md)
/// keeps them content-free: no message text, drafts, settings values or URLs with conversation ids.
const LOG_FILE_MAX_BYTES: u128 = 1024 * 1024;
const LOG_FILES_KEPT: usize = 3;

/// Entry point for every platform (desktop `main.rs` and the mobile entry point).
///
/// # Panics
/// When the Tauri runtime cannot start (no display, broken webview runtime); there is nothing to
/// recover to at that point and the message goes to stderr.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Desktop: one instance. A second launch (Windows and Linux hand a scheme link to a new process) forwards its
    // link to this one (the `deep-link` feature) and brings the window forward. Registered first, as the plugin asks.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
            deep_links::focus(&window);
        }
    }));
    let builder = builder
        // First, so every later plugin's messages are captured. Stdout is what smoke harnesses read
        // (the frontend's single `app-ready …` line); LogDir is the support trail.
        .plugin(
            tauri_plugin_log::Builder::new()
                .clear_targets()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: None }),
                ])
                .level(log::LevelFilter::Info)
                .max_file_size(LOG_FILE_MAX_BYTES)
                .rotation_strategy(RotationStrategy::KeepSome(LOG_FILES_KEPT))
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        // The custom URL scheme (deep_links.rs; capability `reach.deepLinks` decides whether the page opens them).
        .plugin(tauri_plugin_deep_link::init());

    // Size, position, maximized/fullscreen are restored; visibility never is — the window must stay
    // hidden until the frontend has painted.
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::new()
            .with_state_flags(
                tauri_plugin_window_state::StateFlags::all() & !tauri_plugin_window_state::StateFlags::VISIBLE,
            )
            .build(),
    );

    // E2E builds only (`--features e2e` + src-tauri/tauri.e2e.conf.json): the execute/log bridge and the
    // in-process WebDriver server (loopback, port from TAURI_WEBDRIVER_PORT).
    #[cfg(feature = "e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());

    let context = tauri::generate_context!();

    // Desktop auto-update: the plugin only with a public key and a feed in tauri.conf.json `plugins.updater`;
    // the commands always (they answer `not-configured` without it). See updates.rs.
    #[cfg(desktop)]
    let builder = {
        let feeds = updates::feeds_from_config(context.config());
        let builder = if feeds.is_some() {
            builder.plugin(tauri_plugin_updater::Builder::new().build())
        } else {
            builder
        };
        builder
            .manage(updates::Updates::new(feeds))
            // Local mode's folder picker: called from Rust only (local_mode.rs), no dialog permission is granted.
            .plugin(tauri_plugin_dialog::init())
            .manage(local_mode::LocalMode::default())
            .manage(engine::Engine::default())
            .manage(file_drop::FileDrops::default())
            .invoke_handler(tauri::generate_handler![
                updates::update_check,
                updates::update_download,
                updates::update_install,
                updates::update_restart,
                local_mode::local_folders,
                local_mode::local_grant_folder,
                local_mode::local_revoke_folder,
                local_mode::local_configure,
                local_mode::local_open,
                local_mode::local_call,
                local_mode::local_cancel,
                local_mode::local_permission_reply,
                local_mode::local_set_mode,
                local_mode::local_audit,
                local_mode::local_close,
                engine::local_engine,
                remote::remote_status,
                remote::remote_probe,
                remote::remote_connect,
                remote::remote_disconnect,
                notifications::desktop_notify,
                file_drop::read_dropped_file
            ])
    };

    let app = builder
        .setup(create_main_window)
        .build(context)
        .expect("the Tauri runtime failed to start");
    app.run(|handle, event| {
        // The local-mode engine is the app's child: it ends with the app (docs/architecture/local-mode.md).
        #[cfg(desktop)]
        match event {
            tauri::RunEvent::Ready => engine::start_at_launch(handle),
            tauri::RunEvent::Exit => handle.state::<engine::Engine>().stop(),
            _ => {}
        }
        #[cfg(not(desktop))]
        let _ = (handle, event);
    });
}

fn create_main_window(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .cloned()
        .ok_or("tauri.conf.json has no window labelled \"main\"")?;
    // Linux: WebKitGTK gives a page no files from a drop (src/file_drop.rs), so the window takes drops itself and hands
    // them to the page. Elsewhere the webview's own HTML drops carry files, and the handler would turn them off.
    #[cfg(target_os = "linux")]
    let config = tauri::utils::config::WindowConfig {
        drag_drop_enabled: true,
        ..config
    };

    // The app origin follows the platform (and the window's sticky `useHttpsScheme`), exactly as Tauri
    // serves it. Only `tauri dev` loads the app from the Vite dev server; shipped builds know no localhost.
    let origins = AppOrigins::new(
        AppProtocol::for_this_platform(config.use_https_scheme),
        if cfg!(dev) {
            app.config().build.dev_url.clone()
        } else {
            None
        },
    );
    let (navigating, navigation_origins) = (app.handle().clone(), origins.clone());
    let (opening, new_window_origins) = (app.handle().clone(), origins);
    let asset_csp = AssetCsp::for_build(&app.config().app.security)?;
    // Rust panics reach the frontend's error reporter (panic_report.rs); the previous run's waits for the page.
    let pending_panics = panic_report::install(app.handle(), MAIN_WINDOW);
    // Links the OS hands the app (deep_links.rs); the ones that started it wait for the page.
    let pending_links = deep_links::install(app.handle(), MAIN_WINDOW);

    let mut builder = WebviewWindowBuilder::from_config(app.handle(), &config)?
        // Links and redirects: the app's own pages load in place; an allowed external URL opens in the
        // OS handler; anything else is dropped. Either way the webview never leaves the app.
        .on_navigation(move |url| navigation::allow_navigation(&navigating, &navigation_origins, url))
        // window.open / target=_blank: never a second webview; allowed external URLs go to the OS
        // handler, app URLs and everything else are dropped.
        .on_new_window(move |url, _features| {
            navigation::handle_new_window(&opening, &new_window_origins, &url);
            NewWindowResponse::Deny
        })
        .on_page_load(move |window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                panic_report::deliver(&window, &pending_panics.take());
                pending_links.page_loaded(&window);
            }
        });
    // Tauri puts the CSP on HTML assets only; a worker takes its policy from its own script response, so
    // every app response without one gets the configured policy (asset_csp.rs).
    match asset_csp {
        Some(policy) => {
            builder = builder.on_web_resource_request(move |_request, response| policy.apply(response));
        }
        None => log::warn!("csp.unconfigured"),
    }
    let window = builder.build()?;

    apply_brand_background(&window);

    #[cfg(all(windows, not(debug_assertions)))]
    windows_webview::disable_browser_accelerator_keys(&window);

    // Desktop notes (notifications.rs) stay quiet while the person is looking at the app.
    #[cfg(desktop)]
    {
        let dropping = window.clone();
        window.on_window_event(move |event| match event {
            tauri::WindowEvent::Focused(focused) => notifications::set_focused(*focused),
            tauri::WindowEvent::DragDrop(drag) => {
                file_drop::on_drag(&dropping, &dropping.state::<file_drop::FileDrops>(), drag);
            }
            _ => {}
        });
    }

    #[cfg(desktop)]
    schedule_reveal_failsafe(window);

    Ok(())
}

/// Paints the native window with the brand background of the OS theme (see appearance.rs).
fn apply_brand_background(window: &WebviewWindow) {
    let backgrounds = match appearance::Backgrounds::from_brand() {
        Ok(backgrounds) => backgrounds,
        Err(error) => {
            log::warn!("window.background.invalid error={error}");
            return;
        }
    };
    // Linux: tao reads the XDG portal; without one (minimal WMs, containers) this is Light.
    let theme = window.theme().unwrap_or(Theme::Light);
    if let Err(error) = window.set_background_color(Some(backgrounds.for_theme(theme))) {
        log::warn!("window.background.failed error={error}");
    }
}

#[cfg(desktop)]
fn schedule_reveal_failsafe(window: WebviewWindow) {
    let spawned = std::thread::Builder::new()
        .name("reveal-failsafe".into())
        .spawn(move || {
            std::thread::sleep(REVEAL_FAILSAFE);
            // Errors here mean the window is already gone (app quitting): nothing to reveal.
            if window.is_visible().unwrap_or(true) {
                return;
            }
            log::warn!("window.reveal.failsafe after_ms={}", REVEAL_FAILSAFE.as_millis());
            if let Err(error) = window.show() {
                log::warn!("window.reveal.failed error={error}");
            }
        });
    if let Err(error) = spawned {
        log::warn!("window.reveal.failsafe_unavailable error={error}");
    }
}
