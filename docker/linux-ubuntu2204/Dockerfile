# Linux builder: Tauri .deb bundles, Rust checks and the embedded-WebDriver E2E run.
#
# Ubuntu 22.04 on purpose: glibc 2.35 is the floor of every .deb built here (Ubuntu 22.04+/Debian 12+),
# and its WebKitGTK 2.50 (jammy-updates) is the oldest engine we support, so E2E runs on the floor engine.
#
# Supply chain: the base image is pinned by digest; Rust, Node and pnpm come from docker/lib/toolchain.sh
# (version + sha256 / integrity pins, no `curl | sh`). apt packages float with jammy-updates (security
# fixes). The image tag in docker/run.sh hashes this file and toolchain.sh, so editing either rebuilds it.
#
# Build context: docker/ (for lib/toolchain.sh). Built and run only through docker/run.sh (dedicated buildx
# builder, `--build-arg RUST_TOOLCHAIN` from toolchain.sh, --user, caches under ~/.cache/app-builders).
# Nothing here is brand-specific: names come from scripts/brand-env.ts at run time.

# ubuntu:22.04 — index digest, image created 2026-09-24.
FROM ubuntu:22.04@sha256:5ec03bb3441e8b0bf3b4f9cd4629a1ae763010dc3035bb8da3ae6cf026486401

LABEL app-builders="1" \
      app-builders.image="linux-ubuntu2204"

ARG DEBIAN_FRONTEND=noninteractive

# Tauri 2 on Linux needs WebKitGTK 4.1 (+ GTK 3, libsoup 3) headers; rsvg for icon handling; patchelf/file
# for the bundler. Xvfb + xauth run the app headless for E2E; dbus-x11 (`dbus-launch`) is there for
# debugging GTK portals by hand. No appindicator/libxdo: the shell has no tray icon and does not enable
# tauri's `linux-libxdo` feature.
# clang + llvm (llvm-rc) serve `docker/run.sh cargo-check-targets` only: they compile tauri-build's Windows
# version resource and the C/Objective-C helper crates for x86_64-pc-windows-msvc / aarch64-apple-darwin,
# so the Windows- and macOS-only Rust is type-checked and linted here without any SDK (nothing is linked).
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential pkg-config file ca-certificates curl xz-utils git \
      libwebkit2gtk-4.1-dev librsvg2-dev patchelf xdg-utils \
      xvfb xauth dbus-x11 fonts-dejavu-core \
      clang-14 llvm-14 \
 && rm -rf /var/lib/apt/lists/*

# Toolchains live read-only in the image. At run time CARGO_HOME moves to the bind-mounted cache (registry,
# git checkouts) while the proxies in /opt/cargo/bin keep working, and RUSTUP_TOOLCHAIN pins the toolchain
# so rustup never tries to install anything as the (non-root) run-time user.
COPY lib/toolchain.sh /usr/local/lib/app-builders/toolchain.sh
RUN bash /usr/local/lib/app-builders/toolchain.sh
# The channel is not written here: docker/run.sh passes toolchain.sh's own RUST_TOOLCHAIN, and this step
# refuses to build an image whose default toolchain differs from what toolchain.sh installed.
ARG RUST_TOOLCHAIN
RUN test -n "$RUST_TOOLCHAIN" \
 && test "$(bash /usr/local/lib/app-builders/toolchain.sh --print | sed -n 's/^RUST_TOOLCHAIN=//p')" = "$RUST_TOOLCHAIN"
ENV RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo \
    RUSTUP_TOOLCHAIN=$RUST_TOOLCHAIN \
    PATH=/opt/cargo/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

WORKDIR /
