#!/usr/bin/env bash
# Turns local mode ON in THIS tree (config/capabilities.ts `code.localMode`, then `pnpm brand:sync` writes it into
# src-tauri/brand.gen.json and the desktop CSP): the flavour whose release bundle carries the engine
# (docs/architecture/local-mode.md › The release bundle). For proof runs in a throwaway copy (an rq run folder, a
# scratch checkout): it refuses inside a git checkout unless LOCAL_MODE_FLAVOUR_FORCE=1, so a working tree is never
# switched by accident. Turning it on for a real brand is docs/recipes/enable-local-mode-safely.md.
set -euo pipefail
die() {
  printf 'local-mode-flavour: %s\n' "$*" >&2
  exit 1
}
[[ ! -e .git || ${LOCAL_MODE_FLAVOUR_FORCE:-} == 1 ]] ||
  die 'this is a git checkout: run it in a throwaway copy (or set LOCAL_MODE_FLAVOUR_FORCE=1)'
sed -i.bak 's/^    localMode: false as boolean,$/    localMode: true as boolean,/' config/capabilities.ts
rm -f config/capabilities.ts.bak
grep -q '^    localMode: true as boolean,$' config/capabilities.ts || die 'config/capabilities.ts: code.localMode not found'
node scripts/brand-sync.ts >/dev/null
grep -q '"localMode": *true' src-tauri/brand.gen.json || die 'brand-sync did not turn localMode on'
grep -q 'http://127.0.0.1:\*' src-tauri/tauri.conf.json || die 'the desktop CSP does not allow the engine'
echo 'local-mode-flavour: code.localMode on, brand synced'
