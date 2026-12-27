#!/usr/bin/env bash
# The test tree a Windows run needs for the native WebdriverIO specs, packed as one archive: the checkout's tracked
# files (as committed or edited, never untracked junk), the E2E frontend the E2E exe embeds (dist/tauri-e2e: the CSP
# spec reads its asset list) and a flat node_modules (no symlinks: Windows) from the frozen lockfile;
# pnpm-workspace.yaml's supportedArchitectures already brings the win32 binaries (esbuild for tsx). Other platforms'
# binaries are dropped. Shared by remote.sh (the desktop session) and engine-install.sh (Session 0).
#
#   bash scripts/native/windows/stage-tree.sh <out.tgz>
set -euo pipefail
repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
out=${1:?usage: stage-tree.sh <out.tgz>}
[[ -d $repo_root/dist/tauri-e2e ]] || { echo 'stage-tree: no dist/tauri-e2e (docker/run.sh build-windows-e2e)' >&2; exit 1; }
mkdir -p "$repo_root/src-tauri/target/.tmp"
work=$(mktemp -d "$repo_root/src-tauri/target/.tmp/windows-tree.XXXXXX")
trap 'rm -rf "$work"' EXIT
git -C "$repo_root" ls-files -z | (cd "$repo_root" && tar --null -T - -cf -) | tar -xf - -C "$work"
mkdir -p "$work/dist"
cp -r "$repo_root/dist/tauri-e2e" "$work/dist/"
(cd "$work" && pnpm install --frozen-lockfile --ignore-scripts --config.node-linker=hoisted \
  --config.package-import-method=copy --reporter=silent)
find "$work/node_modules" -maxdepth 2 -type d \
  \( -name '*darwin*' -o -name '*linux-*' -o -name '*-arm64*' -o -name 'cli-win32-x64-msvc' \) -prune -exec rm -rf {} +
# -h: every symlink as what it points at. A hoisted install still links the workspace packages
# (node_modules/@cuckcode/<name> → packages/<name>), and Windows' tar cannot create a symlink without a privilege.
# A link left dangling by the pruning above (a .bin entry of a dropped binary) would stop tar -h: dropped too.
find "$work" -xtype l -delete
tar -czhf "$out" -C "$work" .
