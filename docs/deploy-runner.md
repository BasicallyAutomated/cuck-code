# The deploy runner, its watchdog and its status page

A deploy is a job, not a command inside an agent's turn (DESIGN.md, the section on the app keeping running when the hub does not,
parts 2 to 4). Any project's deployment can be a target; nothing in the runner names a particular one.

```
 hub (server/features/deploys) ──HMAC──▶ deploy runner (build machine) ──docker──▶ the target's compose project
        ▲ approval card                     │  journal (SQLite, WAL)  status page (own sign-in)
        │ a person accepts it               │  ship log  alert outbox ──▶ HTTP push / SMTP (never through the hub)
                                            ▲
                         watchdog (a third machine) ──HMAC poll = the fence── rolls back itself if the runner is quiet
```

| Path                                        | What it is                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------- |
| `deploy-runner/main.ts`                     | The runner service (`CC_DEPLOY_CONFIG=<file> node deploy-runner/main.ts`).      |
| `deploy-runner/src/executor.ts`             | Admission and the step machine: lock, guard, classifier, gate, rollback.        |
| `deploy-runner/src/journal.ts`              | The journal: jobs, steps, log, locks, the guard, the action log.                |
| `deploy-runner/src/classify.ts`             | Reversible or not, from the card's plan. Fails closed.                          |
| `deploy-runner/src/health.ts`               | The health gate: version, page, read.                                           |
| `deploy-runner/src/tls-pin.ts`              | Certificate pinning for a target that serves its own certificate.               |
| `deploy-runner/src/self-plan.ts`            | The app deploying itself: its plan, derived from git (shared with the app).     |
| `deploy-runner/plan-check.ts`               | The self target's pre-gate: the request's plan must be the derived one.         |
| `deploy-runner/job-facts.ts`                | One job's facts, read-only, for a tool outside the runner (the watchdog's).     |
| `deploy-runner/src/api.ts`, `channel.ts`    | The HMAC API for the hub and the watchdog.                                      |
| `deploy-runner/src/alerts/`                 | The outbox and both outside channels (HTTP push, SMTP).                         |
| `deploy-runner/src/audit-copy.ts`           | Copies the action log into the app's audit once the hub answers.                |
| `deploy-runner/status/`                     | The status page and its authenticator-code sign-in.                             |
| `deploy-runner/watchdog/`                   | The watchdog (`CC_WATCHDOG_CONFIG=<file> node deploy-runner/watchdog/main.ts`). |
| `packages/agent-runtime/src/tools/deploys/` | `list_deploy_targets`, `get_deploy_job`, `request_deploy` (parks only).         |
| `scripts/verify/self-deploy.ts`             | The runner legs of verify-self-deploy, on a throwaway project.                  |
| `scripts/verify/self-upgrade.ts`            | verify-self-upgrade: the server upgraded mid-session, on the scratch VM.        |

Everything runs on Node's built-ins (`node:sqlite`, `node:http`, `node:tls`): no dependency to install on the build
machine or the watchdog's.

## A deploy, step by step

```
pre-gate:* → record-current → [snapshot] → tag-rollback → place-new → restart → post:* → health-gate
  → deployed (lock released, :rollback kept) → confirmed after confirmAfterMs with the gate still passing → succeeded
rollback: [rollback-stop → rollback-restore] → rollback-retag → rollback-restart → rollback-health → rolled_back
          (a failed rollback → failed: a person acts)
```

- **One lock per target.** A second deploy of a target in flight is refused (`locked`).
- **Steps are journaled before and after they run, and every step is safe to repeat.** A runner killed at any point
  resumes at the step it was on (`executor.resume()` at start). The health gate's deadline is stored with the step,
  so a restart never extends it.
- **Pre-gates are pluggable**: any number of commands (a version preflight, compose parity, a key check) in the
  target's config, each a step. A failing pre-gate stops the deploy before anything changes (`aborted`).
- **The health gate is never "the container is up".** A target must configure a `version` check (a JSON field that
  must equal the version being deployed), a `page` check (a page that renders, by a marker) and a `read` check (a
  real read through the API). The config is refused without all three.
- **Automatic rollback.** If the gate does not pass within `health.timeoutMs`, the runner retags each repository's
  `:rollback` image (the id recorded before the deploy) as `:latest`, brings the project up and checks again within
  `rollbackHealthTimeoutMs`. A rollback that fails leaves the job `failed`, keeps `:rollback`, alerts, and blocks new
  deploys of that target until a person acts on the status page.
- **The rollback-tag guard.** A deploy is unconfirmed from admission until it is confirmed (or rolled back). While
  one is, any other deploy of the target is refused (`rollback_unconfirmed`): re-running a deploy would overwrite
  `:rollback` and lose the way back. Confirmation happens by itself `confirmAfterMs` after the gate passed, only if
  the gate still passes then (otherwise it rolls back), or earlier through `POST /v1/jobs/:id/confirm`.
- **Reversible or not** (`classify.ts`, from the plan on the person's card). Reversible: new images only, or an
  additive schema change (new tables, columns that are nullable or have a default, indexes, enum values). Not
  reversible: a drop, an alter, a `NOT NULL` column without a default, a constraint on an existing table, any
  statement it does not recognise, a post-push step that writes data, a named data migration. A not-reversible
  deploy:
  - needs a `snapshot` command on the target (refused otherwise), which runs before anything changes and must write
    the file the runner names (`{snapshotPath}`; derived from the approval id, so the card can name it in advance).
    The runner makes `snapshotDir` itself (0700). A snapshot command that fails, or writes nothing, stops the deploy
    there (`aborted`, nothing changed: `:latest` never moved);
  - is never run unattended (`not_reversible_unattended`);
  - is refused in out-of-office mode unless the owner confirmed on the card, naming that snapshot
    (`not_reversible_out_of_office`);
  - on a target with a `restore` command, rolls back WITH its snapshot put back, but only by itself when it never
    reached `deployed` and its new version was started (`restoreRule`): no step of the new version was confirmed
    healthy, so the snapshot is exactly what to go back to. The target is stopped first (`rollback-stop`, compose's
    own `stop_grace_period`), then `restore` runs with `{snapshotPath}`. After `deployed` it is never automatic: an
    unhealthy confirmation, the watchdog or the hub asking for a rollback leave the job `failed` with an alert, and a
    person chooses on the status page (below). A snapshot that is a folder (a cold copy) counts only once it holds
    `manifest.sha256`, which its command writes last. A target without `restore` rolls back images only, as before.
- **Logs.** Every step and every decision go to the job log (the journal, with each command's last 20 output lines) and the ship log,
  `<shipLogDir>/<target>-ship.log`, readable with `tail -f` when nothing else is up.

## The go-ahead

The runner never deploys on its own initiative and takes no command from a request: a request names a target and a
version, carries the card's plan and the person's acceptance (`approvalId`, who, when), and the runner's own config
says what that means. The same approval asked twice answers the job it already made. The agent's `request_deploy`
only files the approval card; the hub sends the request to the runner after a person accepts it, whenever they get to it
(also after the turn that asked has ended).

## The watchdog

A small service on a third machine (neither the hub nor the runner). Every `pollMs` it calls `GET /v1/watch` on the
runner. That poll is the **fence**: a runner configured with `watchdog.quietMs` refuses to start, or to move forward,
a deploy when it has not been polled within half of `quietMs`, so the runner and the watchdog never both act. It also
starts no step that changes what runs (snapshot, place-new, restart, a post step, the health gate) until a poll has
LISTED the job: a watchdog that last polled just before the job was made would not know it, and a runner silenced
mid-restart would then leave the new version serving with nobody to roll it back (measured on a proof site,
2026-11-24). Not listed within `quietMs`: the deploy stops before changing anything. The watchdog acts when:

- a job is still unsettled `deadlineMs` after its first step that changes what runs began (the runner reports it as
  `changedAt` in `/v1/watch`; a long build pre-gate changes nothing and never runs the deadline out): it asks the
  runner to roll back, and rolls back itself if the job is still unsettled `quietMs` later;
- the runner has not answered for `quietMs` while a deploy or rollback was in flight: it runs its own rollback command
  (typically `ssh <deploy machine> …` that retags `:rollback` and brings the project up), checks the target's page and
  read, and alerts. A deployed-but-unconfirmed job is rolled back only if the target is not healthy.

It never rolls back by itself what the runner's own rule (`src/rollback-rule.ts`, sent as `rule` with every job in
`/v1/watch`) says to leave alone: `ask` (a deploy that cannot be undone went live: a person chooses) or `nothing`
(nothing changed). For a job in flight the last poll may be stale, so the command decides from the runner's journal
(`job-facts.ts`) and exits `3` (`ROLLBACK_DECLINED`) when the rule says to change nothing; either way the watchdog
alerts that a person is needed, once, and never reports it to the runner as a takeover.

It records what it saw and did in its own SQLite journal (a restarted watchdog never rolls a job back twice) and tells
the runner (`POST /v1/watchdog/took-over`) once the runner answers again. The runner records the takeover and does
NOT act again: before a rollback step that changes the target (stop, restore, retag, restart), a runner that lost the
fence first waits (at most `quietMs`) for the watchdog to answer and report, and when the takeover is recorded and
every image is already on its `:rollback`, that step is recorded as done by the watchdog; only the old version's
health is checked. Without a recorded takeover it rolls back itself, under the target lock as always. `pollMs` must be at most a quarter of `quietMs`, and both sides must use
the same `quietMs`.

## Outside alerts

The runner and the watchdog each keep an alert outbox (in their journal) and send every alert to every configured
channel, retried with backoff until taken, so an alert raised while the network is down still arrives. An alert
raised while a send is in progress goes out right after it (a second pass), not at the next retry tick. The server's
incidents (docs/architecture/incidents.md) take the HTTP push at `/v1/deploys/incidents/alerts` with a bearer token,
and open an incident with one-click rollback for the job an alert names. Both channels
ship; which one a deployment uses is configuration:

```json
"alerts": [
  { "kind": "http", "url": "https://push.example/topic", "authHeader": { "name": "Authorization", "valueFile": "/etc/cc-deploy/push.token" } },
  { "kind": "smtp", "host": "smtp.example", "port": 465, "security": "tls", "user": "deploys", "passwordFile": "/etc/cc-deploy/smtp.pass",
    "from": "deploys@example", "to": ["owner@example"] }
]
```

An HTTP push is a JSON `POST` (`severity`, `title`, `body`, `source`, `targetId`, `jobId`, `at`) with a `title`
header. SMTP is a direct submission (TLS, STARTTLS or a LAN relay with `none`; a password is never sent without TLS).
Neither goes through the app's server, whose own push and mail stop when it does.

## The status page

Served by the runner on the LAN (reach it over the VPN), with its **own sign-in**: a name and an authenticator code
(RFC 6238, a base32 secret in a 0600 file per user), never the app's, because the hub may be what is down.

- A code is accepted once; five wrong tries lock that name and that address for five minutes.
- Sessions are an HttpOnly, SameSite=Strict cookie (`__Host-` and `Secure` with `secureCookie: true` behind TLS),
  12 hours, in memory: a restarted runner signs everyone out.
- The page lists the targets and their recent jobs and follows a job's steps and log live (it polls every 2 s).
- Buttons: **Roll back**, **Retry** (a failed rollback, or a deploy that stopped before changing anything) and
  **Restart the containers**. Each needs the page token (`x-csrf`).
- For a deploy that cannot be undone, went live and must go back, the two choices only a person makes: **Roll back
  and restore the copy from <time>** (loses what was written since) and **Roll back the image only** (the old version
  on the new schema). The plain Roll back and Retry answer `choice_needed` there.
- Every sign-in, refusal and action is written to the action log and copied into the app's audit
  (`audit.url`, signed with the hub client's secret, at least once) once the hub answers.

A passkey sign-in is not built; the authenticator code is the one sign-in today.

## Configuration

`CC_DEPLOY_CONFIG` (see the header of `deploy-runner/src/config.ts` for the whole shape):

```json
{
  "runnerId": "deploys-1",
  "journalPath": "/var/lib/cc-deploy/journal.db",
  "shipLogDir": "/var/lib/cc-deploy/ship",
  "listen": { "host": "0.0.0.0", "port": 7421 },
  "clients": {
    "hub": { "secretFile": "/etc/cc-deploy/hub.secret", "role": "hub" },
    "watchdog": { "secretFile": "/etc/cc-deploy/watchdog.secret", "role": "watchdog" }
  },
  "watchdog": { "quietMs": 60000 },
  "audit": { "url": "https://hub.example/v1/deploys/runner-audit", "clientId": "hub" },
  "status": {
    "host": "0.0.0.0",
    "port": 7422,
    "secureCookie": false,
    "users": [{ "name": "owner", "totpSecretFile": "/etc/cc-deploy/owner.totp" }]
  },
  "alerts": [],
  "targets": [
    {
      "id": "app",
      "name": "App",
      "images": ["registry.local/app-server", "registry.local/app-web"],
      "compose": { "project": "app", "files": ["/srv/app/compose.yml"], "cwd": "/srv/app" },
      "preGates": [{ "name": "version-preflight", "argv": ["/srv/app/bin/preflight", "{version}"] }],
      "postRestart": [{ "name": "db-push", "argv": ["/srv/app/bin/db-push"] }],
      "snapshot": { "name": "pg-dump", "argv": ["/srv/app/bin/snapshot", "{snapshotPath}"] },
      "snapshotDir": "/var/lib/cc-deploy/snapshots",
      "health": {
        "timeoutMs": 300000,
        "intervalMs": 2000,
        "checks": [
          { "kind": "version", "url": "https://app.example/health", "field": "version" },
          { "kind": "page", "url": "https://app.example/login", "contains": "id=\"sign-in\"" },
          { "kind": "read", "url": "https://app.example/api/health/read", "contains": "\"ok\":true" }
        ]
      },
      "rollbackHealthTimeoutMs": 300000,
      "confirmAfterMs": 900000
    }
  ]
}
```

Commands are argv arrays, never a shell (unless the argv is one), with `{version}`, `{previousVersion}`, `{jobId}`,
`{targetId}` and `{snapshotPath}` filled in, plus `{servedVersion}` (what the target's version check answers when the
step runs), `{planFile}` (`<jobsDir>/<jobId>/plan.json`, 0600 in 0700 folders: `{ targetId, jobId, version,
servedVersion, self, plan }`, the request's plan as admitted) and `{commit}` (the full 40-hex commit of the app
deploying itself, `request.self.to`; a step that names it fails on a request without one). Secrets are files readable by their owner only; the runner
refuses one that group or others can read. The runner needs the Docker CLI and permission to use it; the images of a
version must be loaded on the machine (`<repo>:<version>`) by the time `place-new` runs: a pre-gate may build them.

Optional per target: `restore` (above), `requireCode` (below) and `targetLock`, a lock file every command that changes
the target runs under (`flock -w`): the tags, compose up and stop, the snapshot, the restore and the post-restart
steps, never a pre-gate (a long build must not keep the watchdog waiting). A command run under it finds its path in
`CC_DEPLOY_LOCK_HELD`, so a script that takes the same lock itself skips it. Any health check, and `audit`, may name
a `tlsPin` (`sha256/<base64>` or `sha256:<hex>` of the certificate's DER): its HTTPS answer then counts only from
that certificate, compared after the handshake and before a byte of the request is written; a pin is refused on a
plain-HTTP URL, and there is no "accept any certificate" mode.

## The API (HMAC, both ways)

Every request carries `x-cc-client`, `x-cc-time`, `x-cc-nonce` and `x-cc-mac` (HMAC-SHA256 over the method, path,
time, nonce and body hash); a stale time, a replayed nonce or a wrong MAC is refused, and every answer is signed and
bound to the request's nonce (`deploy-runner/src/channel.ts`). Routes: `GET /v1/targets`, `GET|POST /v1/jobs`,
`GET /v1/jobs/:id?after=<seq>`, `POST /v1/jobs/:id/{rollback,retry,confirm}` (retry takes `{ actor, code? }`),
`POST /v1/out-of-office` (hub);
`GET /v1/watch`, `POST /v1/watchdog/took-over` (watchdog). `deploy-runner/src/client.ts` is the client.

## Updating the app itself (D.7)

The app's own deployment is a target like any other, with four things a target that updates itself needs:

- **The plan comes from the code** (`src/self-plan.ts`, used by both the app's card and the runner). Between the
  build running now (`cc-<12 hex>`, baked into the image) and the commit asked for, which must be on the branch and
  descend from the running one, git lists the commits and the migrations they ADD (core first, then the feature
  folders by name, each file closed on its own line so a missing semicolon never joins two files); a changed,
  deleted or misnamed migration is refused (the new build would not start). The plan's SQL is classified as usual.
  Commits are resolved without git's ref lookup, which prefers a ref over a short object name (a branch named after
  the running build's 12 hex digits would otherwise move `from` past a migration): a full 40-hex name as the object,
  a build id through `--disambiguate`, the branch as `refs/heads/<branch>`, and any ref named like a hex prefix of
  either end is refused (`self_ref_shadows`). The request carries both full commits (`self: { from, to }`, checked
  against the build ids: `self_commit_mismatch`), and the build is handed `{commit}`, never the 12-hex id. The plan
  sees only migration files: a schema created inline at boot (the engine's runs, the import schema, the agent
  journal) changes without showing on the card, so such a change needs its own migration file to be classified.
- **The `plan-check` pre-gate** (`node deploy-runner/plan-check.ts --repo <canonical repo> --branch main {planFile}`;
  on a host, `packaging/self-update/bin/plan-check` runs the same check over root's mirror) re-derives that plan and
  stops the deploy (`aborted`, nothing changed) when the request's plan is not exactly it, or when the version is not a
  build on the branch. A card forged inside the app cannot hide a migration. The plan is the added migrations (nested
  feature folders included) and, as named data migrations, every change to a schema the app makes in code at start
  (`SCHEMA_IN_CODE`: not reversible); the request's data migrations must be exactly those.
- **The person's code** (`requireCode: true`). The app runs agent commands as the user that can read its runner
  secret, so the secret alone proves nothing. The request carries the 6-digit authenticator code typed on the card
  (`acceptance.code`); the runner checks it against the status page's users (each code once, shared with the page's
  sign-in; five wrong ones lock five minutes: `code_required`, `code_wrong`, `code_locked`) and never stores it.
  Running an aborted deploy again starts a deploy too, so the hub's `retry` of one needs a fresh `code` as well; the
  status page's Retry (signed in with two factors) needs none. Retrying a failed rollback needs no code.
- **Pinned health checks** against the app's own HTTPS page (`tlsPin`), and the snapshot restore above.

`job-facts.ts [--restores] <journal> <jobId>` prints a job's facts and the runner's own rule for it (`rule`, from
`src/rollback-rule.ts`), read-only, for the watchdog's forced-command rollback on the deploy machine, whose argv may
name `{targetId}` and `{jobId}`. That command acts on `rule` only: `restore` (stop, restore the snapshot, retag
`:rollback`, start), `image` (retag, start), `start` (a cold snapshot stopped the target before any image moved:
start it as it is, since a retag would put back the version from the deploy before the running one), and on `ask` or
`nothing` changes nothing and exits `3`. `--restores` says the target has a restore command. Building
the image, the cold snapshot, the units and the install are `packaging/self-update/` (its README).

## The server upgrading itself (A3.22)

When the target is the deployment the sessions run in, the deploy is an ordinary one, and what keeps the sessions is
the engine (server/features/engine): `docker compose up` replaces its container, Docker's SIGTERM drains it (every
turn pauses at its next step boundary, checkpoints, and the journal on the volume keeps it), and the new engine
resumes every turn from that journal. A command the session started on a worker belongs to the worker's tool-host,
not to the engine's connection: the new engine reattaches to it by session and process id and reads its output from
byte 0 (`proc.read` offsets), so nothing printed while the engine was away is lost. Give the server's service a
`stop_grace_period` longer than its slowest step, or Docker kills it before the drain ends.

`scripts/verify/self-upgrade.ts` proves it on the scratch VM (`scripts/verify/lib/scratch.sh`): the real engine and
agent runtime in a container, its journal and session store on a volume, a worker on the machine running the
session's long job; the runner deploys v2 while the session is writing its second note. It passes when the deploy
ends `deployed`, each write ran exactly once (two on v1, the third on v2), every tool step succeeded in order with
contiguous indices, a drain checkpoint was taken on v1, and the job's whole output was read back on v2. Mutants
(each caught): the journal kept in memory (the turn is lost), the new engine opening a fresh worker session (the job
is not found). Negative control: the same upgrade with no drain loses the step in flight ("host restarted while
this call ran; it was NOT run again").

```
scripts/verify/lib/scratch.sh claim <lane> && scripts/verify/lib/scratch.sh setup
scripts/verify/lib/scratch.sh sync <worktree>
scripts/verify/lib/scratch.sh run <worktree> node scripts/verify/self-upgrade.ts
scripts/verify/lib/scratch.sh release        # qm rollback 700 clean: after EVERY destructive run
```

## Proof

`scripts/verify/self-deploy.ts` on the CI VM (`rq run --class linux --rig <ci-vm> --tier T1 --mem 4 --no-install --name
self-deploy --cwd <worktree> -- bash -c 'node scripts/verify/self-deploy.ts'`): real Docker, a throwaway compose
project of tiny test images per check, real processes killed (`SIGKILL`), stopped (`SIGSTOP`) and continued. Checks,
each with a mutant that must be caught: the hub and then the runner killed mid-deploy and the deploy still finishing;
a failing gate rolling back within the time; the guard; a not-reversible deploy (snapshot first, stopped before any
change when the snapshot fails, refused unattended and in out-of-office mode; mutants `all-reversible` and
`snapshot-ignored`); the watchdog rolling back a quiet runner; the outside alert arriving over push and SMTP; the
status page refusing anyone without its own sign-in. The self-update legs (`lib/self-deploy-self-update.ts`; they also
need `git`, `flock` and `openssl`): a failed gate restores the snapshot before `deployed` (mutant `restore-skipped`);
after `deployed` it waits for a person, who restores from the status page (`restore-after-deployed`); a request
without the code is refused and a code works once (`code-ignored`); the hub's retry of an aborted deploy needs a
fresh code (`retry-without-code`); pinned checks refuse an impostor certificate
without sending it anything (`pin-ignored`); the plan-check stops a hidden migration, a commit off the branch and a branch
named like the commit on a real git repository (`plan-file-empty`); nothing changes the target while another holder has its lock
(`lock-ignored`). Plus the audit copy, and the negative control: the same deploy run inside a hub request with no
runner, killed the same way, is left half done. Unit tests: `tests/unit/deploys/`.
