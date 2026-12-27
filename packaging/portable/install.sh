#!/bin/sh
# Installs or updates @APP_NAME@ on macOS and Linux, for this user only (no sudo):
#
#   curl -fsSL @SITE@/install.sh | sh
#
# It downloads one archive, checks its SHA-256, unpacks it beside any older version, and points @COMMAND@ at it.
# Your projects and settings live elsewhere and are never touched. Run it again to update.
#
#   @PREFIX@_VERSION=1.2.3       another version than the newest
#   @PREFIX@_INSTALL_DIR=<dir>   where the program goes      (default ~/.local/lib/@SLUG@)
#   @PREFIX@_BIN_DIR=<dir>       where @COMMAND@ goes        (default ~/.local/bin)
#   @PREFIX@_NO_PATH=1           leave the shell's start-up file alone
set -eu

main() {
  site=${@PREFIX@_DOWNLOADS:-@SITE@/dl}
  lib=${@PREFIX@_INSTALL_DIR:-$HOME/.local/lib/@SLUG@}
  bin=${@PREFIX@_BIN_DIR:-$HOME/.local/bin}

  case $(uname -s) in
    Linux) os=linux ;;
    Darwin) os=macos ;;
    *) fail "This installer is for macOS and Linux. On Windows, in PowerShell: irm @SITE@/install.ps1 | iex" ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "There is no build for $(uname -m) processors, only x64 and arm64." ;;
  esac
  # A terminal running under Rosetta says x86_64 on an Apple chip.
  if [ "$os" = macos ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
  if [ "$os" = linux ] && ldd --version 2>&1 | grep -qi musl; then
    fail "This build needs glibc, and this system uses musl (Alpine)."
  fi

  if have curl; then
    get() { curl -fL --proto '=https,http' --retry 3 --connect-timeout 20 "$@"; }
    text() { get -sS "$1"; }
    file() { if [ -t 2 ]; then get --progress-bar -o "$2" "$1"; else get -sS -o "$2" "$1"; fi; }
  elif have wget; then
    text() { wget -qO- --timeout=20 "$1"; }
    file() { wget -q --timeout=20 -O "$2" "$1"; }
  else
    fail 'This needs curl or wget.'
  fi
  if have sha256sum; then sum() { sha256sum "$1" | cut -d' ' -f1; }
  elif have shasum; then sum() { shasum -a 256 "$1" | cut -d' ' -f1; }
  else fail 'This needs sha256sum or shasum, to check the download.'; fi

  version=${@PREFIX@_VERSION:-$(text "$site/latest.txt")} || fail "Could not reach $site."
  version=${version#v}
  case $version in
    '' | *[!0-9A-Za-z.-]* | .*) fail "The server answered no version." ;;
  esac
  name=@SLUG@-$version-$os-$arch
  target=$lib/$version

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT TERM HUP

  say "Downloading @APP_NAME@ $version for $os $arch"
  text "$site/$version/SHA256SUMS" > "$tmp/sums" || fail "There is no version $version at $site."
  want=$(awk -v f="$name.tar.gz" '$2 == f { print $1 }' "$tmp/sums")
  [ -n "$want" ] || fail "Version $version has no build for $os $arch."
  file "$site/$version/$name.tar.gz" "$tmp/app.tar.gz" || fail 'The download did not finish. Run this again.'
  [ "$(sum "$tmp/app.tar.gz")" = "$want" ] || fail 'The download does not match its checksum, so nothing was installed.'

  mkdir -p "$lib" "$bin"
  rm -rf "$lib/.new"
  mkdir "$lib/.new"
  tar -xzf "$tmp/app.tar.gz" -C "$lib/.new"
  "$lib/.new/$name/bin/@COMMAND@" --version > /dev/null || fail 'The program does not start on this system.'
  # The same version again: its folder is swapped, never written into (a running copy keeps its open files).
  rm -rf "$lib/.old"
  if [ -e "$target" ]; then mv "$target" "$lib/.old"; fi
  mv "$lib/.new/$name" "$target"
  rm -rf "$lib/.new" "$lib/.old"
  ln -sf "$target/bin/@COMMAND@" "$bin/@COMMAND@"

  say "Installed @APP_NAME@ $version in $target"
  have git || say 'Git is not installed. Projects need it: https://git-scm.com/downloads'
  if [ "$os" = linux ] && ! have bwrap; then
    say 'Bubblewrap is not installed. The agent runs its commands in a sandbox when it is (package: bubblewrap).'
  fi
  case ":$PATH:" in
    *":$bin:"*) say 'Start it with: @COMMAND@ open' ;;
    *) on_path ;;
  esac
}

# Adds the bin folder to the shell's start-up file, once.
on_path() {
  line="export PATH=\"$bin:\$PATH\""
  case ${SHELL:-} in
    */zsh) rc=${ZDOTDIR:-$HOME}/.zshrc ;;
    */bash) if [ "$os" = macos ]; then rc=$HOME/.bash_profile; else rc=$HOME/.bashrc; fi ;;
    */fish) rc=${XDG_CONFIG_HOME:-$HOME/.config}/fish/config.fish; line="fish_add_path \"$bin\"" ;;
    *) rc=$HOME/.profile ;;
  esac
  if [ -z "${@PREFIX@_NO_PATH:-}" ]; then
    if ! grep -qsF "$line" "$rc"; then
      mkdir -p "$(dirname "$rc")"
      printf '\n# @APP_NAME@\n%s\n' "$line" >> "$rc"
      say "Added $bin to your PATH in $rc"
    fi
    say 'Open a new terminal, then start it with: @COMMAND@ open'
  else
    say "Start it with: $bin/@COMMAND@ open"
  fi
}

have() { command -v "$1" > /dev/null 2>&1; }
say() { printf '%s\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }

# Last, so a download of this script cut short runs nothing.
main "$@"
