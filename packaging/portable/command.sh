#!/bin/sh
# Runs the command on the Node this download carries, from wherever it was unpacked (symlinks followed).
set -eu
self=$0
while [ -h "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
root=$(CDPATH='' cd -- "$(dirname -- "$self")/.." && pwd -P)
exec "$root/runtime/node" --disable-warning=ExperimentalWarning "$root/launch.mjs" "$@"
