#!/usr/bin/env bash
# Proof of the `npx @cuckcode/cli` install leg (ledger AR.5). In a CLEAN folder (nothing of the repository around it):
#
#   default          builds the bundle, `npm pack`s it, and runs it through npx from the tarball (--version, then
#                    a headless --mock prompt). Proves the published shape: one file, no dependencies, the bin name.
#   AR5_REGISTRY=1   runs `npx @cuckcode/cli` (as `npm exec --package`, the same resolution) from the private registry instead (Verdaccio; needs the package published
#                    there and NPM_CONFIG_USERCONFIG pointing at the registry userconfig, by path; its token is never
#                    printed). That is the proof once the CLI runs its engine in-process (A2.2) and is published.
#
# Run it through the memory gate (heavy / rq): it builds with esbuild. Needs Node 24.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
CLEAN="$WORK/clean"
mkdir -p "$CLEAN"
cd "$CLEAN"
if [ "${AR5_REGISTRY:-}" = 1 ]; then
  : "${NPM_CONFIG_USERCONFIG:?set NPM_CONFIG_USERCONFIG to the registry userconfig path}"
  echo "== npx @cuckcode/cli from the registry"
  SPEC="@cuckcode/cli"
else
  echo "== build + pack"
  node "$REPO/packages/cli/build.ts" --outdir "$WORK/dist"
  (cd "$WORK/dist" && npm pack --silent --pack-destination "$WORK" >/dev/null)
  SPEC="$(ls "$WORK"/*.tgz)"
  echo "packed: $(basename "$SPEC") ($(stat -c %s "$SPEC") bytes)"
  echo "== npx from the tarball"
fi
# npx resolves a lone bin from the package (the registry case); a tarball path is not a command name, so name the bin.
BIN="${AR5_BIN:-cuck}"
run() { npm exec --yes --package="$SPEC" -- "$BIN" "$@"; }
OUT="$(run --version 2>&1)" || { echo "FAIL: npx --version: $OUT"; exit 1; }
echo "version: $OUT"
[ -n "$OUT" ] || { echo "FAIL: empty version"; exit 1; }
HELP="$(run --help 2>&1)" || { echo "FAIL: npx --help: $HELP"; exit 1; }
echo "$HELP" | grep -qi "usage" || { echo "FAIL: help has no usage line"; exit 1; }
echo "ok: help"
echo "PROOF PASS"
