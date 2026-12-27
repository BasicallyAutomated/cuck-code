# Public releases

The project is built in a private repository and published as **snapshots**: one commit's tracked files, minus the
files that never ship, with the owner's names written as neutral ones. Nothing from the private history goes with it,
and work in progress never does either: a snapshot is cut from a commit, never from a working tree.

Each release is **one commit** of its snapshot, tagged `v<version>`, on a history of its own
(`scripts/public-source.ts`). That same history is in three places, so whoever starts from one can merge a later
release from another:

- the public repository;
- the site, as plain files at `<homepage>/source.git` (`git clone` works on it);
- every download, as `source.bundle` beside the engine: what "New project › the app's own source" opens
  ([online repositories](architecture/online-repos.md)).

The downloads are built from that public source, never from the private tree, because a download carries the engine's
files as they are. The steps, in order: [publish downloads](recipes/publish-downloads.md).

This page is the rule. The tooling that enforces it is `scripts/private-infra.ts` (the scan),
`scripts/private-infra-snapshot.ts` (the snapshot) and `scripts/private-infra-rigs.ts` (machine names for the build
scripts).

## What never ships

These paths are left out of every snapshot. `scripts/private-infra.ts` holds the same list as `NEVER_SHIP` (and
`SNAPSHOT_REPLACEMENTS`), and `scripts/private-infra.test.ts` fails when this page and the code disagree.

<!-- never-ship:start -->

- `LEDGER.md` — the build ledger: every line's evidence names the machines and runs it was proven on.
- `docs/design/` — the private design records, the owner's own deployment sections of the plan included.
- `docs/w0/` — the first wave's measurements, taken on the owner's machines.
- `scripts/private-infra.local.json` — the owner's terms (machine names, hosts, paths) and rig names.
- `scripts/flaky-quarantine.json` — the owner's CI evidence (run ids, machines, logs); replaced in the snapshot by the
  same rules with no entries.
- `notes/` — the owner's working notes.
- `Todo.md` — the owner's list.
- `docs/backlog.md` — the owner's backlog.
- `tests/e2e/**/*.png` — the browser tests' reference screenshots (38 MB); `playwright test --update-snapshots` makes
  them again.
- `tests/unit/agent-runtime/fixtures/reviewer-session.ts` — a recorded session of the owner's.
- `tests/unit/agent-runtime/reviewer-context.test.ts` — reads that session.
- `tests/unit/agent-runtime/fixtures/long-research-research.json` — another recorded session of the owner's.
- `tests/unit/agent-runtime/loop-churn.test.ts` — reads that session.
- `scripts/check-parity.ts` — checks a table in the private design records.
- `scripts/check-parity.test.ts` — reads that table.
- `tests/node/workflows/build-program.test.ts` — holds the Build Program's rules to its private design record.
- `tests/unit/progress/progress.test.ts` — recounts the build ledger.
- `scripts/verify/reviewer-session-eval.ts` — reads the first one.
- `scripts/verify/decision-reviewer-eval.ts` — reads the first one.
- `server/features/evaluations/benchmark/corpus/autohub/` — tasks cut from another of the owner's projects.
- `server/features/evaluations/benchmark/corpus/sampleshop/` — tasks cut from another project's code.
- `server/features/evaluations/benchmark/verify-bench-repo.test.ts` — reads those tasks.
- `server/features/knowledge-bases/eval/gold/` — questions about those projects.
- `server/features/knowledge-bases/eval/eval.test.ts` — reads those questions.

<!-- never-ship:end -->

Everything else ships. If a file must not ship, add it to `NEVER_SHIP` and to this list in the same change; if a
shipped file still needs to exist in some form, give it a replacement in `SNAPSHOT_REPLACEMENTS`.

A term in the owner's file may have a `public` name: the snapshot writes that one in its place, everywhere alike
(`neutralise`), and every `192.168.x.y` (its dots escaped too, as in a
regular expression) as an address on another private range. The check reads the private tree the
way it will be published, and the finished snapshot exactly as it is, so a name with no public one stops a release.

Comments and docs say who asked for a thing by quoting them. The day stays, the quotation does not: the snapshot takes
the owner's quoted messages out (`scripts/owner-words.ts`), and one left in stops a release. The same step takes out
who decided a thing and at what hour (the day alone stays) and the ids of private chats, turns, rooms, reports and
issues; an id left in stops a release too.

What no rule can see is kept out by hand: a fixture is made up, never copied from a real chat, and prose names no real
chat, project or amount spent. A project or chat that has to be named in the private tree gets a term with a `public`
name.

## The scan: `pnpm check:private-infra`

A step of `pnpm check:static`, beside `pnpm check:secrets`. It reads every tracked and untracked, non-ignored file
except the list above, and fails on:

| Kind                                     | What                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `lan-ip`                                 | a `192.168.x.y` address (and any address prefix in the owner's terms)          |
| `tailnet-host`                           | a `*.ts.net` host                                                              |
| `home-path`                              | `/home/<name>/` or `/Users/<name>/` for a name that is not a placeholder       |
| `email`                                  | an address on a real domain (tests, fixtures and third-party notices excepted) |
| `ssh-public-key`                         | an `ssh-ed25519 AAAA…` line: an authorized key names a machine                 |
| `machine`, `hostname`, `path`, `project` | a term from the owner's terms file                                             |

The owner's terms are in `scripts/private-infra.local.json`, which never ships, so the public tree names none of
them, not even in the checker. A public checkout runs the generic rules only. There is no per-finding allowlist: a
finding is fixed in the file (a neutral name in mock data, "the build host" in prose, a rig role for a default).
Findings name the file, the line and the kind, never the matched text.

`pnpm check:secrets` finds secrets (keys, tokens, `.env` files); this finds what tells a stranger where things run.

## Machine names in build scripts: rig roles

The gate's shards and the destructive verifies need real machine names (`rq --rig …`, an ssh alias, a VM id). The
shipped scripts ask for a role instead, and `scripts/private-infra-rigs.ts` answers from the environment, then the
owner's `rigs` in the terms file, then a neutral default:

| Role                 | What it is                                             | Default              |
| -------------------- | ------------------------------------------------------ | -------------------- |
| `RIG_LINUX_HOST`     | the main Linux build host (Docker, the most memory)    | `linux-host`         |
| `RIG_LINUX_VM`       | a quieter Linux machine with Docker                    | `ci-vm`              |
| `RIG_LINUX_WSL`      | Linux under WSL2 on a Windows PC (no Docker)           | `wsl-rig`            |
| `RIG_HYPERVISOR`     | the hypervisor holding the scratch VM (ssh alias)      | `hypervisor`         |
| `RIG_SCRATCH`        | the disposable VM for destructive verifies (ssh alias) | `scratch-vm`         |
| `RIG_SCRATCH_VMID`   | its id on the hypervisor                               | (none)               |
| `RIG_DISPATCHER`     | the job dispatcher                                     | `rq` on `PATH`       |
| `RIG_DISPATCHER_WSL` | the dispatcher's name for the WSL rig (`rq --avoid`)   | `wsl-rig`            |
| `RIG_LEAD_DIR`       | the build lead's shared folder                         | `$TMPDIR/build-lead` |

TypeScript: `rig('RIG_SCRATCH')`. A shell: `eval "$(node scripts/private-infra-rigs.ts --sh)"`.

## The private deployment repository

The owner's deployment configuration, rig notes and private design records live in a private repository that is
never pushed anywhere. Its content is exactly the list above, at the commit a snapshot is cut from.

Assumption, until the owner says otherwise: it is a local bare repository on the build host, beside the working
repository, and no remote is ever added to it.

```sh
node scripts/private-infra-snapshot.ts --out <new folder> --private-out <another new folder>
git init -q --bare <private repo>                       # once
git -C <another new folder> init -q && git -C <another new folder> add -A
git -C <another new folder> commit -q -m "private: as of $(git rev-parse --short HEAD)"
git -C <another new folder> push -q <private repo> HEAD:main   # local path only; never a remote host
```

## Cutting a snapshot

```sh
node scripts/private-infra-snapshot.ts                 # dry run: a temp folder, scanned, then removed
node scripts/private-infra-snapshot.ts --out <folder>  # keep it (the folder must not exist)
node scripts/private-infra-snapshot.ts --rev <commit>  # another commit than HEAD
```

The snapshot is the commit's tracked files (`git archive`), minus the list above, with the replacements written in.
It is then scanned again: secrets (the `check:secrets` rules) and private infrastructure with the owner's terms from
the source tree. A finding, or a listed path in the output, exits 1 and the snapshot must not be published.

Then make the release's commit of it, and only then build: [publish downloads](recipes/publish-downloads.md).
