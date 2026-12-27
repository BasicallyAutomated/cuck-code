#!/usr/bin/env bash
# t3 — the wave gate (T3) as independent shards, submitted through the build dispatcher `rq` all at once, then
# collected into one pass/fail table. The plan, each shard's machine class, memory cap and declared inputs, and why
# they are split this way: docs/ci-shards.md. The jobs themselves are docs/ci.md's.
#
# Every shard runs in its OWN clean checkout of one commit (a git worktree under $T3_ROOT, frozen offline install
# inside the job), so shards that build into the same folders (bundles and vitals both write dist/web) never meet.
# rq queues them (T3 never takes the 2 slots kept for T0/T1), places them on the build host or the CI VM, and skips a shard whose
# declared inputs and command match an earlier PASS (its cache).
#
# The test shards (unit, server, browser-*, e2e-*, rebrand) run through scripts/flaky-gate.sh: a failure the flaky-test
# quarantine (scripts/flaky-quarantine.json) names is reported under QUARANTINED FAIL and does not fail its shard; an
# expired entry fails the shard that ran its test; a quarantined test that passes 5 runs in a row is flagged for
# removal (docs/ci-shards.md § Flaky tests).
#
# Usage: scripts/t3.sh [--rev <commit>] [--only a,b] [--skip a,b] [--e2e-shards N] [--list] [--keep] [--no-cache]
#                      [--unit-files <file>] [--e2e-specs <file>] [--cap-groups a,b]
#   --rev         the commit to gate (default HEAD; a wave gate passes the integration head)
#   --only/--skip shard names, or a prefix ending in '*' (e2e-chromium-*); `static`, `generators` and `capabilities`
#                 name their whole family (the shards they were split into)
#   --e2e-shards  how many spec groups per browser family (default: the shard plan's, 4 when nothing is recorded; the
#                 gallery spec has 3 shards of its own)
#   --list        print the shards with their class, cap and command, run nothing
#   --keep        keep every shard's checkout (default: only failed ones are kept)
# The selection t2.sh passes for a merge (scripts/t2.sh, docs/ci-shards.md § The merge gate):
#   --unit-files  the node + unit test files the `unit` shard runs, one per line (default: every one, `pnpm test`)
#   --e2e-specs   the Playwright specs the host Chromium shards run, one per line (default: every spec)
#   --cap-groups  the capability groups to flip, one shard each (`check:capabilities --only <group>`), instead of the
#                 CAP_SHARDS slices of every switch
# Environment: RQ (the dispatcher, default `rq` on PATH), T3_ROOT (default $HOME/t3: on /home, where pnpm's store
# is, so installs hard-link), T3_NODE_BIN (a Node 24 bin folder put first on PATH inside each job), FLAKY_HISTORY
# (the quarantine's run history, default $T3_ROOT/flaky-history.tsv), T3_TIER (rq tier, default T3; t2.sh passes T2),
# T3_NAME (the rq name prefix, default `t3:`), T3_NODE (the node that reads the shard plan, default `node`) and
# T3_DURATIONS (recorded shard durations to plan from instead of the gated commit's own).
# The split: the sliced families (capability flips, the generators' single removals, the e2e spec groups of each
# browser family, the unit tests) take their slice counts from scripts/lib/affected/shard-plan.ts, which splits a
# family further whenever its slowest recorded slice passes the ~10-minute budget (docs/ci-shards.md § Shard budgets).
set -uo pipefail

REPO=$(git rev-parse --show-toplevel)
RQ=${RQ:-rq}
# Rig names come from scripts/private-infra-rigs.ts (the environment, else the owner's rig file, else neutral names):
# RIG_LINUX_HOST (the main host: Docker, gitleaks' image), RIG_LINUX_VM (a quieter Linux machine with Docker) and
# RIG_LINUX_WSL (Linux under WSL2, no Docker). The shard tags below name the role, never a machine.
RIG_SH=$(node "$REPO/scripts/private-infra-rigs.ts" --sh) || { echo "t3: cannot resolve the rig names" >&2; exit 2; }
eval "$RIG_SH"
T3_ROOT=${T3_ROOT:-$HOME/t3}
T3_TIER=${T3_TIER:-T3}
T3_NAME=${T3_NAME:-t3:}
REV=HEAD ONLY='' SKIP='' E2E_ARG='' LIST=0 KEEP=0 NOCACHE=() UNIT_FILES='' E2E_SPECS='' CAP_GROUPS=''
while [ $# -gt 0 ]; do
  case "$1" in
    --rev) REV=$2; shift 2 ;;
    --only) ONLY=$2; shift 2 ;;
    --skip) SKIP=$2; shift 2 ;;
    --e2e-shards) E2E_ARG=$2; shift 2 ;;
    --list) LIST=1; shift ;;
    --keep) KEEP=1; shift ;;
    --no-cache) NOCACHE=(--no-cache); shift ;;
    --unit-files) UNIT_FILES=$2; shift 2 ;;
    --e2e-specs) E2E_SPECS=$2; shift 2 ;;
    --cap-groups) CAP_GROUPS=$2; shift 2 ;;
    *) echo "t3: unknown option $1 (see the header of scripts/t3.sh)" >&2; exit 2 ;;
  esac
done
for f in "$UNIT_FILES" "$E2E_SPECS"; do
  [ -z "$f" ] || [ -f "$f" ] || { echo "t3: no such list file $f" >&2; exit 2; }
done
# A family name stands for the shards it was split into (static, generators and capabilities were one shard each
# until 2026-11-16: docs/ci-shards.md § Why these splits).
expand_family() {
  local out=() p
  IFS=, read -ra pats <<<"$1"
  for p in "${pats[@]}"; do
    case $p in
      static) out+=('static-*' 'lint-*') ;;
      generators) out+=('generators-*') ;;
      capabilities) out+=('capabilities-*') ;;
      unit) out+=(unit 'unit-*') ;; # one shard, or unit-1..n once the plan splits it
      *) out+=("$p") ;;
    esac
  done
  local IFS=,
  printf '%s' "${out[*]}"
}
ONLY=$(expand_family "$ONLY") SKIP=$(expand_family "$SKIP")
SHA=$(git -C "$REPO" rev-parse --verify "$REV^{commit}") || exit 2
SHORT=${SHA:0:12}
RUN="$T3_ROOT/$SHORT"
OUT="$RUN/results"
mkdir -p "$OUT"

# ── the split (docs/ci-shards.md § Shard budgets): each sliced family's count, planned from the recorded durations
# at the gated commit (scripts/lib/affected/shard-durations.json); the defaults when the commit has none or the plan
# cannot be read. Only these five names, only whole numbers, are taken from the planner's output. ──
CAP_SHARDS=8 GEN_ALONE_SHARDS=5 E2E_SHARDS=4 E2E_CROSS_SHARDS=4 UNIT_SHARDS=1
DURATIONS=${T3_DURATIONS:-}
if [ -z "$DURATIONS" ] && git -C "$REPO" cat-file -e "$SHA:scripts/lib/affected/shard-durations.json" 2>/dev/null; then
  DURATIONS="$RUN/shard-durations.json"
  git -C "$REPO" show "$SHA:scripts/lib/affected/shard-durations.json" >"$DURATIONS"
fi
if [ -n "$DURATIONS" ] && [ -f "$REPO/scripts/lib/affected/shard-plan.ts" ] &&
  PLANNED=$("${T3_NODE:-node}" "$REPO/scripts/lib/affected/shard-plan.ts" --durations "$DURATIONS" --sh 2>/dev/null); then
  while IFS='=' read -r var count; do
    case $var in
      CAP_SHARDS | GEN_ALONE_SHARDS | E2E_SHARDS | E2E_CROSS_SHARDS | UNIT_SHARDS)
        [[ $count =~ ^[1-9][0-9]?$ ]] && printf -v "$var" '%s' "$count" ;;
    esac
  done <<<"$PLANNED"
else
  [ -n "$DURATIONS" ] && echo "t3: the shard plan could not be read; the default split is used" >&2
fi
[ -n "$E2E_ARG" ] && E2E_SHARDS=$E2E_ARG E2E_CROSS_SHARDS=$E2E_ARG

# ── declared inputs (rq hashes these files; never a folder holding node_modules or build output) ──
WEB=(src config brand tools help public index.html vite.config.ts vitest.config.ts 'tsconfig*.json' package.json
  pnpm-lock.yaml pnpm-workspace.yaml tests/setup tests/unit tests/node tests/browser tests/fixtures
  tests/harness tests/e2e tests/vitals playwright.config.ts playwright.vitals.config.ts)
PKGS=('packages/*/src' 'packages/*/bin' 'packages/react-virtuoso/lib' 'packages/*/test' 'packages/*/conformance' 'packages/*/*.ts' 'packages/*/package.json'
  'packages/*/tsconfig.json')
SITE=(site/src site/tests site/copy site/content site/scripts 'site/*.ts' 'site/*.json' 'site/*.mjs')
SERVER=(server/core server/features server/scripts server/test server/main.ts server/package.json server/tsconfig.json)
DOCS=(docs AGENTS.md CLAUDE.md README.md CHANGELOG.md CONTRIBUTING.md SECURITY.md LICENSE NOTICE licenses legal)
RUST=(src-tauri/src src-tauri/tool-host/src src-tauri/tool-host/Cargo.toml src-tauri/tests src-tauri/build.rs
  src-tauri/Cargo.toml src-tauri/Cargo.lock 'src-tauri/tauri*.json' src-tauri/capabilities src-tauri/permissions
  src-tauri/brand.gen.json rust-toolchain.toml .cargo docker packages/tool-host/conformance packages/tool-host/src)
ALL=("${WEB[@]}" "${PKGS[@]}" "${SITE[@]}" "${SERVER[@]}" "${DOCS[@]}" scripts eslint.config.js stylelint.config.js)
# The browser shards (Playwright and Vitest's browser project) read the app and its build, never the in-process
# tests: a change to tests/unit, tests/node or a package's test/ folder no longer invalidates a green e2e (the
# measurement of 2026-11-16: one unit-test fix re-ran all four e2e shards). E2E: the app, its build, the suite and its
# fixtures, harness and vitals helpers (tests/harness/perfLoad.ts imports tests/vitals), the packages' sources.
# What the build reads outside those folders is in it too: the scripts vite.config.ts imports (the brand and the web
# headers: scripts/lib, scripts/brand-*.ts, scripts/web-headers.ts) and the files the app imports as text (legal/,
# CHANGELOG.md, docs/openapi.json, licenses/). WEB never held them, so a change there carried a stale e2e green.
# scripts/affected.test.ts § the shard inputs checks that everything the e2e suite or the build loads is in this set.
E2E=(src config brand tools help public index.html vite.config.ts 'tsconfig*.json' package.json pnpm-lock.yaml
  pnpm-workspace.yaml tests/setup tests/fixtures tests/harness tests/e2e tests/vitals playwright.config.ts
  playwright.vitals.config.ts 'packages/*/src' 'packages/react-virtuoso/lib' 'packages/*/*.ts' 'packages/*/package.json'
  'packages/*/tsconfig.json' scripts/lib 'scripts/brand-*.ts' scripts/web-headers.ts legal CHANGELOG.md
  docs/openapi.json licenses)
# Vitest's browser project: E2E's set plus its own tests, the Vitest config and the shell harness its tests import
# (tests/unit/shell/harness.tsx); not tests/node or the packages' node tests.
BROWSER=("${E2E[@]}" vitest.config.ts tests/browser tests/unit)
# ESLint and `tsc -b`: every file they read, and nothing they do not (no prose: a docs-only change keeps their green).
# docs/openapi.json is the one file under docs/ that code imports (the developers tab's reference view). Without
# `--git` these shards are cacheable; lint_inputs_cover checks, per gated commit, that every tracked code or JSON file
# is in the set (or is read by no code), and gives the shards `--git` (the commit in the key) when it is not.
LINT=(src config brand tools help public index.html vite.config.ts vitest.config.ts 'tsconfig*.json' package.json
  pnpm-lock.yaml pnpm-workspace.yaml .npmrc patches tests playwright.config.ts playwright.vitals.config.ts "${PKGS[@]}"
  "${SITE[@]}" "${SERVER[@]}" scripts runner deploy-runner packaging eslint.config.js stylelint.config.js
  docs/openapi.json)
# The quarantine and its gate: every gated shard reads them, so a new entry re-runs the shards it can excuse.
QUARANTINE=(scripts/flaky-quarantine.json scripts/flaky-quarantine.ts scripts/flaky-gate.sh scripts/lib/flaky.ts
  scripts/lib/flaky-report.ts scripts/lib/paths.ts docker/playwright/run.sh)
# The Windows JS shards: what the root Vitest config loads (vite.config.ts reaches config/, tools/, scripts/lib and
# src/), the install's inputs, and scripts/winshard.ps1; each shard adds the code it tests.
WINJS=(vitest.config.ts vite.config.ts 'tsconfig*.json' package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc brand
  config tools src scripts/lib scripts/web-headers.ts scripts/winshard.ps1 tests/setup tests/e2e/server.ts)
TOOLHOST=(packages/tool-host/src packages/tool-host/test packages/tool-host/conformance packages/tool-host/package.json
  packages/tool-host/tsconfig.json)
NATIVEJS=(runner/src packaging/worker)

# lint_inputs_cover: 0 when every tracked code or JSON file of the gated commit is under LINT, or is under a folder
# no code reads and no code imports it by name (src-tauri's Tauri configs, the editor settings, licenses data).
lint_inputs_cover() {
  git -C "$REPO" ls-tree -r --name-only "$SHA" | python3 -c '
import fnmatch, subprocess, sys
pats = sys.argv[1].split("\n")
def covered(f):
    parts = f.split("/")
    for p in pats:
        depth = p.count("/") + 1
        if len(parts) >= depth and fnmatch.fnmatchcase("/".join(parts[:depth]), p):
            return True
    return False
code = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json")
loose = [f for f in sys.stdin.read().split("\n") if f.endswith(code) and not covered(f)]
for f in loose:
    name = f.rsplit("/", 1)[-1].replace(".", "[.]")
    # An import of it by name (from, import(), require()): what tsc and ESLint would read. A script that reads it
    # with fs at run time does not make it an input of theirs.
    quote = chr(39) + chr(34)
    pattern = "(from|import[(]|require[(])[[:space:]]*[" + quote + "][^" + quote + "]*" + name + "[" + quote + "?]"
    hit = subprocess.run(["git", "-C", sys.argv[2], "grep", "-l", "-E", pattern, sys.argv[3], "--", "*.ts", "*.tsx",
        "*.mts", "*.js", "*.mjs", "*.cjs"], capture_output=True, text=True).stdout.strip()
    if hit:
        print("t3: %s is read by code (%s) and is not in the lint inputs" % (f, hit.split("\n")[0]), file=sys.stderr)
        sys.exit(1)
' "$(printf '%s\n' "${LINT[@]}")" "$REPO" "$SHA"
}

# ── the shards, long poles first: shard <name> <class> <GB> <inputs> <command> [rig] ──
# rig `git`: the shard needs the repository (git grep, history, the files git tracks). It gets `rq --git`, which
# carries the commit with its whole history to the CI VM and the WSL rig (an object store per rig; a bundle of only what that
# store lacks, built once per commit), so the shard may run on any rig. Without --git the copy there is a fresh
# `git init` with every file untracked. The commit is part of such a shard's cache key.
# rig `docker-host`: the shard needs the build host itself ($RIG_LINUX_HOST): Docker (gitleaks' pinned image; the
# WSL rig has no Docker). rig `idle`: Docker on an idle rig ($RIG_LINUX_VM; the container shards), a hard pin.
# rig `prefer-idle`: load-sensitive (gallery screenshots and axe, the browser tests): `rq --prefer $RIG_LINUX_VM`
# waits for the CI VM and spills to the WSL rig, never to a busy build host.
# On the build host, with the other lanes running, they went red on time-outs at load 37–150 while the same tests passed on an
# idle CI VM (W1 T3, 2026-11-13). While the CI VM is down a hard-pinned shard is refused (exit 69) and t3 reports it not
# green, never silently moved back to a loaded build host.
NAMES=() CLASSES=() MEMS=() INPUTS=() CMDS=() RIGS=() GATES=()
shard() {
  NAMES+=("$1") CLASSES+=("$2") MEMS+=("$3") INPUTS+=("$4") CMDS+=("$5") RIGS+=("${6:-}") GATES+=('')
}
# gate <vitest|playwright> <projects|->: the shard just declared runs through scripts/flaky-gate.sh (the quarantine).
# <projects> are the Vitest projects its command runs; Playwright's report names each test's own.
gate() { GATES[${#GATES[@]} - 1]="$1|$2"; }
IDENTIFIERS="if git grep -n -I -E 'p[r]ivateone|p[r]ivatetwo|p[r]ivatethree|p[r]ivatefour|p[r]ivatefive|192\\.168\\.' -- ':!docs/' ':!LEDGER.md' ':!LICENSE' ':!NOTICE' ':!scripts/private-infra.local.json'; then exit 1; fi"
# A list file's lines, shell-quoted, on one line (for a command).
quoted_list() { local line acc=''; while IFS= read -r line; do [ -n "$line" ] && acc+=" $(printf '%q' "$line")"; done <"$1"; printf '%s' "$acc"; }

# check:generators in parallel parts (scripts/gen/check-generators.ts --stage): `generate` is stages 1 and 2,
# `together` the representative removal (every removable feature in one copy) with the unit tests, and the single
# removals in GEN_ALONE_SHARDS round-robin slices. Together they are exactly `pnpm check:generators` (its stagePlan;
# scripts/gen/check-generators.test.ts). One copy at a time inside a shard: the unit tests at the end get the unit
# shard's 8 workers (at the load-picked default they were killed at 16 GB, exit 143) (W2 close, 2026-11-15).
GEN="GEN_COPIES=1 VITEST_MAX_WORKERS=8 node scripts/gen/check-generators.ts"
shard generators-together linux 16 ALL "$GEN --stage together" git
shard generators-generate linux 16 ALL "$GEN --stage generate" git
for ((k = 1; k <= GEN_ALONE_SHARDS; k++)); do
  shard "generators-alone-$k" linux 12 ALL "$GEN --stage alone --alone-slice $k/$GEN_ALONE_SHARDS" git
done
# The capability flips: every switch value in CAP_SHARDS round-robin slices (--shard k/n; slice 1 also runs the
# every-switch typecheck), about 17 values each at 50-100 s two or four at a time: under 10 minutes a slice. They were 3
# slices of 30-50 minutes on the CI VM until 2026-11-16. Their 139 reds of 2026-11-13 were Vitest's module cache, not load
# (vitest.config.ts), so they run on any rig. A merge flips only the groups its tests touch (--cap-groups). The slice
# count (CAP_SHARDS) is the shard plan's.
if [ -n "$CAP_GROUPS" ]; then
  # At most CAP_SHARDS shards: the groups dealt round-robin, each shard flipping its groups' values (--only a,b).
  IFS=, read -ra cap_groups <<<"$CAP_GROUPS"
  n=${#cap_groups[@]}
  [ "$n" -gt $CAP_SHARDS ] && n=$CAP_SHARDS
  declare -a CAP_DEALT
  for ((i = 0; i < ${#cap_groups[@]}; i++)); do
    k=$((i % n))
    CAP_DEALT[k]="${CAP_DEALT[k]:+${CAP_DEALT[k]},}${cap_groups[i]}"
  done
  for ((k = 0; k < n; k++)); do
    label=${CAP_DEALT[k]//,/+}
    [ ${#label} -gt 40 ] && label="groups-$((k + 1))"
    shard "capabilities-$label" linux 16 ALL "pnpm check:capabilities --only ${CAP_DEALT[k]}"
  done
else
  for ((k = 1; k <= CAP_SHARDS; k++)); do
    shard "capabilities-$k" linux 16 ALL "pnpm check:capabilities --shard $k/$CAP_SHARDS"
  done
fi

# The gallery's per-section screenshot tests, for the runs that ignore snapshots (the host e2e shards, rebrand):
# their screenshot is their only check, made by e2e-visual in the image that renders the baselines.
NO_SCREENSHOTS="--grep-invert 'screenshot: [a-z0-9-]+ section'"

# e2e: the specs of this commit (or the --e2e-specs list) in N groups, balanced by test count (largest first onto the
# lightest group), and the gallery spec apart in three shards of its describes: `gallery (light)`, `gallery (dark)`
# and the rest. Its tests run one after another per project (fullyParallel is off), and its chromium project alone
# took about 15 minutes, the length of the whole group that held it (W2/W3 logs, 2026-11-16); the three greps
# partition it.
GALLERY=tests/e2e/gallery/gallery.spec.ts
GALLERY_PARTS=("--grep 'gallery \\(light\\)' $NO_SCREENSHOTS" "--grep 'gallery \\(dark\\)' $NO_SCREENSHOTS"
  "--grep-invert 'screenshot: [a-z0-9-]+ section|gallery \\((light|dark)\\)'")
GALLERY_CROSS=("--grep 'gallery \\(light\\)'" "--grep 'gallery \\(dark\\)'" "--grep-invert 'gallery \\((light|dark)\\)'")
if [ -n "$E2E_SPECS" ]; then
  if grep -qx 'ALL' "$E2E_SPECS"; then
    mapfile -t SPECS < <(git -C "$REPO" ls-tree -r --name-only "$SHA" tests/e2e | grep '\.spec\.ts$')
  else
    mapfile -t SPECS < <(grep '\.spec\.ts$' "$E2E_SPECS")
  fi
else
  mapfile -t SPECS < <(git -C "$REPO" ls-tree -r --name-only "$SHA" tests/e2e | grep '\.spec\.ts$')
fi
WITH_GALLERY=0 OTHERS=()
for spec in "${SPECS[@]}"; do
  if [ "$spec" = "$GALLERY" ]; then WITH_GALLERY=1; else OTHERS+=("$spec"); fi
done
# deal <n>: the specs other than the gallery into n groups (NGROUPS, GROUP_F), never an empty group (Playwright would
# run every spec). The host Chromium family and the cross-browser family are dealt with their own counts.
declare -a GROUP_W GROUP_F
deal() {
  local i best weight spec
  NGROUPS=$1
  [ ${#OTHERS[@]} -lt "$NGROUPS" ] && NGROUPS=${#OTHERS[@]}
  GROUP_W=() GROUP_F=()
  for ((i = 0; i < NGROUPS; i++)); do GROUP_W[i]=0 GROUP_F[i]=''; done
  [ "$NGROUPS" -gt 0 ] || return 0
  while read -r weight spec; do
    best=0
    for ((i = 1; i < NGROUPS; i++)); do [ "${GROUP_W[i]}" -lt "${GROUP_W[best]}" ] && best=$i; done
    GROUP_W[best]=$((GROUP_W[best] + weight)) GROUP_F[best]="${GROUP_F[best]} $spec"
  done <"$SPEC_WEIGHTS"
}
SPEC_WEIGHTS="$RUN/spec-weights"
for spec in "${OTHERS[@]}"; do
  n=$(git -C "$REPO" show "$SHA:$spec" | grep -cE '^\s*test(\.[a-z]+)?\(')
  echo "$((n + 1)) $spec"
done | sort -rn >"$SPEC_WEIGHTS"
if [ $WITH_GALLERY -eq 1 ]; then
  for ((i = 0; i < ${#GALLERY_PARTS[@]}; i++)); do
    n=$((i + 1))
    shard "e2e-gallery-$n" linux 12 E2E+Q "E2E_LANE=t3-e2e-g$n PW_WORKERS=6 pnpm exec playwright test --ignore-snapshots ${GALLERY_PARTS[i]} $GALLERY" prefer-idle
    gate playwright -
  done
fi
deal "$E2E_SHARDS"
for ((i = 0; i < NGROUPS; i++)); do
  n=$((i + 1))
  # Host Chromium family (chromium, pixel and the variant projects: playwright.config.ts's defaults). Screenshot
  # comparisons are left to e2e-visual: the baselines render in the Playwright image, and the host's differ (the
  # first dry run: 1% of the pixels of two gallery sections).
  # Every group prefers the CI VM (and spills to the WSL rig, never to the build host): a host browser on the build
  # host sees the network change each time a Docker container starts or stops there (its veth interfaces), and every
  # request in flight then fails with net::ERR_NETWORK_CHANGED. Measured at b9284316: e2e-chromium-3 and -4 on the
  # build host lost 60 to 95 chunk requests a test, a failed lazy import put the error boundary up, and the tests
  # failed; groups 1 and 2, on the WSL rig and the CI VM, passed. The Playwright container (its own network namespace)
  # does not see it.
  # rq still spills a prefer job to a quiet build host, and at e30258d4 e2e-chromium-1 landed there and failed the
  # same way (one gallery test, ERR_NETWORK_CHANGED), and an e2e-cross container on the CI VM did it to
  # e2e-chromium-2 at b9284316. So the browser runs in its own network namespace, loopback only
  # (scripts/private-net.sh): wherever the shard lands, no interface appears under it. Its input set carries the
  # wrapper (NETNS).
  rig=prefer-idle
  shard "e2e-chromium-$n" linux 12 E2E+Q+NETNS "E2E_LANE=t3-e2e-c$n PW_WORKERS=6 bash scripts/private-net.sh pnpm exec playwright test --ignore-snapshots $NO_SCREENSHOTS${GROUP_F[i]}" "$rig"
  gate playwright -
done
# Firefox, WebKit and the iPhone project: only in the pinned Playwright image (EL9 hosts cannot run them).
# The CI VM and 4 workers: WebKit is the most CPU-bound engine here (the whole gallery paints at 5-6 frames a second in
# it on an idle CI VM), and at 8 workers beside another job (load ~70) 45 WebKit/iPhone tests timed out or saw
# animations run 8x slow; the same tests at 4 workers left 18, all of which were real (W2 cross-browser lane XB1,
# 2026-11-16). On a loaded build host (load 37+) they fail the same way, so the shards wait for the CI VM instead.
CROSS="PW_ALL_BROWSERS=1 PW_WORKERS=4 bash docker/playwright/run.sh e2e --project=firefox --project=webkit --project=iphone"
if [ $WITH_GALLERY -eq 1 ]; then
  for ((i = 0; i < ${#GALLERY_CROSS[@]}; i++)); do
    n=$((i + 1))
    shard "e2e-cross-gallery-$n" linux 14 E2E+Q "E2E_LANE=t3-e2e-xg$n $CROSS ${GALLERY_CROSS[i]} $GALLERY" idle
    gate playwright -
  done
fi
deal "$E2E_CROSS_SHARDS"
for ((i = 0; i < NGROUPS; i++)); do
  n=$((i + 1))
  shard "e2e-cross-$n" linux 14 E2E+Q "E2E_LANE=t3-e2e-x$n $CROSS${GROUP_F[i]}" idle
  gate playwright -
done

# The visual baselines, where CI renders them: Chromium in the pinned image, the gallery spec (PW_CHROMIUM=visual).
# The CI VM, 4 workers: on the build host it was red in all 15 recorded runs. At 36873ceb and b9284316 every red was
# a timeout, not a pixel difference: gallery captures that never settled, and 5 s waits for the Settings dialog and
# the intro landing at load 60, tests that pass in the host Chromium shards. Browser tests on the build host time out
# past load 37.
shard e2e-visual linux 10 E2E+Q 'E2E_LANE=t3-e2e-v PW_WORKERS=4 PW_CHROMIUM=visual bash docker/playwright/run.sh e2e --project=chromium' idle
gate playwright -
# The CI VM: the build host's buildx builder container cannot start (an NVIDIA mount it was created with; 2026-11-12), so the
# builder image is built and cached on the CI VM instead.
shard rust linux 16 RUST 'bash docker/run.sh rust-check' idle
shard windows windows 8 RUST 'cargo clippy --manifest-path src-tauri/Cargo.toml --locked -p app-tool-host --all-targets -- -D warnings; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; cargo test --manifest-path src-tauri/Cargo.toml --locked -p app-tool-host'
# Windows-native JS/TS (docs/ci-shards.md § The Windows shards): Node 24 per user, a real pnpm install on Windows,
# then Vitest, through scripts/winshard.ps1. Up to 3 windows jobs run at once while the Windows PC is idle (rq).
# t3 wraps a windows command in `powershell -NoProfile -Command`; the nested -File run's exit code is passed on.
WINSHARD='powershell -NoProfile -ExecutionPolicy Bypass -File scripts/winshard.ps1'
shard win-tool-host windows 6 WINJS+TOOLHOST "$WINSHARD --project node packages/tool-host; exit \$LASTEXITCODE"
shard win-cli windows 6 WINJS+PKGS+NATIVEJS "$WINSHARD --project node packages/cli packages/sdk packages/agent-runtime; exit \$LASTEXITCODE"
shard win-server-code windows 6 WINJS+PKGS+SERVER+NATIVEJS "$WINSHARD --project server server/features/code; exit \$LASTEXITCODE"
# Off the WSL rig ($RIG_LINUX_WSL): every green server run was on the host or the VM, and its first run there
# (cfee86d9, 2026-11-19) had 6 reds no other rig shows (the game-server relay answered 503, a bubblewrap job came back
# "held", a lease's git commit failed). Those are open in the ledger; until they are understood the shard runs where
# it has a record.
shard server linux 12 SERVER+WEB+Q 'pnpm server:test --maxWorkers=6' no-wsl
gate vitest server
shard backend linux 6 WEB+SCRIPTS 'pnpm check:backend --mock --writes --report backend-conformance.json'
# The other host-Chromium shards run in the loopback-only namespace too (scripts/private-net.sh, see the e2e groups
# above): on ci-a with a container starting every 2 s, browser-chromium never got its frames loaded ("did not become
# ready within 60000ms") and the brand gallery's axe tests failed 44 of 54 on the host network; in a namespace of
# their own, 37 of 37 files and 54 of 54 passed (integ 99d47808, 2026-11-14).
shard browser-chromium linux 10 BROWSER+Q+NETNS 'E2E_LANE=t3-browser bash scripts/private-net.sh pnpm test:browser:chromium' prefer-idle
gate vitest 'browser (chromium)'
shard browser-cross linux 14 BROWSER+Q 'E2E_LANE=t3-browser-x bash docker/playwright/run.sh vitest'
gate vitest 'browser (firefox),browser (webkit)'
shard bundles linux 10 E2E+SCRIPTS 'E2E_LANE=t3-bundles pnpm check:bundles'
shard vitals linux 8 E2E+NETNS 'E2E_LANE=t3-vitals bash scripts/private-net.sh pnpm check:vitals'
# Workers are capped where the default (a share of the build host's 48 threads) outgrows the cap: the first dry run's rebrand (10 GB)
# and unit (12 GB) shards were OOM-killed inside their scopes at the default worker counts.
shard rebrand linux 12 E2E+SCRIPTS+NETNS "E2E_LANE=t3-rebrand PW_WORKERS=6 bash scripts/private-net.sh pnpm check:rebrand $NO_SCREENSHOTS" prefer-idle
gate playwright -
# gitleaks needs the whole history in the mount: a worktree's .git is only a pointer, so scan a local clone at SHA.
# Only the commit's own history (--log-opts=HEAD): the clone holds every branch of the repository, and by default
# gitleaks reads them all, so another lane's work in progress turned this commit's shard red (W2 close, 2026-11-15).
# The container carries its own ceiling (4 CPUs, 4g, no swap): Docker runs it outside the shard's memory scope.
shard secrets linux 2 ALL 'scan=$(mktemp -d -p "$HOME") && git clone -q --no-local "$(git rev-parse --git-common-dir)" "$scan/repo" && git -C "$scan/repo" checkout -q --detach "$(git rev-parse HEAD)" && docker run --rm --cpus 4 --memory 4g --memory-swap 4g --network none --user "$(id -u):$(id -g)" -v "$scan/repo:/repo:ro" -w /repo ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f git --config .gitleaks.toml --redact --no-banner --exit-code 1 --log-opts=HEAD .; rc=$?; rm -rf "$scan"; exit $rc' docker-host
# One shard, or UNIT_SHARDS slices of it (`vitest --shard k/n`) once the plan splits it.
UNIT_CMD='pnpm test --maxWorkers=8'
if [ -n "$UNIT_FILES" ] && ! grep -qx 'ALL' "$UNIT_FILES"; then
  # A merge's affected tests only (t2.sh): the same projects and workers, the files `affected` selected.
  UNIT_CMD="pnpm exec vitest run --project node --project unit --maxWorkers=8$(quoted_list "$UNIT_FILES")"
fi
if [ "$UNIT_SHARDS" -le 1 ]; then
  shard unit linux 14 ALL "$UNIT_CMD" git
  gate vitest node,unit
else
  for ((k = 1; k <= UNIT_SHARDS; k++)); do
    shard "unit-$k" linux 14 ALL "$UNIT_CMD --shard $k/$UNIT_SHARDS" git
    gate vitest node,unit
  done
fi
# check:static (the 16 steps of package.json's check:static) plus the identifiers grep, in six shards: ESLint in its
# four parts (scripts/lint.ts: one run of `eslint .` sat at its 8 GB heap ceiling for 642 s on an idle WSL rig and 2332
# s on a loaded build host, about 95% of the old shard), `tsc -b` alone, and the other fourteen steps side by side, each well
# under a minute (static-fast, which t2.sh runs first as the merge's pre-gate). The lint and types shards need no
# repository, so their greens carry forward through rq's cache when only prose changed.
STATIC_FAST='lint:css|format:check|brand:check|check:crates|check:licenses|check:docs|check:icons|check:locales|check:openapi|check:secrets|check:private-infra|check:telemetry|check:ui-strings|check:kit-contract|check:portability'
shard static-fast linux 8 ALL "pnpm run --aggregate-output \"/^($STATIC_FAST)\$/\" && $IDENTIFIERS" git
LINT_RIG=''
if [ $LIST -eq 0 ] && ! lint_inputs_cover; then LINT_RIG=git; fi
shard static-types linux 8 LINT 'pnpm typecheck' "$LINT_RIG"
for part in src packages server rest; do
  shard "lint-$part" linux 10 LINT "LINT_TIMES=1 node scripts/lint.ts --part $part" "$LINT_RIG"
done

selected() {
  local name=$1 pattern
  if [ -n "$ONLY" ]; then
    local hit=1
    IFS=, read -ra pats <<<"$ONLY"
    # shellcheck disable=SC2053 # a pattern is a glob on purpose (--only 'e2e-*')
    for pattern in "${pats[@]}"; do [[ $name == $pattern ]] && hit=0; done
    [ $hit -eq 0 ] || return 1
  fi
  if [ -n "$SKIP" ]; then
    IFS=, read -ra pats <<<"$SKIP"
    # shellcheck disable=SC2053 # a glob on purpose
    for pattern in "${pats[@]}"; do [[ $name == $pattern ]] && return 1; done
  fi
  return 0
}

inputs_for() {
  local set=$1 part out=()
  IFS=+ read -ra parts <<<"$set"
  for part in "${parts[@]}"; do
    case $part in
      ALL) out+=("${ALL[@]}") ;; WEB) out+=("${WEB[@]}" "${PKGS[@]}") ;; SERVER) out+=("${SERVER[@]}") ;;
      RUST) out+=("${RUST[@]}") ;; SCRIPTS) out+=(scripts) ;; PKGS) out+=("${PKGS[@]}") ;; Q) out+=("${QUARANTINE[@]}") ;;
      WINJS) out+=("${WINJS[@]}") ;; TOOLHOST) out+=("${TOOLHOST[@]}") ;; NATIVEJS) out+=("${NATIVEJS[@]}") ;;
      E2E) out+=("${E2E[@]}") ;; BROWSER) out+=("${BROWSER[@]}") ;; LINT) out+=("${LINT[@]}") ;;
      NETNS) out+=(scripts/private-net.sh) ;;
      *) echo "t3: unknown input set $part" >&2; exit 2 ;;
    esac
  done
  printf '%s\n' "${out[@]}"
}

# The quarantine at the gated commit: gated only when that commit has the gate (an older --rev runs as it did), and
# the entries expired today go into the gated commands, so an entry expiring changes the shard's cache key and its
# next T3 runs it again (and fails it) instead of carrying a green from before the expiry.
GATED=0 QEXPIRED=none
if git -C "$REPO" cat-file -e "$SHA:scripts/flaky-gate.sh" 2>/dev/null; then
  GATED=1
  QEXPIRED=$(git -C "$REPO" show "$SHA:scripts/flaky-quarantine.json" 2>/dev/null | python3 -c '
import datetime, json, sys
today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
try:
    entries = json.load(sys.stdin).get("entries", [])
except Exception:
    print("unreadable"); sys.exit(0)
print(",".join(sorted(str(e.get("id")) for e in entries if str(e.get("expires", "")) < today)) or "none")')
fi
gated_cmd() { # gated_cmd <index>: the shard's command, through the quarantine's gate when it has one
  local i=$1 runner projects
  if [ $GATED -eq 0 ] || [ -z "${GATES[i]}" ]; then
    printf '%s' "${CMDS[i]}"
    return
  fi
  runner=${GATES[i]%%|*} projects=${GATES[i]#*|}
  printf 'FLAKY_EXPIRED=%s bash scripts/flaky-gate.sh %s %s %q -- bash -c %q' "$QEXPIRED" "${NAMES[i]}" "$runner" "$projects" "${CMDS[i]}"
}

if [ $LIST -eq 1 ]; then
  printf '%-20s %-8s %-11s %4s %-4s %s\n' SHARD CLASS RIG CAP GATE COMMAND
  for i in "${!NAMES[@]}"; do
    gated=-
    [ $GATED -eq 1 ] && [ -n "${GATES[i]}" ] && gated=q
    selected "${NAMES[i]}" &&
      printf '%-20s %-8s %-11s %3sG %-4s %s\n' "${NAMES[i]}" "${CLASSES[i]}" "${RIGS[i]:-any}" "${MEMS[i]}" "$gated" "${CMDS[i]:0:100}"
  done
  [ $GATED -eq 1 ] && echo "GATE q: through scripts/flaky-gate.sh (the flaky-test quarantine); expired entries today: $QEXPIRED"
  echo "SPLIT: CAP_SHARDS=$CAP_SHARDS GEN_ALONE_SHARDS=$GEN_ALONE_SHARDS E2E_SHARDS=$E2E_SHARDS E2E_CROSS_SHARDS=$E2E_CROSS_SHARDS UNIT_SHARDS=$UNIT_SHARDS (${DURATIONS:+planned from recorded durations}${DURATIONS:-defaults: no recorded durations})"
  exit 0
fi

# ── one clean checkout per shard ──
checkout() {
  local dir=$1
  if [ ! -d "$dir" ]; then
    git -C "$REPO" worktree add --quiet --detach "$dir" "$SHA" || return 1
  fi
  [ -z "$(git -C "$dir" status --porcelain)" ] || { echo "t3: $dir is not clean" >&2; return 1; }
}

NODE_PREFIX=''
[ -n "${T3_NODE_BIN:-}" ] && NODE_PREFIX="export PATH='$T3_NODE_BIN':\"\$PATH\"; "
echo "t3: gating $SHORT ($(git -C "$REPO" log -1 --format=%s "$SHA")), results in $OUT"
PIDS=() RUNNING=()
for i in "${!NAMES[@]}"; do
  name=${NAMES[i]}
  selected "$name" || continue
  dir="$RUN/$name"
  checkout "$dir" || { echo "refused 2 0 $name" >"$OUT/$name.result"; continue; }
  mapfile -t inputs < <(inputs_for "${INPUTS[i]}")
  run=$(gated_cmd "$i")
  case ${CLASSES[i]} in
    linux) cmd=(bash -c "${NODE_PREFIX}pnpm install --frozen-lockfile --offline --reporter=silent && $run") ;;
    windows) cmd=(powershell -NoProfile -Command "${CMDS[i]}") ;; # rq runs `& <argv>` in PowerShell
    # Any other class (none since the macOS shard went, rule 17): a login shell with cargo on the PATH.
    *) cmd=(bash -lc "export PATH=\"\$HOME/.cargo/bin:\$PATH\"; ${CMDS[i]}") ;;
  esac
  rig=()
  case ${RIGS[i]} in
    '') ;;
    git) rig=(--git) ;; # any rig, with the repository
    prefer-idle) rig=(--prefer "$RIG_LINUX_VM") ;; # load-sensitive: waits for the quiet VM, spills to the WSL rig, never to a busy host
    # A pinned shard (Docker, load) stays pinned: a plain `--rig` is soft since 2026-11-16 and spilled the server
    # shard to the WSL rig, which has no Docker (rq judges fitness by the command text; `pnpm server:test` names none).
    idle) rig=(--rig "$RIG_LINUX_VM" --hard-pin "t3 shard $name needs $RIG_LINUX_VM: Docker on an idle rig") ;;
    docker-host) rig=(--rig "$RIG_LINUX_HOST" --hard-pin "t3 shard $name needs $RIG_LINUX_HOST: Docker") ;;
    no-wsl) rig=(--avoid "$RIG_DISPATCHER_WSL") ;; # any rig but the WSL2 one
    *) echo "t3: shard $name has an unknown rig tag ${RIGS[i]}" >&2; exit 2 ;;
  esac
  # A sliced family's shard carries its slice count in its rq name (`capabilities-3/11`): the recorded durations
  # (scripts/lib/affected/durations.ts) then know what count a time was measured under.
  of=''
  case $name in
    capabilities-[0-9]*) of=/$CAP_SHARDS ;;
    generators-alone-[0-9]*) of=/$GEN_ALONE_SHARDS ;;
    e2e-chromium-[0-9]*) of=/$E2E_SHARDS ;;
    e2e-cross-[0-9]*) of=/$E2E_CROSS_SHARDS ;;
    unit | unit-[0-9]*) of=/$UNIT_SHARDS ;;
  esac
  (
    started=$(date +%s)
    "$RQ" run --class "${CLASSES[i]}" --tier "$T3_TIER" --mem "${MEMS[i]}" --name "$T3_NAME$name$of" --cwd "$dir" \
      "${rig[@]}" "${NOCACHE[@]}" --inputs "${inputs[@]}" -- "${cmd[@]}" >"$OUT/$name.log" 2>&1
    rc=$?
    ended=$(date +%s)
    status=pass
    [ $rc -ne 0 ] && status=fail
    [ $rc -eq 69 ] && status=refused
    grep -q 'cache HIT' "$OUT/$name.log" && status=cached
    # Green only because every failure was quarantined (scripts/flaky-gate.sh's verdict).
    [ $rc -eq 0 ] && grep -qE 'FLAKY-VERDICT pass-quarantined' "$OUT/$name.log" && status=pass-q
    echo "$status $rc $((ended - started)) $name" >"$OUT/$name.result"
  ) &
  PIDS+=($!) RUNNING+=("$name")
  sleep 1 # keep the submission order (long poles first) in rq's FIFO
done
echo "t3: ${#RUNNING[@]} shard(s) submitted: ${RUNNING[*]}"
wait "${PIDS[@]}"

# ── collect ──
failed=0
# WALL: from submission to result (queue included). RUN: the job itself, as rq reports it (time and rig).
printf '\n%-18s %-8s %5s %8s  %-16s %s\n' SHARD RESULT EXIT WALL RUN LOG
for name in "${RUNNING[@]}"; do
  read -r status rc secs _ <"$OUT/$name.result"
  ran=$(grep -oE '(PASS|FAIL) \(exit [0-9]+, [0-9.]+s on [a-z0-9]+' "$OUT/$name.log" | tail -1 | sed -E 's/.*, //')
  printf '%-18s %-8s %5s %7ss  %-16s %s\n' "$name" "$status" "$rc" "$secs" "${ran:--}" "$OUT/$name.log"
  case $status in
    pass | pass-q | cached) [ $KEEP -eq 1 ] || git -C "$REPO" worktree remove --force "$RUN/$name" 2>/dev/null ;;
    *) failed=$((failed + 1)) ;;
  esac
done
echo

# ── the flaky-test quarantine (docs/ci-shards.md § Flaky tests) ──
# Every quarantined failure is listed here as well as in its shard's log, a cached shard's from the run it carries
# forward. Each gated shard's FLAKY-RESULT lines (pass or fail per entry it reached) go to the history, and an entry
# whose test passed FLAKY_PASS_STREAK runs in a row (scripts/lib/flaky.ts PASS_STREAK_FOR_REMOVAL) is flagged.
HIST=${FLAKY_HISTORY:-$T3_ROOT/flaky-history.tsv}
FLAKY_PASS_STREAK=5
QUARANTINED=() EXPIRED=() SEEN=()
for name in "${RUNNING[@]}"; do
  log="$OUT/$name.log" src="$OUT/$name.log" note=''
  carried=$(sed -nE 's/.*cache HIT [0-9a-f]+: PASS .* log ([^ )]+)\).*/\1/p' "$log" | tail -1)
  [ -n "$carried" ] && [ -f "$carried" ] && src=$carried note=" (carried forward from $(basename "$carried" .log))"
  while IFS= read -r line; do QUARANTINED+=("${line#FLAKY-QUARANTINED }$note"); done < <(grep -oE 'FLAKY-QUARANTINED .*' "$src")
  while IFS= read -r line; do EXPIRED+=("${line#FLAKY-EXPIRED }"); done < <(grep -oE 'FLAKY-EXPIRED .*' "$log")
  [ -n "$carried" ] && continue # a cache hit is not a new run of the test
  while read -r _ id result shard_name; do
    printf '%s\t%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$SHORT" "$shard_name" "$id" "$result" >>"$HIST"
    SEEN+=("$id")
  done < <(grep -oE 'FLAKY-RESULT [a-z0-9-]+ (pass|fail) [a-z0-9-]+' "$log")
done
if [ ${#QUARANTINED[@]} -gt 0 ]; then
  echo "QUARANTINED FAIL (${#QUARANTINED[@]}; reported, did not fail their shards; scripts/flaky-quarantine.json):"
  printf '  %s\n' "${QUARANTINED[@]}"
  echo
fi
if [ ${#EXPIRED[@]} -gt 0 ]; then
  echo "EXPIRED QUARANTINE (failed their shards: renew with new evidence, or fix the test and remove the entry):"
  printf '  %s\n' "${EXPIRED[@]}"
  echo
fi
if [ ${#SEEN[@]} -gt 0 ]; then
  for id in $(printf '%s\n' "${SEEN[@]}" | sort -u); do
    streak=$(awk -F'\t' -v id="$id" '$4 == id { n = ($5 == "pass") ? n + 1 : 0 } END { print n + 0 }' "$HIST")
    [ "$streak" -ge $FLAKY_PASS_STREAK ] &&
      echo "FLAKY: $id passed $streak runs in a row: remove its entry from scripts/flaky-quarantine.json (history: $HIST)"
  done
fi
if [ $failed -gt 0 ]; then
  echo "t3: $failed shard(s) not green; their checkouts are kept under $RUN for inspection"
  exit 1
fi
echo "t3: all ${#RUNNING[@]} shard(s) green for $SHORT"
