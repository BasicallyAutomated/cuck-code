#!/usr/bin/env bash
# Linux smoke for SHIPPED artifacts: the app must start and log exactly one app-ready line reporting
# api=ready markdown=ready csp_violations=0 within 60 s (src/platform/tauri/app-ready.ts).
#
#   smoke-linux.sh install <file.deb|file.rpm>   install into THIS (fresh, root) container from the package's
#                                                declared dependencies, require `ldd` to resolve every
#                                                library, then launch the installed binary as an
#                                                unprivileged user
#   smoke-linux.sh install-must-fail <file.rpm>  the NEGATIVE install (EL9): the package manager must refuse
#                                                the package (no WebKitGTK 4.1 there), with the unresolved
#                                                dependencies printed; installing it is the failure
#   smoke-linux.sh launch -- <command...>        just launch a command (e.g. `flatpak run …`)
#
# Env: BRAND_BINARY (installed binary name, from scripts/brand-env.ts). Display: Xvfb when present
# (Ubuntu/Debian/Fedora), else xwfb-run on Weston (EL10 ships no Xvfb). WebKitGTK runs with the container
# settings used everywhere (no DMA-BUF renderer, no compositing, software GL, no accessibility bus).
#
# Harness tools the script itself needs (runuser, pkill, ldd, useradd) come from the base image or are
# installed next to the package (stock debian images have no procps; stock almalinux:10 only util-linux-core).
# Run through docker/run.sh smoke-deb / smoke-rpm (the distro matrix) and in the Flatpak checks; what has run
# where: docs/native-builds.md.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=docker/lib/app-ready.sh
. "$here/app-ready.sh"

readonly READY_TIMEOUT_S=60
readonly LOG=/tmp/app-smoke.log
readonly HEADLESS_ENV=(WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1)

fail() {
  printf 'smoke: FAIL: %s\n' "$*" >&2
  if [[ -s "$LOG" ]]; then
    printf -- '--- app output (tail) ---\n' >&2
    tail -n 60 "$LOG" >&2
  fi
  exit 1
}

install_package() {
  local package=$1
  case "$package" in
    *.deb)
      export DEBIAN_FRONTEND=noninteractive
      apt-get update -qq
      # --no-install-recommends: the declared Depends alone must be enough.
      apt-get install -y -qq --no-install-recommends "$package" xvfb xauth >/dev/null
      # procps (pkill) is a harness tool: the stock debian images ship without it.
      command -v pkill >/dev/null 2>&1 || apt-get install -y -qq --no-install-recommends procps >/dev/null
      dpkg-query -W -f='installed ${Package} ${Version}\n' "$(dpkg-deb --field "$package" Package)"
      dpkg-query -W -f='engine ${Package} ${Version}\n' 'libwebkit2gtk-4.1-0'
      ;;
    *.rpm)
      enable_epel
      # util-linux (runuser) and procps-ng (pkill) are harness tools: the stock almalinux:10 image ships only
      # util-linux-core, and nothing the package pulls in adds them.
      dnf -y -q install --setopt=install_weak_deps=False "$package" mesa-dri-drivers xorg-x11-xauth \
        util-linux procps-ng
      command -v Xvfb >/dev/null 2>&1 || dnf -y -q install xorg-x11-server-Xvfb ||
        dnf -y -q install xwayland-run xorg-x11-server-Xwayland weston
      rpm -q --qf 'installed %{NAME} %{VERSION}-%{RELEASE}\n' "$(rpm -qp --qf '%{NAME}' "$package")"
      rpm -q --qf 'engine %{NAME} %{VERSION}-%{RELEASE}\n' webkit2gtk4.1
      ;;
    *) fail "unknown package type: $package" ;;
  esac
}

# EL (AlmaLinux, Rocky, RHEL): WebKitGTK 4.1 comes from EPEL, some of its dependencies from CRB (on by default on
# AlmaLinux; `crb enable` covers RHEL/Rocky). Fedora has it in its own repositories (and also ships an
# /etc/redhat-release, so the distro is read from os-release).
enable_epel() {
  local id='' like=''
  # shellcheck disable=SC1091 # os-release is the container's own
  . /etc/os-release
  id=${ID:-}
  like=${ID_LIKE:-}
  [[ $id != fedora && " $id $like " == *' rhel '* ]] || return 0
  rpm -q epel-release >/dev/null 2>&1 || dnf -y -q install epel-release dnf-plugins-core
  crb enable >/dev/null 2>&1 || dnf config-manager --set-enabled crb >/dev/null 2>&1 || true
  echo "$PRETTY_NAME: EPEL $(rpm -q --qf '%{VERSION}-%{RELEASE}' epel-release) + CRB"
}

# The negative install: on a distro the package does not target (EL9), dnf must refuse it for its unresolvable
# dependencies — even with EPEL and CRB enabled, as a site that uses them would have.
install_must_fail() {
  local package=$1 log=/tmp/install-must-fail.log status=0
  [[ $package == *.rpm ]] || fail "install-must-fail takes an .rpm (got $package)"
  enable_epel
  dnf -y --setopt=install_weak_deps=False install "$package" >"$log" 2>&1 || status=$?
  if ((status == 0)); then
    rpm -qa 'webkit2gtk*' >&2
    fail "dnf installed $(basename "$package") on $(. /etc/os-release && echo "$PRETTY_NAME"): it must be refused there"
  fi
  echo "dnf refused $(basename "$package") (exit $status), as it must:"
  grep -E 'nothing provides|requires|conflicts|Problem' "$log" | sed 's/^/  /' | head -n 20
  grep -q 'nothing provides' "$log" || fail 'dnf failed, but not for an unresolvable dependency (see above)'
  echo 'smoke: PASS (negative install)'
}

# Prints the display wrapper for this distro (an array literal, one word per line).
display_wrapper() {
  if command -v xvfb-run >/dev/null 2>&1; then
    printf '%s\n' xvfb-run --auto-servernum '--server-args=-screen 0 1280x800x24'
  elif command -v xwfb-run >/dev/null 2>&1; then
    printf '%s\n' xwfb-run -c weston --
  else
    fail 'no headless display (need xvfb-run or xwfb-run)'
  fi
}

# Starts "$@" in the background with the headless env, logging to $LOG; sets $launcher.
start_app() {
  local -a wrapper
  mapfile -t wrapper < <(display_wrapper)
  : >"$LOG"
  if [[ $(id -u) == 0 ]] && id smoke >/dev/null 2>&1; then
    # Checked here so a missing tool reads as such, not as "the app exited before app-ready".
    command -v runuser >/dev/null 2>&1 || fail 'runuser (util-linux) is missing: cannot drop root for the app'
    # The log stays root-owned: root opens it and the app only inherits the descriptor (with
    # fs.protected_regular, even root may not reopen another user's file in sticky /tmp).
    runuser -u smoke -- env HOME=/home/smoke XDG_RUNTIME_DIR="$runtime_dir" "${HEADLESS_ENV[@]}" \
      "${wrapper[@]}" "$@" >>"$LOG" 2>&1 &
  else
    env "${HEADLESS_ENV[@]}" "${wrapper[@]}" "$@" >>"$LOG" 2>&1 &
  fi
  launcher=$!
}

stop_app() {
  if ! command -v pkill >/dev/null 2>&1; then
    # Only reachable when the install step failed before procps-ng was installed; the container is
    # throwaway, so leftovers die with it.
    [[ -z "${launcher:-}" ]] || kill -KILL "$launcher" >/dev/null 2>&1 || true
    return 0
  fi
  if id smoke >/dev/null 2>&1; then pkill -KILL -u smoke >/dev/null 2>&1 || true; fi
  if [[ -n "${launcher:-}" ]]; then pkill -KILL -P "$launcher" >/dev/null 2>&1 || true; fi
}

mode="${1:?usage: smoke-linux.sh install <package> | install-must-fail <package> | launch -- <command...>}"
shift
runtime_dir=/tmp/xdg-runtime-smoke
launcher=''
trap stop_app EXIT

case "$mode" in
  install)
    package="${1:?package file}"
    : "${BRAND_BINARY:?installed binary name (scripts/brand-env.ts)}"
    echo "== install $(basename "$package") (declared dependencies only)"
    install_package "$package"
    bin=$(command -v "$BRAND_BINARY") || fail "$BRAND_BINARY is not on PATH after installing the package"
    echo "== ldd $bin"
    missing=$(ldd "$bin" | grep 'not found' || true)
    [[ -z "$missing" ]] || fail "unresolved shared libraries:"$'\n'"$missing"
    echo 'all shared libraries resolve'
    # Local mode's engine (scripts/native/engine-bundle.ts): the pinned Node next to the binary, the server tree in
    # the resources. A package that carries it must start it and reach it from the UI (engine=ready).
    if [[ -x "$bin-node" ]]; then
      export APP_READY_ENGINE=1
      # The files of the package that installed the binary (whatever the package is called).
      if command -v dpkg >/dev/null 2>&1; then
        engine_entry=$(dpkg -L "$(dpkg -S "$bin" | cut -d: -f1)")
      else
        engine_entry=$(rpm -ql "$(rpm -qf --qf '%{NAME}' "$bin")")
      fi
      engine_entry=$(grep -m1 '/engine/boot\.ts$' <<<"$engine_entry") || fail 'the engine runtime is installed, its tree is not'
      echo "== engine: $("$bin-node" --version) at $bin-node, entry $engine_entry"
    fi
    if [[ $(id -u) == 0 ]]; then
      id smoke >/dev/null 2>&1 || useradd --create-home --shell /bin/bash smoke
      install -d -m 0700 -o smoke -g smoke "$runtime_dir"
    fi
    # The installed runtime runs the installed (read-only) tree the way the launcher does, as the unprivileged user,
    # with the engine's own output on failure (the app drops it): scripts/native/engine-smoke.ts, mounted by
    # docker/run.sh at /smoke-engine.
    if [[ ${APP_READY_ENGINE:-} == 1 && -f /smoke-engine/engine-smoke.ts ]]; then
      echo "== engine-smoke on the installed tree"
      as_smoke=()
      [[ $(id -u) != 0 ]] || as_smoke=(runuser -u smoke -- env HOME=/home/smoke)
      engine_out=$("${as_smoke[@]}" "$bin-node" /smoke-engine/engine-smoke.ts --node "$bin-node" \
        --tree "$(dirname "$engine_entry")" 2>&1) || true
      echo "$engine_out"
      grep -q '^engine-smoke: PASS' <<<"$engine_out" || fail 'the installed engine does not start (engine-smoke above)'
    fi
    echo "== launch $bin (≤ ${READY_TIMEOUT_S} s for app-ready)"
    start_app "$bin"
    ;;
  install-must-fail)
    install_must_fail "${1:?package file}"
    exit 0
    ;;
  launch)
    [[ "${1:-}" == -- ]] && shift
    (($# > 0)) || fail 'launch needs a command'
    # A caller that created the `smoke` user (the Flatpak checks) gets the command run as that user.
    if [[ $(id -u) == 0 ]] && id smoke >/dev/null 2>&1; then install -d -m 0700 -o smoke -g smoke "$runtime_dir"; fi
    echo "== launch $* (≤ ${READY_TIMEOUT_S} s for app-ready)"
    start_app "$@"
    ;;
  *) fail "unknown mode '$mode'" ;;
esac
app_ready_await "$LOG" "$launcher" "$READY_TIMEOUT_S"
# The engine runs as the app's child, from the package, and stops with it.
if [[ ${APP_READY_ENGINE:-} == 1 ]]; then
  engine_pid=$(pgrep -f -- "$bin-node .*engine/boot\.ts" | head -n 1) || fail 'no engine process while the app runs'
  app_pid=$(ps -o ppid= -p "$engine_pid" | tr -d ' ')
  echo "engine pid $engine_pid, parent $app_pid ($(ps -o comm= -p "$app_pid"))"
  # The command line, not /proc/<pid>/exe: reading another user's exe link needs ptrace rights a container lacks.
  app_cmd=$(tr '\0' '\n' <"/proc/$app_pid/cmdline" | head -n 1)
  [[ "$app_cmd" == "$bin" ]] || fail "the engine's parent is not the app ($app_cmd)"
  kill -KILL "$app_pid"
  for _ in $(seq 1 30); do kill -0 "$engine_pid" 2>/dev/null || break; sleep 0.5; done
  if kill -0 "$engine_pid" 2>/dev/null; then fail 'the engine outlived its app (killed with SIGKILL)'; fi
  echo 'engine: stopped with its app (the app was killed with SIGKILL, the lifeline closed): PASS'
fi
