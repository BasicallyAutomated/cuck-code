# EL10 builder: the .rpm (AlmaLinux / RHEL / Rocky 10, Fedora 43+) and the native E2E run on EL10's engine.
#
# AlmaLinux 10 + CRB + EPEL: RHEL 10 dropped WebKitGTK from the base OS, EPEL 10 ships webkit2gtk4.1. EPEL's
# minor-version trees disagree (10.2: 2.50.4; the 10.3/10.4 trees still 2.48.3, below the engine floor), so this
# image REFUSES TO BUILD when the webkit2gtk4.1-devel it installed is older than 2.50, and docker/lib/builder.sh
# build-rpm checks it again before every build. Shipping against an older engine is never the fallback.
#
# Supply chain: the base image is pinned by digest; Rust, Node and pnpm come from docker/lib/toolchain.sh. dnf
# packages float with the 10.x updates (security fixes). The image tag in docker/run.sh hashes this file and
# toolchain.sh, so editing either rebuilds it. Built and run only through docker/run.sh (build-rpm, e2e-el10).
#
# EL10 ships no Xvfb: the E2E run uses xwfb-run (Xwayland on a headless Weston) with GDK's X11 backend, so the
# XTest helper (tests/native/xtest/xt.c, libXtst-devel) drives it like the Xvfb run on Ubuntu.

# almalinux:10 (10.2) index digest, image created 2026-10-02 (same pin as the native CI jobs, docs/ci.md).
FROM almalinux:10@sha256:838c2fafefb1a8a0d7f8cdbc3b0551c2a2b1eb0cd87aad6d62aecadb18311f1b

LABEL app-builders="1" \
      app-builders.image="linux-almalinux10"

# The floor every EL10 build must meet (docs/native-builds.md, "EL10 = RPM + EPEL").
ARG WEBKITGTK_FLOOR=2.50

RUN dnf -y install epel-release dnf-plugins-core \
 && (crb enable || dnf config-manager --set-enabled crb) \
 && dnf -y install --setopt=install_weak_deps=False \
      git-core tar xz findutils which file diffutils gcc gcc-c++ make pkgconf-pkg-config rpm-build \
      webkit2gtk4.1-devel gtk3-devel libsoup3-devel librsvg2-devel openssl-devel \
      libXtst-devel libX11-devel \
      xwayland-run xorg-x11-server-Xwayland weston mesa-dri-drivers dejavu-sans-fonts procps-ng \
 && dnf clean all \
 && version=$(rpm -q --qf '%{VERSION}' webkit2gtk4.1-devel) \
 && echo "EPEL webkit2gtk4.1-devel: $version (floor $WEBKITGTK_FLOOR)" \
 && if [ "$(printf '%s\n' "$WEBKITGTK_FLOOR" "$version" | sort -V | head -n 1)" != "$WEBKITGTK_FLOOR" ]; then \
      echo "EPEL webkit2gtk4.1 $version is older than the WebKitGTK $WEBKITGTK_FLOOR floor: refusing to build" >&2; \
      exit 1; \
    fi

COPY lib/toolchain.sh /usr/local/lib/app-builders/toolchain.sh
RUN bash /usr/local/lib/app-builders/toolchain.sh
ARG RUST_TOOLCHAIN
RUN test -n "$RUST_TOOLCHAIN" \
 && test "$(bash /usr/local/lib/app-builders/toolchain.sh --print | sed -n 's/^RUST_TOOLCHAIN=//p')" = "$RUST_TOOLCHAIN"
ENV RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo \
    RUSTUP_TOOLCHAIN=$RUST_TOOLCHAIN \
    PATH=/opt/cargo/bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

WORKDIR /
