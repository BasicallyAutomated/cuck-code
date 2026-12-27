#!/usr/bin/env bash
# In-container half of docker/run.sh. Runs inside a builder image (app-builders/linux-ubuntu2204,
# app-builders/linux-almalinux10 for build-rpm and e2e-el10, app-builders/xwin-debian13 for the Windows
# cross-builds) as the calling user, with the repo mounted at its
# host path (the working directory) and BRAND_* names in the environment. In the EL10 builder CARGO_TARGET_DIR
# points at its own target dir. Not meant to be called directly: docker/run.sh sets up the user, caches, TMPDIR
# and labels.
set -euo pipefail

readonly MANIFEST='src-tauri/Cargo.toml'
# Pinned Rust beta that already has Rust 1.100's `global-min-publish-age` (see .cargo/lock-policy.toml).
readonly LOCK_TOOLCHAIN='beta-2026-10-05'
readonly ARTIFACTS_DIR='artifacts/linux'
readonly RPM_ARTIFACTS_DIR='artifacts/rpm'
# The engine floor (docs/native-builds.md): EL10 builds refuse an older EPEL webkit2gtk4.1.
readonly WEBKITGTK_FLOOR='2.50'
# Cargo's target dir in this builder (the EL10 builder has its own, see docker/run.sh).
readonly TARGET_DIR="${CARGO_TARGET_DIR:-src-tauri/target}"

: "${BRAND_BINARY:?docker/run.sh exports the brand-env names}" "${BRAND_PKG_NAME:?}"
# Local mode's engine in the release bundles (engine_config_args).
# shellcheck source=docker/lib/engine.sh
source docker/lib/engine.sh
# The updater's signatures (updater_signing_args, updater_collect).
# shellcheck source=docker/lib/updater-signing.sh
source docker/lib/updater-signing.sh

section() { printf '\n== %s\n' "$*" >&2; }
fail() {
  printf 'builder: %s\n' "$*" >&2
  exit 1
}

# WebKitGTK in a container: no GPU, no DMA-BUF, no compositor, no accessibility bus. Same set as the
# smoke container and CI.
headless_env() {
  export WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1
}

# The Rust channel is written in two places that must agree: rust-toolchain.toml (rustup on developer
# machines and CI runners) and docker/lib/toolchain.sh (what the image installs; the image's
# RUSTUP_TOOLCHAIN is derived from it at build time, and checked here as well).
check_toolchain_pins() {
  local toml_channel toml_components pinned pinned_components
  toml_channel=$(sed -n 's/^channel = "\(.*\)"$/\1/p' rust-toolchain.toml)
  toml_components=$(sed -n 's/^components = \[\(.*\)\]$/\1/p' rust-toolchain.toml | tr -d ' "' | tr ',' '\n' | sort | paste -sd, -)
  pinned=$(bash docker/lib/toolchain.sh --print | sed -n 's/^RUST_TOOLCHAIN=//p')
  pinned_components=$(bash docker/lib/toolchain.sh --print | sed -n 's/^RUST_COMPONENTS=//p' | tr ',' '\n' | sort | paste -sd, -)
  [[ "$toml_channel" == "$pinned" && "${RUSTUP_TOOLCHAIN:-}" == "$pinned" ]] ||
    fail "toolchain pins disagree: rust-toolchain.toml=$toml_channel toolchain.sh=$pinned image=${RUSTUP_TOOLCHAIN:-unset}"
  [[ "$toml_components" == "$pinned_components" ]] ||
    fail "components disagree: rust-toolchain.toml=$toml_components toolchain.sh=$pinned_components"
  echo "toolchain pins agree: $pinned ($pinned_components)" >&2
}

# Future-command rule: a #[tauri::command] must be `async fn` (sync commands run on the main thread and
# freeze the UI); blocking work goes to spawn_blocking, streams through ipc::Channel (src-tauri/src/lib.rs).
check_command_rule() {
  local offenders
  offenders=$(find src-tauri/src -name '*.rs' -exec awk '
    /^[[:space:]]*#\[tauri::command/ { want = 1; next }
    want && /fn[[:space:]]/ { if ($0 !~ /async[[:space:]]+fn[[:space:]]/) print FILENAME ":" FNR ": " $0; want = 0 }
  ' {} +)
  [[ -z "$offenders" ]] || fail "#[tauri::command] must be async fn:"$'\n'"$offenders"
  echo 'command rule: every #[tauri::command] is async (or there are none)' >&2
}

rust_check() {
  section 'pins and rules'
  check_toolchain_pins
  check_command_rule
  section 'cargo fmt --check'
  cargo fmt --manifest-path "$MANIFEST" --all -- --check
  section 'cargo clippy (release feature set)'
  cargo clippy --manifest-path "$MANIFEST" --locked --all-targets -- -D warnings
  section 'cargo clippy (--features e2e)'
  cargo clippy --manifest-path "$MANIFEST" --locked --all-targets --features e2e -- -D warnings
  section 'cargo test'
  cargo test --manifest-path "$MANIFEST" --locked
  conformance_rust
}

# The tool-host conformance suite (packages/tool-host/conformance) against the Rust host (src-tauri/tool-host):
# its `tool-host` binary over stdio, every case. Part of rust-check; on its own: `docker/run.sh conformance-rust`.
conformance_rust() {
  section 'tool-host conformance suite against the Rust host'
  cargo build --manifest-path "$MANIFEST" --locked -p app-tool-host --bin tool-host
  TOOL_HOST_RUST_BIN="$(realpath -m "$TARGET_DIR")/debug/tool-host" REQUIRE_RUST_HOST=1 \
    pnpm exec vitest run --project node packages/tool-host/conformance/rust.test.ts packages/tool-host/conformance/worker-rust.test.ts
}

# Lints the Windows-, macOS- and mobile-only Rust from Linux. std for each target is in the image; their SDKs
# are not, and need not be: nothing is linked. Two stand-ins get the build scripts through: llvm-rc compiles
# tauri-build's Windows version resource (clang preprocesses it), and clang compiles the small C/Objective-C
# helper crates. Passes per target:
#   release  --release (Windows release-only code such as windows_webview.rs compiles only there)
#   e2e      --features e2e, debug profile (the E2E flavour; the WebDriver plugins' platform code). Desktop
#            only: the E2E flavour does not exist on mobile.
# Android and iOS are the plan's mobile spike: whether the shell crate type-checks for them at all, before
# `tauri android|ios init`. Informational by design (exit 0, summary at the end): the native CI jobs (docs/ci.md) on real
# runners are the gate for the desktop targets; nothing builds the mobile ones yet.
cargo_check_targets() {
  local target pass status log summary=() targets
  export RC_x86_64_pc_windows_msvc=llvm-rc-14 CC_x86_64_pc_windows_msvc=clang-14 CC_aarch64_apple_darwin=clang-14 \
    CC_aarch64_linux_android=clang-14 AR_aarch64_linux_android=llvm-ar-14 CC_aarch64_apple_ios=clang-14
  targets=$(bash docker/lib/toolchain.sh --print | sed -n 's/^RUST_CHECK_TARGETS=//p')
  for target in $targets; do
    local -a passes=(release e2e)
    if [[ $target == *-android || $target == *-ios ]]; then passes=(release); fi
    for pass in "${passes[@]}"; do
      local -a args=(--manifest-path "$MANIFEST" --locked --all-targets --target "$target")
      if [[ $pass == release ]]; then args+=(--release); else args+=(--features e2e); fi
      section "cargo clippy ${args[*]:2} -- -D warnings (no SDK)"
      log="src-tauri/target/.tmp/check-$target-$pass.log"
      status=0
      # cc-rs asks xcrun for the iOS SDK; an empty SDKROOT stands in (the helper crates need no SDK header).
      local sdkroot=${SDKROOT:-}
      if [[ $target == *-apple-ios ]]; then sdkroot=$(mktemp -d); fi
      SDKROOT=$sdkroot cargo clippy "${args[@]}" -- -D warnings >"$log" 2>&1 || status=$?
      tail -n 25 "$log" >&2
      if ((status == 0)); then
        summary+=("$target $pass: OK")
      else
        summary+=("$target $pass: FAILED (exit $status, log $log)")
      fi
    done
  done
  section 'cross-target summary (informational)'
  printf '  %s\n' "${summary[@]}" >&2
}

# `--profile release|smoke` (the only argument of build-deb / build-rpm) → the profile on stdout.
parse_profile() {
  local command=$1 profile=''
  shift
  while (($# > 0)); do
    case $1 in
      --profile)
        (($# >= 2)) || fail "$command: --profile needs release or smoke"
        profile=$2
        shift 2
        ;;
      *) fail "$command: unknown argument '$1' (usage: $command [--profile release|smoke])" ;;
    esac
  done
  if [[ -z $profile ]]; then
    if [[ -n ${CI:-} || ${CC_RELEASE:-} == 1 ]]; then profile=release; else profile=smoke; fi
  fi
  [[ ${CC_RELEASE:-} != 1 || $profile == release ]] || fail "$command: a release build (CC_RELEASE=1) is --profile release"
  case $profile in
    release | smoke) printf '%s' "$profile" ;;
    *) fail "$command: unknown profile '$profile' (release or smoke)" ;;
  esac
}

# Builds one bundle kind with `pnpm tauri build --bundles <kind>` and the profile's cargo args, then runs the
# release gate on the binary; prints the bundle file (everything else goes to stderr). tauri-cli adds no
# --release when the cargo args name a profile, and bundles from <target dir>/<profile>/.
build_bundle() {
  local kind=$1 profile=$2
  local -a cargo_args=(--locked)
  if [[ $profile == smoke ]]; then cargo_args+=(--profile smoke); fi
  local out_dir="$TARGET_DIR/$profile"
  local bundle_dir="$out_dir/bundle/$kind"
  local -a signing_args=() engine_args=()
  local signing_out engine_out
  # First: a release build without the updater key stops here, before any work.
  signing_out=$(updater_signing_args) || fail 'updater signing: not building (see above)'
  if [[ -n $signing_out ]]; then mapfile -t signing_args <<<"$signing_out"; fi
  engine_out=$(engine_config_args "$(rustc -vV | sed -n 's/^host: //p')") || fail 'engine staging failed'
  if [[ -n $engine_out ]]; then mapfile -t engine_args <<<"$engine_out"; fi
  section "pnpm tauri build --bundles $kind (cargo profile $profile, --locked${engine_args[*]:+, with the engine}${signing_args[*]:+, unsigned})"
  rm -rf "$bundle_dir"
  pnpm tauri build --ci --bundles "$kind" "${engine_args[@]}" "${signing_args[@]}" -- "${cargo_args[@]}" >&2
  # The bundle dir was emptied first, so exactly one package is ours. Matched by extension, not by a derived
  # file name: tauri-bundler names the file after productName, the package after the slug.
  local -a found
  mapfile -t found < <(find "$bundle_dir" -maxdepth 1 -name "*.$kind" -print | sort)
  ((${#found[@]} == 1)) || fail "expected one .$kind in $bundle_dir, found ${#found[@]}"
  section 'release gate: no WebDriver/E2E code'
  bash docker/lib/assert-no-webdriver.sh "$out_dir/$BRAND_BINARY" >&2
  printf '%s' "${found[0]}"
}

# Cargo profile of build-deb / build-rpm (src-tauri/Cargo.toml): `release` is what ships — fat LTO with one
# codegen unit, the slowest link there is, redone in full on every change; `smoke` inherits it without LTO, with
# parallel codegen and incremental reuse, for the local build → smoke loop. Default: `release` when CI is set
# (the native CI jobs also pass it explicitly: the packages it uploads are shipped, and Flatpak repackages the .deb)
# or CC_RELEASE=1 (which refuses `smoke`), `smoke` otherwise. The package and its updater signature (with the key:
# docker/lib/updater-signing.sh) land in the artifacts dir.
build_deb() {
  local profile deb package
  profile=$(parse_profile build-deb "$@")
  deb=$(build_bundle deb "$profile")
  package=$(dpkg-deb --field "$deb" Package)
  [[ "$package" == "$BRAND_PKG_NAME" ]] || fail "Package: $package, expected $BRAND_PKG_NAME"
  updater_collect "$deb" "$ARTIFACTS_DIR" || fail 'collecting the .deb failed'
  local note="$profile profile"
  if [[ $profile != release ]]; then note+=', local smoke only, never ship it'; fi
  section "artifact ($note): $ARTIFACTS_DIR/$(basename "$deb")"
  dpkg-deb --field "$deb" Package Version Architecture Depends Installed-Size >&2
  ls -l "$ARTIFACTS_DIR/$(basename "$deb")" >&2
}

# The EL10 .rpm (linux-almalinux10 builder). EPEL's minor-version trees disagree (10.2: 2.50.x; 10.3/10.4 still
# 2.48.3): the build FAILS when the installed webkit2gtk4.1-devel is below the floor instead of shipping against
# it. The image build applies the same gate; this re-check covers an image built before the floor moved.
build_rpm() {
  local profile rpm name version
  [[ -r /etc/almalinux-release ]] || fail 'build-rpm runs in the EL10 builder (docker/run.sh build-rpm)'
  version=$(rpm -q --qf '%{VERSION}' webkit2gtk4.1-devel) || fail 'webkit2gtk4.1-devel is not installed (EPEL)'
  section "WebKitGTK gate: EPEL webkit2gtk4.1 $version, floor $WEBKITGTK_FLOOR ($(cat /etc/almalinux-release))"
  [[ "$(printf '%s\n' "$WEBKITGTK_FLOOR" "$version" | sort -V | head -n 1)" == "$WEBKITGTK_FLOOR" ]] ||
    fail "EPEL webkit2gtk4.1 $version is older than the WebKitGTK $WEBKITGTK_FLOOR floor: refusing to build the RPM"
  profile=$(parse_profile build-rpm "$@")
  rpm=$(build_bundle rpm "$profile")
  name=$(rpm -qp --qf '%{NAME}' "$rpm")
  [[ "$name" == "$BRAND_PKG_NAME" ]] || fail "Name: $name, expected $BRAND_PKG_NAME"
  updater_collect "$rpm" "$RPM_ARTIFACTS_DIR" || fail 'collecting the .rpm failed'
  local note="$profile profile"
  if [[ $profile != release ]]; then note+=', local smoke only, never ship it'; fi
  section "artifact ($note): $RPM_ARTIFACTS_DIR/$(basename "$rpm")"
  rpm -qp --qf '%{NAME} %{VERSION}-%{RELEASE} %{ARCH}\n' "$rpm" >&2
  rpm -qp --requires "$rpm" | grep -v '^rpmlib(' >&2
  ls -l "$RPM_ARTIFACTS_DIR/$(basename "$rpm")" >&2
}

# Windows cross-builds (docker/run.sh build-windows / build-windows-e2e) with cargo-xwin: clang compiles the few
# C bits (the version resource goes through llvm-rc), lld-link links, both against the MSVC CRT and Windows SDK
# that cargo-xwin downloads from Microsoft into XWIN_CACHE_DIR on first use. That download needs Microsoft's
# license accepted: docker/run.sh passes ACCEPT_MSVC_LICENSE=1 only when the caller set it, and mounts the cache
# (outside the repo; it must never be published). makensis (Ubuntu's nsis) builds the installer; MSI needs WiX,
# which runs on Windows only.
readonly WINDOWS_TARGET='x86_64-pc-windows-msvc'
readonly WINDOWS_ARTIFACTS_DIR='artifacts/windows'

xwin_env() {
  [[ ${ACCEPT_MSVC_LICENSE:-} == 1 ]] ||
    fail 'the Windows cross-build downloads the MSVC CRT/SDK: set ACCEPT_MSVC_LICENSE=1 to accept its license'
  : "${XWIN_CACHE_DIR:?docker/run.sh mounts the CRT/SDK cache}" "${BRAND_BINARY_WINDOWS:?}"
  # The clang-cl backend: cargo-xwin then fetches the CRT/SDK from Microsoft's own manifest (xwin). Its `clang`
  # backend would download a third-party repackaged sysroot instead, which this build never uses.
  export XWIN_CROSS_COMPILER=clang-cl
  # The CRT and SDK versions are pinned (what the 2026-10-16 run fetched: VS 17.14's CRT, the Windows 11 SDK);
  # without them xwin takes whatever Microsoft's VS 17 manifest lists as latest. x64 only.
  export XWIN_VERSION=17 XWIN_CRT_VERSION=14.44.17.14 XWIN_SDK_VERSION=10.0.26100 XWIN_ARCH=x86_64
}

# The per-user NSIS installer (tauri.conf.json: installMode currentUser) → artifacts/windows/, after the same
# WebDriver release gate as the Linux packages. Profiles as for build-deb.
build_windows() {
  local profile out_dir bundle_dir
  xwin_env
  profile=$(parse_profile build-windows "$@")
  local -a cargo_args=(--locked)
  if [[ $profile == smoke ]]; then cargo_args+=(--profile smoke); fi
  out_dir="$TARGET_DIR/$WINDOWS_TARGET/$profile"
  bundle_dir="$out_dir/bundle/nsis"
  local -a signing_args=() engine_args=()
  local signing_out engine_out
  signing_out=$(updater_signing_args) || fail 'updater signing: not building (see above)'
  if [[ -n $signing_out ]]; then mapfile -t signing_args <<<"$signing_out"; fi
  engine_out=$(engine_config_args "$WINDOWS_TARGET") || fail 'engine staging failed'
  if [[ -n $engine_out ]]; then mapfile -t engine_args <<<"$engine_out"; fi
  section "pnpm tauri build --runner cargo-xwin --target $WINDOWS_TARGET --bundles nsis (cargo profile $profile${engine_args[*]:+, with the engine}${signing_args[*]:+, unsigned})"
  rm -rf "$bundle_dir"
  pnpm tauri build --ci --runner cargo-xwin --target "$WINDOWS_TARGET" --bundles nsis "${engine_args[@]}" "${signing_args[@]}" -- "${cargo_args[@]}" >&2
  local -a found
  mapfile -t found < <(find "$bundle_dir" -maxdepth 1 -name '*-setup.exe' -print | sort)
  ((${#found[@]} == 1)) || fail "expected one *-setup.exe in $bundle_dir, found ${#found[@]}"
  section 'release gate: no WebDriver/E2E code'
  bash docker/lib/assert-no-webdriver.sh "$out_dir/$BRAND_BINARY_WINDOWS" "$WINDOWS_TARGET" >&2
  updater_collect "${found[0]}" "$WINDOWS_ARTIFACTS_DIR" || fail 'collecting the installer failed'
  local note="$profile profile"
  if [[ $profile != release ]]; then note+=', local smoke only, never ship it'; fi
  section "artifact ($note): $WINDOWS_ARTIFACTS_DIR/$(basename "${found[0]}")"
  ls -l "$WINDOWS_ARTIFACTS_DIR/$(basename "${found[0]}")" "$out_dir/$BRAND_BINARY_WINDOWS" >&2
}

# The portable E2E build for Windows (debug profile, --features e2e, tauri.e2e.conf.json, E2E identity), exactly
# the flavour e2e_linux builds, left in the target dir: copy the .exe to the Windows machine and run
# tests/native there with E2E_APP pointing at it (docs/native-builds.md, "Windows").
build_windows_e2e() {
  local identity app
  xwin_env
  section "E2E build for $WINDOWS_TARGET: --features e2e + tauri.e2e.conf.json (debug profile, portable)"
  identity=$(node tests/native/e2e-identity.ts)
  VITE_E2E=true pnpm tauri build --ci --debug --no-bundle --features e2e --runner cargo-xwin \
    --target "$WINDOWS_TARGET" --config src-tauri/tauri.e2e.conf.json --config "$identity" -- --locked
  app="$TARGET_DIR/$WINDOWS_TARGET/debug/$BRAND_BINARY_WINDOWS"
  [[ -s "$app" ]] || fail "E2E binary $app missing"
  section "E2E build: $app"
  ls -l "$app" >&2
}

# The app crate's unit tests as a Windows executable (cargo-xwin, debug, --no-run) → artifacts/windows/tests/
# app-shell-tests.exe: copied to a Windows machine and run there (e.g. `app-shell-tests.exe engine::`), so tests
# that start processes (the local-mode engine's launcher) run on the real OS. Needs ACCEPT_MSVC_LICENSE=1.
build_windows_tests() {
  local exe json=/tmp/windows-tests.json errors=/tmp/windows-tests.err
  xwin_env
  section "unit tests for $WINDOWS_TARGET (cargo xwin test --no-run --lib, debug)"
  # cargo's JSON goes to a file (not a pipe): the test executable is the last compiler-artifact with a test profile.
  if ! cargo xwin test --no-run --locked --manifest-path "$MANIFEST" -p app-shell --lib --target "$WINDOWS_TARGET" \
    --message-format=json >"$json" 2>"$errors"; then
    tail -n 60 "$errors" >&2
    fail 'cargo xwin test --no-run failed'
  fi
  exe=$(grep '"reason":"compiler-artifact"' "$json" | grep '"test":true' |
    sed -n 's/.*"executable":"\([^"]*\)".*/\1/p' | tail -n 1)
  [[ -n $exe && -s $exe ]] || fail "no test executable in cargo's output ($json)"
  mkdir -p "$WINDOWS_ARTIFACTS_DIR/tests"
  cp "$exe" "$WINDOWS_ARTIFACTS_DIR/tests/app-shell-tests.exe"
  section "test executable: $WINDOWS_ARTIFACTS_DIR/tests/app-shell-tests.exe"
  ls -l "$WINDOWS_ARTIFACTS_DIR/tests/app-shell-tests.exe" >&2
}

# Arguments go to `wdio run` (e.g. `--spec tests/native/specs/csp.e2e.ts`); none runs the whole suite.
e2e_linux() {
  section 'E2E build: --features e2e + tauri.e2e.conf.json (debug profile, portable, not installed)'
  local identity
  identity=$(node tests/native/e2e-identity.ts)
  VITE_E2E=true pnpm tauri build --ci --debug --no-bundle --features e2e \
    --config src-tauri/tauri.e2e.conf.json --config "$identity" -- --locked
  local app
  app="$(realpath -m "$TARGET_DIR")/debug/$BRAND_BINARY"
  [[ -x "$app" ]] || fail "E2E binary $app missing"

  # Real input for the Linux-only specs (tests/native/real-input.ts): the embedded WebDriver synthesizes events
  # in JavaScript (untrusted, no default actions), so Tab order and pointer focus need XTest. libXtst's headers
  # come with libwebkit2gtk-4.1-dev (via libatk-bridge2.0-dev → libatspi2.0-dev → libxtst-dev).
  section 'XTest input helper (tests/native/xtest/xt.c)'
  local xtest="$PWD/src-tauri/target/.tmp/native-xtest"
  gcc -O2 -Wall -Wextra -Werror -o "$xtest" tests/native/xtest/xt.c -lXtst -lX11
  export NATIVE_XTEST="$xtest"
  # A file manager's drag (GTK 3, `text/uri-list`) for the drop specs; GTK's headers come with libwebkit2gtk-4.1-dev.
  local dragsrc="$PWD/src-tauri/target/.tmp/native-dragsrc"
  # shellcheck disable=SC2046 # pkg-config prints several flags, split on purpose
  gcc -O2 -Wall -Wextra -Werror -o "$dragsrc" tests/native/xtest/dragsrc.c $(pkg-config --cflags --libs gtk+-3.0)
  export NATIVE_DRAGSRC="$dragsrc"

  headless_env
  export E2E_APP="$app"
  # The service launches the app (one process for the run) on this display. No session bus: dbus-daemon refuses
  # to start for a UID without a passwd entry (the `--user` container user), and the app needs none — without the
  # XDG portal tao simply reports the light theme.
  if command -v xvfb-run >/dev/null 2>&1; then
    section 'WebdriverIO (embedded WebDriver provider) under Xvfb'
    xvfb-run --auto-servernum --server-args='-screen 0 1280x800x24' \
      pnpm exec wdio run tests/native/wdio.conf.ts "$@"
  else
    # EL10 ships no Xvfb: Xwayland on a headless Weston (xwfb-run), with GDK's X11 backend so the app is an X
    # client the XTest helper can drive. Weston needs a private runtime dir, in /tmp: its socket path must fit
    # sun_path (108 bytes), which TMPDIR inside the repo mount does not.
    section 'WebdriverIO (embedded WebDriver provider) under Xwayland on a headless Weston (xwfb-run)'
    XDG_RUNTIME_DIR=$(mktemp -d -p /tmp)
    export XDG_RUNTIME_DIR GDK_BACKEND=x11
    # Weston's headless output and the Xwayland screen default to 640×480, smaller than the app window: XTest
    # clicks outside the screen are clamped to its edge. xwfb-run passes one word per -z / -s.
    xwfb-run -c weston -z--width=1920 -z--height=1080 -s-geometry -s1920x1080 -- \
      pnpm exec wdio run tests/native/wdio.conf.ts "$@"
  fi
}

lock() {
  section "Cargo.lock under the 7-day publish-age policy ($LOCK_TOOLCHAIN)"
  # A separate, writable rustup home in the cache: the image's toolchains are read-only, and the pinned
  # beta is only ever used for resolution, never to compile anything.
  export RUSTUP_HOME=/cache/rustup-lock
  unset RUSTUP_TOOLCHAIN
  rustup toolchain install "$LOCK_TOOLCHAIN" --profile minimal --no-self-update
  (cd src-tauri && cargo "+$LOCK_TOOLCHAIN" generate-lockfile --config ../.cargo/lock-policy.toml)
  section 'pnpm check:crates'
  node scripts/check-crate-age.ts
}

cmd="${1:?usage: builder.sh <command>}"
shift
case "$cmd" in
  rust-check) rust_check ;;
  conformance-rust) conformance_rust ;;
  fmt) cargo fmt --manifest-path "$MANIFEST" --all ;;
  cargo-check-targets) cargo_check_targets ;;
  build-deb) build_deb "$@" ;;
  build-rpm) build_rpm "$@" ;;
  build-windows) build_windows "$@" ;;
  build-windows-e2e) build_windows_e2e ;;
  build-windows-tests) build_windows_tests ;;
  e2e-linux) e2e_linux "$@" ;;
  lock) lock ;;
  shell) exec bash -i ;;
  *) fail "unknown command '$cmd'" ;;
esac
