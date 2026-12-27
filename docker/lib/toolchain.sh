#!/usr/bin/env bash
# Where the build toolchain is pinned: Rust (rustup-init by version + sha256, never `curl | sh`), Node
# (official tarball + sha256) and pnpm (npm tarball + registry integrity). Consumers:
#   - docker/linux-ubuntu2204/Dockerfile installs from here and takes RUSTUP_TOOLCHAIN from RUST_TOOLCHAIN
#     (docker/run.sh passes it as a build arg; the Dockerfile has no version literal);
#   - CI jobs that build inside stock distro containers (the almalinux:10 RPM job) run it as is;
#   - CI host jobs (macOS/Windows bundles, docs/ci.md) install this exact NODE_VERSION.
# The one other copy is the Rust channel in rust-toolchain.toml (rustup on hosts and CI runners needs it
# there); `docker/run.sh rust-check` fails while the two differ. pnpm's version must equal package.json
# `packageManager` (pnpm/action-setup reads that).
#
#   toolchain.sh               install everything under /opt (run as root)
#   toolchain.sh --cargo-xwin  install cargo-xwin into /opt/cargo/bin (after the above; the Windows cross-builder
#                              docker/xwin-debian13 only)
#   toolchain.sh --print       print the pins (KEY=value), e.g. for consistency checks
#
# Afterwards: RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo RUSTUP_TOOLCHAIN=$RUST_TOOLCHAIN and
# PATH=/opt/cargo/bin:/opt/node/bin:$PATH. Bump a pin only to a release at least 7 days old.
set -euo pipefail

# rustup 1.29.1 (2026-09-01), x86_64-unknown-linux-gnu.
readonly RUSTUP_VERSION=1.29.1
readonly RUSTUP_SHA256=dda7234360b7f578ca8b0ddcb80145646fa61a67c1720a5abc7051b35c9fcb71
# rust-toolchain.toml: channel + exactly its components.
readonly RUST_TOOLCHAIN=1.99.0
readonly RUST_COMPONENTS=rustfmt,clippy
# Std for `docker/run.sh cargo-check-targets` only (no SDKs or linkers come with it): the desktop targets
# built elsewhere, and the mobile spike's (Android, iOS: `tauri android|ios init` is a later milestone).
readonly RUST_CHECK_TARGETS='x86_64-pc-windows-msvc aarch64-apple-darwin aarch64-linux-android aarch64-apple-ios'
# Node 24.21.0 LTS (2026-09-07), linux-x64 tarball.
readonly NODE_VERSION=24.21.0
readonly NODE_SHA256=fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6
# pnpm = package.json `packageManager`; sha512 integrity as published by the npm registry.
readonly PNPM_VERSION=10.34.6
readonly PNPM_INTEGRITY='sha512-fhrmaoOpFDwRjMGUTzfMTyuKzd7aSwAc+niQj25G5F4VKSc5ymydAmQmzHV+kxjMmMVVHWoWwWUJewAouoe05g=='
# cargo-xwin 0.23.1 (2026-08-13), the release's x86_64-unknown-linux-musl binary (static). It downloads the
# MSVC CRT and Windows SDK at build time, which requires accepting Microsoft's license: docker/run.sh refuses
# the Windows builds unless ACCEPT_MSVC_LICENSE=1. Nothing Microsoft ships is in any image.
readonly CARGO_XWIN_VERSION=0.23.1
readonly CARGO_XWIN_SHA256=c492c6dfb7e5ac0eee586b796e0fc950ba13077e7f0bbb046f445d71790d5360

if [[ "${1:-}" == --print ]]; then
  for key in RUSTUP_VERSION RUST_TOOLCHAIN RUST_COMPONENTS RUST_CHECK_TARGETS NODE_VERSION PNPM_VERSION \
    CARGO_XWIN_VERSION; do
    printf '%s=%s\n' "$key" "${!key}"
  done
  exit 0
fi

[[ "$(uname -sm)" == 'Linux x86_64' ]] || {
  echo "toolchain.sh: pins exist for Linux x86_64 only (got $(uname -sm))" >&2
  exit 1
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fetch() { curl --proto '=https' --tlsv1.2 -fsSL --retry 3 -o "$1" "$2"; }
verify() { echo "$2  $1" | sha256sum -c --quiet - || { echo "toolchain.sh: checksum mismatch for $1" >&2; exit 1; }; }

if [[ "${1:-}" == --cargo-xwin ]]; then
  [[ -d /opt/cargo/bin ]] || { echo 'toolchain.sh: run it without arguments first (Rust under /opt)' >&2; exit 1; }
  fetch "$work/cargo-xwin.tar.gz" \
    "https://github.com/rust-cross/cargo-xwin/releases/download/v$CARGO_XWIN_VERSION/cargo-xwin-v$CARGO_XWIN_VERSION.x86_64-unknown-linux-musl.tar.gz"
  verify "$work/cargo-xwin.tar.gz" "$CARGO_XWIN_SHA256"
  tar -xzf "$work/cargo-xwin.tar.gz" -C /opt/cargo/bin --no-same-owner cargo-xwin
  chmod a+rx /opt/cargo/bin/cargo-xwin
  /opt/cargo/bin/cargo-xwin --version
  exit 0
fi

export RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo
fetch "$work/rustup-init" "https://static.rust-lang.org/rustup/archive/$RUSTUP_VERSION/x86_64-unknown-linux-gnu/rustup-init"
verify "$work/rustup-init" "$RUSTUP_SHA256"
chmod +x "$work/rustup-init"
"$work/rustup-init" -y --no-modify-path --profile minimal \
  --default-toolchain "$RUST_TOOLCHAIN" --component "$RUST_COMPONENTS"
# shellcheck disable=SC2086 # word splitting of the target list is intended
/opt/cargo/bin/rustup target add --toolchain "$RUST_TOOLCHAIN" $RUST_CHECK_TARGETS
# Registry/git caches belong to the run-time CARGO_HOME (a cache mount), not the image.
rm -rf /opt/cargo/registry /opt/cargo/git
chmod -R a+rX /opt/rustup /opt/cargo

fetch "$work/node.tar.xz" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz"
verify "$work/node.tar.xz" "$NODE_SHA256"
mkdir -p /opt/node
tar -xJf "$work/node.tar.xz" -C /opt/node --strip-components=1 --no-same-owner
export PATH="/opt/node/bin:$PATH"

# `npm pack` downloads the tarball; its hash must equal the pinned integrity before anything is installed.
(cd "$work" && npm pack --silent "pnpm@$PNPM_VERSION" >/dev/null)
actual=$(node -e 'const c=require("node:crypto"),f=require("node:fs");process.stdout.write("sha512-"+c.createHash("sha512").update(f.readFileSync(process.argv[1])).digest("base64"))' "$work/pnpm-$PNPM_VERSION.tgz")
[[ "$actual" == "$PNPM_INTEGRITY" ]] || {
  echo "toolchain.sh: pnpm integrity mismatch ($actual)" >&2
  exit 1
}
npm install --global --no-audit --no-fund --loglevel=error "$work/pnpm-$PNPM_VERSION.tgz"
rm -rf "${HOME:-/root}/.npm"

/opt/cargo/bin/rustc --version
node --version
echo "pnpm $(pnpm --version)"
