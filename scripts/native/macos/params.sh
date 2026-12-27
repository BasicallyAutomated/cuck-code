#!/usr/bin/env bash
# params.env for the macOS harness (scripts/native/macos/run.sh sources it): brand-derived names, the E2E identity
# and the toolchain pins, so no script on the Mac holds a brand literal. Shared by the two drivers: remote.sh (from
# Linux over SSH) and on-mac.sh (on the Mac itself, e.g. through the job queue's macos class). Portable bash 3.2.
#
#   bash scripts/native/macos/params.sh <repo root> <source commit> > params.env
set -euo pipefail
repo_root=$1
source_commit=$2
pins=$(bash "$repo_root/docker/lib/toolchain.sh" --print)
node "$repo_root/scripts/brand-env.ts" --sh
printf "export E2E_IDENTIFIER='%s'\n" \
  "$(node -p 'JSON.parse(process.argv[1]).identifier' "$(node "$repo_root/tests/native/e2e-identity.ts")")"
printf "export PNPM_VERSION='%s'\n" "$(sed -n 's/^PNPM_VERSION=//p' <<<"$pins")"
printf "export RUST_CHANNEL='%s'\n" "$(sed -n 's/^RUST_TOOLCHAIN=//p' <<<"$pins")"
printf "export MIC_TIMEOUT='%s'\n" "${MACOS_MIC_TIMEOUT:-900}"
printf "export SOURCE_COMMIT='%s'\n" "$source_commit"
