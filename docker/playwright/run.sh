#!/usr/bin/env bash
# Cross-engine browser tests inside the official Playwright image. Firefox and WebKit builds do not
# support the AlmaLinux 9 host, so they only run here; Chromium runs on the host as well.
#
# Usage: docker/playwright/run.sh [all|cross|vitest|e2e|perf|exec] [args...]
#   all      (default) Vitest browser project on $BROWSERS, then EVERY regular Playwright project, the
#            Chromium ones included, then the Tier-B `perf` project alone: for when no host e2e lane runs
#            alongside (and nothing else loads the machine: Tier B measures frame timing)
#   cross    only what the host cannot run: Vitest on $BROWSERS, then Playwright firefox, webkit and
#            iphone, plus `chromium` for the gallery's visual baselines (CI renders those in this image).
#            The complement of the host lane (`pnpm test:e2e`, `pnpm test:perf`, `pnpm test:browser:chromium`;
#            all three are in `pnpm check:host`): start both and keep working while they run.
#            `docker/run.sh check` runs this
#   vitest   Vitest browser project only; args go to `vitest run --project browser`
#   e2e      Playwright only (PW_ALL_BROWSERS=1 adds firefox/webkit/iphone); args go to `playwright test`
#            (e.g. `e2e --project=webkit tests/e2e/boot.spec.ts`, `e2e --workers=8`)
#   perf     the Tier-B `perf` project only (Chromium, one worker; lane <lane>-perf); args go to
#            `playwright test`. Run it alone: its budgets hold only on an otherwise idle machine
#   exec     any command inside the container (debugging), e.g. `exec pnpm exec playwright --version`
#
# Environment:
#   BROWSERS            Vitest engines (default firefox,webkit: Chromium runs on the host, where check:host
#                       has `pnpm test:browser:chromium`; add it with BROWSERS=chromium,firefox,webkit)
#   E2E_LANE            e2e lane (default 'container'; see tests/e2e/server.ts): dist/e2e-<lane>,
#                       test-results/<lane>, playwright-report/<lane>. Every run empties its lane's folders, so
#                       give each concurrent run its own lane, and never one a host run is using right now.
#                       Perf and rebrand runs use '<lane>-perf' / '<lane>-rebrand' (server.ts adds the suffix)
#   E2E_PORT            preview port inside the container (optional: the container has its own network)
#   PW_CHROMIUM         passed through: 'visual' shrinks the Chromium projects to the gallery spec (its
#                       screenshot baselines; playwright.config.ts). The `cross` mode sets it itself
#   PW_CPUS, PW_MEMORY  the container's CPU and memory ceiling (default: 16 CPUs or every core if fewer, and 24g with
#                       no swap). Docker runs the container outside the caller's cgroup, so a memory gate such as
#                       heavy cannot bound it; on 2026-11-19 an uncapped cross run took 41 cores and 20 GB on the
#                       build host. Set either to 0 to remove that ceiling. Under a CPU cap PW_WORKERS defaults to
#                       half of it (8 at the default), since the container still sees every host core
#   PW_NETWORK          the container's Docker network (default: none once pnpm is cached, else bridge)
#   PW_WORKERS          Playwright worker cap, a count or a share of the cores ('8', '25%'); lanes running at
#                       the same time should split the cores instead of each taking the default half
#   PW_PREBUILT         1 (default): all/cross/e2e/perf build their lane's dist/e2e-<lane> on the HOST first
#                       (~2 s, against ~30 s inside the container) and the container only serves it; 0 builds
#                       in the container
#   BRAND_FILE          passed through as an absolute path (rebrand runs: build and assert a fixture brand)
#   APP_BUILDERS_CACHE  cache root (default ~/.cache/app-builders); this script uses <root>/playwright
#   CI                  passed through (retries, workers, forbidOnly, no server reuse)
#   TEST_JSON_REPORT    passed through: the runner's JSON report path (an absolute path in the repo, mounted at
#                       the same path), for scripts/flaky-gate.sh (docs/ci-shards.md § Flaky tests)
#
# The repo is bind-mounted at its host path and the tools come from its own node_modules via
# `pnpm exec` (never npx, which would bypass the lockfile and pnpm's release-age/trust policy).
# Native modules match: the image is glibc x86_64 like the host that ran `pnpm install`.
#
# Running next to host runs of the same checkout (or other worktrees) is safe:
#  - the container has its own network namespace, so its servers (Vitest's browser server on the fixed
#    port 63315, the e2e preview) never meet the host's; nothing here needs the host network;
#  - e2e runs in its own lane (E2E_LANE, default 'container'; tests/e2e/server.ts): its own
#    dist/e2e-<lane> build and test-results/<lane> + playwright-report/<lane> folders on the shared bind
#    mount. Two container runs at once need two lanes.
set -euo pipefail

# mcr.microsoft.com/playwright:v1.63.0-noble — multi-arch index digest, published 2026-09-04
# (resolved via the MCR catalog + registry v2 API). Must match the playwright/@playwright/test pins in
# package.json (browser revisions are tied to it). Bump only to a digest at least 7 days old.
readonly IMAGE='mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27'
readonly PLAYWRIGHT_VERSION='1.63.0'
# pnpm = package.json `packageManager`; tarball integrity from the npm registry (published 2026-09-28).
readonly PNPM_VERSION='10.34.6'
readonly PNPM_INTEGRITY='sha512-fhrmaoOpFDwRjMGUTzfMTyuKzd7aSwAc+niQj25G5F4VKSc5ymydAmQmzHV+kxjMmMVVHWoWwWUJewAouoe05g=='

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
cache_dir="${APP_BUILDERS_CACHE:-$HOME/.cache/app-builders}/playwright"
mode="${1:-all}"
if [[ $# -gt 0 ]]; then shift; fi

case "$mode" in
  all | cross)
    if [[ $# -gt 0 ]]; then
      echo "run.sh: '$mode' takes no arguments (use 'vitest', 'e2e' or 'perf' to pass flags)" >&2
      exit 2
    fi
    ;;
  vitest | e2e | perf | exec) ;;
  -h | --help | help)
    awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "${BASH_SOURCE[0]}"
    exit 0
    ;;
  *)
    echo "run.sh: unknown mode '$mode' (all|cross|vitest|e2e|perf|exec)" >&2
    exit 2
    ;;
esac

if [[ ! -d "$repo_root/node_modules" ]]; then
  echo "run.sh: $repo_root/node_modules is missing — run 'pnpm install --frozen-lockfile' on the host first" >&2
  exit 1
fi

lane="${E2E_LANE:-container}"
# Same rule as tests/e2e/server.ts: the lane names directories.
if [[ ! "$lane" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
  echo "run.sh: E2E_LANE must match ^[a-z0-9][a-z0-9-]*\$, got '$lane'" >&2
  exit 2
fi
prebuild="${PW_PREBUILT:-1}"
if [[ "$prebuild" != 0 && "$prebuild" != 1 ]]; then
  echo "run.sh: PW_PREBUILT must be 0 or 1, got '$prebuild'" >&2
  exit 2
fi
if [[ -n "${PW_WORKERS:-}" && ! "$PW_WORKERS" =~ ^[1-9][0-9]*%?$ ]]; then
  echo "run.sh: PW_WORKERS must be a positive count or percentage ('8', '25%'), got '$PW_WORKERS'" >&2
  exit 2
fi
brand_file=''
if [[ -n "${BRAND_FILE:-}" ]]; then
  # Absolute, so the host build, the container and the specs (tests/e2e/brand.ts) resolve the same file.
  brand_file=$(realpath -e -- "$BRAND_FILE")
  case "$brand_file" in
    "$repo_root"/*) ;;
    *)
      echo "run.sh: BRAND_FILE must be inside $repo_root (the only path the container sees), got '$brand_file'" >&2
      exit 2
      ;;
  esac
  export BRAND_FILE="$brand_file"
fi

mkdir -p "$cache_dir/home" "$cache_dir/npm-global" "$cache_dir/xdg"

# The build directory of a Playwright run in this lane, as tests/e2e/server.ts names it (run kinds such as
# PW_PERF=1 or BRAND_FILE add a suffix to the lane). Extra arguments are environment assignments; a caller's
# PW_PERF is ignored (only the perf mode sets it inside the container), BRAND_FILE is passed on like below.
e2e_out_dir() {
  (cd -- "$repo_root" && env -u PW_PERF E2E_LANE="$lane" "$@" node --input-type=module -e \
    'const { resolveE2eServer } = await import("./tests/e2e/server.ts"); process.stdout.write(resolveE2eServer().outDir);')
}

# The e2e bundle builds in ~2 s on the host but ~30 s in the container (bind-mounted checkout), and the
# container would build it before every Playwright run. Build it here and let the webServer only serve it
# (playwright.config.ts PW_PREBUILT); global-setup still checks the server serves exactly this build.
out_dirs=()
case "$mode" in
  all) out_dirs=("$(e2e_out_dir)" "$(e2e_out_dir PW_PERF=1)") ;;
  cross | e2e) out_dirs=("$(e2e_out_dir)") ;;
  perf) out_dirs=("$(e2e_out_dir PW_PERF=1)") ;;
esac
prebuilt=0
if [[ "$prebuild" == 1 && ${#out_dirs[@]} -gt 0 ]]; then
  for out_dir in "${out_dirs[@]}"; do
    echo "run.sh: building $out_dir on the host" >&2
    (cd -- "$repo_root" && pnpm --silent build:e2e --outDir "$out_dir" --logLevel warn)
  done
  prebuilt=1
fi

# Runs inside the container as the host user. Bootstraps pnpm into the bind-mounted cache once
# (verified tarball, no registry trust beyond the pinned hash), then dispatches.
# shellcheck disable=SC2016 # expanded inside the container
inner='
set -euo pipefail
export PATH="/cache/npm-global/bin:$PATH"

if [[ "$(pnpm --version 2>/dev/null || true)" != "$PNPM_VERSION" ]]; then
  echo "run.sh: installing pnpm@$PNPM_VERSION into the cache" >&2
  work=$(mktemp -d)
  (cd "$work" && npm pack --silent "pnpm@$PNPM_VERSION" >/dev/null)
  tarball="$work/pnpm-$PNPM_VERSION.tgz"
  actual=$(node -e "const c=require(\"node:crypto\"),f=require(\"node:fs\");process.stdout.write(\"sha512-\"+c.createHash(\"sha512\").update(f.readFileSync(process.argv[1])).digest(\"base64\"))" "$tarball")
  if [[ "$actual" != "$PNPM_INTEGRITY" ]]; then
    echo "run.sh: pnpm tarball integrity mismatch ($actual)" >&2
    exit 1
  fi
  npm install --global --prefix /cache/npm-global --no-audit --no-fund --loglevel=error "$tarball"
  rm -rf "$work"
fi

installed=$(node -p "require(\"./node_modules/@playwright/test/package.json\").version")
if [[ "$installed" != "$PLAYWRIGHT_VERSION" ]]; then
  echo "run.sh: node_modules has @playwright/test $installed but the image is $PLAYWRIGHT_VERSION — bump IMAGE" >&2
  exit 1
fi

mode=$1
shift
case "$mode" in
  all)
    pnpm exec vitest run --project browser
    pnpm exec playwright test
    # Tier B last and alone (lane <lane>-perf, so the regular report survives).
    PW_PERF=1 pnpm exec playwright test
    ;;
  cross)
    pnpm exec vitest run --project browser
    PW_CHROMIUM=visual pnpm exec playwright test
    ;;
  vitest) pnpm exec vitest run --project browser "$@" ;;
  e2e) pnpm exec playwright test "$@" ;;
  perf) PW_PERF=1 pnpm exec playwright test "$@" ;;
  exec) "$@" ;;
esac
'

tty_flags=()
if [[ -t 1 ]]; then tty_flags+=(--tty); fi
if [[ -t 0 ]]; then tty_flags+=(--interactive); fi

# --ipc=host: Chromium needs more shared memory than Docker's 64 MB default.
# Browsers, preview and Vitest all run in here and talk over the container's own loopback; outbound access is
# only needed once, to fetch pnpm into the cache. So once pnpm is cached the container gets no network at all
# (`--network none`, PW_NETWORK overrides): a bridged container adds a veth interface on the host, and a host
# Chromium running next to it (the e2e-chromium shards) sees that as a network change and fails every request
# in flight with net::ERR_NETWORK_CHANGED (measured on the CI VM at b9284316: four e2e-chromium-2 tests lost their
# route chunks while an e2e-cross container started beside them).
network=${PW_NETWORK:-}
if [[ -z "$network" ]]; then
  network=bridge
  cached_pnpm="$cache_dir/npm-global/lib/node_modules/pnpm/package.json"
  if [[ -f "$cached_pnpm" ]] &&
    [[ "$(node -p 'require(process.argv[1]).version' "$cached_pnpm" 2>/dev/null)" == "$PNPM_VERSION" ]]; then
    network=none
  fi
fi
pw_limits=()
pw_cpus=${PW_CPUS:-$(( $(nproc) < 16 ? $(nproc) : 16 ))}
pw_memory=${PW_MEMORY:-24g}
if [[ "$pw_cpus" != 0 ]]; then pw_limits+=(--cpus "$pw_cpus"); fi
if [[ "$pw_memory" != 0 ]]; then pw_limits+=(--memory "$pw_memory" --memory-swap "$pw_memory"); fi
# Playwright defaults to half the cores it sees, and a container sees every host core whatever --cpus says. Measured
# on 2026-11-19 (the Linux build host, 48 cores): 24 workers under --cpus 16 --memory 24g failed 125 of 2539 tests, from timeouts and
# memcg OOM kills of chrome-headless, where the uncapped run failed 6. So under a whole-number CPU cap the default
# is half the cap, the ratio the uncapped run had. PW_WORKERS (or --workers) still wins.
if [[ -z "${PW_WORKERS:-}" && "$pw_cpus" =~ ^[1-9][0-9]*$ ]]; then
  PW_WORKERS=$(( pw_cpus > 1 ? pw_cpus / 2 : 1 ))
fi
# label=disable: the repo mount needs no SELinux relabeling on hosts whose daemon enforces labels.
exec docker run --rm --init "${tty_flags[@]}" \
  "${pw_limits[@]}" \
  --user "$(id -u):$(id -g)" \
  --ipc=host \
  --security-opt label=disable \
  --network "$network" \
  --volume "$repo_root:$repo_root" \
  --volume "$cache_dir:/cache" \
  --workdir "$repo_root" \
  --env HOME=/cache/home \
  --env XDG_CACHE_HOME=/cache/xdg \
  --env npm_config_cache=/cache/home/.npm \
  --env PNPM_VERSION="$PNPM_VERSION" \
  --env PNPM_INTEGRITY="$PNPM_INTEGRITY" \
  --env PLAYWRIGHT_VERSION="$PLAYWRIGHT_VERSION" \
  --env PW_ALL_BROWSERS=1 \
  --env E2E_LANE="$lane" \
  ${E2E_PORT:+--env E2E_PORT="$E2E_PORT"} \
  ${PW_WORKERS:+--env PW_WORKERS="$PW_WORKERS"} \
  ${PW_CHROMIUM:+--env PW_CHROMIUM="$PW_CHROMIUM"} \
  --env PW_PREBUILT="$prebuilt" \
  ${brand_file:+--env BRAND_FILE="$brand_file"} \
  --env BROWSERS="${BROWSERS:-firefox,webkit}" \
  ${CI:+--env CI="$CI"} \
  ${TEST_JSON_REPORT:+--env TEST_JSON_REPORT="$TEST_JSON_REPORT"} \
  --label app-builders.tool=playwright \
  "$IMAGE" \
  bash -c "$inner" bash "$mode" "$@"
