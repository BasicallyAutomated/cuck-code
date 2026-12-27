# shellcheck shell=bash
# Shared by the smoke scripts (sourced, not executed): waits for the app-ready line a shipped app logs
# after its first render and both worker handshakes (src/platform/tauri/app-ready.ts), then validates it:
#
#   app-ready build=<id> api=ready markdown=ready csp_violations=0      exactly once
#
# A local-mode build appends ` engine=ready|failed` (the UI reached its own engine): when present it must be
# `ready`, and APP_READY_ENGINE=1 (set by a smoke that installed a package carrying the engine) requires it.
#
# Portable bash (macOS bash 3.2, Git Bash on Windows, Linux).
#
#   app_ready_await <stdout log> <pid> [<timeout s>] [<second log, e.g. the plugin-log file>]
#
# The second log exists for platforms where a GUI-subsystem process may not inherit redirected stdout
# (Windows release builds): tauri-plugin-log writes the same line to its LogDir file.

app_ready_fail() {
  echo "smoke: FAIL: $*" >&2
  local source
  for source in "${APP_READY_LOGS[@]}"; do
    if [ -s "$source" ]; then
      echo "--- $source (tail) ---" >&2
      tail -n 60 "$source" >&2
    fi
  done
  return 1
}

app_ready_field() {
  sed -n "s/.*[[:space:]]$1=\([^[:space:]]*\).*/\1/p" <<<"$2"
}

app_ready_await() {
  local pid=$2 timeout=${3:-60} started=$SECONDS line='' found='' source
  APP_READY_LOGS=("$1")
  if [ -n "${4:-}" ]; then APP_READY_LOGS+=("$4"); fi
  while [ $((SECONDS - started)) -lt "$timeout" ]; do
    for source in "${APP_READY_LOGS[@]}"; do
      [ -f "$source" ] || continue
      line=$(grep -m1 -o 'app-ready build=.*' "$source" 2>/dev/null || true)
      if [ -n "$line" ]; then
        found=$source
        break 2
      fi
    done
    if ! kill -0 "$pid" 2>/dev/null; then
      app_ready_fail "the app exited before app-ready (after $((SECONDS - started)) s)"
      return 1
    fi
    sleep 1
  done
  if [ -z "$line" ]; then
    app_ready_fail "no app-ready line within ${timeout} s"
    return 1
  fi
  echo "app-ready after $((SECONDS - started)) s ($found): $line"
  # A buggy second report would show up shortly after the first one.
  sleep 2
  local api markdown csp count engine
  api=$(app_ready_field api "$line")
  markdown=$(app_ready_field markdown "$line")
  csp=$(app_ready_field csp_violations "$line")
  count=$(grep -c 'app-ready build=' "$found" || true)
  [ "$api" = ready ] || { app_ready_fail "api worker: $api"; return 1; }
  [ "$markdown" = ready ] || { app_ready_fail "markdown worker: $markdown"; return 1; }
  [ "$csp" = 0 ] || { app_ready_fail "CSP violations: $csp"; return 1; }
  [ "$count" = 1 ] || { app_ready_fail "expected exactly one app-ready line, saw $count"; return 1; }
  engine=$(app_ready_field engine "$line")
  if [ -n "$engine" ] || [ "${APP_READY_ENGINE:-}" = 1 ]; then
    [ "$engine" = ready ] || { app_ready_fail "local engine: ${engine:-not reported}"; return 1; }
  fi
  echo 'smoke: PASS'
}
