# Windows cross-builder: the per-user NSIS installer and the portable E2E build for x86_64-pc-windows-msvc,
# built on Linux with cargo-xwin (docker/run.sh build-windows, build-windows-e2e).
#
# Debian 13 on purpose, not the ubuntu:22.04 Linux builder: a Windows binary has no glibc floor, and this needs
# a current LLVM (clang/lld-link 19: lld 14 cannot read the PDB records of the current MSVC CRT) and NSIS 3.11
# (tauri-bundler's installer script includes Win\RestartManager.nsh, which NSIS 3.08 lacks). No WebKitGTK: the
# app links WebView2, whose loader is in the webview2-com crates.
#
# The MSVC CRT and Windows SDK are NOT in this image: cargo-xwin downloads them from Microsoft at build time into
# a cache outside the repo (<cache root>/xwin), which requires accepting Microsoft's license (docker/run.sh
# refuses unless ACCEPT_MSVC_LICENSE=1). Never publish that cache.
#
# Supply chain: the base image is pinned by digest; Rust, Node, pnpm and cargo-xwin come from
# docker/lib/toolchain.sh (version + sha256 / integrity pins). apt packages float with trixie's security updates.
# The image tag in docker/run.sh hashes this file and toolchain.sh. Built and run only through docker/run.sh.

# debian:13 (trixie) index digest, image created 2026-10-05 (same pin as the smoke-deb image in docker/run.sh).
FROM debian:13@sha256:913f6706df59a68922d1dd08f78c2476560a8d367897200a6005b00e5f67c2d5

LABEL app-builders="1" \
      app-builders.image="xwin-debian13"

ARG DEBIAN_FRONTEND=noninteractive

# gcc/libc6-dev link the host-side build scripts; clang-cl compiles the target's few C bits, lld-link links,
# llvm-lib/llvm-rc archive and compile the version resource; makensis builds the installer. cargo-xwin's
# clang-cl backend is the one that fetches the CRT/SDK from Microsoft (xwin); its `clang` backend would download
# a third-party repackaged sysroot instead. Debian ships no clang-cl name: clang picks its MSVC-compatible
# driver from argv[0], so a symlink is the whole of it. The loop proves every tool name.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl xz-utils git file gcc libc6-dev \
      clang lld llvm nsis \
 && rm -rf /var/lib/apt/lists/* \
 && ln -s "$(readlink -f /usr/bin/clang)" /usr/local/bin/clang-cl \
 && clang-cl --version \
 && for tool in clang-cl lld-link llvm-lib llvm-rc makensis; do command -v "$tool" >/dev/null || exit 1; done \
 && test -f /usr/share/nsis/Include/Win/RestartManager.nsh

COPY lib/toolchain.sh /usr/local/lib/app-builders/toolchain.sh
RUN bash /usr/local/lib/app-builders/toolchain.sh \
 && bash /usr/local/lib/app-builders/toolchain.sh --cargo-xwin
ARG RUST_TOOLCHAIN
RUN test -n "$RUST_TOOLCHAIN" \
 && test "$(bash /usr/local/lib/app-builders/toolchain.sh --print | sed -n 's/^RUST_TOOLCHAIN=//p')" = "$RUST_TOOLCHAIN"
ENV RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo \
    RUSTUP_TOOLCHAIN=$RUST_TOOLCHAIN \
    PATH=/opt/cargo/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

WORKDIR /
