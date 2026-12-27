# Android builder and emulator: the debug APK (`tauri android build`) and the headless emulator smoke on a KVM
# host (docker/run.sh android-build, android-emulator).
#
# Licences (docs/native-builds.md › Android): the Android SDK, NDK, emulator and system image are Google's, under
# the Android Software Development Kit License Agreement, which `sdkmanager --licenses` accepts below on the
# caller's behalf. docker/run.sh refuses to build this image unless the caller accepted it with
# ACCEPT_ANDROID_SDK_LICENSE=1 (passed here as a build argument and checked first). The JDK is Debian's OpenJDK
# (GPL-2.0 with the Classpath Exception), a build tool only: it runs Gradle and never ships. Never publish this
# image: it carries the SDK.
#
# Supply chain: the base image is pinned by digest; Rust, Node and pnpm come from docker/lib/toolchain.sh
# (version + sha256 / integrity pins). The command-line tools are pinned by URL + sha256; every SDK package is
# named by its exact version (sdkmanager checks Google's sha1 from the TLS manifest), and the build fails unless
# each installed revision equals its pin (an unversioned path like `emulator` would otherwise float). Each SDK pin
# was published at least 7 days before it was taken. apt packages float with trixie's security updates. The
# image tag in docker/run.sh hashes this file and toolchain.sh. Built and run only through docker/run.sh.

# debian:13 (trixie) index digest, image created 2026-10-05 (same pin as the xwin-debian13 builder).
FROM debian:13@sha256:913f6706df59a68922d1dd08f78c2476560a8d367897200a6005b00e5f67c2d5

LABEL app-builders="1" \
      app-builders.image="android-debian13"

ARG DEBIAN_FRONTEND=noninteractive
ARG ACCEPT_ANDROID_SDK_LICENSE
RUN test "$ACCEPT_ANDROID_SDK_LICENSE" = 1 \
 || { echo 'android-debian13: accept the Android SDK License Agreement with ACCEPT_ANDROID_SDK_LICENSE=1' >&2; exit 1; }

# Build: gcc/libc6-dev link the host-side build scripts, the JDK runs Gradle, unzip unpacks the SDK.
# Emulator (headless, -no-window): the X/GL/NSS/audio libraries its qemu links even when it shows nothing, and
# procps (pkill) for the harness.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl xz-utils unzip git file gcc libc6-dev openjdk-21-jdk-headless procps \
      libgl1 libegl1 libnss3 libx11-6 libx11-xcb1 libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 \
      libxi6 libxrandr2 libxrender1 libxtst6 libxkbcommon0 libxkbfile1 libdbus-1-3 libpulse0 libasound2t64 \
      libfontconfig1 libfreetype6 libbsd0 libtinfo6 \
 && rm -rf /var/lib/apt/lists/*

COPY lib/toolchain.sh /usr/local/lib/app-builders/toolchain.sh
RUN bash /usr/local/lib/app-builders/toolchain.sh
ARG RUST_TOOLCHAIN
RUN test -n "$RUST_TOOLCHAIN" \
 && test "$(bash /usr/local/lib/app-builders/toolchain.sh --print | sed -n 's/^RUST_TOOLCHAIN=//p')" = "$RUST_TOOLCHAIN"
ENV RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo \
    RUSTUP_TOOLCHAIN=$RUST_TOOLCHAIN \
    PATH=/opt/cargo/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# The emulator runs x86_64 images (KVM); arm64 is what phones run (docker/run.sh android-build --target aarch64).
RUN rustup target add --toolchain "$RUST_TOOLCHAIN" x86_64-linux-android aarch64-linux-android \
 && rm -rf /opt/cargo/registry /opt/cargo/git \
 && chmod -R a+rX /opt/rustup /opt/cargo

# Android command-line tools 19.0 (build 13114758, published 2025-03-12; sha1 as in Google's repository
# manifest). Not 20.0 or later: from there `sdkmanager` / `avdmanager` are wrappers around the new `android` CLI,
# which collects usage data unless every call opts out; a build container must not phone home.
ARG CMDLINE_TOOLS_BUILD=13114758
ARG CMDLINE_TOOLS_SHA256=7ec965280a073311c339e571cd5de778b9975026cfcbe79f2b1cdcb1e15317ee
# Exact SDK packages and the revision each must install as (path=revision), with their publish dates:
# platform-tools 37.0.1 (2026-07-30), platforms;android-37.0 r2 (2026-06-04: the compileSdk of the project
# `tauri android init` writes) and platforms;android-36 r2 (2025-04-17: Tauri's own Android library compiles
# against it), build-tools 36.0.0 (2025-03-13), NDK r29 (2025-10-06), emulator 37.2.12
# (2026-10-01, stable channel) and the AOSP x86_64 android-36 system image r2 (2025-12-15; AOSP rather than Google
# APIs: the app needs no Play services, and it is half the size). The SDK is read-only at run time, so a package
# Gradle would fetch on its own fails the build instead ("The SDK directory is not writable"): add it here.
ARG ANDROID_PACKAGES="platform-tools=37.0.1 platforms;android-37.0=2 platforms;android-36=2 build-tools;36.0.0=36.0.0 ndk;29.0.14206865=29.0.14206865 emulator=37.2.12 system-images;android-36;default;x86_64=2"
ENV ANDROID_HOME=/opt/android-sdk \
    NDK_HOME=/opt/android-sdk/ndk/29.0.14206865 \
    JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
COPY android-debian13/install-sdk.sh /usr/local/lib/app-builders/install-sdk.sh
RUN bash /usr/local/lib/app-builders/install-sdk.sh "$CMDLINE_TOOLS_BUILD" "$CMDLINE_TOOLS_SHA256" $ANDROID_PACKAGES
ENV PATH=/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:/opt/android-sdk/emulator:$PATH

WORKDIR /
