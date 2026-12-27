# Native builds

Tauri 2 packages the web app for macOS, Windows and Linux. This page covers what is built where, how to
build and verify each artifact, the supply-chain rules the builds follow, and what has — and has not yet —
been verified on real machines.

## Artifact matrix

| Target                                  | Artifact                                                | Built in                                                               | WebView / floor                                 | Status (what ran where, see below)                                                                                                                                                                                   |
| --------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ubuntu 22.04+ / Debian 12+              | `.deb`                                                  | `docker/run.sh build-deb` (ubuntu:22.04 builder, glibc 2.35) · CI      | system WebKitGTK ≥ 2.50                         | **verified 2026-10-16**: install smoke on Ubuntu 22.04 and 24.04, Debian 12 and 13; WebdriverIO on Ubuntu 22.04                                                                                                      |
| AlmaLinux / RHEL / Rocky 10, Fedora 43+ | `.rpm` (soname `Requires`)                              | `docker/run.sh build-rpm` (almalinux:10 + CRB + EPEL builder) · CI     | EPEL `webkit2gtk4.1` ≥ 2.50 (build fails below) | **verified 2026-10-16**: install smoke on AlmaLinux 10, Rocky 10, Fedora 43 and 44, refused on AlmaLinux 9; WebdriverIO on AlmaLinux 10                                                                              |
| AlmaLinux / RHEL 9, any distro          | Flatpak on `org.gnome.Platform//51` (repackaged `.deb`) | `docker/run.sh flatpak-build` (`flatpak-github-actions:gnome-51`) · CI | runtime WebKitGTK 2.54                          | **verified 2026-10-16**: on AlmaLinux 9.8 with flatpak 1.12.9, app-ready in the sandbox and the streaming WebdriverIO suite                                                                                          |
| any glibc ≥ 2.35 distro                 | AppImage                                                | opt-in only (not built by default)                                     | frozen WebKitGTK 2.50 inside                    | not built                                                                                                                                                                                                            |
| macOS 15+                               | universal `.app` + `.dmg`, ad-hoc signed                | CI `macos-26` (`--target universal-apple-darwin`)                      | WKWebView (installed Safari)                    | **verified 2026-10-16** on the macOS 15.7.9 VM (x86_64): universal build, `lipo`/`codesign`, app-ready, WebdriverIO with real input; microphone prompt (refused and allowed) with BlackHole as input; CI job not run |
| Windows 10/11                           | NSIS `-setup.exe` (per-user) + MSI                      | CI `windows-2025`; the NSIS also `docker/run.sh build-windows`         | WebView2 evergreen                              | **NSIS verified 2026-10-16** (cross-built, Windows 11 + WebView2 155): install, app-ready, keys, UIA, uninstall; WebdriverIO. MSI not                                                                                |
| Android 7+ (API 24, target 37)          | debug `.apk` (x86_64; `--target aarch64`)               | `docker/run.sh android-build` (debian:13 + Android SDK)                | Android System WebView ≥ 123                    | **debug APK verified 2026-10-16**: app-ready on a headless emulator (Android 16 AOSP x86_64, WebView 133) on this host; no release signing, no phone yet                                                             |
| everywhere                              | web build                                               | `pnpm build:web`                                                       | browser floor (`config/targets.ts`)             | —                                                                                                                                                                                                                    |

Per-OS bundle targets live in `src-tauri/tauri.<os>.conf.json` (never `"all"`). Why the Linux matrix looks
like this:

- **One `.deb` for the Debian family**, built on Ubuntu 22.04 so its glibc (2.35) is the floor: it installs on
  Ubuntu 22.04/24.04/26.04 and Debian 12/13 (`Depends: libwebkit2gtk-4.1-0, libgtk-3-0`) and uses the
  distribution's WebKitGTK, which receives security updates.
- **EL10 = RPM + EPEL.** RHEL/AlmaLinux 10 dropped WebKitGTK from the base OS; EPEL 10 ships
  `webkit2gtk4.1`. Install with `dnf install epel-release && crb enable` (CRB is already on for AlmaLinux).
  EPEL trees disagree: the 10.2/z tree has 2.50.4 (checked 2026-10-16: `2.50.4-2.el10_2`, the gate passes), the
  10.3/10.4 trees still 2.48.3 — below the engine floor. The EL10 builder image and `build-rpm` therefore **fail
  when EPEL's `webkit2gtk4.1` is older than 2.50** instead of shipping against it; watch for this when AlmaLinux
  10.3 goes GA (the pinned `almalinux:10` is 10.2). Sites that forbid EPEL use the Flatpak.
  `bundle.linux.rpm.depends` may hold package names only: tauri-bundler writes every entry with
  `Dependency::any`, so a version operator becomes an unresolvable literal.
- **EL9 = Flatpak.** EL9 has no `webkit2gtk-4.1` and its glib is too old for libsoup 3; no maintained,
  security-supported AppImage base exists below glibc 2.35. The Flatpak repackages the `.deb` on the GNOME
  51 runtime (WebKitGTK 2.54, updated with the runtime). **GNOME 51 is the last runtime with
  webkit2gtk-4.1; it is supported until about September 2027** while EL9 lives to 2032. Decision point
  before mid-2027: bundle and maintain a webkit2gtk-4.1 module ourselves, follow wry's GTK4/webkitgtk-6.0
  port (wry #1767), or make EL9 browser-only. `finish-args` are exactly `wayland`, `fallback-x11`, `dri`,
  `ipc`, `network` and `filesystem=host:ro` (CI: `docker/lib/check-flatpak-finish-args.sh`). The read-only host
  filesystem is what makes drag and drop work: a file dropped from a file manager arrives as its host path (WebKitGTK
  asks the drag for `text/uri-list` only, never the file-transfer portal, which EL9's GTK 3.24.31 cannot offer
  anyway), and a sandbox that cannot read that path could not read the dropped file.

**File drops on Linux.** WebKitGTK shows a page a file dragged from a file manager only as a withheld `text/uri-list`
(no `Files`, empty `getData`: measured by `tests/native/specs/desktop-input.e2e.ts`), so on Linux the main window turns
Tauri's drag-and-drop handler on (`src-tauri/src/lib.rs`), `src-tauri/src/file_drop.rs` hands each drop to the page by
id (names and sizes, never paths) and `src/platform/tauri/file-drop.ts` replays it as an HTML file drag: WebKitGTK's own
drag events are replaced by ones carrying `Files`, and the drop gets the real bytes through `read_dropped_file` (regular
files of a kept drop only, at most 1 GiB each; folders are left out). Windows and macOS keep the webview's own drops,
whose handler would turn HTML drops off there. Air-gapped sites need the runtime
shipped too (`flatpak create-usb` or a runtime bundle). EL9's flatpak 1.12.9 runs it: validated 2026-10-16
(`docker/run.sh flatpak-el9`, below). A local-mode build's Flatpak carries the engine as the `.deb` does: its
Node at `/app/bin/<binary>-node` and the tree at `/app/lib/<productName>/` (where Tauri resolves resources for
`/app/bin`). **One EL9 desktop, one user, no root:** `scripts/native/el9-desktop.sh build` (the release `.deb`,
then the Flatpak) and `scripts/native/el9-desktop.sh install` (Flathub and the runtime as `--user`, the bundle, a
launcher in `~/.local/bin`, the menu entry under the Flatpak's own id in `~/.local/share/applications` and the
icons in `~/.local/share/icons`; `uninstall` and `status` too). Verified 2026-11-19 on AlmaLinux 9.8 (flatpak
1.12.9, NVIDIA desktop) on a private Xvfb display: `app-ready … engine=ready`, then Settings › Where this window
works connected to a `cuck serve --lan` server and showed its projects (`docs/recipes/connect-the-desktop-app-to-a-server.md`).

- **AppImage is opt-in only.** It bundles a frozen WebKitGTK (no security updates until rebuilt), mixes
  bundled GTK/WebKit with host GL/Wayland libraries (blank windows off Ubuntu), and the bundler downloads an
  unpinned `linuxdeploy-plugin-appimage` at build time. Enable it per release with `--bundles appimage`
  after pinning that tooling.

## Builds on Linux (`docker/run.sh`)

`docker/run.sh` is the only container entry point. It runs three builder images as the calling user: ubuntu:22.04
(`docker/linux-ubuntu2204/Dockerfile`: the `.deb`, Rust checks, the floor E2E), almalinux:10 + CRB + EPEL
(`docker/linux-almalinux10/Dockerfile`: the `.rpm` and the EL10 E2E, with its own Cargo target dir
`src-tauri/target/almalinux10`, since build-script link lines are distro-specific) and debian:13 for the Windows
cross-builds (`docker/xwin-debian13/Dockerfile`, target dir `src-tauri/target/xwin-debian13`; see Windows); a
fourth, debian:13 with the Android SDK (`docker/android-debian13/Dockerfile`, target dir
`src-tauri/target/android-debian13`, caches in `~/.cache/app-builders/android`), builds and runs the Android app
(see Mobile). HOME, CARGO_HOME and XDG_CACHE_HOME live in
`~/.cache/app-builders/linux`, TMPDIR inside the source mount (no cross-device renames), the repo mounted at
its host path and the host's `node_modules` (run `pnpm install --frozen-lockfile` first). Images are built by
a dedicated buildx builder (`app-builders`, pinned BuildKit); `docker/run.sh prune` cleans only that builder
and superseded builder images. Every container and image carries an `app-builders` label.

| Command                                   | What it does                                                                                                                                                                                   | Wall clock (this host)                                                               |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `docker/run.sh image [builder]`           | builds a builder image (only when its Dockerfile or `docker/lib/toolchain.sh` changed)                                                                                                         | ubuntu 2 m 06 s cold (3.4 GB with clang/llvm); almalinux10 2 m 00 s                  |
| `docker/run.sh rust-check`                | toolchain pins agree, command rule, `cargo fmt --check`, clippy `-D warnings` (with and without `e2e`), `cargo test` incl. the ACL snapshot                                                    | ~1 m 10 s cold target dir, ~10 s warm                                                |
| `docker/run.sh build-deb`                 | frontend + binary + `.deb` → `artifacts/linux/`, `Package:` check, WebDriver release gate; Cargo profile `smoke` locally, `release` in CI                                                      | smoke: 1 m 10 s cold, 12 s incremental; release: 2 m 13 s (2026-10-16)               |
| `docker/run.sh smoke-deb [distro\|all]`   | installs the `.deb` in a fresh ubuntu:22.04 (default), ubuntu:24.04, debian:12 or debian:13, `ldd` gate, runs the shipped binary under Xvfb                                                    | ~35 s per distro                                                                     |
| `docker/run.sh build-rpm`                 | the `.rpm` in the EL10 builder → `artifacts/rpm/`: WebKitGTK ≥ 2.50 gate, `Name:` check, WebDriver release gate; same profiles as `build-deb`                                                  | release: 2 m 13 s cold target dir                                                    |
| `docker/run.sh smoke-rpm [distro\|all]`   | installs the `.rpm` in a fresh almalinux:10 (default), rockylinux:10, fedora:43 or fedora:44 and runs app-ready; `almalinux9` must refuse it                                                   | 23–53 s per distro                                                                   |
| `docker/run.sh e2e-linux`                 | E2E build (debug, `--features e2e`, `tauri.e2e.conf.json`) + WebdriverIO under Xvfb                                                                                                            | 2 m 07 s warm (build + suite, 5 spec files)                                          |
| `docker/run.sh e2e-el10`                  | the same suite built and run in the EL10 builder, under Xwayland on a headless Weston (`xwfb-run`, 1920×1080; EL10 has no Xvfb)                                                                | 1 m 28 s warm, ~3 min cold                                                           |
| `docker/run.sh flatpak-build [--e2e]`     | the Flatpak from the `.deb` in the pinned gnome-51 image (finish-args gate) → `artifacts/flatpak/`; `--e2e` also packages the E2E build                                                        | 1 m 50 s with `--e2e`                                                                |
| `docker/run.sh flatpak-el9 [--no-e2e\|…]` | almalinux:9 with EL9's flatpak 1.12.9 and Xvfb installs the bundles: app-ready inside the sandbox, then the streaming chat suite against the sandboxed E2E app                                 | 1 m 40 s (runtime cached in a named volume; the first run downloads it from Flathub) |
| `docker/run.sh cargo-check-targets`       | clippy `-D warnings` for `x86_64-pc-windows-msvc` and `aarch64-apple-darwin` (release and `e2e`), `aarch64-linux-android` and `aarch64-apple-ios` (release), no SDKs                           | ~1.5 min; informational (see Windows and Mobile)                                     |
| `docker/run.sh build-windows`             | the per-user NSIS installer for `x86_64-pc-windows-msvc`, cross-built with cargo-xwin → `artifacts/windows/`, WebDriver release gate; needs `ACCEPT_MSVC_LICENSE=1`                            | release: 2 m 02 s incl. the CRT/SDK download (40 s), 1 m 21 s after an app change    |
| `docker/run.sh build-windows-e2e`         | the portable Windows E2E build (debug, `e2e`, `tauri.e2e.conf.json`), cross-built the same way; needs `ACCEPT_MSVC_LICENSE=1`                                                                  | 51 s cold, 13 s incremental                                                          |
| `docker/run.sh android-build`             | fresh `src-tauri/gen/android` (`tauri android init`), brand launcher icons, debug APK (x86_64; `--target aarch64`) → `artifacts/android/`; needs `ACCEPT_ANDROID_SDK_LICENSE=1`                | image 5 m 00 s cold (12 GB); APK ~1 m 30 s warm                                      |
| `docker/run.sh android-emulator`          | headless emulator (AOSP android-36 x86_64, KVM, lavapipe): install, launch, app-ready from logcat; needs `ACCEPT_ANDROID_SDK_LICENSE=1`                                                        | 38 s (boot 26 s, app-ready 5 s after launch)                                         |
| `docker/run.sh windows-remote <target>`   | the Windows harness over SSH (below, Windows): both builds, NSIS smoke, UIA, real keys, WebdriverIO, cleanup                                                                                   | about 6 min warm                                                                     |
| `docker/run.sh macos-remote <target>`     | the macOS harness over SSH (below, macOS): builds on the Mac, `lipo`/`codesign`/plist checks, smoke, WebdriverIO with real input, cleanup; `MACOS_MIC_PROMPT=1` adds the mic prompt (operator) | about 10 min cold                                                                    |
| `docker/run.sh lock`                      | regenerates `src-tauri/Cargo.lock` under the 7-day policy, then `pnpm check:crates`                                                                                                            | seconds                                                                              |
| `docker/run.sh check`                     | `rust-check` next to the Playwright container (`docker/playwright/run.sh cross`), then `scripts/ci-supply-chain.sh`; summary of every step                                                     | —                                                                                    |

The Flatpak commands run as root in privileged throwaway containers (bubblewrap and flatpak-builder need
namespaces), with the checkout read-only except `artifacts/flatpak` and `test-results`, which they hand back to
the calling user. EL9's Flatpak installation (the GNOME 51 runtime) lives in the labelled named volume
`app-builders-flatpak-el9` (`docker/run.sh prune` removes it); Node comes read-only from the ubuntu builder
image (`--mount type=image`). `flatpak-builder --run` is not used as a smoke: inside a container it cannot mount
the build (rofiles-fuse is spawned through the `org.freedesktop.Flatpak` portal of a host session).
`APP_BUILDERS_FLATPAK_WORK=<host folder>` moves `flatpak-build`'s state and OSTree repo out of the checkout (OSTree
refuses to write once its filesystem is under 3 % free); the bundle still lands in `artifacts/flatpak`. Every
container `docker/run.sh` starts is capped at `--cpus 16 --memory 16g --memory-swap 16g`
(`APP_BUILDERS_DOCKER_LIMITS` replaces the flags): docker runs outside any memory limit its caller is under.

All container smoke and E2E runs set `WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1
LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1`.

**Build profiles.** `[profile.release]` is what ships: fat LTO over the whole Tauri/WebKitGTK graph with one
codegen unit, redone in full whenever the app crate or the frontend it embeds changes. That is the right
trade for an artifact and the wrong one for an edit → build → smoke loop, so `build-deb` builds with
`[profile.smoke]` (release without LTO, 16 codegen units, incremental; `target/smoke`, ~1.7 GB) unless told
otherwise: `docker/run.sh build-deb --profile release` builds the shipping binary, and is the default when
`CI` is set (the native jobs also pass it explicitly, because its `.deb` is uploaded and repackaged by Flatpak).
Both profiles run the same `Package:` check and WebDriver release gate, and `smoke-deb` installs whichever
`.deb` is in `artifacts/linux/`; the smoke profile's is labelled "local smoke only" and must never be shipped.
Measured on this host (2026-10-13, after touching `src-tauri/src/lib.rs`): the release profile spends
1 m 51 s re-linking the one changed crate with fat LTO; the smoke profile rebuilds it in 8 s, so `build-deb`
drops from 2 m 00 s to 12 s per iteration.

**`check` runs side by side.** `rust-check` and the Playwright container are independent, so `check` starts
Playwright in the background (its output is replayed when it ends) and runs `rust-check` meanwhile with a
lower CPU weight (`--cpu-shares 256`), so cargo yields to the timing-sensitive browser tests. The
supply-chain scan runs last and alone, because its `pnpm install --frozen-lockfile` may relink the
`node_modules` the browser tests read. Every step runs; the summary lists each exit status. Each step also
prints a `-- <label>: <m>m<ss>s (exit n)` line: read those before tuning anything for speed. The Playwright
step is `cross`, the complement of the host lane: Chromium e2e and Tier-B perf run in `pnpm check:host`, which
`pnpm check` runs first.

**The Playwright container (`docker/playwright/run.sh`).** Firefox and WebKit builds do not support the EL9 host,
so they run in the official Playwright image (pinned by digest to the `@playwright/test` version). Modes:
`cross` (Vitest browser on `BROWSERS`, default `firefox,webkit`; Playwright firefox, webkit and iPhone; the
gallery's visual baselines on the image's Chromium), `all` (every project, then Tier-B perf alone: when no host
lane runs), `vitest` / `e2e` / `perf` (arguments go to the tool) and `exec`. It honours `E2E_LANE` (default
`container`; perf and rebrand runs add `-perf` / `-rebrand`), so concurrent runs never share a build or a report
folder, and `PW_WORKERS` (a count or `25%`), so lanes running at once split the cores. `PW_PREBUILT=1` (the
default) builds the lane's `dist/e2e-<lane>` on the host first — about 2 s there against about 30 s inside the
container — and the container only serves it. `--help` prints all of it.

## Smoke test: the `app-ready` line

After its first committed render and both worker handshakes, the frontend logs exactly one content-free
line through tauri-plugin-log (Stdout and the log file):

```text
app-ready build=<git sha> api=ready|failed markdown=ready|failed csp_violations=<n>
```

`csp_violations` comes from a collector in the pre-paint `theme-boot` script, so it sees the document from
its first byte in every build, production included. It counts **document-scope** violations: one raised
inside the api or markdown worker fires on that worker's global scope and is not counted (a worker the
policy keeps from loading at all shows up as `api=failed` / `markdown=failed`). That the workers run under
the policy at all is the native CSP spec's job (below, and "Security model"). Unit tests run the generated
collector against synthetic violation events (`src/platform/tauri/app-ready.test.ts`), and the native launch
spec provokes a real `style-src-attr` violation as a positive control for every zero check.

Harnesses launch the **shipped** artifact, installed or opened the way users get it, wait at most 60 s for
the line and require `api=ready markdown=ready csp_violations=0`, exactly once:

- `docker/lib/smoke-linux.sh` installs a `.deb`/`.rpm` into a fresh container from its declared dependencies
  only (`ldd | grep "not found"` must be empty), prints the WebKitGTK it pulled in, and runs the installed binary
  as an unprivileged user. The harness's own tools (`runuser`, `pkill`) are installed next to the package where
  the base image lacks them (stock `almalinux:10` ships only `util-linux-core` and no `procps-ng`, stock Debian no
  `procps`). EPEL + CRB are enabled on EL (read from `/etc/os-release`: Fedora also has an `/etc/redhat-release`).
  Its `install-must-fail` mode is the negative install: dnf must refuse the package for an unresolvable
  dependency. Results on 2026-10-16 (this host, release profile):

  | Distro (image digest in `docker/run.sh`) | WebKitGTK pulled in     | Result                                                                  |
  | ---------------------------------------- | ----------------------- | ----------------------------------------------------------------------- |
  | Ubuntu 22.04                             | 2.50.4-0ubuntu0.22.04.1 | app-ready after 2 s                                                     |
  | Ubuntu 24.04                             | 2.52.6-0ubuntu0.24.04.1 | app-ready after 1 s                                                     |
  | Debian 12                                | 2.50.6-1~deb12u2        | app-ready after 1 s                                                     |
  | Debian 13                                | 2.54.0-1~deb13u2        | app-ready after 1 s                                                     |
  | AlmaLinux 10.2 + EPEL                    | 2.50.4-2.el10_2         | app-ready after 2 s (Xwayland on Weston)                                |
  | Rocky 10 + EPEL                          | 2.50.4-2.el10_2         | app-ready after 2 s                                                     |
  | Fedora 43                                | 2.52.5-1.fc43           | app-ready after 4 s                                                     |
  | Fedora 44                                | 2.54.1-1.fc44           | app-ready after 4 s                                                     |
  | AlmaLinux 9.8 + EPEL 9 + CRB             | —                       | refused, as it must: nothing provides `libwebkit2gtk-4.1.so.0()(64bit)` |
  | AlmaLinux 9.8, Flatpak (flatpak 1.12.9)  | GNOME 51 runtime        | app-ready after 6 s inside the sandbox (`docker/run.sh flatpak-el9`)    |

- **Local mode** (a build that carries the engine): the line gains ` engine=ready|failed`, and the harnesses require
  `engine=ready`. Before launching, `smoke-linux.sh` runs `scripts/native/engine-smoke.ts` with the installed runtime
  on the installed tree as the unprivileged user (its output is the engine's own, which the app drops); after
  app-ready it checks that the engine is the app's child and kills the app with SIGKILL: the engine must stop by
  itself. Results on 2026-11-15 (smoke profile, local mode on): Ubuntu 22.04, Ubuntu 24.04 and AlmaLinux 10 + EPEL
  (WebKitGTK 2.54.2-3.el10_3) all PASS (`engine-smoke` ready in 1.0 to 1.6 s, `app-ready … engine=ready` after 3 to
  4 s, the engine gone with its killed app), and `e2e-linux` 7 of 7 spec files in the same tree. The smoke
  caught the release bundle's three Linux faults on the way: an empty engine tree (a run folder's empty `git init`
  gave an empty file list), no CORS for the webview's origin (`engine=failed` while the engine was up), and the
  parent check needing ptrace rights a container lacks.
- `docker/lib/smoke-launch.sh` (macOS/Windows) also reads the plugin-log file. macOS launches the `.app` from the
  bundle; Windows installs the NSIS installer silently per-user (`/S`, into `%LOCALAPPDATA%\<productName>`),
  launches the installed exe and runs the bundled uninstaller. The MSI is built and uploaded but not launched.
  **The GUI-subsystem question, answered on 2026-10-16** (Windows 11, below): the release binary has no console,
  but a parent that redirects its stdout (a file here, as the harness does) receives the line — it arrived in
  both the redirected stdout and the log file. Started without redirection (a double-click) there is no stdout at
  all, so the log file stays the second source.

- `docker/lib/android.sh emulator` (`docker/run.sh android-emulator`) installs the debug APK on a headless emulator,
  launches it from the launcher intent and reads the line from `logcat`, where tauri-plugin-log's Stdout target
  writes on Android (see Mobile › Android).

There is no smoke command or feature in the app.

## Native E2E (WebdriverIO)

`tests/native` runs WebdriverIO with `@wdio/tauri-service` and its **embedded** provider: the app itself
serves W3C WebDriver on loopback (tauri-plugin-wdio-webdriver), so the same suite runs on WebKitGTK,
WebView2 and WKWebView without external drivers. The E2E flavour exists only as:

- cargo feature `e2e` (tauri-plugin-wdio + tauri-plugin-wdio-webdriver),
- `src-tauri/tauri.e2e.conf.json` (`withGlobalTauri`, the `wdio:default` capability, frontend from
  `pnpm build:e2e` into `dist/tauri-e2e`, plus the suite's fixtures staged into it by
  `tests/native/fixtures/stage.ts` — the CSP probe worker), and
- an identity overlay from `tests/native/e2e-identity.ts`: identifier `<identifier>.e2e`, productName
  `<appName> E2E`, so E2E runs never touch a real profile.

It is built with the debug profile, run from the build directory (never installed), on a random free
loopback port per run (`TAURI_WEBDRIVER_PORT`). The embedded provider starts **one** app process for the run and
gives every spec file its own WebDriver session on it, so a spec that needs a fresh document loads a route first. Release builds are gated by
`docker/lib/assert-no-webdriver.sh` (dependency graph via `cargo tree -e features`, binary strings, and the
embedded frontend, which must hold neither the guest plugin nor a native fixture).

Specs:

- **launch** — one window, title = brand app name, visible, own origin, zero CSP violations plus a positive
  control, the ACL refusing `plugin:opener`, the navigation guard, scrollbar theming on this webview's path.
- **routes** — every nav route by click and by deep link renders its heading (chat included: a missing one
  fails).
- **csp** — every script the app serves, `api.worker` and `markdown.worker` included, carries exactly the
  configured policy, and a worker served by the app cannot reach a live loopback server outside
  `connect-src` (the request never arrives; a same-origin fetch from the same probe works).
- **chat** — send → stream → stop, New chat (focus in the composer), regenerate in place (same message key
  and position, new text, focus on the composer action), zero CSP violations; then, with **real input on
  Linux**: copy code by a real click with the clipboard read back, Enter on a focused Copy button, Tab /
  Shift+Tab through the whole composer row (Attach and the model chip while their switches are on, Regenerate,
  the composer action), and the focus table for a real click on Regenerate. Chat has shipped: a chat route
  without a composer fails the suite (there is no skip and no flag).
- **links** — a click (real on Linux) on injected `target="_blank"` links: `smb:`, a credentialed `https:` link
  and an in-app path are refused in the webview (`external.refused`, the adapter's allowlist, which also refuses
  the app's own origin — on Windows that is `http://tauri.localhost`, which the scheme check alone would pass on
  to Rust) and the document stays; an allowed `https:` link crosses into Rust (`on_new_window` → `is_external_allowed` → the opener,
  `navigation.external.opened`). The allowed case runs only inside a container, where there is no browser to
  open; on a desktop it skips with that reason.

The navigation guard is asserted through the shell's own log lines (`navigation.refused via=… reason=…
scheme=…`, read from the E2E app's log file), with URLs the guard refuses — the suite never hands a URL to
the real OS opener, so it opens no browser on a desktop.

**Synthetic input.** The embedded WebDriver only simulates input in JavaScript
(`tauri-plugin-wdio-webdriver` 1.5.0, `platform/executor.rs`; unchanged from 1.4.0):

- `element.click()` runs `scrollIntoView`, `el.click()` and **then** `el.focus()` — the reverse of a pointer,
  whose press focuses first. A focus check after it sees the driver's focus, not the app's; when the app
  moves focus away in its click handler (Regenerate → the composer action), the driver pulls it back to the
  clicked button, which may then disable and drop focus to `<body>`. Specs that check focus after a click use
  `clickLikePointer` (`tests/native/app.ts`: focus, then click) instead.
- `browser.keys()` dispatches untrusted `KeyboardEvent`s: the app's own key handlers see them (Enter in the
  composer sends), but there is no default action — **Tab does not move focus and Enter does not activate a
  button**. A Tab-order spec cannot be written with it.

Two more driver limits the specs work around (found on Windows, 2026-10-16):

- `browser.url()` assigns `location.href` and returns at once: the old document is still there for a moment.
  `openRoute` (`tests/native/app.ts`) marks the old document and waits for one without the mark before
  `waitForBoot`.
- On Windows, WebView2's `ExecuteScript` reports a script that throws as `null`, so the driver's "stale element
  reference" check reads as a null attribute instead of an error, and WebdriverIO never re-fetches the element.
  Specs do not hold element references across a re-render; they query again (the chat spec checks the composer
  action's identity with a marker on the DOM node).

So on Linux the suite also sends **real input**: `tests/native/xtest/xt.c`, a small XTest helper that
`docker/run.sh e2e-linux` compiles in the builder (`gcc … -lXtst -lX11`; libXtst's headers come with
`libwebkit2gtk-4.1-dev`) and passes as `NATIVE_XTEST`. Its clicks and keys are trusted events through GTK and
WebKit, exactly a user's path (`tests/native/real-input.ts` maps element centres to screen points from the
app window's X geometry). On Linux a missing helper fails the run; on Windows the real-input specs skip with that
reason. On Windows the release smoke covers the composer row's Tab order with real keys (UI Automation reads the
focus; Windows, below); copy-code read-back and keyboard activation stay with the manual checklist there.

Right-clicks and file drops (`tests/native/specs/desktop-input.e2e.ts`, Linux only) add `xt rclick` and `xt drag`,
and `tests/native/xtest/dragsrc.c`: a GTK 3 window that drags files as `text/uri-list`, the way Nautilus does,
passed as `NATIVE_DRAGSRC` (`tests/native/real-drop.ts`). XTest drags from it onto the app, so the drop goes through
XDND and WebKitGTK as a person's does. A native GTK menu is a top-level X window, so the spec also checks that
WebKitGTK's own context menu never opens (the app's menus are in the page). `flatpak-el9` builds both helpers and
runs the spec against the sandboxed app (`--spec tests/native/specs/desktop-input.e2e.ts`). There the negative
control drops a file from `/tmp`, which the sandbox cannot see, and its bytes never arrive.

On macOS the same verbs come from `tests/native/quartz/qe.c` (Quartz events at the HID tap, built with
`clang -O2 -Wall -Wextra -Werror -o qe tests/native/quartz/qe.c -framework ApplicationServices`), passed as
`NATIVE_QUARTZ`. It is opt-in: posting events needs the Accessibility permission (System Settings › Privacy &
Security › Accessibility) for the process responsible for the run, and the suite must run in the logged-in GUI
session (an SSH session has no window server). Without `NATIVE_QUARTZ` the real-input specs skip with that
reason, as they do on Windows. Quartz reports a window's frame in points, title bar included, so
`real-input.ts` subtracts the title bar and clicks it to make the app active (macOS sends keys to the active
app, not to the window under the pointer). WKWebView answers a `navigator.clipboard.readText()` without a user
gesture with its "Paste" callout and waits for a click, so on macOS the clipboard case reads the pasteboard
with `pbpaste` instead.

`docker/run.sh e2e-linux` passes its arguments to `wdio run`, e.g.
`docker/run.sh e2e-linux --spec tests/native/specs/chat.e2e.ts`; so do `e2e-el10` and `flatpak-el9`.

Where the suite ran (2026-10-16, this host): `e2e-linux` (ubuntu:22.04, WebKitGTK 2.50.4, Xvfb) and `e2e-el10`
(AlmaLinux 10.2, EPEL WebKitGTK 2.50.4, Xwayland on Weston): 5 spec files, 32 tests, green. `flatpak-el9`: the
chat suite's send → stream → stop → New chat → regenerate part (5 tests) against the E2E build repackaged as a
Flatpak (`<identifier>.e2e`, same runtime and finish-args) and run with `flatpak run` on AlmaLinux 9.8's flatpak
1.12.9, green; a launcher passes `TAURI_WEBDRIVER_PORT` into the sandbox, whose `--share=network` shares the
loopback. macOS (2026-10-16, the macOS 15.7.9 VM, WKWebView of Safari 18.6, keyboard navigation at its default,
off): 5 spec files, 30 passing, 2 skipped, in 1 min 11 s, with `NATIVE_QUARTZ`. The real-input cases pass there,
including Tab / Shift+Tab through the composer row, which is the native check of the
[`tabIndex` decision](compat.md#macos-tab-order-the-tabindex-decision). The two skips are the allowed link
(it would open Safari) and the launch spec's `window.open` guard case. On macOS, tauri-plugin-wdio-webdriver
1.5.0 replaces the webview's `WKUIDelegate` with one that handles only alert/confirm/prompt
(`platform/macos.rs`), which drops wry's `createWebViewWithConfiguration`, so in the E2E build `window.open`
never reaches `on_new_window` (WebKit returns null and opens nothing). Release builds keep wry's delegate.
Checked by hand in the release `.app`: a real click on an external source link logged
`navigation.external.opened via=new_window scheme=https` and Safari opened the URL.

Windows (2026-10-16, a Windows 11 workstation with WebView2 155 and Node 25.5): the E2E build cross-built here
(`docker/run.sh build-windows-e2e`), run from a folder, never installed: 5 spec files, 26 passed and 6 skipped
(the five real-input tests and the allowed link, which would open the browser), twice in a row. Getting there
worked around the two driver limits above in the specs and closed one gap in the app: the adapter's allowlist let an in-app
`target="_blank"` link through to Rust on Windows (Rust refused it, as `app_url`); it now refuses the app's own
origin itself. `@wdio/tauri-service` 1.5.0 builds against the WebView2 types tauri 2.12 uses (1.4.0 did not),
and the Windows leg of the native e2e job is back; it has not run (no remote).

```sh
docker/run.sh e2e-linux                      # Linux, floor engine, under Xvfb
ACCEPT_MSVC_LICENSE=1 docker/run.sh build-windows-e2e   # Windows E2E build, cross-built: copy the .exe over
# macOS / Windows (on the machine itself):
VITE_E2E=true pnpm tauri build --debug --no-bundle --features e2e \
  --config src-tauri/tauri.e2e.conf.json --config "$(node tests/native/e2e-identity.ts)" -- --locked
E2E_APP=src-tauri/target/debug/<binary> pnpm exec wdio run tests/native/wdio.conf.ts
```

## macOS

1. Xcode Command Line Tools (`xcode-select --install`), rustup (the toolchain comes from
   `rust-toolchain.toml`), Node 24 and pnpm 10.34.6.
2. `rustup target add aarch64-apple-darwin x86_64-apple-darwin`
3. `pnpm install --frozen-lockfile && CI=true pnpm tauri build --target universal-apple-darwin -- --locked`
   (`CI=true` skips the Finder AppleScript step of DMG creation).
4. Verify: `lipo -archs <app>/Contents/MacOS/<binary>` lists `x86_64 arm64`;
   `codesign --verify --deep --strict --verbose=2 <app>` passes (ad-hoc signature).

**Microphone (voice messages).** Recording uses the webview's own `getUserMedia` (WKWebView). macOS ends an app
that asks for the microphone without a reason string, so while `CAPABILITIES.messaging.voiceNotes` is on
`pnpm brand:sync` writes `src-tauri/Info.plist` with `NSMicrophoneUsageDescription` (catalog text
`native.microphoneUsage`, with the app name), which the Tauri CLI merges into the bundle's Info.plist, and
`src-tauri/Entitlements.plist` with `com.apple.security.device.audio-input` (needed under the hardened runtime,
which the ad-hoc signature already carries: `codesign -dv` shows `flags=0x10002(adhoc,runtime)`), referenced from
`tauri.macos.conf.json`. With the capability off both stay empty. Windows and Linux need nothing extra (WebKitGTK
records only with GStreamer's media plugins installed); a refused prompt makes the recorder say so. wry grants
WebKit's own capture request (no permission handler is set), so macOS's TCC prompt is the only one. macOS asks
only when there is an audio input device: without one WebKit rejects `getUserMedia` before asking TCC, and the
recorder shows "Couldn't use the microphone. Check that the app may use it." A VM has none (QEMU's `hda-duplex`
has no macOS driver and its `usb-audio` is playback-only), so the VM run below uses a virtual one.

**Microphone prompt, verified on 2026-10-16** on the same VM, through the harness's opt-in `mic` step (below),
with [BlackHole 2ch](https://existential.audio/blackhole/) 0.7.1 as the input device. BlackHole is a GPL-3.0
loopback driver installed in the test VM only; nothing of it ships in the app. Its signed installer comes from
`https://existential.audio/downloads/BlackHole2ch-0.7.1.pkg`, the URL the Homebrew cask `blackhole-2ch` uses
(the GitHub releases carry no packages). Its SHA-256 matched the cask's
`57b540f27a3e29c37e310e01bee0fdfab76733087e47f997ef9dccf851400dcf`, and `pkgutil --check-signature` showed
"Developer ID Installer: Existential Audio Inc. (Q5C99V536K)", notarized. It was installed with
`sudo installer -pkg … -target /` and `sudo killall coreaudiod` (no reboot needed), after which
`system_profiler SPAudioDataType` listed "BlackHole 2ch" as the default input (2 channels).

- Recording a voice message in a direct conversation of the release app brought up macOS's prompt: "“{appName}”
  would like to access the microphone." over the catalog's `native.microphoneUsage` with the app name
  ("{appName} uses the microphone to record the voice messages you send."), with "Don't Allow" and "Allow".
- **Don't Allow:** the recorder showed its refused state, "Couldn't use the microphone. Check that the app may use
  it.", and the Record button stayed usable. TCC logged `authValue=0, authReason=2` (the user's answer).
- **Allow** (after `tccutil reset Microphone <identifier>`): recording started with the clock running and the
  menu-bar microphone indicator on. Sounds played to BlackHole's output loop back to its input, and the level meter
  moved with them. Stop posted the voice message (a player, 0:29, "Read"), and the indicator went off. TCC logged
  `authValue=2, authReason=2`.

**Verified on 2026-10-16** (a macOS VM (OSX-KVM): Sequoia 15.7.9 (24G830) x86_64, Command
Line Tools 16.4, Rust 1.99.0, Node 24.21.0, pnpm 10.34.6, Safari/WKWebView 18.6; source as a tarball of the
worktree, so the build id reads `dev`):

- `CI=true pnpm tauri build --target universal-apple-darwin -- --locked`: 8 min 24 s cold. `<productName>.app`
  14 MiB (binary 14.0 MB), `<productName>_0.1.0_universal.dmg` 7.6 MiB (`hdiutil verify`: valid).
- `lipo -archs`: `x86_64 arm64`. `codesign --verify --deep --strict`: valid on disk, satisfies its Designated
  Requirement (ad-hoc, hardened runtime). Info.plist `NSMicrophoneUsageDescription` = the catalog's
  `native.microphoneUsage` with the app name, `LSMinimumSystemVersion` 15.0. Entitlements:
  `com.apple.security.device.audio-input` = true. `assert-no-webdriver.sh`: OK.
- `docker/lib/smoke-launch.sh` on the shipped binary, in the GUI session, after 2 s:
  `app-ready build=dev api=ready markdown=ready csp_violations=0`. The VM has no Metal, so WKWebView renders in
  software. The rendering showed no defects, though a first conversation switch showed the busy cursor for a few
  seconds.
- WebdriverIO: green (see Native E2E above). Only the x86_64 slice ran: the arm64 slice needs Apple silicon.

**Re-running it: `docker/run.sh macos-remote <ssh-target>`.** The harness is in `scripts/native/macos`:
`remote.sh` (the driver, on Linux), `run.sh` (one step per SSH call, on the Mac) and `gui-job.sh` (runs one command in
the logged-in GUI session as a one-shot LaunchAgent: an SSH session has no window server). The driver writes the
brand-derived names, the E2E identity and the toolchain pins to `params.env`, so no script holds a brand literal.
The target comes from the argument or `MACOS_SSH_TARGET`, with `MACOS_SSH_PORT` and `MACOS_SSH_OPTS` for a VM's
forwarded port or its own known-hosts file. An `~/.ssh/config` host alias works too, and nothing about a machine
is in the repo.

```sh
docker/run.sh macos-remote user@mac-host
MACOS_SSH_PORT=2222 docker/run.sh macos-remote user@127.0.0.1    # a VM with SSH forwarded to the host
```

1. A session folder (`~/<slug>-native-<time>`) is staged and copied to the Mac: the scripts, `params.env` and
   `repo.tgz` (the checkout's tracked files as in the working tree; the build id therefore reads `dev`).
2. `preflight` records the machine (macOS, console user, keyboard-navigation setting, Safari, toolchain) and
   checks macOS 15 or later, the SSH user logged in at the console, Command Line Tools, the pinned Rust with both
   darwin targets, Node 24+ and the pinned pnpm. It refuses to go on when the app's data already exists under
   `~/Library` (an earlier run, or someone's own copy: cleanup must never remove another's data), or when the
   console session is locked. It then keeps the display awake (`caffeinate -dimsu`) until cleanup: a display
   that sleeps during the build locks the session, and WKWebView behind the lock screen stops rendering (the
   first proof run failed that way).
3. `build` runs on the Mac (bundles are built and ad-hoc signed where they run): `pnpm install --frozen-lockfile`,
   the universal release build, the WebDriver release gate, the E2E build and the Quartz helper. `verify` checks
   `lipo -archs`, `codesign --verify --deep --strict`, that every key of brand-sync's `src-tauri/Info.plist` and
   `Entitlements.plist` is in the bundle with the same value, and `hdiutil verify`. `smoke` runs
   `smoke-launch.sh` on the shipped binary in the GUI session. `wdio` runs the suite there with `node` as the
   job's program, so `node` is the process the Accessibility permission belongs to. With that permission, real
   input is on; without it, the run says so and the real-input specs skip.
4. Optional, `MACOS_MIC_PROMPT=1`: a `mic` step after `smoke` checks the microphone permission prompt. It needs
   someone at the Mac's screen (or a VNC session to the VM) and an audio input device, so it is off by default:
   on a Mac without a microphone, or a VM, install a virtual one first (BlackHole, as above). The step fails
   early without an input device, prints the bundle's `NSMicrophoneUsageDescription` and checks its audio-input
   entitlement. It then runs two rounds, each from `tccutil reset Microphone <identifier>` and opening the release
   app with `open`, so TCC asks for the app by its bundle. The operator opens a direct conversation, presses the
   microphone button and then Record, reads the prompt, answers it ("Don't Allow" in the first round, "Allow" in
   the second), checks the app (the refused message; a recording that posts), then quits it with Cmd+Q. After each
   round the step reads TCC's answer from the unified log: an `AUTHREQ_PROMPTING` for `kTCCServiceMicrophone` and
   the app, then its `AUTHREQ_RESULT` with `authReason=2` (the user's answer), which must be `authValue=0`, then
   `2`. The round's TCC lines go to `out/mic-tcc-<value>.log`. `MACOS_MIC_TIMEOUT` (seconds, default 900) bounds
   each round. The step and cleanup reset the permission again afterwards.
5. The logs come back to `test-results/macos-remote/<session>/out/`, and `cleanup` **always** runs (an EXIT trap:
   also after a failure or Ctrl+C). It boots out the session's jobs, stops its apps, removes the app's data
   (release and E2E, including the unbundled E2E binary's `~/Library/WebKit/<binary>` and `Caches/<binary>`) and
   the session folder, then prints the footprint, which must be empty.

Target requirements: Remote Login with key auth, the SSH user logged in at the console, Command Line Tools,
rustup with the pinned toolchain and both darwin targets, Node 24+ and the pinned pnpm (on PATH for a
non-interactive shell, or in `~/.local/node/bin`, `~/.cargo/bin`, `/opt/homebrew/bin` or `/usr/local/bin`), and
network for the frozen installs. For the Tab-order case, grant the Accessibility permission to that `node`.
Booting and shutting down a VM is a manual step (for an OSX-KVM VM: boot it, pick the disk in the
OpenCore menu and log in over VNC; shut down from the Apple menu or `osascript -e 'tell application
"System Events" to shut down'`). A webview stuck on a modal callout (the Paste menu above) can leave the window server's display
frozen, so restart the session before trusting a run that follows one.

Run on 2026-10-16 through this command against the macOS VM (`MACOS_SSH_PORT=2222`): all six steps OK in 10 min
(build 8 min 40 s cold; app-ready after 2 s; WebdriverIO 30 passed, 2 skipped, with real input on), footprint
empty afterwards. Run again the same day with `MACOS_MIC_PROMPT=1`, BlackHole installed, and the prompt answered
over VNC: all seven steps OK (build 8 min 24 s; `mic` answers 0 and then 2; WebdriverIO 30 passed, 2 skipped),
footprint empty.

```sh
MACOS_MIC_PROMPT=1 MACOS_SSH_PORT=2222 docker/run.sh macos-remote user@127.0.0.1   # answer the prompts on screen
```

**On the Mac itself: `scripts/native/macos/on-mac.sh`.** The same steps and cleanup, driven on the Mac from a copy
of the tree that is already there, which is how the job queue's `macos` class runs them
(`rq run --class macos --cwd <checkout> -- bash scripts/native/macos/on-mac.sh`): it installs the tree's
dependencies, writes `params.env` (`params.sh`, shared with `remote.sh`), packs the tree without `node_modules` and
build output, runs `preflight build verify smoke wdio` (or the steps given) and prints every log. On the macOS VM the
console session comes from auto-login (System Settings, Users & Groups; FileVault off). With local mode on, the
smoke also requires `engine=ready` and the engine stopping when the app is killed (`smoke-launch.sh`), and first runs
`engine-smoke.ts` with the bundled runtime on the bundled tree. The `install` step mounts the `.dmg`, copies the app
out of it as a person installs it and smokes that copy the same way. `wdio:<spec>[,<spec>…]` runs only those specs
(`WDIO_SPEC`).

Run on 2026-11-15 on the macOS VM through the job queue, local mode on: build 16 min; `smoke` and `install` OK (the
bundled engine ready in 1.5 s, `app-ready … engine=ready` after 3 s, the engine gone with its SIGKILLed app, for the
build and for the copy installed from the `.dmg`); WebdriverIO `engine.e2e.ts` 3 of 3. The smoke found that the
bundled runtime could not run at all under the hardened runtime (V8 aborts without
`com.apple.security.cs.allow-unsigned-executable-memory`; see `docs/architecture/local-mode.md`, The release bundle).
`local-mode.e2e.ts`'s first case passes on a fresh E2E data folder and fails once the same folder has seen it twice
(alone, then after `csp.e2e.ts`, then alone again: pass, pass, fail), which the full suite reaches: a test-isolation
fault of that spec, not of the engine.

Builds are ad-hoc signed (`signingIdentity: "-"`), not notarized: Gatekeeper requires clearing the
quarantine flag (install block below). Developer ID signing + notarization need a paid Apple account and
belong in a guarded release job (an empty `APPLE_SIGNING_IDENTITY` overrides `-`). The floor is macOS 15
(`bundle.macOS.minimumSystemVersion`, from `config/targets.ts`).

## Windows

1. Visual Studio Build Tools (MSVC + Windows SDK; licensing applies to the adopting organization, see
   [licensing](licensing.md#platform-terms-that-are-not-open-source-licences)), rustup,
   Node 24, pnpm 10.34.6. MSI builds need the VBScript optional feature (WiX 3).
2. `pnpm install --frozen-lockfile && pnpm tauri build -- --locked` → NSIS (`installMode: currentUser`) and
   MSI from `tauri.windows.conf.json`. MSI requires a numeric version (set `bundle.windows.wix.version` for
   pre-releases). The bundler downloads NSIS/WiX on first use.
3. WebView2 is the evergreen runtime (`downloadBootstrapper`). Release builds turn off WebView2's browser
   accelerator keys (F5/Ctrl+R reload, Ctrl+P, Ctrl+F, DevTools, Ctrl±) — the app's own zoom shortcuts and
   Settings → Zoom replace them; debug builds keep them.

Windows-only Rust (`src-tauri/src/windows_webview.rs`, release builds only) is linted twice: by
`cargo clippy --release -D warnings` in the windows native job (real SDK, the gate), and from Linux by
`docker/run.sh cargo-check-targets`. The latter runs clippy for `x86_64-pc-windows-msvc` and
`aarch64-apple-darwin` without any SDK — nothing is linked: the builder image's `llvm-rc` compiles
tauri-build's Windows version resource and `clang` compiles the C/Objective-C helper crates
(`objc2-exception-helper`). Result on 2026-10-16: Windows and macOS clean in both feature sets (release and `e2e`;
Windows `e2e` failed on 2026-10-13 with WebdriverIO 1.4.0). It is informational and never blocks.
On 2026-10-26 (main and the Tauri 2.12.3 set alike) every target fails: Windows and macOS in `ring` 0.17.14's build
script (rustls, from the updater, 2026-10-16), whose C needs the target's libc headers (`assert.h`,
`bits/libc-header-start.h`) that no SDK provides here; Android and iOS in the app crate (`deep_links.rs` calls the
desktop-only `WebviewWindow::unminimize`, and `Manager` goes unused there). Since 2026-10-27 both are
`#[cfg(desktop)]` and Android and iOS are clean again (release); Windows and macOS still stop in `ring`
(docs/backlog.md). The dependency graph itself, libc 0.2.191 and `num_threads` 0.1.8 included, type-checks for
`aarch64-apple-ios`.

**Cross-building on Linux (cargo-xwin).** `docker/run.sh build-windows` (the NSIS installer) and
`build-windows-e2e` (the portable E2E build) link real Windows binaries in the debian:13 cross-builder
(`docker/xwin-debian13`): cargo-xwin 0.23.1 (pinned in `docker/lib/toolchain.sh`), clang-cl and lld-link 19,
llvm-rc for the version resource, Debian's NSIS 3.11 for the installer (Ubuntu 22.04's 3.08 lacks the
`Win\RestartManager.nsh` that tauri-bundler's script includes). The MSVC CRT and Windows SDK come from
Microsoft at build time, pinned to CRT 14.44.17.14 (VS 17.14) and SDK 10.0.26100, x64 only (`docker/lib/builder.sh`),
into `~/.cache/app-builders/xwin` (about 630 MB). That download means accepting Microsoft's license, so both
commands refuse to run without `ACCEPT_MSVC_LICENSE=1`; the cache is never published, nor baked into an image.
cargo-xwin's clang-cl backend is used on purpose: its `clang` backend would fetch a third-party repackaged
sysroot instead. Limits: no MSI (WiX runs on Windows only), nothing is signed, and the linker warns that the
CRT's debug info is missing (LNK4099, harmless). Result on 2026-10-16: `<productName>_0.1.0_x64-setup.exe`, 3.7 MB
(the exe inside 10.0 MB), release gate passed; the E2E `<binary>.exe` 23.3 MB.

**Verified on a real machine (2026-10-16).** A Windows 11 Pro workstation with WebView2 155, user space only:
everything went into one folder under `%LOCALAPPDATA%`, GUI runs went through a one-off scheduled task in the
logged-in session (SSH sessions have no desktop), and everything was removed afterwards. The cross-built
installer, through the harness below:

- **Install → app-ready → uninstall.** `/S` installed per-user into `%LOCALAPPDATA%\<productName>` with the
  uninstall entry (HKCU) and Start-menu and desktop shortcuts; the installed exe logged its app-ready line
  (`api=ready markdown=ready csp_violations=0`) after about 1 s, once, in the redirected stdout and in the log
  file. The bundled uninstaller (`/S`) removed the exe, the folder, the uninstall entry and both shortcuts. It keeps
  `%LOCALAPPDATA%\<identifier>` (WebView2 data, logs) and `HKCU\Software\<publisher>\<productName>` by design:
  tauri's NSIS removes them only when "Delete the application data" is ticked.
- **UI Automation.** The top-level window carries the brand's app name (class `Tauri Window`); under the
  WebView2 host the document exposes the landmarks — navigation "Primary", complementary
  "Conversations", main, region "Status messages" — and the rail's eight links and three buttons by name.
- **Real keyboard** (sent only while the app window was the foreground window): from the composer, Tab walks
  Attach files → Model → Send message and Shift+Tab walks back; the app's zoom keys work (a nav item 64 px →
  71 px with Ctrl+=, 59 px after two Ctrl+-, 64 px after Ctrl+0); F5, Ctrl+R and Ctrl+Shift+R did not reload
  (no second app-ready), F12 and Ctrl+Shift+I opened no DevTools, Ctrl+P no print dialog.

**Re-running it: `docker/run.sh windows-remote <ssh-target>`.** The harness is in `scripts/native/windows`:
`remote.sh` (the driver), `run.ps1` (one step per SSH call), `smoke-task.ps1` and `wdio-task.ps1` (the GUI steps)
and `common.ps1`, all PowerShell 5.1, Windows' built-in shell; `params.ts` writes the brand-derived names they get
(`params.json`), so none of them holds a brand literal. The target comes from the argument or `WINDOWS_SSH_TARGET`
(an `~/.ssh/config` host alias works too); nothing about a machine is in the repo.

```sh
ACCEPT_MSVC_LICENSE=1 docker/run.sh windows-remote user@windows-host
```

1. `build-windows --profile release` and `build-windows-e2e` (cross-built, as above).
2. A session folder is staged and copied to `%LOCALAPPDATA%\<slug>-native-<time>` on the target: the scripts,
   `params.json`, the installer, the E2E exe and the test tree (the checkout's tracked files, the E2E frontend the
   exe embeds, and a flat `node_modules` from the frozen lockfile with its win32 binaries; about 125 MB packed).
3. `preflight` checks for a logged-in console session, Node and WebView2, and refuses to go on when anything
   the run would create already exists (an earlier run, or someone's own install: cleanup must never remove
   another's data). `smoke` and `wdio` run in the logged-in session through one-off scheduled tasks (an SSH
   session has no desktop), each polled through an exit-code file and unregistered afterwards. **Before either,
   a quiet-desk check** (`idle` step, `idle-task.ps1`): a task in the logged-in session reads `GetLastInputInfo`, and
   unless the console has had no keyboard or mouse input for 10 minutes (`HARNESS_MIN_IDLE_MINUTES` on the machine
   overrides it, 0 turns the guard off) the step is **PENDING**: exit 75, nothing started. `windows-remote` then
   prints PENDING for that step and exits 75 instead of failing, so a caller records the Windows result as pending and
   tries again when the desk is quiet. An idle time that cannot be read counts as not quiet.
4. The logs come back to `test-results/windows-remote/<session>/out/` (with the UIA tree dumps), and `cleanup`
   **always** runs (an EXIT trap: also after a failure or Ctrl+C). It removes the session folder, the app's data
   folders (local and roaming, release and E2E), the install folder, shortcuts and registry keys, the session's
   tasks and its temp leftovers (tsx/jiti caches, the NSIS uninstaller's copy), then prints the footprint, which
   must be empty. A summary lists each step's status; the command fails if any step did.

Target requirements: OpenSSH server with key auth (PowerShell or cmd as the default shell), the SSH user logged
in at the console, Node 24 or later on PATH, WebView2, `%LOCALAPPDATA%` at its default place. Nothing needs
elevation; the only thing installed is the app under test, and it is uninstalled again. The app's windows open
on that desktop for about two minutes, and the smoke types into the app window only while it is the foreground
window (it waits up to 90 s for 3 s without user input first, and aborts the key phase if the window loses the
foreground). Run on 2026-10-16 through this command: all four steps OK in about 4 minutes after the builds
(smoke: every check above; WebdriverIO 26 passed, 6 skipped), footprint empty afterwards.

**Local mode's engine, without the desktop: `scripts/native/windows/engine-install.sh`.** A local-mode build's
installer carries the engine (`docs/architecture/local-mode.md`, The release bundle). This check needs no console
logon and opens nothing on anyone's desk: it runs in the SSH session (Session 0) through the job queue
(`rq run --class windows`), where WebView2 still renders. Run it in a tree with local mode on
(`scripts/native/local-mode-flavour.sh` in a throwaway copy):

```sh
ACCEPT_MSVC_LICENSE=1 bash scripts/native/windows/engine-install.sh [--no-build] [--spec]
```

It cross-builds the NSIS installer (smoke profile) and the app crate's unit tests as a Windows exe
(`docker/run.sh build-windows-tests`), then runs, each as its own job and in parallel:

- `app-shell-tests.exe engine::`: the launcher's tests start real processes on Windows (token, loopback, a crashed
  engine restarted with the same token, a never-ready one given up, killed at exit, verbatim paths);
- `engine-install.ps1`: silent per-user install; the installed runtime runs the installed tree (`engine-smoke.ts`:
  ready line, `/readyz`, the local session with the token, 401 without it, with a wrong one and under a foreign Host,
  CORS for the webview's own origin only, the stdin lifeline); the installed app starts its engine as its child,
  logs `app-ready … engine=ready`, and the engine stops when the app is killed (`TerminateProcess`); uninstall, and
  nothing of the app left;
- with `--spec`, `engine-spec.ps1`: `tests/native/specs/engine.e2e.ts` through WebdriverIO against the portable E2E
  build, with the test tree from `stage-tree.sh` (shared with `windows-remote`).

The logs land in `test-results/windows-engine/`.

Run on 2026-11-15 on a Windows 11 Pro workstation (nobody signed in, Session 0), local mode on: the
engine tests 9 of 9; the install check PASS (the installed runtime ready in 0.8 s, the app's engine a child of the app,
`app-ready … engine=ready`, the engine gone 1 s after the app was killed, the footprint empty after uninstall); the
engine spec 3 of 3 under WebView2 157. The checks caught two Windows faults on the way: Tauri hands the resource
folder over as a verbatim `\\?\C:\…` path, which Node refuses as a script path (the launcher now passes an
ordinary one, `engine::plain_path`), and the E2E build's engine (the tree's `server\main.ts`, which has no stdin
lifeline) outlives an app the driver ends, so `engine-spec.ps1` stops it.

## Mobile

The shell crate needs no changes for mobile: `run` carries `#[cfg_attr(mobile, tauri::mobile_entry_point)]`, the
crate builds `staticlib`/`cdylib`, and the desktop-only plugin (window state) is cfg-gated. `docker/run.sh
cargo-check-targets` keeps type-checking `aarch64-linux-android` and `aarch64-apple-ios` without SDKs (clang-14
and llvm-ar-14 stand in for the NDK, an empty `SDKROOT` for the iOS SDK cc-rs would ask `xcrun` for).

### Android

`docker/run.sh android-build` builds a debug APK and `docker/run.sh android-emulator` runs it on a headless
emulator on a KVM host, waiting for the same app-ready line as every desktop smoke (Smoke test, above). Verified
on 2026-10-16 on this host:

```text
booted after 26 s · android: 16 · system webview: 133.0.6943.137
app-ready after 5 s (…/logcat.log): app-ready build=dev api=ready markdown=ready csp_violations=0
smoke: PASS
```

(`build=dev`: built from a linked git worktree, whose git directory is outside the container's mount; from the main
checkout the line carries the commit.)

- **Licences.** The Android SDK, NDK, emulator and system image are Google's, under the Android Software
  Development Kit License Agreement. `docker/run.sh` refuses every `android-*` command, and the image refuses to
  build, unless the caller accepts it with `ACCEPT_ANDROID_SDK_LICENSE=1` (as `ACCEPT_MSVC_LICENSE=1` does for
  Microsoft's CRT/SDK); `sdkmanager --licenses` then records the acceptance inside the image. Never publish the
  image: it carries the SDK. The JDK is Debian's OpenJDK 21 (GPL-2.0 with the Classpath Exception): a build tool
  that runs Gradle and never ships. What ships in the APK is the app, the Rust crate graph (`pnpm check:crates`,
  cargo-deny) and the AndroidX/Kotlin libraries the generated project declares (Apache-2.0).
- **The image** (`docker/android-debian13/Dockerfile`, 12 GB on disk): debian:13 by digest; Rust, Node and pnpm from
  `docker/lib/toolchain.sh` plus the `x86_64-linux-android` and `aarch64-linux-android` std; command-line tools 19.0
  by URL + sha256 (not 20.0 or later: from there `sdkmanager`/`avdmanager` wrap the new `android` CLI, which
  collects usage data unless every call opts out); then exact SDK packages — platform-tools 37.0.1, platforms
  `android-37.0` (the compileSdk `tauri android init` writes) and `android-36` (Tauri's own Android library), build
  tools 36.0.0, NDK r29, emulator 37.2.12, the AOSP `android-36` x86_64 system image — each checked against its
  pinned revision after install (`docker/android-debian13/install-sdk.sh`; sdkmanager checks Google's sha1 from
  the TLS manifest). Every pin was at least 7 days old when taken. The SDK is read-only at run time: a package
  Gradle would fetch on its own fails the build ("The SDK directory is not writable") until it is pinned here.
- **The project is generated, never committed.** `src-tauri/gen/android` is in `.gitignore`. Every `android-build`
  deletes it and runs `tauri android init` again, so the application id, app name and version always come from
  `tauri.conf.json`, which `pnpm brand:sync` derives from `brand/brand.config.ts` (the build checks the APK's
  package equals the brand identifier); launcher icons come from `src-tauri/icons/icon.png` through `tauri icon`.
  Nothing in `src-tauri/gen/` is ever edited (AGENTS.md rule 9), with one exception the script makes on the
  generated output: the Gradle wrapper gets `distributionSha256Sum` (Gradle 9.6.1, gradle.org's checksum), and
  the build fails when a tauri-cli bump moves the wrapper to another Gradle until the pin moves with it. A team
  that customises the Android project (permissions, deep links, signing) commits `src-tauri/gen/android` from then
  on and drops the regeneration step: that is Tauri's default workflow.
- **Cargo.lock** must not change during the build (checked by hash: the lockfile stays the one `docker/run.sh lock`
  produced under the publish-age policy).
- **The emulator** runs in the same image with `/dev/kvm` passed in (and its group, for 0660 nodes), on a labelled
  IPv6-enabled network `app-builders-android` (the modem simulator connects to `[::1]`, which getaddrinfo refuses
  while no interface but loopback has an IPv6 address: on the default bridge the emulator exits before booting;
  `docker/run.sh prune` removes the network). It renders with `-gpu lavapipe`: SwiftShader's JIT makes heap
  pages executable, which SELinux denies to containers (`execheap` for `spc_t` on this EL9 host, seen in the audit
  log: the emulator segfaults in `libGLESv2.so` during boot), while lavapipe's LLVM JIT maps its own pages. The AVD
  (`app-smoke`, Pixel 6 profile) lives in `~/.cache/app-builders/android/home/.android/avd` and is recreated on
  every run; launch goes through `monkey` on the launcher intent, the line is read from `logcat` (tauri-plugin-log's
  Stdout target is the Android logger there), and the app must still be running afterwards.
- **Not done yet** (docs/backlog.md): a release build (`--release`, an upload keystore kept out of the repo, an AAB
  for Play), a phone (arm64) run, WebdriverIO on Android, a CI job, and Gradle dependency verification (the Maven
  artifacts Gradle resolves — AGP, Kotlin, AndroidX, Tauri's Android library — are fetched by version, not hash).

### iOS

Documented, not built: a real iOS build needs macOS with full Xcode (`pnpm tauri ios init`, then `pnpm tauri ios
build`), which the macOS VM does not have (Command Line Tools only; `swift-rs` asks `xcrun --sdk iphoneos`). The
dependency graph type-checks for `aarch64-apple-ios` (`cargo-check-targets`) with libc 0.2.191 (2026-10-16), which
carries rust-lang/libc#5612 ("public mach API on all Apple targets again"); so does the app crate again since
2026-10-27 (from 2026-10-17 `deep_links.rs` called the desktop-only `unminimize` on every target; it is
`#[cfg(desktop)]` now, with `lib.rs`'s `Manager` import). From 2026-10-16 to 2026-10-26 `src-tauri/Cargo.toml`
capped libc below 0.2.190: that release (2026-10-02) made the mach API macOS-only (rust-lang/libc@e6bfb187), and
`num_threads` calls `libc::mach_task_self` on iOS (E0425; jhpratt/num_threads#24), pulled in by tauri-plugin-log's
`time/local-offset`. If an iOS check breaks on a libc bump again, the same iOS-scoped cap (`libc = ">=0.2.98,
<0.2.x"` under `[target.'cfg(target_os = "ios")'.dependencies]`) holds the whole lockfile back, since
Cargo.lock is target-independent. On a Mac with Xcode the same rules apply as for Android: generate
`src-tauri/gen/apple` from `tauri.conf.json`, never hand-edit it, and verify with the app-ready line (the iOS
simulator's log: `xcrun simctl spawn booted log stream`).

## Desktop updates

The Windows and Linux apps update themselves (capability `lifecycle.autoUpdate`, on in the desktop production build
only: `config/build-capabilities.ts`; the whole procedure, the key and the feed:
[ship-desktop-updates](recipes/ship-desktop-updates.md)).

- **Crate:** `tauri-plugin-updater` 2.14.1 (MIT OR Apache-2.0, published 2026-10-28), desktop targets only, behind
  four commands of the app's own (`src-tauri/src/updates.rs`, the app manifest in `src-tauri/build.rs`, granted by
  `src-tauri/capabilities/updates.json` on desktop only). It brings rustls with ring (no OpenSSL), minisign-verify
  and, for update archives, zip 9 (Windows) and tar (macOS and Linux). No npm package: the webview calls the four commands with
  `@tauri-apps/api`'s `invoke`.
- **The key:** `plugins.updater.pubkey` in `src-tauri/tauri.conf.json` is the release key's public half (the
  private key stays on the release machine); with an empty one the plugin is not registered and the commands answer
  `not-configured`. Inside a Flatpak it stays off (Flathub updates it).
- **Linux packages update in place:** `bundle.createUpdaterArtifacts` signs the `.deb` and the `.rpm` too, and
  tauri-cli 2.12 writes the package type into each binary (`--no-binary-patching` would skip it: never pass it), so
  an installed `.deb` asks the feed for `linux-x86_64-deb` and installs it with `dpkg -i`, an `.rpm` for
  `linux-x86_64-rpm` with `rpm -U`, through `pkexec`. No AppImage is needed.
- **Signed builds:** with `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in the environment,
  `docker/run.sh build-deb`, `build-rpm` and `build-windows` leave each installer with its `.sig` in
  `artifacts/`; `CC_RELEASE=1` refuses to build without them (`docker/lib/updater-signing.sh`). Without the key a
  build passes `createUpdaterArtifacts: false` and is unsigned, as before. `node scripts/release-desktop.ts` then
  lays out the feed's folder (`out/updates/desktop/<channel>/`).
- **ACL:** `src-tauri/tests/acl.snapshot` now has a desktop and a mobile family; `only_desktop_may_call_the_updater_commands`
  (`src-tauri/tests/acl.rs`) states the rule.
- **Not yet run end to end:** an installed lower version updating itself from a real feed (needs a signed release
  and a host); the unit tests cover the feed rules, the command protocol and the UI flow.

## Toolchain and supply chain

- **Pins.** Rust `1.99.0` with `rustfmt` + `clippy` (`rust-toolchain.toml`). Builder and CI containers get
  Rust (rustup-init 1.29.1 by sha256), Node 24.21.0 (tarball sha256) and pnpm 10.34.6 (npm integrity) from
  `docker/lib/toolchain.sh`, which also pins cargo-xwin 0.23.1 (release binary by sha256) for the Windows
  cross-builder. The builder image takes its default Rust toolchain from there too (build arg; no
  literal in the Dockerfile), and CI host jobs — the macOS and Windows bundles included — install exactly
  its `NODE_VERSION` (`docs/ci.md`), not `.nvmrc`'s floating major. The Rust channel is the one
  value written twice (`rust-toolchain.toml` for rustup on hosts and runners); `rust-check` fails while the
  two differ. Base images are pinned by digest (the builders' ubuntu:22.04, almalinux:10 and debian:13; the smoke
  images ubuntu:24.04, debian:12, debian:13, rockylinux:10, fedora:43, fedora:44 and almalinux:9; the GNOME 51
  Flatpak image, Playwright, BuildKit) and bumped only to digests at least 7 days old.
- **Cargo.lock.** Cargo has no release-age setting on 1.99. The lockfile is generated by
  `docker/run.sh lock` with a pinned beta that already has Rust 1.100's
  `[registry] global-min-publish-age = "7 days"` and `[resolver] incompatible-publish-age = "deny"`
  (`.cargo/lock-policy.toml`; verified on 1.100.0-beta.4: "Locking … as of 7 days ago"). Every build and
  test uses `--locked`; `pnpm check:crates` re-verifies every locked crate's publish date in CI. Exact `=`
  pins only for tauri, tauri-build and the tauri plugins (lockstep with the `@tauri-apps/*` npm packages);
  leaf crates use caret ranges.
- **Rust 1.100 switch.** Rust 1.100 (~2026-11-12) stabilizes `global-min-publish-age`. Once it is at least
  7 days old: pin it in `rust-toolchain.toml` and `docker/lib/toolchain.sh`, move both tables from
  `.cargo/lock-policy.toml` into `.cargo/config.toml` (so every `cargo update` obeys them), and drop the beta
  from `docker/run.sh lock`. Keep `check-crate-age` as the CI verifier.
- **Coordinated bumps.**
  - _WebdriverIO 1.5.0 set_: done 2026-10-16 (npm `@wdio/tauri-service` / `@wdio/tauri-plugin` 1.5.0 with the
    runner packages at that set's exact deps — webdriverio, cli, local-runner, mocha-framework 9.31.9; types and
    spec-reporter 9.31.2; globals 9.31.3 — and both crates `=1.5.0`, one commit).
  - _Tauri 2.12.3 set_: done 2026-10-26, one commit: tauri/api 2.12.3, cli 2.12.2, tauri-build 2.7.2, opener 2.7.1
    (the crate only: the webview has no opener package), log 2.10.1 (npm and crate; `@wdio/tauri-plugin` 1.5.0 keeps
    its own exact `@tauri-apps/plugin-log` 2.10.0, dev only), updater 2.14.0, the `@tauri-apps/api` pnpm override,
    the libc cap lifted (libc 0.2.191) and `Cargo.lock` regenerated with `docker/run.sh lock` (rustls 0.23.46:
    RUSTSEC-2026-0346 to 0349; no direct floor needed). window-state stays 2.5.0. Newer patches were left for the
    next set: tauri 2.12.5 and tauri-build 2.7.4 (2026-10-21, under 7 days old then), opener 2.7.2.
    **Re-run 2026-10-26** (this host): `build-deb` (smoke profile), `smoke-deb all` (4/4, app-ready), `rust-check`
    green; `e2e-linux` 5 of 6 spec files green, `routes.e2e.ts` fails 3 tests on main too (it takes every
    `nav a[href]` for a nav route, and the privacy footer's `LegalLinks` `<nav>` (2026-10-17) adds `/legal/terms` and
    `/legal/privacy`; docs/backlog.md); `cargo-check-targets` fails every target exactly as on main (see Windows).
    **2026-10-27**: `routes.e2e.ts` reads the primary navigation only (`nav[data-primary-nav]`) and the mobile app
    crate is `cfg(desktop)`-clean: `e2e-linux` 6 of 6 spec files green; `cargo-check-targets` Android and iOS clean,
    Windows and macOS still in `ring`.
    Not re-run: `build-rpm`, `smoke-rpm all`, `e2e-el10`, `flatpak-build --e2e`, `flatpak-el9`.
  - _Tauri 2.12.5 set_: done 2026-10-28, one commit: tauri 2.12.5, tauri-build 2.7.4, opener 2.7.2, tauri-utils
    2.10.2 (the ACL test's pin; tauri 2.12.5 asks for `~2.10.2`), npm `@tauri-apps/api` 2.12.4 (the latest; the
    override too) and `@tauri-apps/cli` 2.12.4 (same Android template, Gradle 9.6.1). `docker/run.sh lock`
    (check:crates 555/555) brings rustls-webpki 0.103.16 (RUSTSEC-2026-0382), tauri-runtime 2.12.2, tauri-runtime-wry
    2.12.3 and tokio 1.54.1; wry 0.57.1 and tao 0.37.2 were under 7 days old and stay at 0.57.0 / 0.37.1. cargo-deny:
    bans, licences and sources ok; advisories only zip 4.6.1 (docs/backlog.md).
    **Run 2026-10-28** (this host), all green: `rust-check`; `build-deb` (smoke profile) and `smoke-deb all` (4/4,
    app-ready); `e2e-linux` 6 of 6 spec files; `build-rpm` (EPEL WebKitGTK 2.50.4) and `smoke-rpm all` (4/4, almalinux9
    refuses it); `e2e-el10` 6 of 6; `flatpak-build --e2e` (finish-args OK); `flatpak-el9` (app-ready in the sandbox,
    streaming chat suite 1 of 1). Not run: `cargo-check-targets` (Windows/macOS still in `ring`, docs/backlog.md).
- **Scanning.** `scripts/ci-supply-chain.sh` (pnpm audit, OSV-Scanner over both lockfiles, cargo-deny) runs in
  `docker/run.sh check`, on lockfile changes and weekly (the supply-chain job in `docs/ci.md`).
- **Licences.** `pnpm check:licenses` judges every npm package and crate against `config/licenses.ts`; cargo-deny's
  `[licenses]` (`scripts/deny.toml`, same allowlist and crate exceptions) checks the crates a second time. After a
  `Cargo.lock` change run `pnpm licenses:gen` (needs cargo) and commit `licenses/`. Every bundle carries
  `THIRD-PARTY-NOTICES.txt` as a Tauri resource (`bundle.resources`, owned by brand-sync) and the Flatpak installs
  it to `/app/share/licenses/<app-id>/`: [licensing](licensing.md).

## Security model of the shell

- **No custom commands.** Any future `#[tauri::command]` must be `async fn` (blocking work in
  `spawn_blocking`, streams through `ipc::Channel`); `rust-check` greps for it.
- **Capability** `src-tauri/capabilities/main.json`: an explicit list instead of `core:default` — window
  show/focus/theme/set-theme, app theme, webview zoom and `log:allow-log`. Deliberately **no opener
  permission**: the webview has no IPC route to the OS opener. External URLs leave only through the
  navigation guard below (a link or `window.open` → `on_navigation` / `on_new_window` →
  `is_external_allowed`, opened from Rust, which needs no capability). The opener's own scope is a glob
  match, so an `opener:allow-open-url` grant with `mailto:*` / `https://*` would pass `cc`/`bcc`/`attach`
  and `user:pw@` URLs that the guard strips or refuses. `src-tauri/tests/acl.rs` resolves the capability
  with Tauri's own resolver, asserts no `plugin:opener` command is granted, and diffs it against the
  approved `tests/acl.snapshot` (approve changes with `UPDATE_ACL_SNAPSHOT=1 docker/run.sh rust-check`);
  the native launch spec checks at runtime that the ACL refuses `plugin:opener|open_url`.
- **Content-Security-Policy** (`config/csp.ts`, written into `tauri.conf.json` by `pnpm brand:sync`). Tauri
  sends it, with the bundle's script and style hashes, on HTML assets only. A dedicated worker loaded from a
  URL runs under the policy of its **own** script response (CSP3), not the page's, so without more the two
  workers — `api.worker`, where `HttpBackend`'s `fetch` runs, and `markdown.worker` — would run unrestricted
  and `connect-src` would never govern API traffic in the app. `src-tauri/src/asset_csp.rs` closes that:
  the window's `on_web_resource_request` hook gives every app response that has no policy the configured
  one (the HTML keeps Tauri's). Rust unit tests check the hook against `tauri.conf.json`; the native `csp`
  spec checks the headers the webview receives and that a served worker cannot reach an origin outside
  `connect-src`. The web build is unaffected: its headers (`_headers`, nginx, `vite preview`) cover every
  path.
- **Navigation** (`src-tauri/src/navigation.rs`): the webview loads only the app's origin — exactly the one
  Tauri serves on this platform: `tauri://localhost` on macOS/Linux/iOS, `http://tauri.localhost` on
  Windows/Android (`https://` with `useHttpsScheme`) — plus the dev server under `tauri dev`. `window.open`
  never creates a webview, and an app URL opened that way (`target=_blank` on an in-app link) is dropped
  rather than shown in the system browser. Anything leaving the app must pass `is_external_allowed`: http,
  https or mailto (the lists in `config/app.config.ts`, kept in sync by a unit test), no credentials in
  http(s) URLs, mailto rebuilt from address + subject + body. `file:`, `smb:`, `javascript:`, `data:`,
  `search-ms:` and every other scheme never reach the OS opener. Refusals are logged content-free as
  `navigation.refused via=<navigation|new_window> reason=<not_allowed|app_url> scheme=<scheme>`.
- **Window.** Created hidden and revealed by the frontend after the first commit; a 3 s failsafe shows it
  anyway. Its native background is the brand surface of the OS theme (`src-tauri/brand.gen.json`).
- **Logging policy.** Logs never contain message content, drafts, settings values or URLs with
  conversation ids; refused URLs are logged by scheme only. Files rotate at 1 MiB, three kept.

## Linux runtime notes

- **Blank or flickering window** (some NVIDIA / Wayland setups, VMs, containers): start the app with
  `WEBKIT_DISABLE_DMABUF_RENDERER=1` (and, if needed, `WEBKIT_DISABLE_COMPOSITING_MODE=1`).
- **Theme on Linux (tao issue).** `setTheme(null)` ("follow the system") sets GTK's
  `gtk-application-prefer-dark-theme` to false and emits a synthetic `ThemeChanged(Light)`, even on a dark
  desktop; portal changes override an explicit app choice at the GTK level. The app therefore never calls
  `setTheme(null)` at startup, ignores `onThemeChanged` payloads, and re-reads the theme instead; the GTK
  header bar may lag a theme switch. Without an XDG desktop portal (minimal WMs, containers) the OS theme
  reads as light.
- **Log files** (`<identifier>/logs/<productName>.log`): `~/.local/share/` on Linux, `~/Library/Logs/` on
  macOS, `%LOCALAPPDATA%\` on Windows.

## Camera, microphone and screen

Voice messages, voice mode and calls (config/capabilities.ts › `messaging.voiceNotes`, `media`) capture through
the webview's own `getUserMedia` and `getDisplayMedia`, and calls use its `RTCPeerConnection`. The app asks only
from the user's press. What each desktop webview does, read from wry 0.57 and tauri-runtime-wry 2.12 (the template
sets no permission handler):

| Webview            | Microphone and camera                                                                                      | Screen (`getDisplayMedia`)                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| WKWebView (macOS)  | wry grants WebKit's capture request; macOS asks (TCC) with the bundle's reason strings                     | WebKit shows its own picker; macOS asks for Screen Recording |
| WebView2 (Windows) | WebView2 shows its own permission prompt (unhandled `PermissionRequested`), then Windows' privacy settings | WebView2 shows the system picker                             |
| WebKitGTK (Linux)  | **not available**: WebKitGTK ships with MediaStream off, and an unhandled permission request is denied     | not available                                                |

- **macOS:** `pnpm brand:sync` writes `NSMicrophoneUsageDescription` (`native.microphoneUsage`, or
  `native.microphoneUsageTalk` when voice mode or calls use the microphone too) and `NSCameraUsageDescription`
  (`native.cameraUsage`, while calls are on) into `src-tauri/Info.plist`, and the
  `com.apple.security.device.audio-input` / `com.apple.security.device.camera` entitlements into
  `src-tauri/Entitlements.plist`, from the same switches as the web's Permissions-Policy (`config/csp.ts`). Without
  them macOS ends the app when it asks. Screen Recording has no reason string: macOS asks on first use and the user
  may have to allow the app in System Settings and restart it. The microphone prompt is verified (macOS, above); the
  camera and the screen are not.
- **Windows:** nothing to configure. Not verified on the workstation yet (it runs user-space only).
- **Linux:** WebKitGTK's `enable-media-stream` (and `enable-webrtc` for calls) settings default to off and wry does
  not turn them on, so `getUserMedia` is missing (the platform adapter then offers no voice messages, voice mode or
  calls) or refused (each says so). Not verified on a Linux desktop yet. Turning them on takes the `webkit2gtk` crate in
  `src-tauri` (the same version wry uses) to set both settings through `with_webview`, and an
  `on_permission_request` handler that shows an app-owned prompt before allowing a `UserMediaPermissionRequest`
  (WebKitGTK has no system prompt of its own). docs/backlog.md tracks it.

## Sticky identity

`identifier`, `bundle.windows.wix.upgradeCode` and `useHttpsScheme` must never change after a release: the
identifier names the WebView data, log and window-state directories (changing it orphans user data), the
upgrade code ties MSI upgrades together, and the scheme decides the storage origin. `productName` names
bundles, desktop entries and install paths. See [rebranding](rebranding.md).

## CI jobs

CI runs on the project's own machines through the build dispatcher, never on GitHub. The job list, with every
command and pinned image, is [docs/ci.md](ci.md): the jobs on every change (static checks, bundle boundaries,
backend conformance, vitals, `docker/run.sh rust-check`, Vitest browser, Playwright and Vitest Firefox/WebKit in
the Playwright image, the rebrand suite, gitleaks), the native bundles with their smoke and E2E runs, the tag
jobs (release mode, SBOM, `SHA256SUMS`, `latest.json`) and the weekly supply-chain scan. Images are pinned by
digest and every install is frozen.

## Not yet verified on real machines

What has run, and where, is in the artifact matrix and the sections above (all Linux artifacts: 2026-10-16, this
host, through `docker/run.sh`; the Windows NSIS installer and E2E build: 2026-10-16, cross-built here and run on a
Windows 11 workstation; macOS: 2026-10-16, the macOS VM). Written and linted, but not run:

- **macOS, what the VM cannot do** — the arm64 slice (needs Apple silicon), Metal rendering, and
  the `window.open` guard under WebdriverIO (the E2E WebDriver plugin replaces the `WKUIDelegate`; checked by hand
  in the release app). The macOS CI jobs have not run.
- **Windows** (the NSIS installer and the E2E build ran on 2026-10-16, see Windows) — the MSI (WiX builds on
  Windows only: the CI job or a Windows host with Build Tools), a build made on Windows itself (the windows
  native job, the installer smoke step through `smoke-launch.sh` in Git Bash included), and copy-code read-back
  and keyboard activation on WebView2 (the embedded WebDriver has no trusted input there).
- **Android** (the debug APK ran on a headless emulator on 2026-10-16, see Mobile › Android) — a release build
  (signing keystore, AAB), a phone (arm64: built with `--target aarch64`, never run), WebdriverIO on Android, and a
  CI job.
- **iOS** — type-checks from Linux (with the libc cap, above, "Mobile › iOS"); on the macOS VM `num_threads` and `time`
  check clean for `aarch64-apple-ios`, but the whole crate stops in `swift-rs`'s build script, which needs the
  iPhoneOS SDK: full Xcode, which the VM does not have (Command Line Tools only).
- **The CI jobs** (`docs/ci.md`) have not run through the dispatcher yet. The Linux jobs call the same
  `docker/run.sh` commands that ran locally.

## Install

The commands below are generated from `brand/brand.config.ts` by `pnpm brand:sync` (`pnpm brand:check` fails
when they drift), so they always name the current brand's artifacts.

<!-- brand:install:start -->
<!-- Generated by `pnpm brand:sync` from brand/brand.config.ts: edit the brand file, not this block. -->

Artifact names follow tauri-bundler (see `brand/derive.ts`); `*` stands for version and architecture.

**Ubuntu 22.04+ / Debian 12+ (`.deb`)**

```sh
sudo apt install ./'Cuck Code_'*_*.deb
```

**AlmaLinux / RHEL / Rocky 10, Fedora 43+ (`.rpm`)** — WebKitGTK comes from EPEL on EL10:

```sh
sudo dnf install -y epel-release && sudo crb enable # EL10 only
sudo dnf install ./'Cuck Code-'*.rpm
```

**AlmaLinux / RHEL 9 and any other distribution (Flatpak)**

```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user ./cuck-code.flatpak
flatpak run app.cuckcode.desktop
```

**Windows 10/11** — per-user NSIS installer (MSI for managed deployments):

```powershell
Get-ChildItem 'Cuck Code_*-setup.exe' | ForEach-Object { Start-Process -Wait -FilePath $_.FullName }
Get-ChildItem 'Cuck Code_*.msi' | ForEach-Object { Start-Process -Wait msiexec -ArgumentList '/i', $_.FullName }
```

**macOS 15+ (`.dmg`, ad-hoc signed)** — clear the quarantine flag because the build is not notarized:

```sh
hdiutil attach 'Cuck Code_'*.dmg
cp -R '/Volumes/Cuck Code/Cuck Code.app' /Applications/
hdiutil detach '/Volumes/Cuck Code'
xattr -dr com.apple.quarantine '/Applications/Cuck Code.app'
```

<!-- brand:install:end -->

Known issue (owned by `brand/derive.ts`): tauri-bundler 2.12 names the Linux package _files_ after
`productName` (`<productName>_<version>_<arch>.deb`), while the package _name_ inside is the slug. The globs
in the generated block above use the slug, so they do not match the `.deb` file as built; install the file
you downloaded by its actual name until the generator is fixed.
