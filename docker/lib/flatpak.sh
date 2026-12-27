#!/usr/bin/env bash
# In-container half of `docker/run.sh flatpak-build` and `docker/run.sh flatpak-el9`. Runs as root in a privileged
# throwaway container (bubblewrap and flatpak-builder need namespaces), the repo mounted read-only at its host path
# (the working directory) except artifacts/flatpak and test-results, which are handed back to OWNER (uid:gid of
# the caller) when the script ends. Env: BRAND_BINARY, BRAND_FLATPAK_ID, BRAND_FLATPAK_BUNDLE (scripts/brand-env.ts).
#
#   flatpak.sh build [--e2e]
#                           (ghcr.io/flathub-infra/flatpak-github-actions:gnome-51) the release Flatpak from
#                           artifacts/linux/*.deb (packaging/flatpak/app.flatpak.yml, finish-args gate); with
#                           --e2e also an E2E Flatpak (id <flatpak id>.e2e) repackaging the E2E build
#                           (src-tauri/target/debug) with the same runtime and finish-args → artifacts/flatpak/
#   flatpak.sh el9 [--no-e2e | wdio args]
#                           (almalinux:9) EL9's own flatpak (1.12.9) installs both bundles (the GNOME 51 runtime
#                           comes from Flathub), then, under Xvfb with a session bus: app-ready INSIDE the sandbox
#                           (`flatpak run`, as an unprivileged user), and WebdriverIO against the sandboxed E2E app
#                           (default: chat.e2e.ts's send → stream → stop suite; --no-e2e: app-ready only, for
#                           release builds, which have no E2E bundle); it builds the XTest and GTK drag helpers
#                           (tests/native/xtest) for the real-input specs (desktop-input.e2e.ts)
#
# WebKitGTK runs with the container settings used everywhere (WEBKIT_DISABLE_DMABUF_RENDERER=1,
# WEBKIT_DISABLE_COMPOSITING_MODE=1, LIBGL_ALWAYS_SOFTWARE=1, NO_AT_BRIDGE=1), passed into the sandbox with --env.
set -euo pipefail

: "${BRAND_BINARY:?}" "${BRAND_FLATPAK_ID:?}" "${BRAND_FLATPAK_BUNDLE:?}" "${OWNER:?uid:gid of the caller}"

readonly OUT=artifacts/flatpak
# flatpak-builder's state and OSTree repo; FLATPAK_WORK_DIR moves them off the checkout's disk (OSTree refuses to
# write once its filesystem is under 3 % free), see APP_BUILDERS_FLATPAK_WORK in docker/run.sh.
readonly WORK=${FLATPAK_WORK_DIR:-$OUT}/work
readonly E2E_ID="$BRAND_FLATPAK_ID.e2e"
readonly E2E_BUNDLE="${BRAND_FLATPAK_BUNDLE%.flatpak}-e2e.flatpak"
readonly FLATHUB=https://dl.flathub.org/repo/flathub.flatpakrepo
readonly HEADLESS_ENV=(WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1)

section() { printf '\n== %s\n' "$*" >&2; }
fail() {
  printf 'flatpak: FAIL: %s\n' "$*" >&2
  exit 1
}
hand_back() { chown -R "$OWNER" "$OUT" test-results 2>/dev/null || true; }
trap hand_back EXIT

# `--env=K=V` for each headless setting: what the sandboxed app needs, whatever flatpak filters from the caller.
sandbox_env() {
  local kv
  for kv in "${HEADLESS_ENV[@]}"; do printf -- '--env=%s\n' "$kv"; done
}

build() {
  local manifest=packaging/flatpak/app.flatpak.yml with_e2e=false
  case ${1:-} in
    '') ;;
    --e2e) with_e2e=true ;;
    *) fail "build: unknown argument '$1' (usage: build [--e2e])" ;;
  esac
  section "flatpak $(flatpak --version | cut -d' ' -f2), $(flatpak-builder --version)"
  bash docker/lib/check-flatpak-finish-args.sh "$manifest"
  rm -rf "$WORK"
  mkdir -p "$WORK/release" "$WORK/e2e"

  section 'release Flatpak: repackages artifacts/linux/*.deb'
  local -a debs
  mapfile -t debs < <(find artifacts/linux -maxdepth 1 -name '*.deb' -print | sort)
  ((${#debs[@]} == 1)) || fail "expected one .deb in artifacts/linux (found ${#debs[@]})"
  cp packaging/flatpak/* "$WORK/release/"
  cp "${debs[0]}" "$WORK/release/app.deb"
  flatpak-builder --disable-rofiles-fuse --force-clean --state-dir="$WORK/state" --repo="$WORK/repo" \
    "$WORK/release/build" "$WORK/release/app.flatpak.yml"
  flatpak build-bundle --runtime-repo="$FLATHUB" "$WORK/repo" "$OUT/$BRAND_FLATPAK_BUNDLE" "$BRAND_FLATPAK_ID"

  # No smoke here: `flatpak-builder --run` cannot run in this image (it mounts the build read-only through
  # rofiles-fuse, spawned on the host through the org.freedesktop.Flatpak portal, which a container lacks). The
  # app-ready smoke runs on a real Flatpak host instead: `flatpak.sh el9`, with the installed bundle.
  if [[ $with_e2e == false ]]; then
    rm -rf "$WORK"
    ls -l "$OUT" >&2
    return
  fi
  section "E2E Flatpak ($E2E_ID): repackages the E2E build, same runtime and finish-args"
  local app="src-tauri/target/debug/$BRAND_BINARY"
  [[ -x $app ]] || fail "no E2E build at $app (docker/run.sh e2e-linux builds it)"
  cp "$app" "$WORK/e2e/e2e-app"
  {
    sed -n '/^runtime:/p; /^runtime-version:/p; /^sdk:/p; /^command:/p' "$manifest"
    echo "id: $E2E_ID"
    # The release manifest's finish-args block, verbatim (the gate above checked it).
    awk '/^finish-args:/ { inside = 1; print; next } inside && /^[^[:space:]-]/ { inside = 0 } inside { print }' "$manifest"
    cat <<EOF
modules:
  - name: e2e
    buildsystem: simple
    build-options:
      no-debuginfo: true
    sources:
      - type: file
        path: e2e-app
    build-commands:
      - install -Dm755 e2e-app /app/bin/$BRAND_BINARY
EOF
  } >"$WORK/e2e/e2e.flatpak.yml"
  flatpak-builder --disable-rofiles-fuse --force-clean --state-dir="$WORK/state" --repo="$WORK/repo" \
    "$WORK/e2e/build" "$WORK/e2e/e2e.flatpak.yml"
  flatpak build-bundle --runtime-repo="$FLATHUB" "$WORK/repo" "$OUT/$E2E_BUNDLE" "$E2E_ID"
  rm -rf "$WORK"
  ls -l "$OUT" >&2
}

el9() {
  local with_e2e=true
  if [[ ${1:-} == --no-e2e ]]; then
    with_e2e=false
    shift
  fi
  section 'EL9 host: flatpak, Xvfb, a session bus'
  dnf -y -q install --setopt=install_weak_deps=False flatpak xorg-x11-server-Xvfb xorg-x11-xauth mesa-dri-drivers \
    dejavu-sans-fonts procps-ng util-linux dbus-daemon dbus-tools which gcc pkgconf-pkg-config libXtst-devel \
    gtk3-devel >/dev/null
  echo "$(. /etc/os-release && echo "$PRETTY_NAME"), $(rpm -q flatpak), $(rpm -q bubblewrap)"
  [[ -x /opt/node/bin/node ]] || fail 'no Node at /opt/node (docker/run.sh mounts the builder image'"'"'s)'

  section 'install both bundles (the GNOME 51 runtime from Flathub)'
  flatpak remote-add --if-not-exists flathub "$FLATHUB"
  # The installation (a named volume) keeps the runtime between runs; the apps are always this run's bundles.
  flatpak uninstall -y --noninteractive "$BRAND_FLATPAK_ID" "$E2E_ID" >/dev/null 2>&1 || true
  flatpak install -y --noninteractive --bundle "$OUT/$BRAND_FLATPAK_BUNDLE"
  if [[ $with_e2e == true ]]; then flatpak install -y --noninteractive --bundle "$OUT/$E2E_BUNDLE"; fi
  flatpak info "$BRAND_FLATPAK_ID" | sed -n '/Runtime:/p; /Version:/p; /Commit:/p'
  flatpak info org.gnome.Platform//51 | sed -n '/Commit:/p'

  # The app runs as an unprivileged user (as a desktop user would), each command with its own session bus, as a
  # desktop session provides (flatpak run and the sandboxed GLib/WebKitGTK expect one).
  id smoke >/dev/null 2>&1 || useradd --create-home --shell /bin/bash smoke
  local -a env_args
  mapfile -t env_args < <(sandbox_env)

  section "app-ready inside the sandbox: flatpak run $BRAND_FLATPAK_ID"
  bash docker/lib/smoke-linux.sh launch -- dbus-run-session -- flatpak run "${env_args[@]}" "$BRAND_FLATPAK_ID"

  if [[ $with_e2e == false ]]; then return; fi
  section "WebdriverIO against the sandboxed E2E app (flatpak run $E2E_ID)"
  # The service starts E2E_APP with TAURI_WEBDRIVER_PORT in its environment; the launcher passes it into the
  # sandbox explicitly (--share=network: the app's loopback is the container's). WebdriverIO runs as the caller's
  # uid, so test-results stay theirs.
  local launcher=/usr/local/bin/e2e-flatpak-app uid=${OWNER%%:*}
  printf '%s\n' '#!/bin/sh' \
    "exec flatpak run --env=TAURI_WEBDRIVER_PORT=\"\$TAURI_WEBDRIVER_PORT\" ${env_args[*]} $E2E_ID \"\$@\"" >"$launcher"
  chmod 0755 "$launcher"
  getent passwd "$uid" >/dev/null || useradd --create-home --uid "$uid" --shell /bin/bash e2e
  local user runtime=/tmp/xdg-runtime-e2e
  user=$(getent passwd "$uid" | cut -d: -f1)
  install -d -m 0700 -o "$uid" "$runtime"
  # Real input outside the sandbox, as a person's (tests/native/real-input.ts): XTest, and a GTK 3 file drag (what
  # Nautilus offers: `text/uri-list` with host paths), so the drop specs prove the sandbox can read a dropped file.
  gcc -O2 -Wall -Wextra -Werror -o /usr/local/bin/native-xtest tests/native/xtest/xt.c -lXtst -lX11
  # shellcheck disable=SC2046 # pkg-config prints several flags, split on purpose
  gcc -O2 -Wall -Wextra -Werror -o /usr/local/bin/native-dragsrc tests/native/xtest/dragsrc.c \
    $(pkg-config --cflags --libs gtk+-3.0)
  local -a wdio_args=("$@")
  if ((${#wdio_args[@]} == 0)); then
    wdio_args=(--spec tests/native/specs/chat.e2e.ts --mochaOpts.grep 'native chat: send, stream')
  fi
  runuser -u "$user" -- env HOME="$(getent passwd "$uid" | cut -d: -f6)" XDG_RUNTIME_DIR="$runtime" \
    PATH="/opt/node/bin:$PATH" "${HEADLESS_ENV[@]}" E2E_APP="$launcher" NATIVE_SANDBOX=flatpak \
    NATIVE_XTEST=/usr/local/bin/native-xtest NATIVE_DRAGSRC=/usr/local/bin/native-dragsrc \
    xvfb-run --auto-servernum --server-args='-screen 0 1280x800x24' \
    dbus-run-session -- node_modules/.bin/wdio run tests/native/wdio.conf.ts "${wdio_args[@]}"
}

cmd="${1:?usage: flatpak.sh build [--e2e] | el9 [wdio args]}"
shift
case "$cmd" in
  build) build "$@" ;;
  el9) el9 "$@" ;;
  *) fail "unknown command '$cmd'" ;;
esac
