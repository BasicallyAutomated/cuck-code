#!/usr/bin/env bash
# Supply-chain gate — run by `pnpm check:containers`, CI and the weekly supply-chain workflow.
#   1. pnpm install --frozen-lockfile   the lockfile must match package.json and the pnpm-workspace.yaml policy
#   2. pnpm audit --audit-level high    npm advisories
#   3. OSV-Scanner                      pnpm-lock.yaml + src-tauri/Cargo.lock; accepted findings: osv-scanner.toml
#   4. cargo deny check                 advisories, bans (wildcards), license allowlist, sources (no git/unknown
#                                       registries) — config in scripts/deny.toml
# Rust steps are skipped with a notice until src-tauri/Cargo.lock exists.
#
# Scanner versions are pinned: the Docker image by digest, the cargo-deny release by sha256 (re-verified on
# every run, because the download cache outside the repo is writable by anything running as this user). An
# osv-scanner or cargo-deny already on PATH is used only when its --version is exactly the pinned one; any
# other version falls back to the pinned copy (an old osv-scanner v1 has no `scan source`, an old cargo-deny
# rejects scripts/deny.toml). Bump a pin only to a release that is at least 7 days old — the same quarantine
# pnpm (minimumReleaseAge) and scripts/check-crate-age.ts enforce.
#
# Environment:
#   SCAN_CPUS, SCAN_MEMORY  the CPU and memory ceiling of each scanner container (OSV-Scanner, cargo-deny):
#                           default 8 CPUs or every core if fewer, and 8g with no swap. Docker runs a container
#                           outside the caller's cgroup, so a memory gate such as heavy cannot bound it. Set either
#                           to 0 to remove that ceiling (docker/playwright/run.sh has its own: PW_CPUS, PW_MEMORY)
set -euo pipefail
cd "$(dirname "$0")/.."

# osv-scanner v2.6.0 (published 2026-09-14): multi-arch index digest, verified with read-only registry queries.
OSV_VERSION='2.6.0'
OSV_IMAGE="ghcr.io/google/osv-scanner:v$OSV_VERSION@sha256:afd838850ac1a0fcc15ff4a041dc9ba11123c3f0d2666217a5f0fcf9222b55fa"
# cargo-deny 0.20.2 (published 2026-07-09): static x86_64 musl release, checked against its published sha256.
CARGO_DENY_VERSION='0.20.2'
CARGO_DENY_SHA256='9f12ed4c49936e09b48bf862b595cde2fe64fcbd9d74dfacac6131ca824c8d5f'
# Provides `cargo metadata` for cargo-deny in Docker: rust 1.99.0 (the pinned toolchain), image built 2026-10-06.
RUST_IMAGE='rust:1.99.0-slim-bookworm@sha256:2c3a22f0a5533ea2dd5a16627bc841228151faa2d4de2644ac9987e4a2f1f2fa'

CARGO_LOCK='src-tauri/Cargo.lock'
CARGO_MANIFEST='src-tauri/Cargo.toml'
# Shared with docker/run.sh: tool downloads and CARGO_HOME live outside the repo.
CACHE_DIR="${APP_BUILDERS_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/app-builders}"

if command -v pnpm >/dev/null 2>&1; then PNPM=(pnpm); else PNPM=(corepack pnpm); fi

section() { printf '\n== %s\n' "$*"; }

# Every scanner container's ceiling (SCAN_CPUS / SCAN_MEMORY above; 0 removes one).
scan_cpus=${SCAN_CPUS:-$(( $(nproc) < 8 ? $(nproc) : 8 ))}
scan_memory=${SCAN_MEMORY:-8g}
limit_flags=()
if [[ "$scan_cpus" != 0 ]]; then limit_flags+=(--cpus "$scan_cpus"); fi
if [[ "$scan_memory" != 0 ]]; then limit_flags+=(--memory "$scan_memory" --memory-swap "$scan_memory"); fi

# The first x.y.z in a tool's --version output; empty when the tool is absent or prints no version.
tool_version() {
  command -v "$1" >/dev/null 2>&1 || return 0
  { "$1" --version 2>/dev/null || true; } | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 || true
}

# True when a local binary is exactly the pinned version; says why when one exists but is not used.
use_local() {
  local tool="$1" pinned="$2" found
  found="$(tool_version "$tool")"
  [[ "$found" == "$pinned" ]] && return 0
  if [[ -n "$found" ]] || command -v "$tool" >/dev/null 2>&1; then
    echo "note: local $tool is ${found:-of unknown version}, not the pinned $pinned; using the pinned copy"
  fi
  return 1
}

section 'pnpm install --frozen-lockfile'
"${PNPM[@]}" install --frozen-lockfile

section 'pnpm audit (high and above)'
"${PNPM[@]}" audit --audit-level high

section 'OSV-Scanner'
osv_args=(scan source --config osv-scanner.toml --lockfile pnpm-lock.yaml)
if [[ -f "$CARGO_LOCK" ]]; then
  osv_args+=(--lockfile "$CARGO_LOCK")
else
  echo "note: $CARGO_LOCK not found; scanning pnpm-lock.yaml only"
fi
if use_local osv-scanner "$OSV_VERSION"; then
  osv-scanner "${osv_args[@]}"
else
  # Read-only source mount; the scanner only needs the OSV API.
  docker run --rm "${limit_flags[@]}" --user "$(id -u):$(id -g)" -v "$PWD:/src:ro" -w /src "$OSV_IMAGE" "${osv_args[@]}"
fi

section 'cargo deny'
if [[ ! -f "$CARGO_LOCK" ]]; then
  echo "note: $CARGO_LOCK not found; no Rust dependencies to check yet"
  exit 0
fi
# --locked: the check must see exactly the committed lockfile, never a re-resolved one.
deny_args=(--manifest-path "$CARGO_MANIFEST" --config scripts/deny.toml --locked check advisories bans licenses sources)

if use_local cargo-deny "$CARGO_DENY_VERSION"; then
  cargo-deny "${deny_args[@]}"
  exit 0
fi

if [[ "$(uname -m)" != 'x86_64' ]]; then
  echo "error: cargo-deny $CARGO_DENY_VERSION is not installed and the pinned Docker fallback is x86_64-only" >&2
  exit 1
fi
release="cargo-deny-$CARGO_DENY_VERSION-x86_64-unknown-linux-musl"
tarball="$CACHE_DIR/$release.tar.gz"
if [[ ! -f "$tarball" ]]; then
  mkdir -p "$CACHE_DIR"
  curl --proto '=https' --tlsv1.2 -fsSL -o "$tarball.partial" \
    "https://github.com/EmbarkStudios/cargo-deny/releases/download/$CARGO_DENY_VERSION/$release.tar.gz"
  mv "$tarball.partial" "$tarball"
fi
# Verify a private copy and extract from that same copy, so nothing can swap the file in between; the cached
# binary is never trusted on its own.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$tarball" "$work/$release.tar.gz"
if ! echo "$CARGO_DENY_SHA256  $work/$release.tar.gz" | sha256sum -c --quiet -; then
  rm -f "$tarball"
  echo "error: $tarball does not match the pinned sha256 (removed; rerun to download it again)" >&2
  exit 1
fi
tar -xzf "$work/$release.tar.gz" -C "$work" --strip-components=1 "$release/cargo-deny"
# Readable by the container user even under user-namespace remapping (rootless runtimes).
chmod 0755 "$work"
mkdir -p "$CACHE_DIR/cargo-home"
# RUSTUP_TOOLCHAIN overrides rust-toolchain.toml so rustup never tries to install components as a non-root user.
docker run --rm "${limit_flags[@]}" --user "$(id -u):$(id -g)" \
  -e HOME=/tmp -e CARGO_HOME=/cache/cargo-home -e RUSTUP_TOOLCHAIN=1.99.0 \
  -v "$PWD:/src:ro" -v "$CACHE_DIR:/cache" -v "$work/cargo-deny:/usr/local/bin/cargo-deny:ro" \
  -w /src "$RUST_IMAGE" cargo-deny "${deny_args[@]}"
