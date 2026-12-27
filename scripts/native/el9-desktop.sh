#!/usr/bin/env bash
# The desktop app on an EL9 desktop (AlmaLinux / RHEL / Rocky 9), for ONE user, with no root and nothing in /usr.
#
# EL9 has no webkit2gtk-4.1 (its WebKitGTK is the 4.0 API on libsoup 2) and glibc 2.34, so neither the .rpm (EL10)
# nor a plain binary can run there: the app runs as the Flatpak on the GNOME 51 runtime (docs/native-builds.md).
#
# Usage: scripts/native/el9-desktop.sh <command>
#   build      the release .deb (docker/run.sh build-deb --profile release), then the Flatpak repackaging it
#              (docker/run.sh flatpak-build) → artifacts/flatpak/<bundle>. Run it through the host's memory gate:
#              the builders are capped containers (docker/run.sh CONTAINER_LIMITS)
#   install    for the calling user only: Flathub as a --user remote, the GNOME 51 runtime, the bundle; then a copy
#              of the bundle in ~/.local/share/<slug>/, the launcher ~/.local/bin/<slug>, the menu entry
#              ~/.local/share/applications/<app id>.desktop (it takes the place of the one Flatpak exports, same id)
#              and the icons under ~/.local/share/icons/hicolor
#   uninstall  removes all of that again (the runtime stays: other apps may use it; the app's data in
#              ~/.var/app/<app id> stays too)
#   status     what is installed
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
readonly repo_root
readonly FLATHUB='https://dl.flathub.org/repo/flathub.flatpakrepo'
readonly RUNTIME='org.gnome.Platform//51'

die() {
  printf 'el9-desktop: %s\n' "$*" >&2
  exit 1
}
log() { printf '\n== %s\n' "$*" >&2; }

command -v node >/dev/null 2>&1 || die 'node (>= 24) is required for scripts/brand-env.ts'
eval "$(node "$repo_root/scripts/brand-env.ts" --sh)"

data_home=${XDG_DATA_HOME:-$HOME/.local/share}
readonly share_dir="$data_home/$BRAND_SLUG"
readonly bin_dir="$HOME/.local/bin"
readonly launcher="$bin_dir/$BRAND_SLUG"
readonly desktop_file="$data_home/applications/$BRAND_FLATPAK_ID.desktop"
readonly bundle="$repo_root/artifacts/flatpak/$BRAND_FLATPAK_BUNDLE"
# hicolor size → the icon Tauri generated for it (the same files the .deb installs).
declare -rA ICONS=([32]=32x32.png [64]=64x64.png [128]=128x128.png [256]=128x128@2x.png)

cmd_build() {
  bash "$repo_root/docker/run.sh" build-deb --profile release
  bash "$repo_root/docker/run.sh" flatpak-build
  ls -l "$bundle" >&2
}

desktop_entry() {
  cat <<EOF
[Desktop Entry]
Type=Application
Name=$BRAND_APP_NAME
Comment=$(sed -n 's/^Comment=//p' "$repo_root/packaging/linux/$BRAND_FLATPAK_ID.desktop")
Exec=$launcher %U
Icon=$BRAND_SLUG
StartupWMClass=$BRAND_BINARY
Categories=Development;
Terminal=false
X-Flatpak=$BRAND_FLATPAK_ID
EOF
}

cmd_install() {
  command -v flatpak >/dev/null 2>&1 || die 'flatpak is not installed (EL9: dnf install flatpak, an administrator step)'
  [[ -s $bundle ]] || die "no bundle at $bundle: run '$0 build' first"
  log "Flathub (--user) and the $RUNTIME runtime"
  flatpak --user remote-add --if-not-exists flathub "$FLATHUB"
  flatpak --user install -y --noninteractive flathub "$RUNTIME"
  log "the app: $BRAND_FLATPAK_BUNDLE"
  install -Dm644 "$bundle" "$share_dir/$BRAND_FLATPAK_BUNDLE"
  flatpak --user install -y --noninteractive --reinstall --bundle "$share_dir/$BRAND_FLATPAK_BUNDLE"

  log "launcher, menu entry and icons"
  mkdir -p "$bin_dir"
  # NVIDIA's DMA-BUF hand-off draws a blank window, and turning the DMA-BUF renderer off drops WebKit to CPU rendering
  # (slow). The launcher keeps the GPU renderer and hands frames over through shared memory, unless the caller already
  # chose. Arguments (a deep link) pass through.
  cat >"$launcher" <<EOF
#!/bin/sh
# $BRAND_APP_NAME (Flatpak $BRAND_FLATPAK_ID), installed by scripts/native/el9-desktop.sh.
exec flatpak run --env=WEBKIT_DISABLE_DMABUF_RENDERER="\${WEBKIT_DISABLE_DMABUF_RENDERER:-0}" --env=WEBKIT_DMABUF_RENDERER_FORCE_SHM="\${WEBKIT_DMABUF_RENDERER_FORCE_SHM:-1}" $BRAND_FLATPAK_ID "\$@"
EOF
  chmod 0755 "$launcher"
  local size
  for size in "${!ICONS[@]}"; do
    install -Dm644 "$repo_root/src-tauri/icons/${ICONS[$size]}" \
      "$data_home/icons/hicolor/${size}x${size}/apps/$BRAND_SLUG.png"
  done
  mkdir -p "$(dirname "$desktop_file")"
  desktop_entry >"$desktop_file"
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$data_home/applications" || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1 && [[ -f "$data_home/icons/hicolor/index.theme" ]]; then
    gtk-update-icon-cache -q -t "$data_home/icons/hicolor" || true
  fi
  cmd_status
}

cmd_uninstall() {
  flatpak --user uninstall -y --noninteractive "$BRAND_FLATPAK_ID" 2>/dev/null || true
  rm -f "$launcher" "$desktop_file" "$share_dir/$BRAND_FLATPAK_BUNDLE"
  rmdir "$share_dir" 2>/dev/null || true
  local size
  for size in "${!ICONS[@]}"; do rm -f "$data_home/icons/hicolor/${size}x${size}/apps/$BRAND_SLUG.png"; done
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$data_home/applications" || true
  fi
  echo "removed (the runtime and ~/.var/app/$BRAND_FLATPAK_ID stay)"
}

cmd_status() {
  flatpak --user info "$BRAND_FLATPAK_ID" 2>/dev/null | sed -n '/ID:/p; /Version:/p; /Runtime:/p; /Commit:/p; /Installed:/p' ||
    echo "$BRAND_FLATPAK_ID: not installed (--user)"
  local path
  for path in "$share_dir/$BRAND_FLATPAK_BUNDLE" "$launcher" "$desktop_file"; do
    if [[ -e $path ]]; then echo "present: $path"; else echo "missing: $path"; fi
  done
}

case "${1:-}" in
  build) cmd_build ;;
  install) cmd_install ;;
  uninstall) cmd_uninstall ;;
  status) cmd_status ;;
  *) die "usage: $0 build | install | uninstall | status" ;;
esac
