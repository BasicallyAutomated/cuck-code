// tauri-build: embeds icons/Windows resources, resolves the capability ACL against the compiled plugins'
// permission manifests (writing gen/schemas, which tests/acl.rs snapshots) and emits the `dev`,
// `desktop` and `mobile` cfg aliases used in src/.
//
// The app's own commands (src/updates.rs, src/local_mode.rs, src/remote.rs, src/file_drop.rs) are listed here, so each gets an `allow-<command>` permission and
// is callable only where a capability grants it (capabilities/main.json), like a plugin's.
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "update_check",
            "update_download",
            "update_install",
            "update_restart",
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
            "remote_status",
            "remote_probe",
            "remote_connect",
            "remote_disconnect",
            "desktop_notify",
            "read_dropped_file",
        ])),
    )
    .expect("tauri-build failed");
}
