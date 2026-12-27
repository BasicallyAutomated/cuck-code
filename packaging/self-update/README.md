# Self-update: the app updating itself from a session

The pieces a host needs so that a person can accept "update this Cuck Code" on a card in a session, and the update
runs to the end even though it replaces the process that showed the card. The update is a job on the deploy runner
([docs/deploy-runner.md](../../docs/deploy-runner.md)), OUTSIDE the app's container. Docker's SIGTERM drains every
turn to its next step boundary when the runner restarts the container. The new process holds every session until the
runner's health gate has passed, then continues the turn that asked and tells it what happened. A failed gate puts the
old image back (and the data copy, when migrations ran that cannot be undone), and the same turn resumes on the old
version. The card may also be accepted after the turn that asked has ended: the update runs the same way, and the
session's next turn reads what became of it. The walkthrough is
[the recipe](../../docs/recipes/self-update-your-own-cuck-code.md).

```
packaging/self-update/
  site.env.example      every owner value: paths, names, caps (copied to /etc/cc-self-update/<instance>/site.env)
  lib/common.sh         the scripts' shared part: reads the site file (never sources it), compose, the locks, the mirror
  lib/git-clean         the only way root runs git: on its own mirror, with no outside config, attributes or hooks
  lib/plan-check.ts     plan-check's node half: the runner's own check (deploy-runner/src/self-plan.ts checkSelfPlan)
  lib/journal-query.ts  the runner's rollback rule for one job (deploy-runner/job-facts.ts), read-only
  bin/                  the runner's commands for the self target, and the watchdog's one command
  systemd/              cc-build.slice, cc-deploy-runner@.service
  watchdog/compose.yml  the watchdog on a third machine
  install-runner.sh, uninstall-runner.sh, install-watchdog.sh, uninstall-watchdog.sh
```

Nothing here names a host, a person or a path of anyone's: every value is in the site file, the runner config and
the watchdog config, which the operator writes and which never ship.

## The commands

Each reads the site file (`--site <file>` first, or `CCSU_SITE`, which the runner's unit sets). Each is safe to run
again after a crash at any point.

| Command                            | Where                             | What it does                                                                                                                                                                                                                                                                                                                                                                                     | Exit                                                   |
| ---------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `bin/pressure-wait <s>`            | pre-gate                          | Waits until `/proc/pressure/memory` `some avg10` ≤ `CCSU_PRESSURE_MAX`.                                                                                                                                                                                                                                                                                                                          | 0 go, 1 still busy after `<s>`, 2 unreadable           |
| `bin/plan-check <prev> <v> <plan>` | pre-gate                          | The card's plan must equal the plan this host derives (the running image's commit label → `<v>`), with the rules of `deploy-runner/src/self-plan.ts`.                                                                                                                                                                                                                                            | 0 same, 1 differs or refused, 2 bad input or no module |
| `bin/build <v> [<job>]`            | pre-gate                          | Syncs the mirror, then `git archive` of the commit of `<v>` (on `CCSU_BRANCH`) from it onto local disk, a build in the capped builder with `CUCK_BUILD_ID=<v>` and the commit label, both checked, old build ids pruned. `--manual <branch\|commit>` by hand.                                                                                                                                    | 0 built (or already built), non-zero refused or failed |
| `bin/snapshot <path>`              | the runner's `snapshot`           | Checks the copy fits first (removing its own oldest finished snapshots if it must) and stops there if it does not. Then stops the service (the drain), copies the data folder but the projects and logs, writes a manifest and `COMPLETE`, leaves it stopped, and keeps the newest `CCSU_SNAPSHOT_KEEP`. A failure starts it again and leaves nothing.                                           | 0 taken                                                |
| `bin/restore <path>`               | the runner's `rollback-restore`   | Checks the manifest, stops the service, moves the current files aside (kept), copies the snapshot back. Never touches `self-deploy.json`, `deploys.json`, the projects or the logs.                                                                                                                                                                                                              | 0 restored, 1 damaged copy (nothing changed)           |
| `bin/watchdog-rollback`            | the watchdog key's forced command | `<target> <jobId>` only; under the target lock. Acts on the RUNNER's rule for the job (`deploy-runner/src/rollback-rule.ts`): `nothing` is left alone (4); `start` (a cold snapshot stopped it, no image moved) starts the same image and marks the snapshot stale (4); `ask` changes nothing (3); `restore` restores the snapshot, then `image` moves `:rollback` → `:latest` and `compose up`. | 0, 2 refused, 3 a person decides, 4 settled, 75 busy   |
| `bin/locked -- <cmd>`              | anywhere                          | Runs `<cmd>` holding the target lock.                                                                                                                                                                                                                                                                                                                                                            | `<cmd>`'s, 75 busy                                     |

**The target lock** (`CCSU_LOCK`) is the one lock every docker-changing step on the host takes: the runner's steps,
`bin/snapshot`, `bin/restore` and the watchdog's rollback. A half-partitioned network (HTTP blocked, ssh open) can then
never run the runner and the watchdog at once. A script takes the lock itself unless its caller holds it:
`CCSU_LOCK_HELD=1` (`bin/locked` sets it), or the runner's own `CC_DEPLOY_LOCK_HELD=<file>` naming this site's
`CCSU_LOCK` (the runner's `targetLock` must be that file). Otherwise a step would wait on its own caller (exit 75).

**Root never runs git in the canonical repository.** That folder is bound into the app's container, where an agent can
write its `.git/config` and `.git/info/attributes`; a filter driver, `diff.external`, `gpg.program` or `core.fsmonitor`
there would run as root on the host the moment a person accepts a harmless-looking card (and `git archive` applies
smudge filters). So `lib/common.sh` splits git in two. The only git that touches `CCSU_REPO` runs as `CCSU_GIT_USER`
(default `CCSU_DATA_OWNER`, the container's own user, never root) in a boxed transient unit (no network, a read-only
system, no capabilities, killed whole when it ends), and all it does is print the branch tip and write a bundle of the
branch to its stdout. Root verifies that bundle against its own bare mirror (`CCSU_MIRROR`, default
`CCSU_STATE_DIR/mirror.git`, made and owned by root, refused if anyone else could write it) and unbundles it there with
`bundle unbundle`, which needs no transport. Every other git (`rev-parse`, `merge-base`, `log`, `diff`, `archive`, the
plan module's git port) runs on the mirror through `lib/git-clean`: no system or global config, no inherited `GIT_*`
variable, no attributes file, no hooks, no fsmonitor, no signatures, no transport. A commit is content-addressed, so
the mirror's tree for a commit id is that commit's tree whatever the source repository's config says. Each built commit
keeps a ref in the mirror (`refs/ccsu/built/<sha>`), so a rewritten `main` never loses the running build, and the
mirror never collects garbage.

**plan-check's module.** `lib/plan-check.ts` is the runner's own check (`checkSelfPlan` in
`deploy-runner/src/self-plan.ts`, the one derivation the app's desk also calls) over the mirror, with its git through
`lib/git-clean`. It adds one thing: the request's `self.from` must be the running image's commit label. The build gets
the request's full commit (`{commit}`), never a 12-hex id resolved again.

## The runner's target for the app itself

```jsonc
{
  "id": "<target id>",
  "name": "This Cuck Code",
  "images": ["<image repository>"],
  "compose": { "project": "<compose project>", "cwd": "<folder>", "files": ["<folder>/compose.yml"] },
  "preGates": [
    {
      "name": "host-pressure",
      "argv": ["/opt/cc-self-update/current/packaging/self-update/bin/pressure-wait", "600"],
      "timeoutMs": 660000,
    },
    {
      "name": "plan-check",
      "argv": [
        "/opt/cc-self-update/current/packaging/self-update/bin/plan-check",
        "{previousVersion}",
        "{version}",
        "{planFile}",
      ],
    },
    {
      "name": "build",
      "argv": ["/opt/cc-self-update/current/packaging/self-update/bin/build", "{version}", "{jobId}"],
      "timeoutMs": 5400000,
    },
  ],
  "snapshot": {
    "name": "cold-copy",
    "argv": ["/opt/cc-self-update/current/packaging/self-update/bin/snapshot", "{snapshotPath}"],
    "timeoutMs": 900000,
  },
  "restore": {
    "name": "cold-restore",
    "argv": ["/opt/cc-self-update/current/packaging/self-update/bin/restore", "{snapshotPath}"],
    "timeoutMs": 900000,
  },
}
```

The compose file's `image` is `${…IMAGE}` and its `.env` names `<repository>:latest`, so the runner's tag move IS the
image swap. Give the service `stop_grace_period` at least `CCSU_STOP_TIMEOUT` (180 s by default) so Docker waits for
every turn to drain, and mount the app's copy of its runner secret read-only.

## Where the build runs, and its caps

On the runner's host, in a BuildKit builder of the `docker-container` driver that `install-runner.sh` creates with
`cgroup-parent=cc-build.slice`, a memory cap (`CCSU_BUILD_MEMORY`, no swap) and a CPU quota (`CCSU_BUILD_CPUS`). That
container runs `buildkitd` and every `RUN`. The default builder would run them inside dockerd's own cgroup, where a
`systemd-run` around the `docker` CLI caps nothing. The slice adds `CPUWeight=10`, `IOWeight=10` and `MemoryMax`, so
another service on the host wins about ten to one under contention. The host-side parts (archive, tar, rm) run in the
slice at nice 19 and idle IO. The build fetches from the public npm registry only, and needs no private one. With
`CCSU_BUILD_HOST` set, the same build runs on that machine over ssh, and the image is loaded here.

## Install, and how to undo each step

1. `install-runner.sh --instance <name> --site <site.env> --runner-config <runner.json> --repo <repo> --commit <sha>` [`--branch <name>`]
   (root). The Node, the code, the units, the secrets (made on the host, 0600, printed as paths and fingerprints only;
   `--show-enrolment` writes the authenticator's link to the terminal) and the capped builder. Undo:
   `uninstall-runner.sh --instance <name>` (`--purge` also removes the journal, secrets and snapshots).
2. Open the runner's API port to the watchdog's address only, and the status page to the network you choose. The
   installers change no firewall.
3. `install-watchdog.sh --instance <name> --host <ssh dest> --runner-host <addr> --config <watchdog.json>`
   [`--login-user <name>`] [`--from <addr>`]. The key is made on the watchdog's machine and lands here as a forced
   command of `bin/watchdog-rollback`. A host that refuses root over ssh keeps refusing it: `--login-user` makes the key
   log in as an unprivileged account whose forced command is `sudo -n` of that one script (a sudoers drop-in for
   exactly it), and `--from` accepts the key from the watchdog's address only. Undo: `uninstall-watchdog.sh` with the
   same `--instance`, `--host` and `--login-user`.
4. Run the proof on a throwaway site (`scripts/verify/self-update.ts`), and install its result as the clearance.
5. Build and start the first self-update-capable image by hand (`bin/build --manual <ref>`, tag it `:latest`, the
   current image as `:rollback`, `.env` → `:latest`), because only a build that knows its id can update itself.

## Tests

`tests/node/self-update/` runs every script against real git, flock and files, with Docker, systemd and ssh stood in
for, each with a negative control: the site file read and never run, the build only from the branch and a no-op when
built, the lock never waiting on itself, the snapshot's restart on failure, the restore keeping the deploy record, the
watchdog's command refusing everything but `<target> <uuid>`, never restoring after `deployed` and touching nothing
for a job that changed nothing that runs, the target lock refusing the watchdog's rollback, a snapshot and a restore
while another holder has it, a filter driver planted in the repository's config never running (its control: the old
`git archive` in the repository runs it), the installers' secrets and the builder caps.
