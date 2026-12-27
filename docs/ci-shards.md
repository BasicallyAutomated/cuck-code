# CI: the T3 shard plan

The wave gate (T3, `docs/design/DESIGN.md` § Test tiers) is the full gate, once per wave, on the integration head.
Run as one sequence (`pnpm verify`, then the container and native jobs) it takes hours, because its long poles
(`check:generators`, `check:capabilities`, the full e2e suite) run one after another. This plan cuts it into
**independent shards** that the dispatcher `rq` runs at the same time across the rigs.

The jobs are [docs/ci.md](ci.md)'s, unchanged: a shard is one of them, or one slice of one. `scripts/t3.sh` submits
them and collects the result. No shard should take more than about 10 minutes on an idle rig (§ Why these splits).

**A merge never runs a full `t3.sh`.** It runs `scripts/t2.sh`, which runs only the shards the merged change can
reach (§ The merge gate). T3 is once per wave, on the integration head.

## The rules every shard follows

- **Its own clean checkout.** `t3.sh` makes a git worktree per shard at the commit being gated, and the job starts
  with a frozen, offline install (`pnpm install --frozen-lockfile --offline`). That is ci.md's "a clean checkout,
  never a reused working tree" rule, and it is also what lets two shards that build into the same folder run at once
  (`check:bundles` and `check:vitals` both write `dist/web`). The worktrees live on `/home`, where pnpm's store is,
  so the install hard-links and takes seconds.
- **Tier T3.** rq starts a T3 job only while fewer than (pool − 2) linux jobs of tiers T2/T3/other run. With the build host's 4
  slots and the CI VM's 2, that is **4 linux shards at once**, and the 2 slots kept for T0/T1 stay free for the lanes.
  There is no macOS shard (Windows and Linux only: LANE-PROTOCOL rule 17). The windows class has up to 6 on the Windows PC with nobody at it, 3 on half
  its CPUs while the owner is there (rq's idle check; § The Windows shards).
- **Long poles first.** `t3.sh` submits in the order of the table below, one second apart, so rq's FIFO (within a
  tier) starts the long ones first.
- **Declared inputs.** Each shard names the files it reads (`--inputs`). rq hashes them with the command, and a later
  T3 whose inputs and command match an earlier PASS is skipped with a cache hit. So after a fix to one red shard,
  every shard whose inputs that fix did not touch carries its green forward. The input sets never name a folder
  that holds `node_modules` or build output (`packages/*` is listed by subfolder for that reason).
- **Memory.** Each shard has a cap of 16 GB at most, inside `heavy`'s scope on the build host or `ci-run` on the CI VM. An exit
  137 is a leak to fix, never a shard to re-run.
- **A rig only where it must.** Shards that need the repository (`git grep`, history, git's file list) say
  `rq --git`: rq carries the commit with its whole history to the CI VM and the WSL rig (an object store on each rig, and a
  bundle of only what that store lacks, built once per commit; the commit is part of the cache key), so they run on
  any rig. That covers the brand audit and `check:secrets`' file list (`static-fast`), the generators' copies, the
  unit tests and `git grep` for the identifiers. Only `secrets` stays pinned to the build host, for Docker (gitleaks' pinned
  image; the WSL rig has no Docker). `static-types` and the four `lint-*` shards need no repository, so they run without
  `--git` and their cache key is their files alone: a commit that changes only prose carries their greens forward.
  `t3.sh` checks this per gated commit (`lint_inputs_cover`): every tracked code or JSON file must be in their
  inputs (**LINT**) or be imported by no code, and otherwise they get `--git` too, which is always correct.
- **The load-sensitive shards prefer the CI VM.** On the build host, beside the lanes, the gallery's screenshots and axe tests, the
  server's container tests and the browser tests went red on time-outs at a load average of 37 to 150, while the
  same tests passed on an idle CI VM (W1 T3, 2026-11-13). So `e2e-gallery-*`, `e2e-chromium-1` and `-2` (the two
  heaviest spec groups), `browser-chromium` and `rebrand` say `rq --prefer <ci-vm>`: they wait for the CI VM and spill to
  the WSL rig, never to a busy build host. The shards that need Docker on an idle rig, `e2e-cross-*` and `e2e-cross-gallery-*`
  (WebKit is the most CPU-bound engine; they also run 4 workers, not 8: W2 cross-browser lane, 2026-11-16), `server`
  and `rust`, are hard-pinned to the CI VM; while the CI VM is down rq refuses them (exit 69) and t3 reports them not green,
  never moved back to a loaded build host. The capability flips (139 of 139 red) were not load but Vitest's module cache
  (`vitest.config.ts`, `fsModuleCache`), so since 2026-11-16 they run on any rig. The 2 slots kept for T0/T1 are
  counted over the whole pool as before.

## The shards

Inputs: **ALL** is the whole source tree (app, packages, site, server, scripts, docs, configs). **WEB** is the app
and its tests and configs, plus the workspace packages. **E2E** is WEB without the in-process tests (`tests/unit`,
`tests/node`, `tests/browser`, the packages' `test/` folders) and `vitest.config.ts`, plus the scripts the build
imports (`scripts/lib`, `scripts/brand-*.ts`, `scripts/web-headers.ts`) and the files the app imports as text
(`legal/`, `CHANGELOG.md`, `docs/openapi.json`, `licenses/`): what the e2e suite and the app's build load (`scripts/affected.test.ts` § the shard inputs checks that nothing they load lies outside it), so a
unit-test fix no longer invalidates a green e2e shard. **BROWSER** is E2E plus Vitest's config, `tests/browser` and
`tests/unit` (its tests import the shell harness). **LINT** is every file ESLint and `tsc -b` read and no prose:
the code folders, the configs and tsconfigs, the lockfiles and patches, and `docs/openapi.json` (the one file under
`docs/` code imports). **RUST** is `src-tauri` (without `target/`), the toolchain file, `.cargo`, `docker/` and the
tool-host conformance suite. **NETNS** is `scripts/private-net.sh`, the loopback-only network namespace the
host-Chromium shards run in (`e2e-chromium-*`, `browser-chromium`, `vitals`, `rebrand`: no Docker veth interface appearing beside them, so no `net::ERR_NETWORK_CHANGED`). **SERVER** is `server/` (without `node_modules`).

| #     | Shard                                       | From ci.md                      | Class, rig                     | Cap   | Inputs              | Command                                                                                                                                                                    |
| ----- | ------------------------------------------- | ------------------------------- | ------------------------------ | ----- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `generators-together`                       | static (its 3rd step)           | linux, any (`--git`)           | 16 GB | ALL                 | `check-generators.ts --stage together`: every removable feature removed in one copy, its gates, then the unit tests                                                        |
| 2     | `generators-generate`                       | static (its 3rd step)           | linux, any (`--git`)           | 16 GB | ALL                 | `check-generators.ts --stage generate`: stages 1 and 2 (the generators, every gate, the byte-identical round trip)                                                         |
| 3–7   | `generators-alone-1` … `-<n>`               | static (its 3rd step)           | linux, any (`--git`)           | 12 GB | ALL                 | `check-generators.ts --stage alone --alone-slice <k>/<n>`: the single removals, round-robin (n from § Shard budgets, default 5)                                            |
| 8–15  | `capabilities-1` … `-<n>`                   | the `verify` step               | linux, any                     | 16 GB | ALL                 | `pnpm check:capabilities --shard <k>/<n>` (round-robin slices of the switch values, n from § Shard budgets; slice 1 also runs the typecheck)                               |
| 16–18 | `e2e-gallery-1` … `-3`                      | e2e (the Chromium projects)     | linux, prefer the CI VM        | 12 GB | E2E                 | the gallery spec in three: `--grep 'gallery \(light\)'`, `--grep 'gallery \(dark\)'`, and the rest (`--grep-invert` of both), screenshots ignored                          |
| 19–22 | `e2e-chromium-1` … `-4`                     | e2e (the Chromium projects)     | linux, prefer the CI VM        | 12 GB | E2E + NETNS         | `E2E_LANE=t3-e2e-c<n> PW_WORKERS=6 bash scripts/private-net.sh pnpm exec playwright test --ignore-snapshots --grep-invert 'screenshot: [a-z0-9-]+ section' <spec group n>` |
| 23–25 | `e2e-cross-gallery-1` … `-3`                | e2e (Firefox, WebKit, iPhone)   | linux, the CI VM (Docker)      | 14 GB | E2E                 | the gallery spec in the same three parts, in the image                                                                                                                     |
| 26–29 | `e2e-cross-1` … `-4`                        | e2e (Firefox, WebKit, iPhone)   | linux, the CI VM (Docker)      | 14 GB | E2E                 | `PW_ALL_BROWSERS=1 PW_WORKERS=4 bash docker/playwright/run.sh e2e --project=firefox --project=webkit --project=iphone <spec group n>`                                      |
| 30    | `e2e-visual`                                | e2e (the screenshot baselines)  | linux, the CI VM (Docker)      | 10 GB | E2E                 | `PW_WORKERS=4 PW_CHROMIUM=visual bash docker/playwright/run.sh e2e --project=chromium` (the gallery's screenshots, in the image that renders the baselines)                |
| 31    | `rust`                                      | rust                            | linux, the CI VM (Docker)      | 16 GB | RUST                | `bash docker/run.sh rust-check`                                                                                                                                            |
| 32    | `windows`                                   | windows (first half)            | windows, Windows PC            | 8 GB  | RUST                | `cargo clippy -p app-tool-host --all-targets -- -D warnings`, then `cargo test -p app-tool-host` (`--locked`)                                                              |
| 32a   | `win-tool-host`                             | (Windows-native JS)             | windows, Windows PC            | 6 GB  | WINJS, tool host    | `scripts/winshard.ps1 --project node packages/tool-host`                                                                                                                   |
| 32b   | `win-cli`                                   | (Windows-native JS)             | windows, Windows PC            | 6 GB  | WINJS, PKGS         | `scripts/winshard.ps1 --project node packages/cli packages/sdk packages/agent-runtime`                                                                                     |
| 32c   | `win-server-code`                           | (Windows-native JS)             | windows, Windows PC            | 6 GB  | WINJS, PKGS, SERVER | `scripts/winshard.ps1 --project server server/features/code` (SQLite)                                                                                                      |
| 35    | `backend`                                   | backend-conformance             | linux, any                     | 6 GB  | WEB, scripts        | `pnpm check:backend --mock --writes --report backend-conformance.json`                                                                                                     |
| 36    | `browser-chromium`                          | browser                         | linux, prefer the CI VM        | 10 GB | BROWSER + NETNS     | `bash scripts/private-net.sh pnpm test:browser:chromium`                                                                                                                   |
| 37    | `browser-cross`                             | e2e (its vitest half)           | linux, any (Docker)            | 14 GB | BROWSER             | `bash docker/playwright/run.sh vitest` (Firefox and WebKit)                                                                                                                |
| 38    | `bundles`                                   | bundles                         | linux, any                     | 10 GB | E2E, scripts        | `pnpm check:bundles`                                                                                                                                                       |
| 39    | `vitals`                                    | vitals                          | linux, any                     | 8 GB  | E2E + NETNS         | `bash scripts/private-net.sh pnpm check:vitals` (its budgets scale by a CPU probe, so a busy rig still measures fairly)                                                    |
| 40    | `rebrand`                                   | rebrand                         | linux, prefer the CI VM        | 12 GB | E2E, scripts, NETNS | `PW_WORKERS=6 bash scripts/private-net.sh pnpm check:rebrand --grep-invert 'screenshot: [a-z0-9-]+ section'`                                                               |
| 41    | `secrets`                                   | secrets                         | linux, the build host (Docker) | 2 GB  | ALL                 | gitleaks over the commit's history (ci.md's pinned image, `--log-opts=HEAD`), in a local clone at it                                                                       |
| 42    | `unit`                                      | static (its 2nd step)           | linux, any (`--git`)           | 14 GB | ALL                 | `pnpm test --maxWorkers=8` (at a merge: the affected node + unit test files only)                                                                                          |
| 43    | `static-fast`                               | static (1st step) + identifiers | linux, any (`--git`)           | 8 GB  | ALL                 | the 14 `check:static` steps other than `typecheck` and `lint`, side by side, then the identifiers `git grep`                                                               |
| 44    | `static-types`                              | static (1st step)               | linux, any                     | 8 GB  | LINT                | `pnpm typecheck` (`tsc -b`)                                                                                                                                                |
| 45–48 | `lint-src`, `-packages`, `-server`, `-rest` | static (1st step)               | linux, any                     | 10 GB | LINT                | `node scripts/lint.ts --part <part>`: `eslint src`, `eslint packages`, `eslint server`, and `eslint .` without those three                                                 |

`--only static`, `--only generators` and `--only capabilities` name the whole family each was split into.

Each shard's E2E lane (`E2E_LANE=t3-<shard>`) keeps its build, port and report folders apart from the others.

**Screenshot-only tests are left out where snapshots are ignored.** The gallery's `screenshot: <section> section`
tests check nothing but their screenshot. The host e2e shards and `rebrand` ignore snapshots, so there those tests
rendered the whole library about 160 times for no check, and on the CI VM some still waited for the page after 90 s (W1
T3, 2026-11-13). Those shards pass `--grep-invert 'screenshot: [a-z0-9-]+ section'`; `e2e-visual` runs them, with
their baselines.

**The e2e split.** The specs at the gated commit are dealt into N groups (default 4, `--e2e-shards`), weighted by
their number of `test(` calls, largest first onto the lightest group. Each group runs twice: on the host for the
Chromium family (`chromium`, `pixel` and the variant projects, `playwright.config.ts`'s defaults), and in the
pinned Playwright image for Firefox, WebKit and the iPhone. The host shards ignore screenshot expectations, and
`e2e-visual` checks them in the image, where the baselines are rendered (`playwright.config.ts`, `PW_CHROMIUM`):
the first dry run's host Chromium shard differed from two gallery baselines by 1% of their pixels. Together they
cover ci.md's e2e job, which runs every project in the image.

## Flaky tests: the quarantine

A test that fails only under load must not force a full re-run of its shard, and it must not be hidden either. The
quarantine is the one place such a test is listed, with the evidence that it is load and not a bug, and an expiry.

**The file.** `scripts/flaky-quarantine.json` (beside the repo's other allowlists, `scripts/secrets-allow.json` and
`scripts/crate-age-allow.json`). One entry per test or per symptom:

| Field              | What it holds                                                                                                                                               |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | kebab-case, unique                                                                                                                                          |
| `file`             | the repo-relative test file (for Playwright, the file the test is declared in, as its report names it); a glob needs `failure`                              |
| `test`             | a regular expression over the test's full name: Vitest's titles joined by `>`, Playwright's by `›`, as the logs print them; `^$` is "the file did not load" |
| `project`          | optional: the Vitest project (`server`, `unit`, `browser (chromium)`; `browser` is every instance) or the Playwright project                                |
| `failure`          | optional: a regular expression the failure's message must match, for an entry that names a symptom rather than one test                                     |
| `evidence`         | one or more `{date, failed, passed}`: the log (rq id, rig, what ran beside it) where it failed, and the run where the same test passed at the same code     |
| `cause`            | the suspected cause, in a sentence or two                                                                                                                   |
| `owner`            | the area that fixes it, renews the entry or removes it                                                                                                      |
| `added`, `expires` | `expires` (the last day it excuses a failure, UTC) is at most 14 days after `added`, or after `renewed`                                                     |
| `renewed`          | set when the entry is renewed; the evidence must then hold a failure from that day or later                                                                 |

`scripts/flaky-quarantine.test.ts` (a unit test, so the `unit` shard and every lane's `pnpm test` run it; also
`node scripts/flaky-quarantine.ts check`) refuses an entry with no evidence (a failing run and a passing one), no
cause, owner or expiry, an expiry more than 14 days out, a renewal without new evidence, a file that does not exist,
an entry that would excuse anything (a glob, or a test pattern matching every name, without a failure signature),
and duplicates (the same id, or the same file, test and project).

**How a shard decides.** The test shards (`unit`, `browser-chromium`, `browser-cross`, `e2e-chromium-*`,
`e2e-gallery-*`, `e2e-cross-*`, `e2e-cross-gallery-*`, `e2e-visual`, `rebrand`; GATE `q` in `t3.sh --list`) run their command through
`scripts/flaky-gate.sh <shard> <vitest|playwright> <projects> -- <command>`. The command runs once, unchanged, with
`TEST_JSON_REPORT` naming `test-results/flaky/<shard>/report.json`, which makes `vitest.config.ts` and
`playwright.config.ts` add the runner's stock `json` reporter (and `docker/playwright/run.sh` passes it into the
image). Then `node scripts/flaky-quarantine.ts verdict` reads that report; nothing is re-run to decide.

- A failure an unexpired entry names goes to its own **QUARANTINED FAIL** section and does not fail the shard
  (t3's RESULT column shows `pass-q`). Every other failure is listed under **FAIL** and fails it, as before.
- An **expired** entry excuses nothing, and a shard whose run reached its test fails ("EXPIRED QUARANTINE") until
  someone renews the entry with new evidence or fixes the test and removes it. The entries expired today are part of
  every gated shard's command, so an expiry changes its rq cache key and the next T3 runs it, rather than carrying
  forward a green from before.
- Whatever the quarantine says, the shard fails when the report cannot pin the failure on a test: no report, a runner
  killed by a signal (an exit 137 is a leak, never a flake), Vitest's unhandled errors, Playwright's errors outside
  any test, a non-zero exit with no failed test, or a report whose count of failures disagrees with its records.

**What `t3.sh` adds.** After the shard table it lists every quarantined failure of the run (a cached shard's from the
run it carries forward), every expired entry, and the runs: each gated shard's `FLAKY-RESULT` lines (per entry it
reached, pass or fail) are appended to `$T3_ROOT/flaky-history.tsv` (`FLAKY_HISTORY`). An entry whose test passed
**5 runs in a row** is flagged ("FLAKY: <id> passed 5 runs in a row: remove its entry"): it is no longer failing, so
it should not keep an excuse. `t2.sh` runs the same gate (it calls `t3.sh`) and re-runs the gated shards it covers when
the quarantine or the gate changes. `lane-finish.sh` (check 5) requires every entry a lane adds or changes to be named
in its ledger fragment and current, and notes each quarantined test file the lane changed.

**Not quarantined, on purpose.** A failure that is deterministic, every time or at random whatever the load, is fixed,
never listed. From the W1/W2 T3 logs: the capability flips' 139 of 139 were Vitest's module cache, not load
(`vitest.config.ts`, `fsModuleCache`), and the shards' placement on the CI VM is the answer to load-wide reds, not a
quarantine; the privacy export link's `expected 200 to be 404` (`t3int:server`) was the 1-in-64
forged signature fixed in 941738e; the server secrets test's tamper case (`secrets.test.ts`) changes the ciphertext's
last base64url character, which can leave the decoded bytes unchanged (a random failure); the unit
shard's reds (strip-server, check-backend, browser-deps, the locale catalogs) repeated at the code that had them: bugs,
not load. The shards that
are not tests of a suite (`static-*`, `lint-*`, `generators-*`, `capabilities-*`, `bundles`, `vitals`, `backend`,
`rust`, `windows`, the `win-*` shards, `secrets`) are not gated.

**The seed (2026-11-15).** Each from a W1/W2 T3 failure under load that passed at the same code on a quieter run:
`server-code-sandbox-reads` (server code.test, 2 of 448 and 2 of 538 beside other heavy shards; 538 of 538 alone),
`browser-test-file-import` (browser test files that fail to load, "Failed to fetch dynamically imported module", 7 to 9
files a run under load), `browser-virtual-list-keyboard` and `browser-delta-respawn-stream` (fixed frame and poll
budgets on a contended CI VM), and four `e2e-chromium-2` entries for the 6 failures of the W1 run at `c662ff4` (200%-text
projects, beside the generators, capabilities and another e2e shard) that passed in the next runs. The entries cite
their logs.

## The Windows shards

Besides `windows` (the tool host's Rust half), three shards run the cross-platform JS/TS on Windows itself, the way a
Windows developer or a Windows worker runs it: no WSL, no Docker, a real `pnpm install` on NTFS, `cmd.exe` under the
Node host's commands. **WINJS** is what the root Vitest config loads (`vite.config.ts` reaches `config/`, `tools/`,
`scripts/lib` and `src/`), the install's inputs and `scripts/winshard.ps1`; each shard adds the code it tests.

- **The PC.** The Windows PC (`rq --class windows`) is the owner's working machine: user space only, never WSL, never a
  system-wide install or elevation. Every job runs at BelowNormal priority, inherited by all it starts, so the
  owner's apps win any contention; nothing of the owner's is ever pre-empted or killed. rq starts a job only after
  an idle check (CPU over 20 s, our own jobs' CPU in the same window, free memory, `quser`) that began after the
  previous windows job started. With **nobody there** (nobody signed in, or no input for 10 minutes) it runs up to
  6 jobs, memory deciding (16 GB left free beyond the caps). With the **owner there** (signed in and active, or
  `quser` cannot tell) it keeps to about half the machine: up to 3 jobs, all on the upper 16 of the 32 logical
  CPUs (processor affinity), 30 GB of `--mem` in total, and a start only while the owner's own load (total CPU minus
  ours) is under 50%. The 4 windows shards (these 3 and `windows`) fit either way.
- **`scripts/winshard.ps1`.** Puts the pinned Node 24 first on the PATH (unpacked per user under
  `%LOCALAPPDATA%\cc-node` on first use, checked against nodejs.org's SHA-256), installs with the PC's pnpm (which
  switches itself to `packageManager`'s version, per user) from its per-user store (`--frozen-lockfile
--prefer-offline`: seconds once the store is warm), and runs Vitest with
  `RQ_THREADS` workers (rq sets 5 with the owner there, 8 without; cargo reads `CARGO_BUILD_JOBS`, set alike). No `@cuckcode` package comes from the registry: the workspace packages are local.
- **`win-tool-host`**: the Node host's conformance suite in process, over the wire and over the worker wire, the
  stdio host, the transfer files, checkpoints, terminal resume over `cmd.exe`, and `test/node-commands.test.ts`.
- **`win-cli`**: the CLI (headless mode against the mock, permissions, instruction files, the worker's install and
  update), the SDK and the agent runtime.
- **`win-server-code`**: the code module's projects on SQLite (local mode, the desktop's database).

What is skipped on Windows, each by name or with its reason beside it, never silently:

| Skipped                                                                    | Why                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The conformance cases whose command is POSIX shell (8, plus 1 worker case) | `sleep`, `printenv`, `cat`, `yes`, `pwd`, `1>&2`: the in-memory host's vocabulary; the Node host runs `cmd.exe` there. `test/node-commands.test.ts` checks the same (exit, streams, cwd, stdin, scrubbed environment, output limit, timeout, cancel, each killing the command's child) with `node <script>` commands. |
| `the code module over a real sandbox`, the server workspace conformance    | A Linux sandbox image and the Docker socket.                                                                                                                                                                                                                                                                          |
| The worker's sandbox placement and lease limits (A3.6, A3.9)               | Linux-only by design (namespaces, cgroups, `prlimit`).                                                                                                                                                                                                                                                                |
| The Rust host's conformance (`rust.test.ts`, `worker-rust.test.ts`)        | Needs the built binary (`TOOL_HOST_RUST_BIN`); the `windows` shard tests the Rust host there.                                                                                                                                                                                                                         |
| `sys.stats` against `/proc`, the enforcement probe of the user manager     | Linux interfaces.                                                                                                                                                                                                                                                                                                     |
| The sandbox runner (`runner/`)                                             | Not run on Windows at all: it drives a Linux container engine with the Linux host's paths (16 of its 74 tests assume them).                                                                                                                                                                                           |

POSIX file modes (`0600`) are asserted only off Windows, which has none to set.

**First run (2026-11-15, at `e5b2a1f`, `t3.sh --only 'win-*'`).** All three ran at once in the 3 windows slots,
admitted about 20 s apart by the idle check (CPU 3%, then 14% and 16% with the first jobs running; 54–55 GB free):

| Shard             | Result | WALL  | RUN  | Tests                            |
| ----------------- | ------ | ----- | ---- | -------------------------------- |
| `win-tool-host`   | pass   | 71 s  | 46 s | 17 files: 279 passed, 53 skipped |
| `win-cli`         | pass   | 87 s  | 41 s | 18 files: 96 passed, 8 skipped   |
| `win-server-code` | pass   | 106 s | 41 s | 6 files: 8 passed, 25 skipped    |

The install takes about 8 s with the PC's store warm. Getting there found four product bugs on Windows, each fixed:
checkpoints restored LF files as CRLF under Git for Windows' `core.autocrlf=true`; the transfer files followed a
planted symlink (no `O_NOFOLLOW` there); the user instruction file's label read `~\.claude\CLAUDE.md`; and, on
every platform, `worker install --trust <key>` threw for a key that starts with `-` (one in 64).

## What T3 leaves out, and why

- **Native bundles** (`linux-deb`, `smoke-deb`, `linux-rpm`, `smoke-rpm`, `flatpak`, native e2e, `cross-check`):
  release mode and the native wave, not every T3. They take `docker/run.sh` builder images and long builds.
- **supply-chain**: weekly, and on a change to a lockfile or a policy file (`pnpm affected` lists it then).
- **The second half of the Windows job.** The Tauri shell builds and the installer smokes need the frontend built on
  that machine. The Windows PC now runs Node (the `win-*` shards), but not the frontend build or the installers. Until
  then the platform shards cover the tool host
  (Rust and Node), the CLI and the code module's SQLite half, and ci.md's full jobs stay owed.
- **Tier-B perf** (`pnpm test:perf`): its budgets hold only on an otherwise idle machine, which a T3 never is.

## Why these splits (2026-11-16)

The measurement of 2026-11-16 (the last 400 rq rows: 221 T3 jobs, 22.6 machine-hours) found three shards far past
the ~10 minutes one should take, each for a reason a split fixes without changing what is checked:

- **`static`: single-process ESLint.** `eslint .` sat at its 8 GB heap ceiling (`--max-old-space-size=8192`) and
  spent its time collecting garbage: 642 s on an idle WSL rig, 2332 s on a loaded build host, about 95% of the shard. The
  same files in four runs (`scripts/lint.ts`: `src`, `packages`, `server`, and `.` without those three) took 214 s
  together, none over 6 GB. The four are a partition of `eslint .` (same flat config and global ignores, every file
  in exactly one part, `--max-warnings=0` on each), so `pnpm lint` itself now runs them one after the other, and T3
  runs each as its own shard. `tsc -b` is its own shard, and the other fourteen steps (each under a minute) are
  `static-fast`.
- **`generators`: ten copies one after another.** Stage 3's removals ran one copy at a time (`GEN_COPIES=1`, each
  copy's ESLint needing ~7 GB), ~330 s a copy on the WSL rig, 3300 s for ten, and 1200–5900 s on the build host.
  `check-generators.ts --stage generate|together|alone [--alone-slice k/n]` runs one part; `stagePlan` makes the three
  stages, with every slice of `alone`, exactly the whole run (`scripts/gen/check-generators.test.ts`). Inside each copy
  the ESLint gate is `pnpm lint`, so the partitioned run.
- **`capabilities`: 139 switch values in 3 slices**, 30–50 minutes each. 8 slices of the same round-robin `--shard
k/n` (which already guarantees the slices are disjoint and together the whole run): ~17 values a slice.
- **`e2e-chromium-1`: the gallery spec.** The dealer weighs specs by their `test(` calls, and the gallery's looped
  tests (about 700 per run) are 26 calls, so it shared a group with others; and with `fullyParallel` off its tests run
  one after another per project, its chromium project alone about 15 minutes. The group took 17–19 minutes while groups
  3 and 4 took 5–8. The gallery now has three shards of its own (its `gallery (light)` and `gallery (dark)` describes,
  and the rest: three greps that partition it), the other specs are dealt into the four groups, and the cross-browser
  runs are split the same way (`e2e-cross-gallery-*`).

Measured times, before and after: § Split proof (2026-11-16).

## Shard budgets: split when a shard grows (A3.31)

No shard should take more than about 10 minutes (600 s). The families that are slices of one run are split by a plan,
not by hand: `scripts/lib/affected/shard-plan.ts` reads the recorded durations (`shard-durations.json`, refreshed with
`node scripts/lib/affected/durations.ts record --history <rq history.jsonl> --since <day> --out …`) and gives each
family the least slice count, at or above its default, that brings its slowest recorded slice under the budget,
assuming the slowest slice scales as n/m. `t3.sh` reads that plan at the gated commit (`SPLIT:` in `--list`):

| Family               | t3 variable        | Default | Most | How it is sliced                                      |
| -------------------- | ------------------ | ------- | ---- | ----------------------------------------------------- |
| `capabilities-*`     | `CAP_SHARDS`       | 8       | 24   | `check:capabilities --shard k/n` (round-robin)        |
| `generators-alone-*` | `GEN_ALONE_SHARDS` | 5       | 12   | `check-generators.ts --stage alone --alone-slice k/n` |
| `e2e-chromium-*`     | `E2E_SHARDS`       | 4       | 12   | spec groups dealt by test count                       |
| `e2e-cross-*`        | `E2E_CROSS_SHARDS` | 4       | 12   | spec groups dealt by test count (its own count now)   |
| `unit`               | `UNIT_SHARDS`      | 1       | 8    | `vitest --shard k/n` (`unit-1` … `unit-n`)            |

A sliced shard's rq name carries its count (`t3:capabilities-3/11`), so a recorded time is never read under the wrong
count. A shard that cannot be sliced keeps the 600 s budget unless `BUDGET_EXCEPTIONS` (`budget.ts`) gives it its own
with the reason: `generators-generate` (1500 s), `generators-together` and `browser-cross` (1200 s each).
`scripts/affected.budget.test.ts` fails when any shard's estimate, after the plan, is over its budget: green on the
durations of 2026-11-16 (which split capabilities 8 → 11, generators-alone 5 → 10 and e2e-cross 4 → 6), red with a
planted 15-minute slice until the plan splits its family, red with a planted 15-minute shard that cannot be sliced.

## The merge gate: `scripts/t2.sh`

A merge (a lane, or a batch of them) is gated with `scripts/t2.sh --base <integ head before the merge>`, **never a
full `t3.sh`**. t2 reads the change through `pnpm affected` (`node scripts/affected.ts --base <base> --rev <commit>
--plan-dir …`, which maps it onto the shards in `scripts/lib/affected/shards.ts`) and runs only:

| Shard                                                        | When                                                                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `static-fast`, `secrets`                                     | always (their steps read every file; gitleaks reads the new history)                                             |
| `static-types`                                               | a TypeScript source or a tsconfig changed                                                                        |
| `lint-<part>`                                                | a changed file is in that part, or a file of it imports one (types included); every part for ESLint's own inputs |
| `unit`                                                       | over the affected node + unit test files only (every one when the toolchain or the Vitest config changed)        |
| `browser-chromium`                                           | a test of that project reaches the change                                                                        |
| `e2e-chromium-*`, `e2e-gallery-*`                            | over the affected specs only (all of them on the boot path, the build or the suite's config)                     |
| `generators-*`                                               | scripts/gen, `config/features.ts` or a file holding a `@gen` anchor changed                                      |
| `capabilities-*`                                             | the switches changed (every slice), or a group's tests did (`--only <group>`, one shard each)                    |
| `backend`, `bundles`, `vitals`, `rebrand`, `rust`, `windows` | their `check:*` step or crate is selected by `affected`                                                          |

The cross-browser, visual, macOS and Windows JS shards are T3's only. A changed quarantine entry runs every gated test
shard in full. `static-fast` runs first, as a pre-gate (`--no-pregate` skips it): a red one stops the merge's gate
before the long shards are submitted (11 of W3's 18 static reds were format, docs or brand, in 15–35 s, while the
other shards had already been submitted).

**A fix round is gated with `--since <the commit t2 last gated>`.** The shards green there that the change since does
not reach are carried forward (`$T3_ROOT/<commit>/t2-green` records them); a green shard the fix does reach runs
narrowed to what the fix reaches; a red one runs in full again. Gating a fix round from the batch's base instead
re-runs the whole batch: W3 round 2's fix at `ce51a49` changed one unit test and re-ran 12 shards (52 machine-minutes,
18 minutes of wall time); from the last gated commit it is `static-fast`, `static-types`, `lint-rest`, that one test
and the code group's flips.

**Why each check runs, or does not.** `node scripts/affected.ts --base <base> --rev <commit> --explain` lists every
gate check a merge may be owed: `run` with the changed files and the tests it runs, or `skip` with what it reads that the
change left alone (`--json` for the data). t2 keeps it beside its plan (`$T3_ROOT/<commit>/t2-plan/full/explain.json`),
and the fleet board's Merge checks panel shows it per merge (docs/architecture/build-tooling.md).

`affected`'s selection is safe by default: a shard is selected whenever the change touches what it reads, and a file
whose reader the import graph cannot see (a `config/` file nothing imports) counts as read by the whole build.
`scripts/affected.test.ts` pins each rule and `scripts/affected.merges.test.ts` replays W2/W3 merges against their own
commits.

## Running it

```sh
bash scripts/t3.sh --list                 # the shards, with class, rig, cap and command
bash scripts/t3.sh --rev integ            # gate the integration head: every shard at once
bash scripts/t3.sh --rev integ --only 'e2e-*,rust'
bash scripts/t3.sh --rev integ --skip 'generators,capabilities-*'
bash scripts/t2.sh --base <integ head before the merge> --list     # what a merge is owed, and why
bash scripts/t2.sh --base <integ head before the merge>            # gate the merge (run from the merged head)
bash scripts/t2.sh --base <batch base> --since <last gated commit> # a fix round
```

`RQ` names the dispatcher (default `rq` on the PATH). `T3_ROOT` holds the checkouts and the results (default
`$HOME/t3/<commit>/`, results in `results/<shard>.{log,result}`), and `T3_NODE_BIN` is a Node 24 bin folder put
first on the PATH inside each job. A passing shard's checkout is removed (`--keep` keeps them); a failed one is kept
for inspection. The script exits 0 only when every shard passed (`pass`, or `pass-q` when its only failures were
quarantined) or was a cache hit. A shard rq refuses (exit 69, for example a rig is down) counts as not green.

For a line proof (T1), `pnpm affected` picks what to run instead: the vitest files, the specs, the `check:*` steps
and the platform shards that the change can reach. `pnpm affected --shards` adds the T3 shards a merge of it is owed.

## Dry run on `main` (2026-11-12)

The first run was at `3d688fb` (B.11's head), at the same time as the lanes' own work. Every shard went through
`rq`. WALL is from submission to result, with the queue included. RUN is the job itself, as rq reports it.

| Shard                   | Result                        | Exit | WALL  | RUN                   | What ran                                                                                                                                             |
| ----------------------- | ----------------------------- | ---- | ----- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `static`                | pass                          | 0    | 534 s | 468 s, the build host | every `check:static` step, then the identifiers grep                                                                                                 |
| `unit`, run 1           | fail (OOM in its 12 GB scope) | 143  | 90 s  | 23 s, the build host  | `pnpm test` at vitest's default workers: the scope's OOM killer ended it                                                                             |
| `unit`, run 2           | pass                          | 0    | 443 s | 242 s, the build host | 886 files passed, 1 skipped (5,781 tests), `--maxWorkers=8` in 14 GB                                                                                 |
| `e2e-chromium-1`, run 1 | fail                          | 1    | 810 s | 810 s, the build host | 1,264 passed, 10 failed, all in the gallery spec: 6 axe tests timed out at 30 s (load average 29), 4 screenshots differed from their baselines by 1% |
| `e2e-chromium-1`, run 2 | pass                          | 0    | 773 s | 773 s, the build host | 1,274 passed, 591 skipped, with `--ignore-snapshots` and 6 workers                                                                                   |
| `rust`, run 1           | fail (rig)                    | 1    | 3 s   | 4 s, the build host   | The build host's buildx builder container did not start (an NVIDIA mount it was created with)                                                        |
| `rust`, run 2           | pass                          | 0    | 312 s | 255 s, the CI VM      | the builder image built on the CI VM; fmt, clippy, the Rust tests, the ACL snapshot, and 49 tool-host conformance cases against the Rust host        |
| `windows`               | pass                          | 0    | 31 s  | 31 s, Windows PC      | clippy and the tool-host tests (35 + 1 + doctests)                                                                                                   |
| `server`                | pass                          | 0    | 16 s  | 16 s, the build host  | 26 files, 296 tests, on SQLite                                                                                                                       |
| `backend`               | pass                          | 0    | 52 s  | 51 s, the build host  | the conformance kit against the mock: 441 passed, 0 failed, 25 skipped                                                                               |
| `browser-chromium`      | pass                          | 0    | 60 s  | 60 s, the build host  | 39 files, 186 tests                                                                                                                                  |
| `bundles`               | pass                          | 0    | 26 s  | 15 s, the build host  | both builds, the thread boundaries and the size budgets                                                                                              |
| `vitals`                | pass                          | 0    | 97 s  | 73 s, the build host  | 2 cold loads within their budgets, scaled ×1.16 by the CPU probe                                                                                     |
| `rebrand`, run 1        | fail (OOM in its 10 GB scope) | 143  | 70 s  | 26 s, the build host  | default Playwright workers                                                                                                                           |
| `rebrand`, run 2        | fail                          | 1    | 525 s | 525 s, the build host | 337 passed, 1 failed: a gallery section's lazy parts were still pending at the 90 s test timeout                                                     |
| `rebrand`, run 3        | pass                          | 0    | 318 s | 317 s, the build host | 338 passed, run alone at a lower load                                                                                                                |
| `secrets`               | pass                          | 0    | 67 s  | 15 s, the build host  | gitleaks over 21 commits (26.7 MB): no leaks                                                                                                         |

Not run in the dry run: `generators` and `capabilities` (the long poles, measured on the template this project started from at about 2.4 h and
2 h), `e2e-chromium-2` to `-4`, `e2e-cross-1` to `-4`, `e2e-visual` and `browser-cross`. The last four need the
pinned Playwright image, which neither the build host nor the CI VM holds yet.

What the dry run changed in the plan:

- **Caps for the worker counts.** `unit` and `rebrand` ran out of memory at their defaults. Vitest and Playwright
  size their workers from the cores (48 threads on the build host), so they now run with fixed counts (`--maxWorkers=8`,
  `PW_WORKERS=6`) and larger caps (14 GB, 12 GB). That is a cap that is too small, not a leak: the same suite ran
  at 14 GB and 6 workers in the B.11 proof.
- **`rust` moved to the CI VM.** the build host's buildx builder cannot start, and that is a host problem for the lead, so it
  is not worked around here. The CI VM built the image once and keeps it.
- **Screenshots moved to `e2e-visual`.** The host's gallery screenshots differed from the baselines, which are
  rendered in the Playwright image. Shard 1 passed with the screenshots ignored and fewer workers, so the axe
  timeouts were load: four T3 shards and the other lanes kept the build host's load average near 29.
- **The gallery spec is the load-sensitive one.** Both reds that were not memory (shard 1's axe timeouts and
  rebrand's run 2) were gallery tests that ran out of time while the build host was loaded. Each passed when run again at a
  lower load (shard 1 with fewer workers, rebrand unchanged). A wave gate reads a red gallery test with that in
  mind, and the fix that lasts is fewer gallery tests per worker, not more retries.
