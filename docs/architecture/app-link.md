# The app link (hub API 2.2)

This app linked to a hub's app plugin (AutoHUB first, on homelab only for now; ledger L.19, the app's half of
P.1). The person makes a one-time code at the hub ("Connect an app"), types the hub's plugin address and
the code in Settings › Hub connection, and the app dials out. The hub never reaches the app; nothing on the computer
is opened to the internet. The engine's half is `server/features/app-link/` (in `LOCAL_MODULES`); the wire is
`packages/sdk/src/hub/app-link/` (exported through `@cuckcode/sdk/hub`, self-contained, WebCrypto only); the
contract is `src/api/contract/app-link.ts`; the screen is `src/app/app-link/`. The 1.x surface it replaced (a server
paired by bearer, sign-in through the hub's OpenID Connect provider, people and business mapping, delegations) is
archived with server mode on the branch `archive/server-mode` (L.11).

## The wire

Everything is relative to the hub's plugin base URL (`https://hub.example/api/plugins/acme`), `APP_LINK_PATHS`:

| Call      | Route                                                           | What                                                                                                                             |
| --------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| pairing   | `POST /app/pair`                                                | the code, the app's new Ed25519 public key and a proof it holds the private half; answers the install id. The only unsigned call |
| handshake | `POST /app/handshake`                                           | versions and capability sets; answers the hub's last accepted batch seq                                                          |
| stream    | `GET /app/stream`                                               | text/event-stream down: `hello`, `heartbeat`, `request`, `unlinked`                                                              |
| batches   | `POST /app/batches`                                             | signed, sequenced: `reply`, `projects` (the visible set), `rows` (the outbox)                                                    |
| transfers | `POST /app/transfers`, `PUT …/pieces/:index`, `POST …/complete` | anything large, pieces of at most 8 MiB, resumable                                                                               |
| unlink    | `POST /app/unlink`                                              | the person unlinked; the hub forgets the install                                                                                 |

Every call but pairing carries `x-app-link-install`, `-timestamp`, `-nonce` and `-signature`: Ed25519 over
`app-link-request-v2`, the method, the path relative to the plugin base (with its query), the timestamp, the nonce,
the install id and the body's SHA-256, joined by newlines (`signing.ts`). The hub keeps only the public key and runs
the SDK's own rules (`verifier.ts`): unknown install or bad signature `unauthorized`, a timestamp more than five
minutes off `stale`, a nonce seen inside the window `replayed`. A batch's seq must be after the last accepted; the
exact repeat of the last is `duplicate` (a lost receipt), anything else at or below is `out-of-order` with
`lastSeq`, and the app sends the same items again after it (every item is idempotent). Rows are kept once per id
(`AppLinkRowLedger`). The hub answers its own callers `app-offline` (with `lastSeenAt`) for a linked app that is
not connected, never an empty list.

The version is `2.8` (every step in `version.ts`: 2.0, plus the remote below in 2.1, plus Code-tab parity in 2.2: [its page](app-link-22.md), plus AutoHUB from a session in 2.3: [its page](app-link-23.md); the app's own UI inside AutoHUB in 2.8: [its page](app-link-28.md)). Any 1.x is refused at pairing, at the handshake and on `hello`
(`appLinkCompatibility`); a 2.0 hub and a newer 2.x minor are fine, and the link uses only the capabilities both
sides offer.

## In the app

- **Pairing** makes the key, redeems the code, and seals the private half under the app secret's `app-link` key
  (L.2: the app secret lives in the vault, and every key derives from it) with the install id as the AAD. The row
  holds only the sealed key and the public half. A relaunch on the same app folder opens it again and signs as the
  same install.
- **The runner** (`runner.ts`) handshakes, opens the stream and watches it: no frame for three heartbeat intervals
  ends it as dead. A drop or a failure backs off (`server/core/link/connector.ts`: 2 s doubling to 5 minutes, with
  jitter). It stops for good, until the person acts, on `incompatible`, on a 401 (`revoked`) and on `unlinked` (the
  link is then wiped here too). Once open it sends the visible project set, then drains the outbox, again every
  five seconds and after each change.
- **The outbox** (`server/core/link/outbox.ts`, moved from hub-link and made dialect-free): producers call
  `enqueueAppLinkRow` with a dedupe key of their own. A drain claims a batch with a token and a lease (one statement
  on SQLite, the stand-in for `for update skip locked`), sends it outside any transaction, and marks delivered only
  what the receipt names. A drain that dies leaves its claim to expire, so rows go again: at least once, kept once
  at the hub by row id.
- **What goes in the outbox** (`server/features/activity-recording/`, P.8, P.15 and L.21, the app halves): every
  producer writes through `enqueueActivityRow`, in its own transaction, once per event; an app that is not linked
  keeps nothing, and nothing from before the link is sent.
  - `spend`: each priced ledger row, in the ledger write's own transaction (`ledger:<row id>`,
    `server/features/ledger/hub-spend.ts` › `enqueueLocalSpend`). The payload is the spend schema (`HUB_SPEND_SCHEMA`, packages/sdk/src/hub/spend.ts) v1 with
    `subject: null` (the hub files it for the install's owner) and `hubBusinessId: null`, the person's own ledger,
    until the project carries a linked Launch Site job (`projectHubLink`, P.5).
  - `insight` (`HUB_INSIGHT_SCHEMA` v1): The app's own tool recording, read off each turn's steps when it ends: tool
    calls, test runs (a test command's exit code, a test job's counts), review waits (a prompt filed as an approval,
    created to decided), AI-assisted edits (accepted or not) and deploy jobs' ends (DORA). Ids, names, counts and
    times only.
  - `attention` (`HUB_ATTENTION_SCHEMA` v1): every in-app notification, in the notification's own transaction, and a
    turn that finished or failed. The same items are desktop OS notifications (`desktop-notify` lines on the engine's
    stdout, shown by `src-tauri/src/notifications.rs`), linked or not.
  - At each launch a sweep keeps again what a moment missed since the link was made (at most 7 days back), a no-op
    for what is already kept. Proof: `server/features/activity-recording/verify-local-outbox-rows.test.ts`.
- **What the hub may reach**: every project but the ones the person hides here. A project travels as its id, name
  and change time, with its secrets as references (`secret:<name>`) only; every batch is checked for a secret
  value before it is signed (`findSecretValue`). Who at the hub may do what is the plugin's own permission set
  (platform admins hold everything in v1, 2026-11-17 Q1 and Q10). The set goes up when the link opens, when a
  project is hidden, shown or linked to a job, and **at once when a project is made, renamed or deleted here** (P.9,
  `server/features/app-link/projects-kick.ts`): every successful change request of this app (outside the link's own
  routes) is followed by one cheap look at the set's fingerprint (count, newest made and changed, hidden count), and a
  change sends it; so the hub finds a new project without asking `projects.list`.
- **Unlink** stops the stream, tells the hub (best effort), and deletes the link row (and so the sealed key) and the
  rows still waiting. Hidden-project choices stay.

- **Send to the job's files** (P.5; `server/features/app-link/job-files.ts`, the picker's row in Settings › Hub connection): a file of a project linked to a job (a path inside the project; never `.git`, the data folder or an environment file) goes up as a `purpose: 'file'` transfer, then `POST /app/jobs/files` names it. The file is read a piece at a time by the SDK's `sendFileTransfer` (`@cuckcode/sdk/node`, over the neutral `sendLinkPieces`). The hub's refusal (the job's `files.upload` not held, an archived job, a frozen link, a type its upload rules refuse, a transfer it is still placing: `transfer-in-flight`) comes back as `sent: false` with its code. After `files-not-permitted` the dialog offers "Ask the job's file manager": the same send with `offer: true`, and the hub files a request instead (`placement: 'offered'`, its `offerId`). The picker reads a folder past the listing's limit page by page (`GET …/tree?skip=`, the listing's own `next` cursor; later pages are read from the project's folder in the host's order) and greys out the install's configured data folder (`projectFolder` of the job answer). The hub unlinking a job (`projects.unlinkJob`) resends the project set at once. A linked project deleted in the app asks the hub to unlink its job first (`releaseProject`, `POST /app/jobs/unlink`), so the job's Code tab shows it gone rather than broken; a hub that cannot be told leaves the delete to go on, answered `hub: 'failed'` (verify-app-link-project-delete).

## The remote (2.1; ledger P.3 and P.4, the app's half)

The people the hub permits may do everything from AutoHUB that the app can do (2026-11-17, Q10); who is
permitted is the hub's own permission set (P.24: platform admins in v1). The hub asks over the stream (`request`
frames) and the app answers with a `reply` item. The ops (`packages/sdk/src/hub/app-link/remote.ts`):

| Op                                                    | What the app does                                                                                        |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `api.call` {method, path, query, body}                | runs one call of its own Code API in-process (`app.inject`) AS THE LOCAL PERSON; answers status and body |
| `events.subscribe` / `events.unsubscribe`             | relays a session's turn events or a project's realtime events up as sequenced `events` items             |
| `machines.list`, `testRuns.get`                       | the app's machines; one test run                                                                         |
| `sessions.start` / `sessions.steer` / `sessions.stop` | a session (with its first prompt), a turn, a turn's end                                                  |
| `tasks.handoff`                                       | a hub task handed to a new session, once per hub task (`app_link_handoffs`)                              |
| `projects.linkJob`                                    | the hub job a project belongs to, kept on the app project (`app_link_project_jobs`; P.5, P.8 read it)    |
| `terminals.input` / `terminals.resize` (2.2)          | keystrokes into, and the size of, a terminal the hub opened through the link (`terminalInput`)           |

Every answer passes three rules (`server/features/app-link/remote.ts`), each a seam the proof weakens once:

- **Hidden projects are not there.** A request naming one (its path, a `projectId`, a session of one) is `not_found`
  before it runs; an answer carrying one has it left out of lists, or is `not_found` itself.
- **Secret values never go up.** Every answer and event is scrubbed of the values the app holds (the project's
  secrets in scope, and every value the process resolved, as `[secret:NAME]`), then checked by `findSecretValue`;
  one that still looks like a value is refused `secret-withheld`.
- **The link itself is out of reach.** `/v1/app-link…` is `forbidden` from the hub (it can never unhide a project).
  A streaming endpoint through `api.call` is `unsupported` (the session ops and `events.subscribe` stream instead).

The hub's actor is logged with every call. An unknown op answers `unsupported`.

**Answered concurrently** (`server/features/app-link/dispatch.ts`): at most 16 requests at once, the rest waiting in
arrival order, so a slow call (a long write, a turn's start) never stalls the link and a quick list asked after it
answers first. Order is kept only where the contract needs it, per thing acted on: one subscription's
`events.subscribe`/`unsubscribe`, one session's `sessions.steer`/`stop`, one project's `projects.linkJob`/`unlinkJob`.
`sessions.stop` without a `messageId` stops the turn the session is answering now (`CodeSession.answeringReplyId`),
whoever started it.

**Events** (`server/features/app-link/events.ts`). A session subscription relays every turn of the session, whoever started
it: the hub's (`app_link_turns`, by reply id) and the person's on this computer (a listed reply carries its reply id,
`Message.replyId`; the one answering now is the session's `answeringReplyId`): each turn is read by re-attaching to its reply through the Code API with
`resumeAfter`, so the ids (`<reply id>:<offset>`, offset 0 the head) are durable and a resubscribe with `after` gets
exactly what the hub missed, after a dropped link and after a relaunch. A realtime subscription follows one project
(file changes, its sessions' updates, and the output, test progress and exits of the terminals and test runs started
through the link) over one realtime connection the app opens to its own socket on loopback; it numbers what it relays
(`rt:<n>`) and keeps the last 2,000 per project for ten minutes, so a resubscribe after a drop replays them (older:
`gap: true`). Every subscription ends when the link drops; the hub resubscribes with the last id and seq it holds
(`AppLinkEventLog` is the hub's bookkeeping). Idle, a subscription makes no API call: an opened turn wakes it
(`onTurnOpened`), a store-read backstop (5–60 s) finds others; the link's calls rate-limit in their own bucket (events.ts).

**L.20** (`packages/sdk/src/hub/app-link/leases.ts`; served by `server/features/machines/hub-agents.ts`, see
[Machines › AutoHUB agents](machines.md#autohub-agents-as-machines-local-mode-l20)): `hubMachines` frames down (the
fleet agents offered to this app, each with the highest level the hub grants and its routes, whether it places
sandboxes, and its device notes, P.23), `lease.open` / `lease.close` up and the hub's `lease` answer down, and
`toolHost` frames both ways for a granted lease (at most 64 KiB decoded, numbered per lease and direction;
`checkToolHostFrame`). Capabilities `hubMachines` and `leases`, both offered.

## The two big moves (P.9 publish, P.14 hub import)

Both ride 2.1's chunked transfers (pieces of at most 8 MiB; Cloudflare 100 MB, Caddy 64 MB and multipart 50 MB never see
a bigger request). Wire: `packages/sdk/src/hub/app-link/transfers.ts`; app half: `server/features/app-link/transfers/`.

**Publish** (`builds.publish` down, or the Publish to AutoHUB action on a linked project).

1. The project's `build` script runs through `npm run build`, in the machine's sandbox when it is on (bubblewrap: no
   network but loopback, the filesystem read-only except the project folder and a private `/tmp`), directly when the
   person turned `LOCAL_SANDBOX` off or the machine cannot make the namespace (the same rule as the agent's commands).
   The output folder (`dist`, `build`, `out`, `public`, `.output/public`) is read as regular files only, its pages'
   root-absolute asset paths made relative, zipped, and sent up as one transfer; `POST /app/builds/:publishId` names it.
   A project with no build script and an `index.html` at its root is taken as it is.
   **Up to 512 MiB, never whole in memory** (cc270; the plugin's own cap since ah123). The files' sizes are summed
   first, so a site over 512 MiB is refused as `too-large` before anything is packed or sent. The zip is written to
   disk (`<STORAGE_LOCAL_DIR>/app-link-outgoing/`, never a RAM-backed temporary folder) entry by entry, each file
   streamed through CRC-32 and deflate (stored when deflate does not shrink it, or when it is already compressed), its
   local header written after its data; then it is hashed as a stream and sent a piece at a time from the file
   (`transfers/upload.ts`). It is removed when the publish ends, and at the next launch for one a relaunch cut short.
   The hub's refusal for the organization's storage limit (`business-storage-limit`, with its numbers) is kept by that
   code, and the dialog names it.
2. **No network in the sandbox, so no install, unless this publish asked for it.** A project that declares
   dependencies must have them installed already (`node_modules` in its folder). A sandboxed build that fails for want
   of them is refused as `needs-install` and says to run `npm install` first (to the hub and in the dialog), which then
   offers "Install dependencies and publish again": the person's opt-in, for that ONE publish (`network: true` on the
   app's own publish route; the hub's `builds.publish` cannot ask for it). The install (`transfers/build.ts` ›
   `runInstall`) runs in the same bubblewrap namespace with egress through the stream sandbox's CONNECT proxy to the npm
   registries alone (`registry.npmjs.org`, `registry.yarnpkg.com`, port 443), less whatever the project's own blocks and
   its organization's governance blocks cover; every registry blocked is `network-refused`. The build after the install
   has no network again. The project's `network` setting is not consulted (the opt-in is the permission); the blocks are.
3. **A failed build is reported.** The op answers at once; whatever then stops the build (a failing script,
   `needs-install`, no `index.html`, a zip over the hub's cap, a refused transfer) goes to the hub as
   `POST /app/builds/:publishId/failed` `{ code, message }` so it closes the request with the reason instead of
   waiting out its expiry. The plugin must serve that route (a hub without it answers 404: the app marks the failure
   told and the hub falls back to the expiry, as before this route existed).
4. **Outcomes are rows, not process memory** (`app_link_publishes`, migration 0003): the publish's state, phase
   (`building`, `zipping`, `sending`, `delivering`, `done`), the pieces the hub holds of the total, and the build id,
   version and link, or the failure code and words. The same publish id asked again answers what is there (no second
   build). A publish still `building` at the next launch was cut short: `resumeMoves` marks it `interrupted` and tells
   the hub; a failure the hub never heard (it was away) is sent again.
5. **Progress.** The Publish dialog (`src/app/app-link/PublishDialog.tsx`) polls
   `GET /v1/app-link/projects/:projectId/publish` (the newest publish of the project, from the rows above): the phase,
   "N of M pieces" while sending, and on failure the reason.

**Hub import** (`imports.fromHub`): see [Legacy import › From the hub](legacy-import.md#from-the-hub-network-drive-folders-p14).
Its outcome is a row too (`app_link_hub_imports`).

## Hub-linked workers (capability `hubWorkers`, 2026-11-21)

The hub pairs its agents' built-in workers here without a person pasting a code per agent. Wire:
`packages/sdk/src/hub/app-link/hub-workers.ts` (the AutoHUB plugin vendors it); the machines side, a hub's stop of its
own workers and the server-kept input sources: [Devices › Hub-linked workers](devices-and-credentials.md#hub-linked-workers-built-in-workers-in-autohub-agents-2026-11-21).
The app offers the capability in `APP_LINK_OFFERED` and answers every op (`server/features/app-link/ops/hub-workers.ts`);
a hub talking to an app that does not offer it keeps the paste-a-code flow.

| Op                    | Fields                                   | Answer                                                                                                |
| --------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `workers.pairingCode` | `autohubDeviceId`, `hostname`, `os?`     | `{code, expiresAt, serverUrl, fingerprint}`; refusals `not-accepting`, `gateway-down`, `rate_limited` |
| `workers.status`      | `autohubDeviceIds` (at most 500, unique) | `{stopped, devices: [{autohubDeviceId, state, reason?, machineId?, lastSeen?}]}`, in order            |
| `workers.stop`        | —                                        | `{stopped: true, ended}`: this hub's own workers stopped and their leases killed                      |
| `workers.resume`      | —                                        | `{stopped: false, ended: 0}`                                                                          |

Both sides check each other with the file's own parsers (`parseHubWorkersRequest` on the app, `parseHubWorkerPairingCode`
and `parseHubWorkersStatus` on the hub): exact keys, bounded sizes, nothing extra.

## Test-run game servers (P.10, the app's half)

A Game HUB test run at the hub that uses the person's own linked app (not an agent) gets the project's multiplayer game
server here, and every player's socket is carried over the link. Capability `gameServers` (both sides offer it).
Wire: `packages/sdk/src/hub/app-link/game-server.ts` (the AutoHUB plugin vendors this file; nothing of the contract
lives elsewhere); app half: `server/features/app-link/ops/game-server.ts`.

**Requests** (`request` frames down, `reply` items up; ordered per run, so a close never overtakes its open):

| Op                         | Fields                                                             | Answer                                                                                                    |
| -------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `testRun.gameServer.open`  | `runId`, `projectId`, `maxPlayers`, `timeLimitSeconds?`, `pageId?` | `AppLinkGameServerState`; nothing starts yet. The same run asked again answers its state                  |
| `testRun.gameServer.state` | `runId`                                                            | `AppLinkGameServerState` (`running`, `players`, the caps, `startedAt`, `lastEnd`), or `unknown-run`       |
| `testRun.gameServer.close` | `runId`                                                            | `{ runId, closed }`: the server stopped, its players disconnected, its port free; `closed: false` if none |

`open` refuses, by code: `invalid`; `not_found` (no such project here, one the person hid from the hub, or one that
is not the person's own: only a local-organization project or the local person's personal one is); `ceiling` (this
machine's ceiling is None: its machine row, Settings › Machines; no row means Sandbox); `no-sandbox` (no bubblewrap
namespace here, or `LOCAL_SANDBOX=off`: a game server never runs outside it); `no-game-server` (none of the project's
pages has a game server set, its command and port); `run-conflict` (the run id is open for another project). The
server's caps are the lower of the lobby's and the page's (player count and time), never above A2c.4's hard limits.

**Player sockets** (frames down, items up; per connection, `seq` 1, 2, … in each direction):

| Frame / item            | Way  | What                                                                                                   |
| ----------------------- | ---- | ------------------------------------------------------------------------------------------------------ |
| `gameServer.connect`    | down | a player joined; the hub names the connection                                                          |
| `gameServer.connection` | up   | `open`, or `refused` with `httpStatus` (503 full or not up, 404 no such run) and the reason            |
| `gameServer.data`       | both | the socket's raw bytes (its WebSocket upgrade included), base64, at most 64 KiB decoded (A0.4's frame) |
| `gameServer.close`      | both | that side ended it: `player`, `server`, `stopped`, `link` or `protocol`; no answer                     |

The bytes are the player's raw TCP stream to the server's port, exactly what a Front Page's `/p/<pageId>/ws` port
forward carries; neither side parses them. A frame out of order, over 64 KiB or malformed ends that connection
(`checkGameServerFrame`, reason `protocol`). The hub's end is the SDK's `AppLinkGameServerHubRelay`: `connect(runId,
listener)` resolves once the app answers `open` (or rejects `AppLinkGameServerRefused` with the status to hand the
player), `onItem` takes the app's items as batches arrive, `linkLost` ends every connection when the app's stream goes.
When the app is off or its stream is down the hub answers its own callers `app-offline` (the request, and a player
refused 503), never a refusal of the app's.

**In the app.** Each run has its own `GameServers` (`server/features/previews/multiplayer.ts`, A2c.4): the first
player starts the server, the last one leaving stops it, a join past the cap is refused 503, the time cap kills it and
disconnects every player. The server runs in a fresh bubblewrap namespace per start
(`server/features/previews/game-host.ts` › `sandboxGameHost`, over `sandboxes/local-stream.ts`): its own network
(nothing on this machine or outside is reachable), its own processes, the project folder its only writable place, the
person's home, this app's data and the other projects hidden, and its ONE port exposed to the app on a loopback port of
its own. Stopping it kills the namespace, so its whole process tree, and waits until that loopback port refuses. When
the link drops every player connection ends (the server then stops with its last player); the runs stay open for the
hub to reconnect players. When the app closes every server stops (and bubblewrap's die-with-parent covers a killed
app). The game server a run uses is the one a page of the project names (`pageId`, or the most recently changed page
with a server); a page's choice of a worker machine is not used for a hub test run (it runs on this app's machine).

## Proof

`server/features/app-link/verify-app-link.test.ts` runs the real local engine against a stand-in hub on loopback
that speaks 2.0 with the SDK's hub-side rules (`./testing/stand-in-hub.ts`): pairing, the key across a relaunch,
heartbeats and reconnects, signed sequenced POSTs (replay, stale and unsigned refused), the outbox across a hub
restart and a lost receipt, a hidden project, unlink, a 1.x hub. Mutants: an unsigned POST accepted, a stale
timestamp accepted, a duplicate kept on retry, claims ignored, a hidden project offered; each must make its check
fail. `packages/sdk/src/hub/app-link/app-link.test.ts` covers the wire's rules alone.

`server/features/app-link/verify-app-link-remote.test.ts` runs the engine as `server/main.ts` starts it (on
SQLite, listening on loopback with a launch token; a scripted model through the sessions' hosting seam) against a 2.1
stand-in hub: the hub lists projects and machines, calls the Code API, writes a file (AGENTS.md) through it, starts a
session, steers it and receives its turn events in order, and the turns the person starts on this computer, drops the stream mid-turn and resumes with nothing lost or doubled, stops a turn, hands off a
task (once), links a job; a hidden project is `not_found` everywhere; a secret value comes back as its marker; a
project's realtime event comes up; an unknown op and a 1.x hub are refused. Negative control: the remote switched off
(every 2.1 op `unsupported`). A quick list overtakes a slow call, and a stop without a
`messageId` stops a locally started turn. Mutants: a hidden project served, a secret value sent up, events resumed
from 0, serial dispatch.
`packages/sdk/src/hub/app-link/remote.test.ts` covers 2.1's and 2.2's wire rules and the L.20 checks; 2.2's proof
(`verify-app-link-22.test.ts`) is on [its page](app-link-22.md#proof).

`server/features/app-link/verify-app-link-transfers.test.ts` (P.9, P.14; stand-in hub with the plugin's two moves,
`./testing/transfers-hub.ts`) runs the engine as `main.ts` starts it with `LOCAL_SANDBOX=on`: a static project's and a
preinstalled-dependencies project's real `npm run build` through bubblewrap (the build proves it cannot reach the hub's
port), a failing build and a `needs-install` build reported to the hub, outcomes surviving a relaunch of the engine
(publish, import, the cut-short publish failed and reported). Mutants: asset base absolute, checksums unchecked, a
broken piece never refetched, a failed build not reported (the old expiry path), outcomes in a database a relaunch
loses (memory only). cc270 adds: a ~120 MiB build (over the old 50 MB cap) streamed in pieces, every file arriving
byte-identical, with the engine's peak RSS and live ArrayBuffers above their start held under 96 and 64 MiB while it
builds, packs and sends (negative control: the zip read whole, the pre-cc270 way, measured at about 360 and 240 MiB);
a site over 512 MiB refused before any transfer opens; the storage-limit refusal named in the progress; a project
made here seen in the hub's set at once. Mutants: the whole zip buffered, no kick on create. cc315 adds: a project
landing from a hub import seen in the hub's set when the import finishes (mutant: no kick); the network build (§P14: no
install without the opt-in, an opted-in install reaching the npm registries only and the build after it still offline;
mutant: an install without the opt-in); tree pages past the host's limit equal the rest of its listing (§P15). In
`verify-app-link-remote.test.ts` §17: the hub's `offered` answer with its `offerId` and `transfer-in-flight` (mutant:
the offer dropped on the way to the hub).

`server/features/app-link/verify-app-link-game-server.test.ts` (P.10; the stand-in hub with `gameServers`, the hub's
end being the SDK's `AppLinkGameServerHubRelay` behind a TCP player door, real `ws` players, the engine with
`LOCAL_SANDBOX=on` and this machine's bubblewrap): open holds the run and starts nothing; a player's WebSocket echo
round-trips through the link (a short message, then 200 KB: four 64 KiB frames and a tail each way); from inside, the
hub's port is refused; close kills the game and the child it started and frees the loopback port it was reached on;
another person's project `not_found`, the ceiling None `ceiling`, the player cap exceeded 503 (at the relay and as the
WebSocket's HTTP answer); the app closing with a player connected takes its servers with it and the hub answers
`app-offline`. Mutants: the owner check skipped, the cap ignored. `packages/sdk/src/hub/app-link/game-server.test.ts`
covers the frame checks, the 64 KiB chunking and the hub relay alone.
