//! ACL snapshot: what the shipped webview may call, resolved exactly the way Tauri resolves it at build time.
//!
//! tauri-build writes the compiled plugins' permission manifests and the capability files to `gen/schemas`
//! on every build; this test feeds both to tauri-utils' own resolver (the code `generate_context!` runs)
//! for every platform and compares the result with the approved `tests/acl.snapshot`. Any widening —
//! a new permission, a looser opener scope, a capability for another window, `core:default` sneaking
//! back — fails until a reviewer approves the new snapshot:
//!
//! `UPDATE_ACL_SNAPSHOT=1 docker/run.sh rust-check` (or `cargo test --locked --test acl` with that variable)
//!
//! Only the capability files are resolved (what release builds ship). The E2E capability lives inline in
//! tauri.e2e.conf.json and never reaches `gen/schemas/capabilities.json`.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use tauri_utils::acl::capability::Capability;
use tauri_utils::acl::manifest::Manifest;
use tauri_utils::acl::resolved::{Resolved, ResolvedCommand};
use tauri_utils::platform::Target;

const TARGETS: [Target; 5] = [
    Target::Linux,
    Target::MacOS,
    Target::Windows,
    Target::Android,
    Target::Ios,
];

fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> T {
    let text = std::fs::read_to_string(path)
        .unwrap_or_else(|error| panic!("{} (written by tauri-build): {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn render_command(out: &mut String, verdict: &str, command: &str, entry: &ResolvedCommand, resolved: &Resolved) {
    let windows: Vec<String> = entry.windows.iter().map(ToString::to_string).collect();
    let webviews: Vec<String> = entry.webviews.iter().map(ToString::to_string).collect();
    let scope = entry
        .scope_id
        .and_then(|id| resolved.command_scope.get(&id))
        .map_or_else(
            || "-".to_owned(),
            |scope| {
                format!(
                    "allow={} deny={}",
                    serde_json::to_string(&scope.allow).unwrap_or_default(),
                    serde_json::to_string(&scope.deny).unwrap_or_default()
                )
            },
        );
    let _ = writeln!(
        out,
        "{verdict} {command} context={:?} windows={windows:?} webviews={webviews:?} scope={scope}",
        entry.context
    );
}

/// A stable, reviewable text form: one line per (command, grant), scopes inlined (never scope ids,
/// which depend on resolution order).
fn render(resolved: &Resolved) -> String {
    let mut out = String::new();
    for (command, entries) in &resolved.allowed_commands {
        for entry in entries {
            render_command(&mut out, "allow", command, entry, resolved);
        }
    }
    for (command, entries) in &resolved.denied_commands {
        for entry in entries {
            render_command(&mut out, "deny", command, entry, resolved);
        }
    }
    for (key, scope) in &resolved.global_scope {
        let _ = writeln!(
            out,
            "global-scope {key} allow={} deny={}",
            serde_json::to_string(&scope.allow).unwrap_or_default(),
            serde_json::to_string(&scope.deny).unwrap_or_default()
        );
    }
    out
}

fn resolve_for(target: Target) -> String {
    let schemas = crate_dir().join("gen/schemas");
    let manifests: BTreeMap<String, Manifest> = read_json(&schemas.join("acl-manifests.json"));
    let capabilities: BTreeMap<String, Capability> = read_json(&schemas.join("capabilities.json"));
    let resolved = Resolved::resolve(&manifests, capabilities, target)
        .unwrap_or_else(|error| panic!("ACL does not resolve for {target}: {error}"));
    render(&resolved)
}

/// Desktop targets grant the same, and so do mobile ones; the two families differ only by the desktop-only
/// capabilities (capabilities/updates.json: the desktop updater's commands; capabilities/local-mode.json: local
/// mode's).
const DESKTOP: [Target; 3] = [Target::Linux, Target::MacOS, Target::Windows];
const MOBILE: [Target; 2] = [Target::Android, Target::Ios];
const UPDATER_COMMANDS: [&str; 4] = ["update_check", "update_download", "update_install", "update_restart"];
const LOCAL_MODE_COMMANDS: [&str; 17] = [
    "local_folders",
    "local_grant_folder",
    "local_revoke_folder",
    "local_configure",
    "local_open",
    "local_call",
    "local_cancel",
    "local_permission_reply",
    "local_set_mode",
    "local_audit",
    "local_close",
    "local_engine",
    // Desktop OS notifications (src/notifications.rs, L.21), granted with local mode.
    "desktop_notify",
    // Where the window works: this computer or a server (src/remote.rs), main window only, never a remote origin.
    "remote_status",
    "remote_probe",
    "remote_connect",
    "remote_disconnect",
];
/// Files dropped from a file manager (`src/file_drop.rs`): granted on every desktop like the rest (a family grants the
/// same everywhere); only Linux turns the window's drop handler on, so elsewhere no drop is ever kept to read.
const FILE_DROP_COMMANDS: [&str; 1] = ["read_dropped_file"];

#[test]
fn resolved_acl_matches_the_approved_snapshot() {
    let desktop = resolve_for(Target::Linux);
    let mobile = resolve_for(Target::Android);
    assert!(
        TARGETS
            .iter()
            .all(|target| DESKTOP.contains(target) || MOBILE.contains(target))
    );
    for (family, first) in [(&DESKTOP[..], &desktop), (&MOBILE[..], &mobile)] {
        for &target in family {
            assert_eq!(
                &resolve_for(target),
                first,
                "the capabilities must grant the same on every platform of a family ({target} differs)"
            );
        }
    }

    let header = "# Approved ACL of the shipped capabilities (src-tauri/capabilities/*.json), resolved by tauri-utils.\n\
                  # Generated by tests/acl.rs: UPDATE_ACL_SNAPSHOT=1 cargo test --locked --test acl\n";
    let actual = format!("{header}## desktop (linux, macOS, windows)\n{desktop}## mobile (android, iOS)\n{mobile}");
    let snapshot = crate_dir().join("tests/acl.snapshot");
    if std::env::var_os("UPDATE_ACL_SNAPSHOT").is_some() {
        std::fs::write(&snapshot, &actual).expect("write tests/acl.snapshot");
        return;
    }
    let approved = std::fs::read_to_string(&snapshot).unwrap_or_default();
    assert!(
        approved == actual,
        "the resolved ACL changed — review it, then approve with UPDATE_ACL_SNAPSHOT=1.\n--- approved\n{approved}\n--- actual\n{actual}"
    );
}

/// The updater's and local mode's commands are all desktop adds to mobile's grants, and mobile never gets them
/// (stores update apps; local mode is a desktop feature).
#[test]
fn only_desktop_may_call_the_updater_and_local_mode_commands() {
    let desktop = resolve_for(Target::Linux);
    let mobile = resolve_for(Target::Android);
    let desktop_only = || {
        UPDATER_COMMANDS
            .iter()
            .chain(LOCAL_MODE_COMMANDS.iter())
            .chain(FILE_DROP_COMMANDS.iter())
    };
    for command in desktop_only() {
        assert!(
            desktop.contains(&format!("allow {command} ")),
            "desktop must allow {command}"
        );
        assert!(!mobile.contains(command), "mobile must not allow {command}");
    }
    let desktop_rest: Vec<&str> = desktop
        .lines()
        .filter(|line| !desktop_only().any(|command| line.contains(command)))
        .collect();
    assert_eq!(desktop_rest, mobile.lines().collect::<Vec<_>>());
}

/// Local mode's folder grant comes from the native picker Rust opens: the webview may not open dialogs itself (a
/// dialog:* grant would let it pick, save or message on its own) nor touch files through the fs plugin the dialog
/// plugin brings along.
#[test]
fn shipped_capabilities_grant_no_dialog_or_fs_plugin_commands() {
    let resolved = resolve_for(Target::Linux);
    let plugin: Vec<&str> = resolved
        .lines()
        .filter(|line| line.contains("plugin:dialog|") || line.contains("plugin:fs|"))
        .collect();
    assert!(
        plugin.is_empty(),
        "a release capability grants dialog or fs plugin commands to the webview:\n{}",
        plugin.join("\n")
    );
}

/// External URLs leave the app only through Rust's navigation guard (`on_navigation` / `on_new_window` →
/// `is_external_allowed`, which opens them with `app.opener()` from Rust and needs no capability). An
/// `opener:*` grant would give the webview a second, weaker route: the opener's scope is a glob match, so
/// `mailto:*` passes `?cc=`/`?bcc=`/`?attach=` and `https://*` passes `https://user:pw@host`, all of which
/// the guard strips or refuses. A snapshot diff alone is too easy to approve; this states the rule.
#[test]
fn shipped_capabilities_give_the_webview_no_ipc_route_to_the_os_opener() {
    let resolved = resolve_for(Target::Linux);
    let opener: Vec<&str> = resolved
        .lines()
        .filter(|line| line.contains("plugin:opener|"))
        .collect();
    assert!(
        opener.is_empty(),
        "a release capability grants plugin-opener commands to the webview (external URLs must go through \
         navigation.rs, not IPC):\n{}",
        opener.join("\n")
    );
}

#[test]
fn shipped_capabilities_grant_nothing_from_test_plugins() {
    let resolved = resolve_for(Target::Linux);
    assert!(
        !resolved.contains("plugin:wdio"),
        "a release capability grants WebDriver plugin commands"
    );
}
