#!/usr/bin/env bash
# The ONE entry point for containerised native work on this host (and anyone's Linux box): the Linux
# builder image, Rust checks, the .deb build + smoke, native E2E and the Cargo.lock policy run.
# Browser engines have their own runner (docker/playwright/run.sh); `check` delegates to it.
#
# Usage: docker/run.sh <command> [args...]
#   rust-check           cargo fmt --check, clippy -D warnings (with and without `e2e`), cargo test --locked, then
#                        conformance-rust (the workspace: the app crate and the tool host, src-tauri/tool-host)
#   conformance-rust     the tool-host conformance suite (packages/tool-host/conformance) against the Rust tool host:
#                        builds its `tool-host` binary and runs every case over stdio (also part of rust-check)
#   fmt                  cargo fmt (rewrites src-tauri sources)
#   cargo-check-targets  clippy -D warnings (--release, so Windows release-only code compiles) for
#                        x86_64-pc-windows-msvc and aarch64-apple-darwin, with and without `e2e`, and for
#                        aarch64-linux-android and aarch64-apple-ios (the mobile spike, release only), without
#                        their SDKs (clang + llvm-rc stand in; nothing is linked). Informational: never fails,
#                        prints a per-target summary
#   build-deb [--profile release|smoke]
#                        frontend + binary + .deb (pnpm tauri build --bundles deb) → artifacts/linux/ and
#                        asserts the release graph/binary contain no WebDriver plugin. Cargo profile: `release`
#                        (what ships: fat LTO, one codegen unit; the default when CI is set) or `smoke`
#                        (release without LTO, incremental; the default otherwise — for the local smoke loop)
#   smoke-deb [ubuntu22.04|ubuntu24.04|debian12|debian13|all]
#                        installs artifacts/linux/*.deb in a FRESH container of that distro (default
#                        ubuntu22.04, the floor; `all` runs each in turn) and runs the shipped binary under
#                        Xvfb: ldd must resolve everything and the app-ready line must report
#                        api=ready markdown=ready csp_violations=0 within 60 s
#   build-rpm [--profile release|smoke]
#                        the .rpm in the EL10 builder (almalinux:10 + CRB + EPEL, docker/linux-almalinux10):
#                        fails when EPEL's webkit2gtk4.1 is older than 2.50 (the engine floor); same profile
#                        defaults and release gate as build-deb → artifacts/rpm/
#   smoke-rpm [almalinux10|rocky10|fedora43|fedora44|almalinux9|all]
#                        installs artifacts/rpm/*.rpm in a FRESH container (EPEL + CRB on EL10) and runs the
#                        app-ready smoke; almalinux9 is the NEGATIVE install: dnf must refuse the package
#                        (EL9 has no WebKitGTK 4.1; EL9 is served by the Flatpak). Default almalinux10
#   build-windows [--profile release|smoke]
#                        the per-user NSIS installer for x86_64-pc-windows-msvc, cross-built with cargo-xwin in
#                        the Windows cross-builder (docker/xwin-debian13: clang/lld-link 19, NSIS 3.11) against
#                        the MSVC CRT/SDK it downloads into <cache root>/xwin → artifacts/windows/, after the
#                        WebDriver release gate; same profile defaults as build-deb. Needs ACCEPT_MSVC_LICENSE=1
#                        (Microsoft's license for the CRT/SDK). No MSI (WiX runs on Windows only)
#   build-windows-e2e    the portable Windows E2E build (debug, `e2e` feature, tauri.e2e.conf.json), cross-built
#                        the same way → src-tauri/target/xwin-debian13/x86_64-pc-windows-msvc/debug/; needs
#                        ACCEPT_MSVC_LICENSE=1
#   build-windows-tests  the app crate's unit tests cross-built as a Windows .exe (cargo-xwin, --no-run) →
#                        artifacts/windows/tests/app-shell-tests.exe, to run on Windows (the engine launcher's tests
#                        start real processes); needs ACCEPT_MSVC_LICENSE=1
#   windows-remote [<ssh-target>]
#                        Windows verification on a real desktop over SSH (target from the argument or
#                        WINDOWS_SSH_TARGET): build-windows + build-windows-e2e, then the PowerShell harness in
#                        scripts/native/windows runs the NSIS smoke (install, app-ready, UI Automation, real-key
#                        Tab order / zoom / accelerator keys, uninstall) and the WebdriverIO suite in the logged-in
#                        session, and always cleans up; needs ACCEPT_MSVC_LICENSE=1 (scripts/native/windows/remote.sh)
#   macos-remote [<ssh-target>]
#                        macOS verification on a Mac (or macOS VM) over SSH (target from the argument or
#                        MACOS_SSH_TARGET; MACOS_SSH_PORT, MACOS_SSH_OPTS): builds there (universal app + dmg, the
#                        E2E build), checks lipo/codesign/Info.plist/entitlements, the app-ready smoke and the
#                        WebdriverIO suite in the logged-in GUI session, and always cleans up
#                        (scripts/native/macos/remote.sh); MACOS_MIC_PROMPT=1 adds the microphone prompt, answered
#                        by an operator at the screen (needs an audio input device)
#   android-build [--target x86_64|aarch64]...
#                        the debug APK (`tauri android build --debug --apk`; default target x86_64, the emulator's)
#                        in the Android builder (docker/android-debian13: SDK, NDK, JDK, Rust android targets).
#                        src-tauri/gen/android is generated fresh from tauri.conf.json (brand-driven, never
#                        committed), launcher icons from src-tauri/icons/icon.png → artifacts/android/. Needs
#                        ACCEPT_ANDROID_SDK_LICENSE=1 (Google's Android SDK License Agreement)
#   android-emulator     installs artifacts/android/*.apk on a headless emulator (x86_64 AOSP android-36 image,
#                        KVM: needs /dev/kvm), launches it and waits for the app-ready line in logcat: must report
#                        api=ready markdown=ready csp_violations=0 within 60 s of launch; needs
#                        ACCEPT_ANDROID_SDK_LICENSE=1
#   e2e-linux [wdio args]
#                        builds the E2E flavour (cargo feature `e2e` + tauri.e2e.conf.json, debug profile,
#                        portable — not installed) and runs WebdriverIO (tests/native) under Xvfb; arguments
#                        go to `wdio run` (e.g. `--spec tests/native/specs/chat.e2e.ts`)
#   e2e-el10 [wdio args] the same suite built and run in the EL10 builder (EPEL's WebKitGTK, Xwayland on a
#                        headless Weston: EL10 has no Xvfb)
#   flatpak-build [--e2e]
#                        the Flatpak (GNOME 51 runtime) repackaging artifacts/linux/*.deb, in the pinned
#                        flatpak-github-actions:gnome-51 image (privileged: flatpak-builder needs namespaces)
#                        → artifacts/flatpak/<bundle>; --e2e also repackages the E2E build (src-tauri/target/debug,
#                        from e2e-linux) as a second, E2E-identity Flatpak
#   flatpak-el9 [--no-e2e | wdio args]
#                        the EL9 gate: a privileged almalinux:9 container with EL9's own flatpak (1.12.9) and
#                        Xvfb installs the bundles (runtime from Flathub), runs app-ready INSIDE the sandbox,
#                        then WebdriverIO against the sandboxed E2E Flatpak (default: the streaming chat suite;
#                        --no-e2e: app-ready only)
#   lock                 regenerates src-tauri/Cargo.lock under the 7-day publish-age policy
#                        (.cargo/lock-policy.toml, pinned beta toolchain), then runs the crate-age check
#   check                rust-check next to docker/playwright/run.sh cross (concurrently: independent
#                        containers; Playwright's output is replayed when it ends), then
#                        scripts/ci-supply-chain.sh; runs every step, prints a summary, fails if any failed.
#                        `cross` is the complement of the host lane: Chromium e2e and Tier-B perf run in
#                        `pnpm check:host`, which `pnpm check` runs first
#   shell [builder]      interactive shell in a builder (debugging; linux-ubuntu2204, linux-almalinux10 or
#                        xwin-debian13; the Android builder: `android-shell`)
#   image [builder]      build a builder image only (default linux-ubuntu2204)
#   prune                drop the dedicated builder's build cache (never touches other builders/images)
#
# Environment:
#   APP_BUILDERS_CACHE   cache root (default ~/.cache/app-builders); this script uses <root>/linux, and
#                        <root>/xwin for the MSVC CRT/SDK of the Windows builds (never publish it)
#   ACCEPT_MSVC_LICENSE  =1: accept Microsoft's license for the MSVC CRT/SDK that build-windows* download
#   ACCEPT_ANDROID_SDK_LICENSE
#                        =1: accept Google's Android SDK License Agreement (the android-* commands' image installs
#                        the SDK, NDK, emulator and a system image; <cache root>/android holds Gradle and the AVD)
#   APP_BUILDERS_DOCKER_LIMITS
#                        the CPU and memory flags of every container this script starts (builders, install smokes,
#                        Flatpak): default --cpus 16 --memory 16g --memory-swap 16g. Docker runs a container outside
#                        the caller's cgroup, so a memory gate such as heavy cannot bound it
#   CI                   passed through
#   CC_RELEASE           =1 with build-deb, build-rpm or build-windows: a release build. It refuses to start without
#                        the updater's signing key (below) and a committed public key, builds with
#                        --profile release, and fails on an installer without its updater signature
#   TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD
#                        the updater's signing key (the key file's text, or the path of the file, read here) and its
#                        password: the bundle builds then sign every installer for the updater (<installer>.sig next
#                        to it in artifacts/). Passed into the container by name only, never on a command line or in
#                        a log. Without the key: an unsigned build without updater artifacts
#                        (docker/lib/updater-signing.sh, docs/recipes/ship-desktop-updates.md)
#   UPDATE_ACL_SNAPSHOT  =1 with rust-check: rewrite src-tauri/tests/acl.snapshot (review the diff!)
#
# Invariants (why it looks like this):
#  - containers run as the calling user (`--user`), so nothing root-owned lands in the checkout; HOME,
#    CARGO_HOME (registry/git) and XDG_CACHE_HOME (tauri bundler tools) live in the bind-mounted cache;
#  - TMPDIR is inside the source mount, so the bundler's renames never cross filesystems (EXDEV);
#  - the repo is mounted at its host path, so absolute paths in caches/reports match the host;
#  - node_modules comes from the host's `pnpm install --frozen-lockfile` (glibc x86_64 on both sides);
#  - images are built by a dedicated buildx builder ('app-builders', pinned BuildKit image) and pruned only
#    through it; every image and container carries an `app-builders` label;
#  - brand-derived names (binary, package name, app name) come from scripts/brand-env.ts, never literals.
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
readonly repo_root
cache_root="${APP_BUILDERS_CACHE:-$HOME/.cache/app-builders}"
readonly cache_dir="$cache_root/linux"

readonly BUILDER_NAME='app-builders'
# moby/buildkit v0.33.1 (2026-09-30), index digest. Bump only to a release at least 7 days old.
readonly BUILDKIT_IMAGE='moby/buildkit:v0.33.1@sha256:cec9f139f45e93c5c69c60f8b07cfad9f43f4ef6b6a6cd917527fea5ff2e3dea'
# Fresh distro for the install smoke: the builder's own base (glibc floor), without any -dev packages.
# ubuntu:22.04 index digest, image created 2026-09-24 (same pin as docker/linux-ubuntu2204/Dockerfile).
readonly SMOKE_IMAGE='ubuntu:22.04@sha256:5ec03bb3441e8b0bf3b4f9cd4629a1ae763010dc3035bb8da3ae6cf026486401'
# Install-smoke images (fresh, stock: the package's declared dependencies are all they get). Index digests,
# bumped only to images at least 7 days old; the date is the amd64 image's creation date.
# shellcheck disable=SC2034 # read through a nameref (smoke_matrix)
declare -rA DEB_SMOKE_IMAGES=(
  [ubuntu22.04]="$SMOKE_IMAGE"
  # ubuntu:24.04, image created 2026-09-18.
  [ubuntu24.04]='ubuntu:24.04@sha256:534baea6a22c03a63003dbc8dbe78fe34bc0d7e595d9a9dc9834884ff530eb55'
  # debian:12 (bookworm), image created 2026-10-05.
  [debian12]='debian:12@sha256:2c037a04925515fdd6ea85ea14a682d0e79931f5e9f5d07b6dbfc6ba12f9e858'
  # debian:13 (trixie), image created 2026-10-05.
  [debian13]='debian:13@sha256:913f6706df59a68922d1dd08f78c2476560a8d367897200a6005b00e5f67c2d5'
)
readonly DEB_SMOKE_ORDER='ubuntu22.04 ubuntu24.04 debian12 debian13'
declare -rA RPM_SMOKE_IMAGES=(
  # almalinux:10 (10.2), image created 2026-10-02 (the EL10 builder's base).
  [almalinux10]='almalinux:10@sha256:838c2fafefb1a8a0d7f8cdbc3b0551c2a2b1eb0cd87aad6d62aecadb18311f1b'
  # rockylinux/rockylinux:10 (10.0), image created 2026-05-26.
  [rocky10]='rockylinux/rockylinux:10@sha256:827d37bc128288ccf160ee318bb3cb92d591164cb217e92f8bc61e3982ae1834'
  # fedora:43, image created 2026-08-26.
  [fedora43]='fedora:43@sha256:a651ddf48ea28a06ed4e1e6519f51c9f47e7a5a138722ade87369b8fbb7e5b42'
  # fedora:44, image created 2026-08-26.
  [fedora44]='fedora:44@sha256:43b29f65a41eb9c35e1cd5323e3bdf3b655c2357a9f4f1ff2f9c2798e5045d80'
  # almalinux:9 (9.8), image created 2026-10-02: the negative install, and the EL9 Flatpak host.
  [almalinux9]='almalinux:9@sha256:9819dc675b67b595c2b59e42be7763fca1a8bb217fa5944e04daa22e9a64db16'
)
readonly RPM_SMOKE_ORDER='almalinux10 rocky10 fedora43 fedora44 almalinux9'
# ghcr.io/flathub-infra/flatpak-github-actions:gnome-51 index digest, image created 2026-09-22 (same pin as
# the native CI jobs): flatpak-builder with the GNOME 51 runtime and SDK.
readonly FLATPAK_IMAGE='ghcr.io/flathub-infra/flatpak-github-actions:gnome-51@sha256:78d969b18225ae107ca29497bf09c4a3f791e5f1838a9a912a529d0024fb6210'

# Every container this script starts is capped (docker runs outside any cgroup the caller is in, so a capped
# shell does not cap it). APP_BUILDERS_DOCKER_LIMITS overrides the flags; the default fits a 16 GB job slot.
read -r -a CONTAINER_LIMITS <<<"${APP_BUILDERS_DOCKER_LIMITS:---cpus 16 --memory 16g --memory-swap 16g}"
readonly CONTAINER_LIMITS

# The labelled network android-emulator runs on (IPv6-enabled, see cmd_android).
readonly ANDROID_NETWORK='app-builders-android'

# Builder images: <name> → its Dockerfile (docker/<dir>/Dockerfile); the tag hashes the Dockerfile and
# toolchain.sh. linux-ubuntu2204 builds the .deb and runs the floor E2E; linux-almalinux10 builds the .rpm.
readonly DEFAULT_BUILDER='linux-ubuntu2204'
# Build context = docker/ (the Dockerfiles copy lib/toolchain.sh).
readonly BUILD_CONTEXT="$repo_root/docker"
# The builder the next in_builder call runs in.
builder_name=$DEFAULT_BUILDER

usage() {
  awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"
}

log() { printf '\n== %s\n' "$*" >&2; }
die() {
  printf 'run.sh: %s\n' "$*" >&2
  exit 1
}

# Prints "<label>: <m>m<s>s" for wall-clock reporting (build times are part of the slice report).
timed() {
  local label=$1 start=$SECONDS status=0
  shift
  "$@" || status=$?
  local elapsed=$((SECONDS - start))
  printf '\n-- %s: %dm%02ds (exit %d)\n' "$label" $((elapsed / 60)) $((elapsed % 60)) "$status" >&2
  return "$status"
}

require_node_modules() {
  [[ -d "$repo_root/node_modules" ]] ||
    die "$repo_root/node_modules is missing — run 'pnpm install --frozen-lockfile' on the host first"
}

# The bundle builds' updater signing (docker/lib/updater-signing.sh), checked here before any image or container
# starts: a key given as a file path is read into TAURI_SIGNING_PRIVATE_KEY (the container sees only the repo and the
# cache; TAURI_SIGNING_PRIVATE_KEY_PATH works too), then a release build (CC_RELEASE=1) without the key, its password
# or a committed public key stops. The values go into the container by name (`--env NAME`): docker copies them from
# this environment, so they never appear on a command line.
signing_env=()
signing_preflight() {
  local file=${TAURI_SIGNING_PRIVATE_KEY_PATH:-}
  if [[ -z $file && -n ${TAURI_SIGNING_PRIVATE_KEY:-} && -f ${TAURI_SIGNING_PRIVATE_KEY} ]]; then
    file=$TAURI_SIGNING_PRIVATE_KEY
  fi
  if [[ -n $file ]]; then
    [[ -r $file ]] || die 'updater signing: the signing key file is not readable'
    TAURI_SIGNING_PRIVATE_KEY=$(<"$file")
    export TAURI_SIGNING_PRIVATE_KEY
  fi
  # shellcheck source=docker/lib/updater-signing.sh
  source "$repo_root/docker/lib/updater-signing.sh"
  (cd "$repo_root" && updater_signing_args >/dev/null) || die 'updater signing: not starting the build (see above)'
  if [[ -n ${TAURI_SIGNING_PRIVATE_KEY:-} ]]; then signing_env+=(--env TAURI_SIGNING_PRIVATE_KEY); fi
  if [[ -n ${TAURI_SIGNING_PRIVATE_KEY_PASSWORD+set} ]]; then signing_env+=(--env TAURI_SIGNING_PRIVATE_KEY_PASSWORD); fi
  if [[ ${CC_RELEASE:-} == 1 ]]; then signing_env+=(--env CC_RELEASE=1); fi
}

# Brand-derived names for this run (BRAND_BINARY, BRAND_PKG_NAME, BRAND_APP_NAME, ...).
load_brand_env() {
  command -v node >/dev/null 2>&1 || die 'node (>= 24) is required on the host for scripts/brand-env.ts'
  eval "$(node "$repo_root/scripts/brand-env.ts" --sh)"
}

image_tag() {
  local name=${1:-$builder_name} hash dir
  dir="$repo_root/docker/$name"
  # The Dockerfile, then the files next to it that it copies (sorted), then toolchain.sh.
  local -a inputs=("$dir/Dockerfile")
  mapfile -t -O 1 inputs < <(find "$dir" -maxdepth 1 -type f ! -name Dockerfile | LC_ALL=C sort)
  hash=$(cat "${inputs[@]}" "$repo_root/docker/lib/toolchain.sh" | sha256sum | cut -c1-16)
  printf 'app-builders/%s:%s' "$name" "$hash"
}

ensure_builder() {
  if ! docker buildx inspect "$BUILDER_NAME" >/dev/null 2>&1; then
    log "creating buildx builder '$BUILDER_NAME'"
    docker buildx create --name "$BUILDER_NAME" --driver docker-container \
      --driver-opt "image=$BUILDKIT_IMAGE" --bootstrap >/dev/null
  fi
}

ensure_image() {
  local tag
  tag=$(image_tag)
  if docker image inspect "$tag" >/dev/null 2>&1; then
    printf '%s' "$tag"
    return
  fi
  ensure_builder
  log "building $tag"
  # The image's default Rust toolchain comes from toolchain.sh's pin (the Dockerfile holds no literal).
  local rust_toolchain
  rust_toolchain=$(bash "$repo_root/docker/lib/toolchain.sh" --print | sed -n 's/^RUST_TOOLCHAIN=//p')
  [[ -n "$rust_toolchain" ]] || die 'docker/lib/toolchain.sh --print did not report RUST_TOOLCHAIN'
  timed 'builder image' docker buildx build --builder "$BUILDER_NAME" --load \
    --label app-builders=1 --label "app-builders.dockerfile=docker/$builder_name/Dockerfile" \
    --build-arg "RUST_TOOLCHAIN=$rust_toolchain" "${image_build_args[@]}" \
    --file "$repo_root/docker/$builder_name/Dockerfile" --tag "$tag" "$BUILD_CONTEXT" >&2 || return 1
  printf '%s' "$tag"
}

tty_flags=()
if [[ -t 1 ]]; then tty_flags+=(--tty); fi
if [[ -t 0 ]]; then tty_flags+=(--interactive); fi
# Extra `docker run` flags for the next in_builder call (cmd_check lowers the builder's CPU weight).
builder_run_flags=()
# Extra `docker buildx build` flags for the next image build (the Android SDK licence acceptance).
image_build_args=()
# The in-container script (docker/lib/<name>) and the cache dir of the next in_builder call.
builder_script=builder.sh
builder_cache=$cache_dir

# Runs docker/lib/builder.sh <command> (or $builder_script) inside the builder as the calling user.
in_builder() {
  local tool=$1
  shift
  require_node_modules
  load_brand_env
  local image
  # Explicit: under `timed` (an `||` list) errexit is off, and a failed image build must not fall through to
  # `docker run` of an image that does not exist.
  image=$(ensure_image) || die "the $builder_name image did not build (see above)"
  mkdir -p "$builder_cache/home" "$builder_cache/cargo" "$builder_cache/xdg" "$repo_root/src-tauri/target/.tmp"
  # Each builder gets its own Cargo target dir: build-script outputs (pkg-config link lines) describe the
  # image's system libraries, so a target dir is never shared between distros.
  local -a target_env=()
  if [[ $builder_name != "$DEFAULT_BUILDER" ]]; then
    target_env=(--env "CARGO_TARGET_DIR=$repo_root/src-tauri/target/${builder_name#linux-}")
  fi
  # label=disable: the repo mount needs no SELinux relabeling on hosts whose daemon enforces labels.
  # npm_config_store_dir: a pnpm install in the container (the engine's dependencies) would otherwise put its store at
  # the root of the repo's mount, i.e. a .pnpm-store/ in the checkout.
  docker run --rm --init "${tty_flags[@]}" "${CONTAINER_LIMITS[@]}" "${builder_run_flags[@]}" \
    --user "$(id -u):$(id -g)" \
    --security-opt label=disable \
    --label app-builders=1 --label "app-builders.tool=$tool" \
    --volume "$repo_root:$repo_root" \
    --volume "$builder_cache:/cache" \
    --workdir "$repo_root" \
    --env HOME=/cache/home \
    --env CARGO_HOME=/cache/cargo \
    --env XDG_CACHE_HOME=/cache/xdg \
    --env npm_config_cache=/cache/home/.npm \
    --env npm_config_store_dir=/cache/pnpm-store \
    --env TMPDIR="$repo_root/src-tauri/target/.tmp" \
    --env CARGO_TERM_COLOR=always \
    "${target_env[@]}" \
    --env BRAND_APP_NAME --env BRAND_BINARY --env BRAND_BINARY_WINDOWS --env BRAND_PKG_NAME --env BRAND_IDENTIFIER \
    ${CI:+--env CI="$CI"} \
    ${UPDATE_ACL_SNAPSHOT:+--env UPDATE_ACL_SNAPSHOT=1} \
    "${signing_env[@]}" \
    "$image" bash "$repo_root/docker/lib/$builder_script" "$@"
}

# The one package build-deb / build-rpm left in <dir> (they clear old ones first; build-deb also checks the
# Package field).
single_package() {
  local dir=$1 ext=$2 command=$3
  local -a found
  mapfile -t found < <(find "$dir" -maxdepth 1 -name "*.$ext" -print 2>/dev/null | sort)
  ((${#found[@]} == 1)) || die "expected exactly one .$ext in $dir (found ${#found[@]}); run $command first"
  printf '%s' "${found[0]}"
}

# The distros a smoke command runs on: '' → <default>, `all` → <order>, else one name from <order>.
distros_for() {
  local arg=$1 default=$2 order=$3 command=$4
  case $arg in
    '') printf '%s\n' "$default" ;;
    all) tr ' ' '\n' <<<"$order" ;;
    *)
      [[ " $order " == *" $arg "* ]] || die "$command: unknown distro '$arg' (one of: $order, or all)"
      printf '%s\n' "$arg"
      ;;
  esac
}

# Installs <package> into a FRESH container of <image> and runs docker/lib/smoke-linux.sh <mode> on it. Root
# inside a throwaway container: installing the package needs it; the app itself runs as an unprivileged user
# (smoke-linux.sh). Artifacts and scripts are mounted read-only.
smoke_in() {
  local label=$1 image=$2 package=$3 mode=$4
  log "$label: $(basename "$package") in a fresh $image"
  timed "$label" docker run --rm --init "${CONTAINER_LIMITS[@]}" \
    --security-opt label=disable \
    --label app-builders=1 --label "app-builders.tool=$label" \
    --volume "$(dirname "$package"):/artifacts:ro" \
    --volume "$repo_root/docker/lib:/smoke:ro" \
    --volume "$repo_root/scripts/native/engine-smoke.ts:/smoke-engine/engine-smoke.ts:ro" \
    --env BRAND_BINARY \
    "$image" bash /smoke/smoke-linux.sh "$mode" "/artifacts/$(basename "$package")"
}

# smoke_matrix <deb|rpm> <package> <image table name> <distro...>: every distro runs even after a failure; a
# summary follows, and the command fails if any did.
smoke_matrix() {
  local kind=$1 package=$2 distro mode status failed=0
  local -n images=$3
  shift 3
  local -a summary=()
  for distro in "$@"; do
    mode=install
    # EL9 has no WebKitGTK 4.1: the package must NOT install there (EL9 is served by the Flatpak).
    if [[ $distro == almalinux9 ]]; then mode=install-must-fail; fi
    status=0
    smoke_in "smoke-$kind $distro" "${images[$distro]}" "$package" "$mode" || status=$?
    if ((status == 0)); then summary+=("$distro ($mode): PASS"); else
      summary+=("$distro ($mode): FAIL (exit $status)")
      failed=1
    fi
  done
  log "smoke-$kind summary"
  printf '  %s\n' "${summary[@]}" >&2
  return "$failed"
}

cmd_smoke_deb() {
  load_brand_env
  local deb
  deb=$(single_package "$repo_root/artifacts/linux" deb build-deb)
  local -a distros
  mapfile -t distros < <(distros_for "${1:-}" ubuntu22.04 "$DEB_SMOKE_ORDER" smoke-deb)
  smoke_matrix deb "$deb" DEB_SMOKE_IMAGES "${distros[@]}"
}

cmd_smoke_rpm() {
  load_brand_env
  local rpm
  rpm=$(single_package "$repo_root/artifacts/rpm" rpm build-rpm)
  local -a distros
  mapfile -t distros < <(distros_for "${1:-}" almalinux10 "$RPM_SMOKE_ORDER" smoke-rpm)
  smoke_matrix rpm "$rpm" RPM_SMOKE_IMAGES "${distros[@]}"
}

# Flatpak work runs as root in privileged throwaway containers (bubblewrap and flatpak-builder need namespaces),
# with the repo read-only except artifacts/flatpak and test-results, which docker/lib/flatpak.sh hands back to the
# calling user (OWNER) when it ends. `flatpak_args` adds docker flags for the next call.
flatpak_args=()
flatpak_run() {
  local label=$1 image=$2
  shift 2
  load_brand_env
  mkdir -p "$repo_root/artifacts/flatpak" "$repo_root/test-results"
  timed "$label" docker run --rm --init --privileged "${CONTAINER_LIMITS[@]}" \
    --security-opt label=disable \
    --label app-builders=1 --label "app-builders.tool=$label" \
    --volume "$repo_root:$repo_root:ro" \
    --volume "$repo_root/artifacts/flatpak:$repo_root/artifacts/flatpak" \
    --volume "$repo_root/test-results:$repo_root/test-results" \
    "${flatpak_args[@]}" \
    --workdir "$repo_root" \
    --env BRAND_BINARY --env BRAND_FLATPAK_ID --env BRAND_FLATPAK_BUNDLE --env BRAND_APP_NAME \
    --env OWNER="$(id -u):$(id -g)" \
    "$image" bash "$repo_root/docker/lib/flatpak.sh" "$@"
}

# The Flatpak in the pinned gnome-51 image (it carries the GNOME 51 runtime and SDK): the release one from
# artifacts/linux/*.deb (smoke-tested by flatpak-el9, on a real Flatpak host); with --e2e also an E2E-identity
# one from the E2E build (src-tauri/target/debug, left by e2e-linux) for the EL9 WebdriverIO run.
cmd_flatpak_build() {
  load_brand_env
  single_package "$repo_root/artifacts/linux" deb build-deb >/dev/null
  if [[ ${1:-} == --e2e ]]; then
    [[ -x "$repo_root/src-tauri/target/debug/$BRAND_BINARY" ]] ||
      die "no E2E build in src-tauri/target/debug: run 'docker/run.sh e2e-linux' first (it builds it)"
  fi
  flatpak_args=()
  # APP_BUILDERS_FLATPAK_WORK: a host folder for flatpak-builder's state and repo (several GB while it runs), for a
  # checkout on a nearly full disk; the bundle still lands in artifacts/flatpak.
  if [[ -n ${APP_BUILDERS_FLATPAK_WORK:-} ]]; then
    mkdir -p "$APP_BUILDERS_FLATPAK_WORK"
    flatpak_args=(--volume "$APP_BUILDERS_FLATPAK_WORK:/flatpak-work" --env FLATPAK_WORK_DIR=/flatpak-work)
  fi
  flatpak_run flatpak-build "$FLATPAK_IMAGE" build "$@"
}

# The EL9 gate: EL9's own flatpak (1.12.9) in a privileged almalinux:9 container. The Flatpak installation (the
# GNOME 51 runtime from Flathub) lives in a labelled named volume, never on the host; Node is the builder image's
# pinned one, mounted read-only from the image (no download), node_modules the host's.
cmd_flatpak_el9() {
  load_brand_env
  require_node_modules
  [[ -s "$repo_root/artifacts/flatpak/$BRAND_FLATPAK_BUNDLE" ]] ||
    die "no Flatpak bundle in artifacts/flatpak: run 'docker/run.sh flatpak-build' first"
  local builder_image
  builder_image=$(ensure_image)
  docker volume create --label app-builders=1 app-builders-flatpak-el9 >/dev/null
  flatpak_args=(
    --volume app-builders-flatpak-el9:/var/lib/flatpak
    --mount "type=image,source=$builder_image,target=/opt/node,image-subpath=opt/node"
  )
  flatpak_run flatpak-el9 "${RPM_SMOKE_IMAGES[almalinux9]}" el9 "$@"
}

# cmd_check's background job (the Playwright container), stopped when `check` is interrupted or dies early.
check_bg_pid=''
stop_check_bg() {
  [[ -n $check_bg_pid ]] || return 0
  # The job is a subshell running `timed`; its child is docker/playwright/run.sh, which execs the docker CLI
  # (that stops its --rm container on TERM).
  pkill -TERM -P "$check_bg_pid" 2>/dev/null || true
  kill -TERM "$check_bg_pid" 2>/dev/null || true
}

# rust-check and the Playwright container are independent, so they run side by side: Playwright (`run.sh
# cross`: Vitest browser and e2e on the engines the host cannot run, plus the Chromium visual baselines —
# the long pole) in the background, its output in a log replayed when it ends;
# rust-check in the foreground with a lower CPU weight, so cargo yields to the timing-sensitive browser tests
# whenever both are busy. The supply-chain scan runs last and alone: its `pnpm install --frozen-lockfile`
# may relink node_modules, which the browser tests read. Every step runs (one pass reports every failure);
# the summary lists each step and `check` fails if any did.
cmd_check() {
  local start=$SECONDS pw_label='playwright (vitest browser + e2e, firefox/webkit + chromium visual)' pw_log
  local rust_status=0 pw_status=0 supply_status=0
  mkdir -p "$repo_root/src-tauri/target/.tmp"
  pw_log=$(mktemp "$repo_root/src-tauri/target/.tmp/check-playwright.XXXXXX.log")

  log "$pw_label: started in the background (output follows rust-check; log $pw_log)"
  timed "$pw_label" bash "$repo_root/docker/playwright/run.sh" cross </dev/null >"$pw_log" 2>&1 &
  check_bg_pid=$!
  trap stop_check_bg EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  # --cpu-shares is a relative weight (default 1024), applied only while the CPUs are contended.
  builder_run_flags=(--cpu-shares 256)
  timed 'rust-check' in_builder rust-check rust-check || rust_status=$?
  builder_run_flags=()

  log "waiting for $pw_label"
  wait "$check_bg_pid" || pw_status=$?
  check_bg_pid=''
  trap - EXIT INT TERM
  log "$pw_label: output"
  cat -- "$pw_log" >&2
  if ((pw_status == 0)); then rm -f -- "$pw_log"; else log "kept $pw_log"; fi

  timed 'supply chain' bash "$repo_root/scripts/ci-supply-chain.sh" || supply_status=$?

  local elapsed=$((SECONDS - start))
  log "check summary: $((elapsed / 60))m$(printf '%02d' $((elapsed % 60)))s wall clock"
  printf '  %-48s exit %d\n' 'rust-check' "$rust_status" "$pw_label" "$pw_status" \
    'supply chain' "$supply_status" >&2
  ((rust_status == 0 && pw_status == 0 && supply_status == 0))
}

# The Windows cross-builds: Microsoft's license for the CRT/SDK must be accepted by the caller; the downloaded
# CRT/SDK lives in its own cache dir (<cache root>/xwin), mounted next to the Linux one.
cmd_windows() {
  local cmd=$1
  shift
  [[ ${ACCEPT_MSVC_LICENSE:-} == 1 ]] ||
    die "$cmd downloads the MSVC CRT and Windows SDK (cargo-xwin): accept Microsoft's license with ACCEPT_MSVC_LICENSE=1"
  mkdir -p "$cache_root/xwin"
  builder_name=xwin-debian13
  builder_run_flags=(--volume "$cache_root/xwin:/xwin-cache" --env XWIN_CACHE_DIR=/xwin-cache --env ACCEPT_MSVC_LICENSE=1)
  timed "$cmd" in_builder "$cmd" "$cmd" "$@"
}

# The Android commands: Google's SDK licence must be accepted by the caller (the image installs the SDK); Gradle's
# caches and the AVD live in their own cache dir (<cache root>/android). The emulator needs KVM: /dev/kvm is passed
# in, with its group so a 0660 node works too.
cmd_android() {
  local cmd=$1
  shift
  [[ ${ACCEPT_ANDROID_SDK_LICENSE:-} == 1 ]] ||
    die "$cmd installs the Android SDK, NDK and emulator: accept Google's Android SDK License Agreement with ACCEPT_ANDROID_SDK_LICENSE=1"
  builder_name=android-debian13
  builder_script=android.sh
  builder_cache="$cache_root/android"
  image_build_args=(--build-arg ACCEPT_ANDROID_SDK_LICENSE=1)
  if [[ $cmd == android-emulator ]]; then
    [[ -r /dev/kvm && -w /dev/kvm ]] || die "android-emulator needs KVM: /dev/kvm is missing or not accessible to $(id -un)"
    # A network with IPv6: the emulator's modem simulator connects to [::1], which getaddrinfo (AI_ADDRCONFIG)
    # refuses while no interface but loopback has an IPv6 address — on the default bridge the emulator exits
    # before booting ("address resolution failed for ::1"). Docker gives the network a ULA subnet itself.
    docker network inspect "$ANDROID_NETWORK" >/dev/null 2>&1 ||
      docker network create --ipv6 --label app-builders=1 "$ANDROID_NETWORK" >/dev/null
    builder_run_flags=(--device /dev/kvm --group-add "$(stat -c %g /dev/kvm)" --network "$ANDROID_NETWORK")
  fi
  timed "$cmd" in_builder "$cmd" "${cmd#android-}" "$@"
}

cmd_prune() {
  if docker buildx inspect "$BUILDER_NAME" >/dev/null 2>&1; then
    docker buildx prune --builder "$BUILDER_NAME" --force
  fi
  # Old builder images (superseded Dockerfile hashes) — only ours, selected by repository name.
  local name current
  for name in linux-ubuntu2204 linux-almalinux10 xwin-debian13 android-debian13; do
    current=$(image_tag "$name")
    docker image ls --filter label=app-builders=1 --format '{{.Repository}}:{{.Tag}}' |
      grep -F "app-builders/$name:" | grep -vxF "$current" | xargs -r docker image rm
  done
  # The Flatpak installations (runtimes) of flatpak-build / flatpak-el9.
  docker volume ls --quiet --filter name='^app-builders-flatpak-' | xargs -r docker volume rm
  # The Android emulator's IPv6 network (android-emulator recreates it).
  if docker network inspect "$ANDROID_NETWORK" >/dev/null 2>&1; then docker network rm "$ANDROID_NETWORK" >/dev/null; fi
}

main() {
  local cmd="${1:-}"
  if [[ $# -gt 0 ]]; then shift; fi
  case "$cmd" in
    rust-check | conformance-rust | fmt | cargo-check-targets | e2e-linux | lock)
      timed "$cmd" in_builder "$cmd" "$cmd" "$@"
      ;;
    build-deb)
      signing_preflight
      timed "$cmd" in_builder "$cmd" "$cmd" "$@"
      ;;
    build-windows)
      signing_preflight
      cmd_windows "$cmd" "$@"
      ;;
    build-windows-e2e | build-windows-tests) cmd_windows "$cmd" "$@" ;;
    android-build | android-emulator | android-shell) cmd_android "$cmd" "$@" ;;
    windows-remote) bash "$repo_root/scripts/native/windows/remote.sh" "$@" ;;
    macos-remote) bash "$repo_root/scripts/native/macos/remote.sh" "$@" ;;
    build-rpm)
      signing_preflight
      builder_name=linux-almalinux10
      timed "$cmd" in_builder "$cmd" build-rpm "$@"
      ;;
    e2e-el10)
      builder_name=linux-almalinux10
      timed "$cmd" in_builder "$cmd" e2e-linux "$@"
      ;;
    smoke-deb) cmd_smoke_deb "$@" ;;
    smoke-rpm) cmd_smoke_rpm "$@" ;;
    flatpak-build) cmd_flatpak_build "$@" ;;
    flatpak-el9) cmd_flatpak_el9 "$@" ;;
    check) cmd_check ;;
    shell)
      builder_name=${1:-$DEFAULT_BUILDER}
      in_builder shell shell
      ;;
    image)
      builder_name=${1:-$DEFAULT_BUILDER}
      ensure_image >/dev/null
      ;;
    prune) cmd_prune ;;
    -h | --help | help | '') usage ;;
    *) die "unknown command '$cmd' (see docker/run.sh --help)" ;;
  esac
}

main "$@"
