#!/usr/bin/env bash
# In-container half of `docker/run.sh android-build | android-emulator`. Runs inside app-builders/android-debian13
# (docker/android-debian13: SDK, NDK, JDK, Rust android targets) as the calling user, with the repo mounted at its
# host path, BRAND_* names in the environment and HOME in <cache root>/android (Gradle's caches, the AVD). Not meant
# to be called directly.
#
#   android.sh build [--target x86_64|aarch64]...   the debug APK → artifacts/android/
#   android.sh emulator                             app-ready smoke of artifacts/android/*.apk on a headless emulator
#   android.sh shell                                interactive shell (debugging)
#
# src-tauri/gen/android is generated, never edited or committed (AGENTS.md rule 9): every build deletes it and runs
# `tauri android init` again, so the Android identity (application id, app name, version) always comes from
# tauri.conf.json, which `pnpm brand:sync` derives from brand/brand.config.ts. The launcher icons come from the
# committed src-tauri/icons/icon.png (`tauri icon`), like the desktop ones.
set -euo pipefail

readonly GEN_DIR='src-tauri/gen/android'
readonly ARTIFACTS_DIR='artifacts/android'
readonly AVD_NAME='app-smoke'
readonly SYSTEM_IMAGE='system-images;android-36;default;x86_64'
# A phone-sized device profile (avdmanager's built-in list).
readonly AVD_DEVICE='pixel_6'
readonly BOOT_TIMEOUT_S=300
readonly APP_READY_TIMEOUT_S=60
# The Gradle the generated wrapper names (tauri-cli 2.12.4's template), published 2026-06-26, and gradle.org's
# sha256 of its -bin.zip.
readonly GRADLE_VERSION='9.6.1'
readonly GRADLE_SHA256='9c0f7faeeb306cb14e4279a3e084ca6b596894089a0638e68a07c945a32c9e14'

: "${BRAND_IDENTIFIER:?docker/run.sh exports the brand-env names}" "${ANDROID_HOME:?}" "${NDK_HOME:?}"

section() { printf '\n== %s\n' "$*" >&2; }
fail() {
  printf 'android: %s\n' "$*" >&2
  exit 1
}

# The one APK android-build left in artifacts/android.
single_apk() {
  local -a found
  mapfile -t found < <(find "$ARTIFACTS_DIR" -maxdepth 1 -name '*.apk' -print 2>/dev/null | sort)
  ((${#found[@]} == 1)) || fail "expected exactly one .apk in $ARTIFACTS_DIR (found ${#found[@]}); run docker/run.sh android-build first"
  printf '%s' "${found[0]}"
}

build() {
  local -a targets=()
  while (($# > 0)); do
    case $1 in
      --target)
        (($# >= 2)) || fail 'build: --target needs x86_64 or aarch64'
        case $2 in x86_64 | aarch64) targets+=("$2") ;; *) fail "build: unknown target '$2' (x86_64 or aarch64)" ;; esac
        shift 2
        ;;
      *) fail "build: unknown argument '$1' (usage: android-build [--target x86_64|aarch64]...)" ;;
    esac
  done
  ((${#targets[@]} > 0)) || targets=(x86_64)

  section "tauri android init (fresh $GEN_DIR from tauri.conf.json)"
  rm -rf "$GEN_DIR"
  pnpm tauri android init --ci --skip-targets-install >&2

  # The Gradle wrapper downloads Gradle itself: pin it by sha256 (gradle.org's published checksum). A tauri-cli
  # bump that moves the wrapper fails here until the pin moves with it (7-day rule).
  local wrapper="$GEN_DIR/gradle/wrapper/gradle-wrapper.properties"
  grep -qxF "distributionUrl=https\\://services.gradle.org/distributions/gradle-$GRADLE_VERSION-bin.zip" "$wrapper" ||
    fail "the generated Gradle wrapper is not Gradle $GRADLE_VERSION: $(grep distributionUrl "$wrapper")"
  printf 'distributionSha256Sum=%s\n' "$GRADLE_SHA256" >>"$wrapper"

  section 'launcher icons from src-tauri/icons/icon.png'
  local icons
  icons=$(mktemp -d)
  pnpm exec tauri icon src-tauri/icons/icon.png -o "$icons" >/dev/null
  [[ -d "$icons/android" ]] || fail 'tauri icon wrote no android icon set'
  cp -R "$icons/android/." "$GEN_DIR/app/src/main/res/"
  rm -rf "$icons"

  local -a target_args=()
  local target
  for target in "${targets[@]}"; do target_args+=(--target "$target"); done
  section "pnpm tauri android build --debug --apk ${target_args[*]}"
  # Cargo.lock is generated under the publish-age policy (docker/run.sh lock); the Android build must not move it.
  local lock_before
  lock_before=$(sha256sum src-tauri/Cargo.lock)
  pnpm tauri android build --ci --debug --apk "${target_args[@]}" >&2
  [[ "$(sha256sum src-tauri/Cargo.lock)" == "$lock_before" ]] ||
    fail 'the Android build changed src-tauri/Cargo.lock (regenerate it with docker/run.sh lock)'

  local -a apks
  mapfile -t apks < <(find "$GEN_DIR/app/build/outputs/apk" -name '*.apk' -print | sort)
  ((${#apks[@]} == 1)) || fail "expected one APK under $GEN_DIR/app/build/outputs/apk, found ${#apks[@]}: ${apks[*]}"
  mkdir -p "$ARTIFACTS_DIR"
  rm -f "$ARTIFACTS_DIR"/*.apk
  local out joined
  joined=$(IFS=-; echo "${targets[*]}")
  out="$ARTIFACTS_DIR/${BRAND_PKG_NAME:-app}-debug-$joined.apk"
  cp "${apks[0]}" "$out"
  section 'APK'
  local badging
  badging=$("$ANDROID_HOME/build-tools/36.0.0/aapt2" dump badging "$out")
  grep -E "^(package|application-label|minSdkVersion|sdkVersion|targetSdkVersion|native-code):" <<<"$badging" >&2 || true
  grep -q "^package: name='$BRAND_IDENTIFIER'" <<<"$badging" ||
    fail "the APK's package is not the brand identifier $BRAND_IDENTIFIER"
  ls -l "$out" >&2
}

emulator_smoke() {
  local apk
  apk=$(single_apk)
  local logs
  logs=$(mktemp -d)
  # Globals, not locals: the EXIT trap runs after this function has returned.
  emulator_pid='' logcat_pid=''
  # Always: stop logcat and the emulator (the container goes with docker run --rm, the AVD stays in the cache).
  cleanup() {
    [[ -z $logcat_pid ]] || kill "$logcat_pid" 2>/dev/null || true
    adb -s emulator-5554 emu kill >/dev/null 2>&1 || true
    if [[ -n $emulator_pid ]]; then
      local waited=0
      while kill -0 "$emulator_pid" 2>/dev/null && ((waited < 20)); do
        sleep 1
        waited=$((waited + 1))
      done
      kill -9 "$emulator_pid" 2>/dev/null || true
    fi
    adb kill-server >/dev/null 2>&1 || true
  }
  trap cleanup EXIT

  section "AVD $AVD_NAME ($SYSTEM_IMAGE, $AVD_DEVICE)"
  echo no | avdmanager --silent create avd --force --name "$AVD_NAME" --package "$SYSTEM_IMAGE" --device "$AVD_DEVICE" >&2

  section 'emulator (headless, KVM)'
  emulator -accel-check >&2 || fail 'KVM acceleration is not usable in this container (see the message above)'
  # -gpu lavapipe, not swiftshader*: SwiftShader's JIT makes heap pages executable (mprotect PROT_EXEC on brk
  # memory), which SELinux hosts deny to containers (`execheap` for spc_t on EL9: the emulator segfaults in
  # libGLESv2 during boot). Lavapipe's LLVM JIT maps its own pages and works under the same policy.
  emulator -avd "$AVD_NAME" -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics \
    -gpu lavapipe -accel on -memory 3072 -cores 4 >"$logs/emulator.log" 2>&1 &
  emulator_pid=$!
  local started=$SECONDS
  adb start-server >/dev/null
  until [[ "$(adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]]; do
    kill -0 "$emulator_pid" 2>/dev/null || { tail -n 40 "$logs/emulator.log" >&2; fail 'the emulator exited before booting'; }
    ((SECONDS - started < BOOT_TIMEOUT_S)) || { tail -n 40 "$logs/emulator.log" >&2; fail "no boot within $BOOT_TIMEOUT_S s"; }
    sleep 2
  done
  echo "booted after $((SECONDS - started)) s" >&2
  adb -s emulator-5554 shell getprop ro.build.version.release | sed 's/^/android: /' >&2
  adb -s emulator-5554 shell dumpsys package com.android.webview 2>/dev/null |
    sed -n 's/^ *versionName=/system webview: /p' | head -n 1 >&2 || true

  section "install $(basename "$apk")"
  adb -s emulator-5554 install -r "$apk" >&2

  section 'launch, then wait for app-ready in logcat'
  adb -s emulator-5554 logcat -c
  adb -s emulator-5554 logcat -v brief >"$logs/logcat.log" 2>&1 &
  logcat_pid=$!
  adb -s emulator-5554 shell monkey -p "$BRAND_IDENTIFIER" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  # shellcheck source=docker/lib/app-ready.sh
  source "$(dirname "${BASH_SOURCE[0]}")/app-ready.sh"
  if ! app_ready_await "$logs/logcat.log" "$logcat_pid" "$APP_READY_TIMEOUT_S"; then
    grep -E "$BRAND_IDENTIFIER|chromium|AndroidRuntime|Tauri|RustStdoutStderr" "$logs/logcat.log" | tail -n 60 >&2 || true
    return 1
  fi
  adb -s emulator-5554 shell pidof "$BRAND_IDENTIFIER" >/dev/null || fail 'the app is not running after app-ready'
}

main() {
  local cmd=${1:-}
  if (($# > 0)); then shift; fi
  case $cmd in
    build) build "$@" ;;
    emulator) emulator_smoke ;;
    shell) bash -i ;;
    *) fail "unknown command '$cmd' (build, emulator, shell)" ;;
  esac
}

main "$@"
