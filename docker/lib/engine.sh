# shellcheck shell=bash
# Sourced by the release builds (docker/lib/builder.sh, scripts/native/macos/run.sh): local mode's engine in the
# bundle (docs/architecture/local-mode.md › The release bundle). Portable bash (macOS bash 3.2 too).
#
#   engine_config_args <rust target triple>
#
# Prints `--config <path>` for `tauri build` when this build carries the engine, nothing otherwise. A build carries
# it when local mode is on (src-tauri/brand.gen.json `localMode`, written by `pnpm brand:sync` from
# CAPABILITIES.code.localMode) or ENGINE_BUNDLE=1 forces it; ENGINE_BUNDLE=0 leaves it out. The staging itself
# (the server tree, its production node_modules, the pinned Node runtime) is scripts/native/engine-bundle.ts.

engine_wanted() {
  case "${ENGINE_BUNDLE:-}" in
    1) return 0 ;;
    0) return 1 ;;
  esac
  grep -q '"localMode": *true' src-tauri/brand.gen.json 2>/dev/null
}

engine_config_args() {
  local triple=$1 config
  engine_wanted || return 0
  echo "== engine: staging the server tree and the pinned Node runtime for $triple" >&2
  config=$(node scripts/native/engine-bundle.ts --target "$triple") || return 1
  printf -- '--config\n%s\n' "$config"
}
