# Ship desktop updates

The desktop app (Windows and Linux) updates itself: it asks an update feed for a newer release, downloads it in the
background, checks its signature, and offers **Restart** (a toast "Version 2.5.0 is ready · Restart", and Settings ›
Updates). The "Update required" screen runs the same steps at once. It is the Tauri updater
(`tauri-plugin-updater`, MIT OR Apache-2.0) behind four commands of the app's own (`src-tauri/src/updates.rs`), so the
webview only ever names a channel, never a URL.

It is **on in the desktop production build only** (`lifecycle.autoUpdate`, turned on by
`config/build-capabilities.ts`; off in `config/capabilities.ts`, so off on the web, in the hub, the e2e and phone
builds, the dev servers and the tests). The web app is always current, and mobile apps update through their store.
macOS builds would update the same way (`.app.tar.gz`), but this project does not ship them.

## How it works

- **Channels:** `stable` (everyone) and `beta` (people who chose it in Settings › Updates; kept on the device).
  The feed URL in `src-tauri/tauri.conf.json` › `plugins.updater.endpoints` has `{{channel}}` where the channel goes.
  This project's feed:

  <!-- brand-example -->

  ```text
  https://cuckcode.app/updates/desktop/{{channel}}/latest.json
  ```

- **The feed** is the updater's static `latest.json`: the version, notes, date, and per platform the download URL
  and its signature. `scripts/release-desktop.ts` writes it, next to the installers it points at
  (`<channel>/<version>/<installer>`).
- **Platforms:** the Windows NSIS installer (`windows-x86_64`, `windows-x86_64-nsis`; installed `passive`), and on
  Linux the `.deb` (`linux-x86_64-deb`) and the `.rpm` (`linux-x86_64-rpm`). `tauri build` marks each binary with
  the package it came in, so an installed `.deb` asks for the `.deb` and installs it with `dpkg -i` (an `.rpm` with
  `rpm -U`) through `pkexec`, which asks for the user's password. No AppImage is needed (it stays opt-in,
  [native-builds](../native-builds.md)).
- **Signatures:** every update is a minisign signature over the installer, checked against the public key in
  `plugins.updater.pubkey` before anything is installed. `requireSignedVersion` is on: the signature also binds the
  version (`tauri build` writes it), so a tampered feed cannot pair a new version number with an old, validly signed
  installer.
- **No key, no updater:** with an empty `pubkey` the plugin is not even registered; every command answers
  `not-configured` and Settings › Updates says updates are not set up. Inside a Flatpak the updater stays off too
  (Flathub updates those). A release without a build for this platform is "no update".
- **The flow** (`src/app/lifecycle/updates/`): `UpdatePrompt` checks at start and every 6 hours
  (`UPDATE_CHECK_INTERVAL_MS`), downloads what it finds, then shows the toast; nothing restarts until the user says
  so. Settings › Updates (`UpdatesSection`) composes the library's `Select` (channel) and `UpdateStatus` (where the
  update stands, "Check for updates", "Restart to update"). Both run only where the platform has `updates`, inside the
  desktop app: the page it serves on the network is the same build in a browser, with neither. "Update required"
  (`StatusGate`) has the update controller update now;
  when the updater has nothing to install it opens the server's update page, else the download page
  (`<brand homepage>/download`). Failures are quiet: a content-free `update.failed` log line, and "Couldn't check
  for updates" in settings.

## The key

The key pair exists. Its **public** half is committed (`plugins.updater.pubkey`, key id `9F2E35C223893138`); the
**private** key and its password live **on the release machine, never in the repository**, and never leave it
(`.gitignore` refuses `*.key`, `pnpm check:secrets` refuses a key's text). Lose either and installed apps can never
update again: they only trust this public key. A fork or a rebrand makes its own pair (`pnpm exec tauri signer
generate -w ~/.tauri/app-updates.key`, with a password) and commits its own public key and feed, or empties
`pubkey`: with this project's key and feed, its app would install this project's releases.

## Release

On the release machine, with the key in the environment (`docker/run.sh` reads the key file and hands key and
password to the build container by name, never on a command line or in a log):

1. **Set the version** (`pnpm release:version`, commit, tag; [cut-a-release](cut-a-release.md)). `v2.5.0` is a
   stable release, `v2.5.0-beta.1` a beta one.
2. **Build signed**, each with `CC_RELEASE=1`, which refuses to start without `TAURI_SIGNING_PRIVATE_KEY`, its
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (set it empty for a key without one) or a committed public key
   (`node scripts/updater-manifest.ts check-pubkey`), builds `--profile release`, and fails on an installer
   without its signature:

   ```sh
   export TAURI_SIGNING_PRIVATE_KEY=~/.tauri/app-updates.key   # the key file (or its text)
   read -rsp 'key password: ' TAURI_SIGNING_PRIVATE_KEY_PASSWORD && export TAURI_SIGNING_PRIVATE_KEY_PASSWORD
   CC_RELEASE=1 docker/run.sh build-deb                          # artifacts/linux/: the .deb and its .sig
   CC_RELEASE=1 docker/run.sh build-rpm                          # artifacts/rpm/
   CC_RELEASE=1 ACCEPT_MSVC_LICENSE=1 docker/run.sh build-windows  # artifacts/windows/: the NSIS installer
   ```

   Without the key the same builds still work, unsigned and without updater artifacts
   (`docker/lib/updater-signing.sh`); those installers can never be published as updates.

3. **Lay out the publish folder:** `node scripts/release-desktop.ts --version 2.5.0`. It checks every installer's
   signature against the committed public key and the version it binds, and that the Windows installer and both
   Linux packages are there, then writes `out/updates/desktop/<channel>/<version>/` (the installers) and
   `out/updates/desktop/<channel>/latest.json`. A stable release goes to **both** `stable/` and `beta/` (beta users
   get it too when it is newer than their beta); a beta release only to `beta/`. The notes come from the version's
   `CHANGELOG.md` section (`--notes` overrides). It never uploads.
4. **Publish**, deliberately: it is the moment every installed app starts updating. Copy the installers first and
   the feeds last, so no `latest.json` ever points at a file that is not there yet. The update host serves
   `/updates/` from its web root:

   <!-- brand-example -->

   ```sh
   rsync -av --exclude latest.json out/updates/ <update host>:/var/www/cuckcode-updates/
   rsync -av out/updates/ <update host>:/var/www/cuckcode-updates/
   curl -fsS https://cuckcode.app/updates/desktop/stable/latest.json
   ```

   The host serves `latest.json` with a short cache lifetime (minutes) and the installers as plain files.

To try it locally: build a lower version, install it, then serve a `latest.json` (and the installer) of a higher
version, signed with a test key (`pnpm exec tauri signer generate`, then `pnpm exec tauri signer sign
--app-version <version>`), from an HTTPS feed the build points at.

## Rotate the key

The app trusts one public key, so a rotation takes two releases: release N ships the NEW public key, signed with
the OLD private key (installed apps verify it with the old key they have); from release N+1 sign with the new
private key. A leaked private key is a security incident: rotate at once and publish release N quickly.

## Remove it

Take `lifecycle.autoUpdate` out of `DESKTOP_CAPABILITIES_ON` in `config/build-capabilities.ts` (the app then never
calls the updater). To remove the code: delete `src/app/lifecycle/updates/`, `UpdatePrompt` in
`src/app/shell/essentials.tsx`, its entry in `src/app/shell/settings-sections.ts`, the updater branch of `StatusGate`
(`src/app/lifecycle/status/StatusGate.tsx`), the `lifecycle.update` copy, `src/platform/tauri/updates.ts` and `updates`
in `src/platform/tauri/adapter.ts` and `src/platform/types.ts`, `tests/unit/lifecycle/updates*` and
`update-required-updater.test.tsx`; in Rust, `src-tauri/src/updates.rs`, its registration in `src-tauri/src/lib.rs`,
the app manifest in `src-tauri/build.rs`, `src-tauri/capabilities/updates.json` (then the ACL snapshot,
`UPDATE_ACL_SNAPSHOT=1 docker/run.sh rust-check`), `tauri-plugin-updater` in `src-tauri/Cargo.toml`
(`docker/run.sh lock`), `plugins.updater` and `bundle.createUpdaterArtifacts` in `src-tauri/tauri.conf.json`;
`docker/lib/updater-signing.sh` and its uses, `scripts/release-desktop.ts`, `scripts/lib/minisign.ts` and
`scripts/updater-manifest.ts`; then the switch. Keep the library's `UpdateStatus` unless nothing else uses it
(`pnpm component:remove UpdateStatus`).

## Backend checklist

The client and the release tooling are here; the hosting is yours:

- An HTTPS host for `<feed>/stable/latest.json` and `<feed>/beta/latest.json`, short cache lifetimes (minutes), and
  the installers next to them (`<feed>/<channel>/<version>/`).
- A publishing step (a person, or a protected job) that uploads the folder `scripts/release-desktop.ts` wrote,
  `latest.json` last.
- Staged rollouts, if wanted: serve `latest.json` from a small endpoint instead of a file, and answer with the new
  release for a share of requests (the updater sends `{{current_version}}`, `{{target}}` and `{{arch}}` if you put
  them in the URL).

## Tests to add

The flow is covered by `tests/unit/lifecycle/updates.test.tsx` (on), `updates-off.test.tsx` (off),
`update-required-updater.test.tsx` and `update-required-off.test.tsx` (the "Update required" screen) and
`updates-tauri.test.ts` (the commands); which build has it by `config/build-capabilities.test.ts`; the feed rules by
the Rust tests in `src-tauri/src/updates.rs` and the ACL by `src-tauri/tests/acl.rs`; the signing in the builds by
`tests/node/updater-signing.test.ts`; the publish folder and the signature check by `scripts/release-desktop.test.ts`;
the manifest by `scripts/updater-manifest.test.ts`. Change a rule, change its test.

**Done when:** `pnpm verify` is green, `docker/run.sh rust-check` is green, and an installed lower version updated
itself from the feed once, on Windows and on Linux (.deb and .rpm).
