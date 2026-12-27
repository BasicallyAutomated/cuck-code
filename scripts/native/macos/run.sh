#!/bin/bash
# The macOS side of the verification harness (driven by scripts/native/macos/remote.sh over SSH): one step per call,
# run from the session folder the driver uploaded (~/<session>: scripts/, params.env, repo.tgz, out/).
#
#   bash ~/<session>/scripts/run.sh preflight|build|verify|smoke|mic|wdio|cleanup
#
#   preflight  macOS ≥ 15, the SSH user logged in at the console, Command Line Tools, rustup with the pinned toolchain
#              and both darwin targets, Node ≥ 24, the pinned pnpm; refuses to go on when anything the run would
#              create already exists (an earlier run, or someone's own copy of the app: cleanup must never remove
#              another's data) or when the console session is locked; records the versions in out/preflight.txt
#              and keeps the display awake (caffeinate) until cleanup, since a sleeping display locks the session
#   build      unpacks the source, `pnpm install --frozen-lockfile`, the universal release build (app + dmg), the
#              WebDriver release gate, the portable E2E build and the Quartz real-input helper
#   verify     `lipo -archs` lists x86_64 and arm64, `codesign --verify --deep --strict`, every key of
#              src-tauri/Info.plist and src-tauri/Entitlements.plist (brand-sync's) is in the bundle with the same
#              value, `hdiutil verify` on the dmg; sizes
#   smoke      docker/lib/smoke-launch.sh on the shipped binary, in the GUI session (app-ready within 60 s)
#   install    the dmg mounted, the app copied out of it as a person installs it, and that copy smoked the same way
#   mic        (opt-in: MACOS_MIC_PROMPT=1 on the driver) the microphone permission prompt of a voice message, with
#              an operator at the screen. Needs an audio input device (a microphone, or a virtual one such as
#              BlackHole in a VM: macOS asks only when there is one). Two rounds on the release app, each from a
#              reset permission (`tccutil reset Microphone`): the operator records a voice message, answers "Don't
#              Allow" (then "Allow"), checks the app's state and quits it (Cmd+Q); the step reads TCC's decision for
#              the app from the unified log (denied, then allowed, both by the user's answer in the prompt) and
#              resets the permission at the end
#   wdio       the WebdriverIO suite against the E2E build (WDIO_SPEC: only those specs), in the GUI session, with `node`
#              as the job's program; real input (NATIVE_QUARTZ) when that node binary has the Accessibility
#              permission, else those specs skip
#   cleanup    stops the session's jobs and apps, removes the app's data (release and E2E), the session folder, and
#              prints the footprint, which must be empty
#
# Every log goes to out/ (the driver copies it back). Portable bash 3.2; no brand literal: names come from
# params.env (scripts/brand-env.ts and the E2E identity, written by the driver).
set -uo pipefail

scripts=$(cd "$(dirname "$0")" && pwd)
session_dir=$(dirname "$scripts")
session=$(basename "$session_dir")
repo="$session_dir/repo"
out="$session_dir/out"
mkdir -p "$out"
# shellcheck source=/dev/null # written by remote.sh
. "$session_dir/params.env"
# Non-interactive SSH shells read no profile: the usual user-space install places, then the system's.
export PATH="$HOME/.local/node/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
label_prefix="local.native-harness.$session"
app="$repo/src-tauri/target/universal-apple-darwin/release/bundle/macos/$BRAND_MAC_APP"
e2e_app="$repo/src-tauri/target/debug/$BRAND_BINARY"
qe="$session_dir/bin/qe"
awake_pid="$session_dir/caffeinate.pid"

fail() {
  echo "run.sh: $*" >&2
  exit 1
}
section() { printf '\n-- %s\n' "$*"; }

# Everything the app (release and E2E) writes under ~/Library, by identifier and, for the unbundled E2E binary,
# by executable name.
footprint() {
  local id dir
  for id in "$BRAND_IDENTIFIER" "$E2E_IDENTIFIER" "$BRAND_BINARY"; do
    for dir in "Application Support/$id" "Caches/$id" "Logs/$id" "WebKit/$id" "HTTPStorages/$id" \
      "HTTPStorages/$id.binarycookies" "Preferences/$id.plist" "Saved Application State/$id.savedState"; do
      if [ -e "$HOME/Library/$dir" ]; then echo "$HOME/Library/$dir"; fi
    done
  done
}

# A locked screen (or a sleeping display, which locks it) hides the app: WKWebView then throttles rendering and the
# suite times out. preflight keeps the display awake until cleanup; the GUI steps check again.
screen_locked() { ioreg -n Root -d1 | grep -q '"CGSSessionScreenIsLocked"=Yes'; }

require_unlocked() {
  caffeinate -u -t 2 # wakes the display, as a key press would
  if screen_locked; then
    fail 'the console session is locked: unlock it (the run keeps it awake from preflight to cleanup)'
  fi
}

step_preflight() {
  local version major channel target toolchain
  {
    section 'machine'
    sw_vers
    echo "console user: $(stat -f %Su /dev/console)"
    echo "keyboard navigation (AppleKeyboardUIMode): $(defaults read -g AppleKeyboardUIMode 2>/dev/null || echo 'unset (off)')"
    echo "Safari: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' /Applications/Safari.app/Contents/Info.plist)"
    section 'toolchain'
    xcode-select -p
    clang --version | head -n 1
    node --version
    pnpm --version
    rustup --version 2>/dev/null
    rustup toolchain list
  } >"$out/preflight.txt" 2>&1
  cat "$out/preflight.txt"

  version=$(sw_vers -productVersion)
  major=${version%%.*}
  [ "$major" -ge 15 ] || fail "macOS $version is below the floor (15)"
  [ "$(stat -f %Su /dev/console)" = "$USER" ] ||
    fail "$USER is not logged in at the console: the GUI steps need that session (log in, or enable auto-login)"
  if ! xcode-select -p >/dev/null 2>&1 || ! command -v clang >/dev/null; then
    fail 'no Command Line Tools: xcode-select --install'
  fi
  command -v node >/dev/null || fail 'no node on PATH (Node 24 or later)'
  [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -ge 24 ] || fail "node $(node --version) is below 24"
  [ "$(pnpm --version 2>/dev/null)" = "$PNPM_VERSION" ] || fail "pnpm must be $PNPM_VERSION (got $(pnpm --version 2>&1))"
  command -v rustup >/dev/null || fail 'no rustup (https://rustup.rs, then the toolchain below)'
  channel=$RUST_CHANNEL
  toolchain=$(rustup toolchain list | awk -v c="$channel" 'index($1, c "-") == 1 {print $1; exit}')
  [ -n "$toolchain" ] || fail "Rust $channel is not installed: rustup toolchain install $channel --profile minimal"
  for target in x86_64-apple-darwin aarch64-apple-darwin; do
    rustup target list --installed --toolchain "$channel" | grep -qx "$target" ||
      fail "missing Rust target $target: rustup target add --toolchain $channel x86_64-apple-darwin aarch64-apple-darwin"
  done
  local left
  left=$(footprint)
  [ -z "$left" ] || fail "the app already left data here (an earlier run, or someone's own copy); not touching it:
$left"
  require_unlocked
  # Display, idle and system sleep off, user active (no screen saver, no lock) for up to 2 h; cleanup ends it.
  nohup caffeinate -dimsu -t 7200 >/dev/null 2>&1 &
  echo $! >"$awake_pid"
  echo 'preflight: OK'
}

step_build() {
  local start=$SECONDS
  rm -rf "$repo"
  mkdir -p "$repo" "$session_dir/bin"
  tar -xzf "$session_dir/repo.tgz" -C "$repo" || fail 'cannot unpack repo.tgz'
  cd "$repo" || fail "no $repo"
  section 'pnpm install --frozen-lockfile'
  pnpm install --frozen-lockfile --reporter=append-only || fail 'pnpm install failed'
  section 'universal release build (app + dmg)'
  # Local mode's engine (the pinned Node, universal through lipo, and the server tree) when local mode is on.
  # shellcheck source=docker/lib/engine.sh
  source docker/lib/engine.sh
  local engine_out signing_out
  engine_out=$(engine_config_args universal-apple-darwin) || fail 'engine staging failed'
  # The updater's signatures with the release key, else no updater artifacts (docker/lib/updater-signing.sh).
  # shellcheck source=docker/lib/updater-signing.sh
  source docker/lib/updater-signing.sh
  signing_out=$(updater_signing_args) || fail 'updater signing refused the build'
  # shellcheck disable=SC2086 # each is `--config <path or JSON>` or empty; no part has spaces
  CI=true pnpm tauri build --target universal-apple-darwin $engine_out $signing_out -- --locked ||
    fail 'universal build failed'
  section 'release gate: no WebDriver/E2E code'
  bash docker/lib/assert-no-webdriver.sh \
    "src-tauri/target/universal-apple-darwin/release/$BRAND_BINARY" aarch64-apple-darwin || fail 'release gate failed'
  section 'E2E build (debug, feature e2e, E2E identity; portable)'
  VITE_E2E=true pnpm tauri build --ci --debug --no-bundle --features e2e \
    --config src-tauri/tauri.e2e.conf.json --config "$(node tests/native/e2e-identity.ts)" -- --locked ||
    fail 'E2E build failed'
  section 'Quartz real-input helper'
  clang -O2 -Wall -Wextra -Werror -o "$qe" tests/native/quartz/qe.c -framework ApplicationServices ||
    fail 'qe.c did not build'
  echo "build: OK in $((SECONDS - start)) s"
}

# Every top-level key of a plist brand-sync wrote ($1) has the same value in the bundle's ($2), compared as JSON.
same_keys() {
  # shellcheck disable=SC2016 # JavaScript, not shell: the template literal is meant for node
  node -e '
    const [want, got] = process.argv.slice(1).map((text) => JSON.parse(text));
    const missing = Object.keys(want).filter((key) => JSON.stringify(want[key]) !== JSON.stringify(got[key]));
    for (const key of Object.keys(want)) console.log(`  ${key} = ${JSON.stringify(got[key])}`);
    if (missing.length > 0) { console.error(`  differs or missing: ${missing.join(", ")}`); process.exit(1); }
  ' "$(plutil -convert json -o - "$1")" "$2"
}

step_verify() {
  local archs slice status=0 entitlements
  [ -d "$app" ] || fail "no $app (did build run?)"
  section 'lipo -archs'
  archs=$(lipo -archs "$app/Contents/MacOS/$BRAND_BINARY")
  echo "$archs"
  for slice in x86_64 arm64; do
    case " $archs " in
      *" $slice "*) ;;
      *)
        echo "no $slice slice" >&2
        status=1
        ;;
    esac
  done
  section 'codesign --verify --deep --strict'
  codesign --verify --deep --strict --verbose=2 "$app" 2>&1 || status=1
  codesign -dv "$app" 2>&1 | grep -E '^(Identifier|Signature|CodeDirectory)'
  section 'Info.plist carries src-tauri/Info.plist'
  same_keys "$repo/src-tauri/Info.plist" "$(plutil -convert json -o - "$app/Contents/Info.plist")" || status=1
  echo "  LSMinimumSystemVersion = $(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$app/Contents/Info.plist")"
  section 'entitlements carry src-tauri/Entitlements.plist'
  entitlements=$(codesign -d --entitlements - --xml "$app" 2>/dev/null | plutil -convert json -o - -)
  [ -n "$entitlements" ] || entitlements='{}'
  same_keys "$repo/src-tauri/Entitlements.plist" "$entitlements" || status=1
  section 'dmg'
  hdiutil verify "$repo"/src-tauri/target/universal-apple-darwin/release/bundle/dmg/*.dmg 2>&1 | tail -n 1
  section 'sizes'
  du -sh "$app" "$repo"/src-tauri/target/universal-apple-darwin/release/bundle/dmg/*.dmg
  [ "$status" = 0 ] && echo 'verify: OK'
  return "$status"
}

# Local mode: the bundled (signed) runtime runs the bundled tree as the launcher does, with the engine's own output on
# failure (the app drops it): scripts/native/engine-smoke.ts. No GUI needed. Nothing to do for a build without it.
engine_smoke_bundle() {
  local bundle=$1 runtime="$1/Contents/MacOS/$BRAND_BINARY-node"
  [ -x "$runtime" ] || return 0
  section "engine-smoke: the bundled runtime on the bundled tree ($(basename "$bundle"))"
  "$runtime" "$repo/scripts/native/engine-smoke.ts" --node "$runtime" --tree "$bundle/Contents/Resources/engine" ||
    fail 'the bundled engine does not start'
}

step_smoke() {
  [ -d "$app" ] || fail "no $app (did build run?)"
  require_unlocked
  engine_smoke_bundle "$app"
  bash "$scripts/gui-job.sh" "$label_prefix.smoke" "$repo" "$out/smoke-job.log" -- \
    /bin/bash "$repo/docker/lib/smoke-launch.sh" \
    --also-log "$HOME/Library/Logs/$BRAND_IDENTIFIER/$BRAND_APP_NAME.log" -- "$app/Contents/MacOS/$BRAND_BINARY"
}

# The install a person does: the dmg mounted read-only, the app copied out of it (as a drag to Applications does) into
# the session folder, and the COPY smoked like the build: app-ready, and with local mode the engine started by the
# installed app and stopping with it. The dmg is detached and the copy removed afterwards (cleanup removes the data).
step_install() {
  local dmg mnt dest status=0
  dmg=$(ls "$repo"/src-tauri/target/universal-apple-darwin/release/bundle/dmg/*.dmg 2>/dev/null | head -n 1)
  [ -n "$dmg" ] || fail 'no dmg (did build run?)'
  require_unlocked
  mnt="$session_dir/dmg"
  dest="$session_dir/Applications"
  mkdir -p "$mnt" "$dest"
  section "install $(basename "$dmg")"
  hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$dmg" >/dev/null || fail 'cannot attach the dmg'
  ditto "$mnt/$BRAND_MAC_APP" "$dest/$BRAND_MAC_APP" || status=1
  hdiutil detach "$mnt" -quiet || hdiutil detach "$mnt" -force -quiet
  [ "$status" = 0 ] || fail "cannot copy $BRAND_MAC_APP out of the dmg"
  codesign --verify --deep --strict "$dest/$BRAND_MAC_APP" || fail 'the installed copy does not verify'
  engine_smoke_bundle "$dest/$BRAND_MAC_APP"
  ls "$dest/$BRAND_MAC_APP/Contents/MacOS" "$dest/$BRAND_MAC_APP/Contents/Resources" | sed 's/^/  /'
  bash "$scripts/gui-job.sh" "$label_prefix.install" "$repo" "$out/install-job.log" -- \
    /bin/bash "$repo/docker/lib/smoke-launch.sh" \
    --also-log "$HOME/Library/Logs/$BRAND_IDENTIFIER/$BRAND_APP_NAME.log" -- "$dest/$BRAND_MAC_APP/Contents/MacOS/$BRAND_BINARY" ||
    status=1
  rm -rf "$dest" "$mnt"
  [ "$status" = 0 ] || fail 'the installed app did not pass the smoke'
  echo 'install: OK'
}

# The release app's process, if it runs.
app_running() { pgrep -f "$app/Contents/MacOS/$BRAND_BINARY" >/dev/null; }

# TCC's answer (`authValue`: 0 denied, 2 allowed) to a microphone prompt it showed for the app since $1 (a
# `log show --start` date), or nothing. tccd logs AUTHREQ_PROMPTING (service, subject) and then AUTHREQ_RESULT with
# the same msgID; authReason=2 is the user's consent: an answer in the prompt, not a stored decision or a preflight.
tcc_answer() {
  /usr/bin/log show --start "$1" --style compact --predicate 'subsystem == "com.apple.TCC" AND
    (eventMessage CONTAINS "AUTHREQ_PROMPTING" OR eventMessage CONTAINS "AUTHREQ_RESULT")' 2>/dev/null |
    awk -v id="$BRAND_IDENTIFIER" '
      function msgid(line) { if (match(line, /msgID=[^,]*/)) return substr(line, RSTART + 6, RLENGTH - 6); return "" }
      /AUTHREQ_PROMPTING/ && /kTCCServiceMicrophone/ && index($0, id) { asked[msgid($0)] = 1; next }
      /AUTHREQ_RESULT/ && /authReason=2[^0-9]/ && (msgid($0) in asked) {
        if (match($0, /authValue=[0-9]+/)) answer = substr($0, RSTART + 10, RLENGTH - 10)
      }
      END { if (answer != "") print answer }'
}

# One round: reset the permission, open the release app, wait until the operator has answered the prompt and quit
# the app, then check TCC's answer ($1: 0 for "Don't Allow", 2 for "Allow"). The round's TCC lines for the app go to
# out/mic-tcc-<answer>.log.
mic_round() {
  local want=$1 button since answer waited=0 limit=${MIC_TIMEOUT:-900}
  if [ "$want" = 0 ]; then button="Don't Allow"; else button='Allow'; fi
  tccutil reset Microphone "$BRAND_IDENTIFIER" || fail 'tccutil reset failed'
  since=$(date '+%Y-%m-%d %H:%M:%S')
  # `open` (LaunchServices) starts the app as its own responsible process: TCC asks for the app, by its bundle.
  bash "$scripts/gui-job.sh" "$label_prefix.mic" "$HOME" "$out/mic-open-$want.log" -- /usr/bin/open "$app" ||
    fail "cannot open $app"
  echo "OPERATOR: in $BRAND_APP_NAME open a direct conversation, press the microphone button, then Record."
  echo "          macOS asks for the microphone: read its text, answer \"$button\", check the app, quit it (Cmd+Q)."
  # A few seconds for the app to start, then until it is quit (or the limit).
  while app_running || [ "$waited" -lt 10 ]; do
    if [ "$waited" -ge "$limit" ]; then
      pkill -f "$app/Contents/MacOS/$BRAND_BINARY" >/dev/null 2>&1 || true
      fail "no answer and quit within $limit s (MIC_TIMEOUT)"
    fi
    sleep 5
    waited=$((waited + 5))
  done
  /usr/bin/log show --start "$since" --style compact --predicate 'subsystem == "com.apple.TCC"' 2>/dev/null |
    grep -F "$BRAND_IDENTIFIER" >"$out/mic-tcc-$want.log" || true
  answer=$(tcc_answer "$since")
  echo "TCC answer (authValue, by the user): ${answer:-none}"
  [ "$answer" = "$want" ] || fail "expected authValue=$want (\"$button\") from the prompt, got ${answer:-no prompt}"
}

step_mic() {
  [ -d "$app" ] || fail "no $app (did build run?)"
  section 'audio input'
  system_profiler SPAudioDataType 2>/dev/null | grep -B8 'Input Channels' ||
    fail 'no audio input device (macOS never asks without one): attach a microphone, or install a virtual one'
  section 'bundle: usage string and entitlement'
  echo "NSMicrophoneUsageDescription = $(/usr/libexec/PlistBuddy -c 'Print :NSMicrophoneUsageDescription' \
    "$app/Contents/Info.plist")"
  codesign -d --entitlements - --xml "$app" 2>/dev/null | grep -q 'com.apple.security.device.audio-input' ||
    fail 'the bundle lacks com.apple.security.device.audio-input'
  require_unlocked
  touch "$session_dir/mic-reset" # cleanup resets the permission too, should this step stop halfway
  section "round 1: Don't Allow"
  mic_round 0 || return 1
  section 'round 2: Allow'
  mic_round 2 || return 1
  tccutil reset Microphone "$BRAND_IDENTIFIER"
  echo 'mic: OK'
}

step_wdio() {
  local node_bin quartz=''
  [ -x "$e2e_app" ] || fail "no $e2e_app (did build run?)"
  require_unlocked
  node_bin=$(node -p process.execPath)
  # The permission belongs to the job's program, so ask from a job with the same program.
  if bash "$scripts/gui-job.sh" "$label_prefix.trusted" "$repo" "$out/trusted-job.log" -- \
    "$node_bin" -e "process.exit(require('node:child_process').spawnSync(process.argv[1], ['trusted']).status ?? 1)" \
    "$qe" >/dev/null 2>&1; then
    quartz=$qe
    echo "real input: on ($node_bin has the Accessibility permission)"
  else
    echo "real input: off — grant $node_bin the Accessibility permission (System Settings > Privacy & Security >" \
      'Accessibility) to run the real-input specs; they skip now'
  fi
  # WDIO_SPEC (comma-separated, relative to tests/native, e.g. ./specs/engine.e2e.ts): only those specs, in that order.
  local spec_args='' spec
  if [ -n "${WDIO_SPEC:-}" ]; then
    for spec in $(echo "$WDIO_SPEC" | tr ',' ' '); do spec_args="$spec_args --spec $repo/tests/native/${spec#./}"; done
    echo "specs:$spec_args"
  fi
  # shellcheck disable=SC2086 # spec_args is word-split on purpose (spec paths have no spaces)
  bash "$scripts/gui-job.sh" "$label_prefix.wdio" "$repo" "$out/wdio-job.log" \
    "E2E_APP=$e2e_app" "NATIVE_QUARTZ=$quartz" -- \
    "$node_bin" node_modules/@wdio/cli/bin/wdio.js run tests/native/wdio.conf.ts $spec_args
}

step_cleanup() {
  local label left status=0
  cd "$HOME" || exit 1
  for label in $(launchctl list | awk -v p="$label_prefix." 'index($3, p) == 1 {print $3}'); do
    launchctl bootout "gui/$(id -u)/$label" >/dev/null 2>&1 || true
  done
  pkill -f "$repo/src-tauri/target/" >/dev/null 2>&1 || true
  if [ -f "$awake_pid" ]; then kill "$(cat "$awake_pid")" >/dev/null 2>&1 || true; fi
  # The mic step's decision goes too (it only ever concerned this run's app: preflight found none of its data).
  if [ -f "$session_dir/mic-reset" ]; then tccutil reset Microphone "$BRAND_IDENTIFIER" >/dev/null 2>&1 || true; fi
  sleep 1
  footprint | while IFS= read -r left; do rm -rf "$left"; done
  rm -rf "$session_dir"
  section 'footprint (must be empty)'
  left=$( (footprint; [ -e "$session_dir" ] && echo "$session_dir"; launchctl list | grep -F "$label_prefix.") || true)
  if [ -n "$left" ]; then
    echo "$left"
    status=1
  else
    echo '(empty)'
  fi
  return "$status"
}

case "${1:-}" in
  preflight | build | verify | smoke | install | mic | wdio)
    step="$1"
    "step_$step" 2>&1 | tee "$out/$step.log"
    exit "${PIPESTATUS[0]}"
    ;;
  cleanup) step_cleanup ;;
  *) fail 'usage: run.sh preflight|build|verify|smoke|install|mic|wdio|cleanup' ;;
esac
