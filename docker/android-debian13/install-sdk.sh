#!/usr/bin/env bash
# Installs the Android SDK into $ANDROID_HOME at image build time (docker/android-debian13/Dockerfile, as root):
# the command-line tools by URL + sha256, then each pinned package with sdkmanager, and fails unless every
# installed revision equals its pin.
#
#   install-sdk.sh <cmdline-tools build> <sha256> <path=revision>...
set -euo pipefail

build=$1 sha256=$2
shift 2
: "${ANDROID_HOME:?}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl --proto '=https' --tlsv1.2 -fsSL --retry 3 -o "$work/tools.zip" \
  "https://dl.google.com/android/repository/commandlinetools-linux-${build}_latest.zip"
echo "$sha256  $work/tools.zip" | sha256sum -c --quiet - || {
  echo "install-sdk: checksum mismatch for the command-line tools $build" >&2
  exit 1
}
mkdir -p "$ANDROID_HOME/cmdline-tools"
unzip -q "$work/tools.zip" -d "$work"
mv "$work/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
sdkmanager=$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager

# The caller accepted the Android SDK License Agreement (ACCEPT_ANDROID_SDK_LICENSE=1, checked by the Dockerfile).
yes | "$sdkmanager" --licenses >/dev/null || true

paths=()
for pin in "$@"; do paths+=("${pin%=*}"); done
"$sdkmanager" --install "${paths[@]}" >/dev/null

# Each package records its revision in <path, `;` → `/`>/source.properties (whatever tool installed it).
for pin in "$@"; do
  path=${pin%=*} want=${pin##*=}
  props="$ANDROID_HOME/${path//;//}/source.properties"
  # `Pkg.Revision=2` in most, `Pkg.Revision = 29.0.14206865` in the NDK's.
  got=$(sed -n 's/^Pkg\.Revision[[:space:]]*=[[:space:]]*//p' "$props" 2>/dev/null | tr -d '\r[:space:]')
  [[ "$got" == "$want" ]] || {
    echo "install-sdk: $path installed as '$got', pinned $want (bump the pin deliberately, 7-day rule)" >&2
    exit 1
  }
  echo "pinned: $path $got"
done
rm -rf "${HOME:-/root}/.android" "${HOME:-/root}/.cache"
chmod -R a+rX "$ANDROID_HOME"
