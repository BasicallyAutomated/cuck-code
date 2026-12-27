# shellcheck shell=bash
# Sourced by the bundle builds (docker/lib/builder.sh, scripts/native/macos/run.sh) and docker/run.sh: the desktop
# updater's signatures (docs/recipes/ship-desktop-updates.md). Portable bash (macOS bash 3.2 too).
#
# tauri.conf.json turns `bundle.createUpdaterArtifacts` on, so `tauri build` signs every installer it bundles
# (`<installer>.sig`) with the private key in TAURI_SIGNING_PRIVATE_KEY (the key file's text; `tauri build` also takes
# a path it can read) and its password in TAURI_SIGNING_PRIVATE_KEY_PASSWORD. The key lives on the release machine,
# never in the repository; nothing here prints either value.
#
#   updater_signing_args
#     With the key: checks that tauri.conf.json carries the public key (scripts/updater-manifest.ts check-pubkey)
#     and prints nothing: the build signs. Without it: prints `--config <json>` for `tauri build` turning the updater
#     artifacts off, so an unsigned build (development, the smoke loop, a CI run without the secret) still bundles;
#     its installers can never be published as updates. A release build (CC_RELEASE=1) refuses to go on without the
#     key and its password (set, empty for a key that has none).
#   updater_collect <bundle> <dir>
#     Copies the bundle and its `.sig` (when the build signed it) into <dir>, after deleting that kind's previous
#     bundles and signatures there (by extension). A release build fails on a bundle without its signature.

updater_signing_args() {
  if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
    if [ "${CC_RELEASE:-}" = 1 ]; then
      echo 'updater signing: a release build (CC_RELEASE=1) needs the release key: set TAURI_SIGNING_PRIVATE_KEY' \
        'and TAURI_SIGNING_PRIVATE_KEY_PASSWORD (docs/recipes/ship-desktop-updates.md)' >&2
      return 1
    fi
    echo '== updater signing: no TAURI_SIGNING_PRIVATE_KEY, so an unsigned build without updater artifacts' >&2
    printf -- '--config\n%s\n' '{"bundle":{"createUpdaterArtifacts":false}}'
    return 0
  fi
  if [ "${CC_RELEASE:-}" = 1 ] && [ -z "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD+set}" ]; then
    echo 'updater signing: a release build (CC_RELEASE=1) needs TAURI_SIGNING_PRIVATE_KEY_PASSWORD too' \
      '(set it empty for a key without a password)' >&2
    return 1
  fi
  node scripts/updater-manifest.ts check-pubkey || return 1
  echo '== updater signing: the installers get updater signatures (<installer>.sig)' >&2
}

updater_collect() {
  local bundle=$1 dir=$2 ext
  ext=${bundle##*.}
  mkdir -p "$dir"
  find "$dir" -maxdepth 1 \( -name "*.$ext" -o -name "*.$ext.sig" \) -delete
  cp "$bundle" "$dir/"
  if [ -f "$bundle.sig" ]; then
    cp "$bundle.sig" "$dir/"
  elif [ "${CC_RELEASE:-}" = 1 ]; then
    echo "updater signing: a release build left $(basename "$bundle") without its updater signature (.sig)" >&2
    return 1
  fi
}
