#!/bin/bash
# A5.4's named proof (lane cc76), for a Linux rig (rq): the Rust host's format, lints and tests, then the language-
# server parity suite on BOTH hosts (Node in process and wired, Rust over stdio), the tool-host conformance suite with
# the Rust binary required, and every mutant (TypeScript and Rust) against the parity suite.
set -u
cd "$(dirname "$0")/../../.."
[ -d "$HOME/.nvm/versions/node/v24.18.1/bin" ] && export PATH="$HOME/.nvm/versions/node/v24.18.1/bin:$PATH"
[ -d "$HOME/.cargo/bin" ] && export PATH="$HOME/.cargo/bin:$PATH"
# A rig with no Rust toolchain (the quieter Linux VM runs Rust only in its Docker builder) stops here, loudly.
command -v cargo >/dev/null || { echo "t1: no cargo on this rig; run it where Rust is installed (the main build host, the WSL rig)"; exit 2; }
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/.lane-target}"
echo "host: $(hostname) node: $(node --version) cargo: $(cargo --version)"
status=0
step() { echo "== $*"; "$@" || { echo "FAILED: $*"; status=1; }; }
( cd src-tauri && step cargo fmt -p app-tool-host --check )
( cd src-tauri && step cargo clippy --locked -p app-tool-host --all-targets -- -D warnings )
( cd src-tauri && step cargo test --locked -p app-tool-host )
( cd src-tauri && step cargo build --locked -p app-tool-host --bin tool-host )
export TOOL_HOST_RUST_BIN="$CARGO_TARGET_DIR/debug/tool-host"
step env REQUIRE_RUST_HOST=1 pnpm exec vitest run --project node tests/parity/lsp packages/tool-host
step node tests/parity/lsp/mutants.ts --rust "$CARGO_TARGET_DIR"
echo "t1: exit $status"
exit $status
