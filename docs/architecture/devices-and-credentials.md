# Devices, working trees, MCP credentials and the transfer's gaps

The contract for 2026-11-21 asks: work from the share but spin up working trees on any device and see and
wipe them from one place; give outside MCP servers their credentials and OAuth sign-in; and close the three Claude Code
transfer gaps. This page names where each piece of the contract lives; the services, screens and CLI that use it are
built on top of it. Decisions are numbered D1–D16 as the program names them.

## Working trees on devices (D1–D8)

- **The canonical repository** of a project (its folder under `PROJECTS_ROOT`, the share or wherever it is configured)
  keeps the main branch. It is never a working tree and can never be wiped through these routes.
- **Every other tree is registered** in `code_worktrees` (`server/features/machines/migrations/0008_worktrees.sql`):
  on the hub under `WORKTREES_ROOT` (`server/core/config.ts`; default `<app folder>/worktrees`, a local disk:
  `<WORKTREES_ROOT>/<projectId>/<branch, / as _>`), a legacy one under `<project>/<data folder>/worktrees` (listed and
  wipeable, never made there any more), or on a paired machine. Lane records get their own table, `cuck_lanes`
  (`server/features/lanes/migrations/0001_cuck_lanes.sql`); a lane's tree is the registry row whose `lane_id` names it.
- **The API** is in `machinesApi` (`src/api/contract/machines.ts`), its types and pure helpers in
  `src/api/contract/worktrees.ts` (`WorkingTree`, `treeHoldsWork`, `wipBranchFor`, `worktreeFolderName`,
  `isWorktreeInputPath`), its zod schemas in `src/api/worker/http/worktrees.ts`. The per-device routes take `hub`
  (`HUB_DEVICE_ID`) for the hub.
- **Devices** speak protocol 1.5's tree frames (`packages/tool-host/src/protocol/worker-trees.ts`): `tree.inventory`
  (the complete list, on every connect and on a change), `tree.create`, `tree.sync` (an incremental bundle from the
  tree's `cuck.syncedCommit`), `tree.push` (collected by the hub's own rules), `tree.wipe`, each answered by
  `tree.result`. Device-level, negotiated and announced like 1.3's frames; bytes over the hub's HTTPS only.
- **Wipes** never lose work silently: a tree with uncommitted files or commits the canonical repo lacks (unknown counts
  count as work) is answered `needs_choice` until the person picks `save` (commit on `wip/<device>/<branch>`, or the
  next free `wip/<device>-<n>/<branch>` when an earlier save holds that name; collect; then wipe) or `discard`. A
  device save never trusts the registry's counts (a device reports on connect and after a tree order, not after every
  edit): it pushes, reads the push's own report, saves uncommitted files it finds, and has the device check the head
  that report named before it deletes anything; only a plain `discard` or files just saved let the device delete
  uncommitted files. A device deletes only a folder in its own trees folder whose git config's `cuck.tree` is the
  tree's id. A wipe for an offline device waits in `device_operations` and runs after its next inventory; one sent to
  a connected device is a `running` row there while it runs, so a hub stopped mid-wipe runs it again after the next
  inventory. Hub tree paths are compared as git prints them, every symlink resolved
  (`server/features/git/real-path.ts`), so a WORKTREES_ROOT on a linked disk works.
- **Local inputs** (D7): a project lists gitignored paths a tree needs (`…/worktree-inputs`, stored in
  `code_worktree_inputs`, `server/features/machines/worktree-inputs.ts`); each device keeps its own source folder and
  links or copies them into a new tree. A missing input is reported on the tree, never fatal; the hub never reads those
  folders. A folder on the way to an input that is a symlink (a tracked one in the repository) refuses that input:
  nothing is linked or copied through it outside the tree. One linker serves both roads that make trees: `packages/tool-host/src/node/tree-inputs.ts`
  (`linkTreeInputs`, `missingTreeInputs`). A device's source is set with `{command} tree inputs set <project-id>
<folder> [--input <path>]` and kept in `<config dir>/worker/tree-inputs.json`
  (`packages/cli/src/worker/tree-inputs.ts`: `linkInputsIntoDeviceTree` for the worker's `tree.create`,
  `missingInputsOfTree` and `inputSourcesReport` for `tree.inventory`); the hub is a device too and reads the same file
  of the account the engine runs as (`linkInputsIntoHubTree`, for the hub's create path). Each link is written to the
  exclude file git reads for the tree: git treats a symlink as a FILE, so `.gitignore`'s `RawAssets/` (folders only)
  does not cover a link named `RawAssets`, and without it every tree would hold "uncommitted work" forever.
- **Sources set from the server** for a built-in worker (no CLI to set its own): see
  [Hub-linked workers](#hub-linked-workers-built-in-workers-in-autohub-agents-2026-11-21) below.
- **Surfaces** (D8): the Code tab's Working trees panel (`src/features/code/views/worktrees`: the canonical repository
  drawn apart with no Wipe, every tree with its device, branch, ahead/behind, uncommitted files, last seen and status,
  Wipe, the local inputs), each paired machine's trees in the fleet view plus a "This server"
  device (`src/features/fleet/machines/DeviceTrees.tsx`), and the wipe flow both share (`src/app/worktrees`: a tree
  holding work asks save-or-discard BEFORE anything is sent; a server `needs_choice` reopens the question). Copy:
  `src/copy/{en,es,pt}/worktrees.ts`.
- **AI tools** (D8): `list_worktrees` (read) and `wipe_worktree` (a write the session's gate asks about; it refuses
  the canonical repository before reaching the host and answers "ask the person" for a tree holding work), in the
  agent runtime's `worktrees` folder (`packages/agent-runtime/src/tools/worktrees`, attached as `WORKTREES`) and on this
  app's MCP server (`server/features/mcp/tools/worktrees.ts`; `wipe_worktree` under `code.machines`, approval
  required). Both run ONE set of operations, the routes' (`server/features/machines/worktrees-tool-port.ts` ›
  `WorktreeOperations`), which the devices service registers with `provideWorktreeOperations(app, ops)`; until it
  does, the session gets no worktree tools and the MCP tools answer `unavailable`. `create_worktree`
  (2026-12-02) makes an agent's own branch tree through the panel's create: on the hub, under
  `<WORKTREES_ROOT>/<projectId>/` on local disk, recorded in the registry (so it is listed and wiped like any other),
  never a `git worktree add` inside a project folder on the share (7.6 s there against 0.6 s locally). A session's
  sandbox can write its project's trees folder and the local pnpm store beside WORKTREES_ROOT (`pnpm-store`, set as
  `npm_config_store_dir`, so installs in those trees hard-link on the same disk): `sessionSandboxPaths` in
  `server/features/sessions/hosting.ts`.

## Hub-linked workers (built-in workers in AutoHUB agents, 2026-11-21)

Every AutoHUB agent on a linked hub can carry the tool host as a BUILT-IN worker (no CLI on the agent: "only incoming
commands from cuck code to the worker can happen, not the other way around"). The worker dials this app's worker
gateway on its own outbound connection and only takes work there; every message, commit and tool result it sends back
is untrusted input. Recipe: [AutoHUB agents as workers](../recipes/autohub-agents-as-workers.md).

- **Pairing through the hub** (capability `hubWorkers`, offered in `APP_LINK_OFFERED`; wire
  `packages/sdk/src/hub/app-link/hub-workers.ts`; app half `server/features/app-link/ops/hub-workers.ts` →
  `server/features/machines/hub-workers.ts`): `workers.pairingCode {autohubDeviceId, hostname, os?}` answers
  `{code, expiresAt, serverUrl, fingerprint}` (the gateway's URL and the certificate fingerprint the worker pins); the
  hub pushes it to that agent (AutoHUB frame 0x90). `createHubPairingCode` (`server/features/machines/pairing.ts`):
  single use, ten minutes, kept only as its SHA-256, never logged; ONE live code per agent (a new mint ends the older
  one) and at most 500 live; refused `not-accepting` (Accept workers off), `gateway-down`, `rate_limited`.
- **Accepted at once** (no Accept step), at the `sandbox` ceiling for a machine that was not a built-in worker yet (a
  re-pair keeps the ceiling and the on/off its person chose), owned by the app's person, named after the hostname
  (kept: the worker's own report never renames it), `pairedVia: 'hub'` and `autohubDeviceId` recorded. **One machine
  per agent**: the row already holding the id, else the agent's L.20 row, else a new row with the SAME id L.20 would
  give it (`hubMachineId`), so the hub's `hubMachines` list never shows a second entry; a hub offer no longer
  overwrites a paired built-in worker's report. The machine is decided from the code, never from what the worker says;
  a machine that already reported a fingerprint refuses a worker reporting another (a leaked code cannot move it to
  another device).
- **Re-pair** puts the new key on the row: the old key stops verifying, its socket is replaced, and every lease it held
  ends (`MachinesService.rekeyed`). A revoked built-in worker can be paired again by the hub (its old key stays dead).
- **Its own road**: a built-in worker connected on its own socket is leased there (its ceiling and the hub's cap still
  apply); when it is not connected an agent lease goes the L.20 way (relay or LAN), as before.
- **Status** (`workers.status`): per agent, from the strongest fact down: `connected`, `pairing` (a live code),
  `refused` (`revoked`, `disabled`, `stopped`, or the last code's refusal: `key-in-use`, `bad-signature`), `offline`,
  `not_paired` (`code-expired`).
- **A hub's stop** (`workers.stop` / `workers.resume`, `HubWorkers.stopLink` / `resumeLink`): every hub, the primary
  included, stops only its OWN workers (2026-12-05, the primary's 2026-12-06): its live codes end, every lease on
  its agents and their built-in workers ends `killed` (relayed L.20 leases included), its built-in workers' sockets
  close and are refused at connect; while stopped `MachinesService.useStopped` refuses a lease on its machines
  (`unavailable`), it gets no code and its status says `stopped`. Another hub's workers and the person's own keep
  working, and Accept workers is never touched. Kept in `machine_hub_worker_stops` (a stop survives a relaunch).
- **The fleet-wide stop** (Accept workers off/on in Settings › Machines, the person's own switch; no hub turns it):
  Accept workers off (every worker socket closed and refused at connect, the gateway stops listening), every open
  worker and agent lease ended `killed` (`killWorkerLeases`, relayed L.20 leases included); while it is off
  `MachinesService.useStopped` refuses every worker and agent lease (`unavailable`) and no hub gets a code. SSH
  machines are not workers: their leases are untouched.
- **Local-input sources from the server** (a built-in worker has no `tree inputs set`): `getDeviceInputSources` /
  `setDeviceInputSource` (`/v1/machines/:machineId/worktree-input-sources[/:projectId]`, kept in
  `machine_input_sources`), sent with each `tree.create` as `source` (`packages/tool-host/src/protocol/worker-trees.ts`)
  to that device only. Refused for system, credential, keyring and browser-profile folders, roots and the worker's own
  data folders by ONE pure deny-list, `isForbiddenInputSource` (`packages/tool-host/src/protocol/input-sources.ts`), on
  the server (as written, against the device's `os`) and again on the device (with its data folders and real paths);
  the Rust worker mirrors it and runs the same table (`input-sources.cases.json`). A folder that is linked WHOLE (a
  per-input folder, each `<root>/<input>`) is also refused when it HOLDS a refused one (`inputLocationRefusal`: `/var`,
  a home or `/home`, `C:\ProgramData`, `C:\Users\<x>`, `~/.config`, an ancestor of the worker's data folder), and on
  the device when it holds a `.ssh`, keyring or browser profile in it or one level down, whatever its name. A Windows
  administrative share (`\\localhost\C$\…`, `\\host\ADMIN$`) is read as the drive folder it is, so the drive's rules
  apply to it. Brave, Vivaldi and Opera profiles count as browser profiles. A CLI worker ignores `source`: its own
  setting decides.
- **What a worker sends is checked** before the hub acts on it (`packages/tool-host/src/protocol/validate-worker-up.ts`):
  the envelope of every frame (an object, bounded depth and size), `resume`, `session.close`, `transfer.result`,
  `tree.inventory` and `tree.result` field by field (unknown fields refused, a malformed tree report dropped, in a
  `tree.result` too, with a malformed `branch`: a session can change the values a report is built from, so a bad one
  never closes the socket); nothing a
  frame holds throws out of the socket listener (a worker sending `null` used to throw a TypeError out of it). Fuzzed:
  `tests/node/worker-wire/worker-up-fuzz.test.ts`.
- **A worker's words are data**: tool results reach a model only inside the untrusted envelope (the model port), and
  so do failure messages in a compaction summary's request (they were plain text). An action on a SECOND machine after
  another machine's output in the session goes past the automatic reviewer even where the mode alone would run it
  (Bypass, an allow rule); anything but its allow refuses (`machines.crossMachine`, no prompt added;
  `packages/agent-runtime/src/gate/cross-machine.ts`). Every tool that reaches a machine names it (`machineOf`):
  `run_on_machine`, `ssh_read`/`ssh_run` (an SSH target is a machine of its own), `list_worktrees` on a device,
  `wipe_worktree`, `get_fleet_resources` and `note_fleet_machine`; what a read answers counts as that machine's words,
  and only an action that changes something is checked (`answeredByServer`: a wipe's or a note's answer is the
  server's, not noted). A test fails for a new tool with a machine, target or tree input that names none.
- **The built-in worker's trees** (the Rust tool host, `src-tauri/tool-host`, which the AutoHUB agent embeds): the
  same 1.5 frames as `cuck worker` (`src-tauri/tool-host/src/worker/trees.rs`, conformance against the shared examples
  `packages/tool-host/src/protocol/worker-trees.fixtures.json`, which the TypeScript side parses with the hub's own
  readers). Its trees folder is `<work root>/trees` (the agent passes `<data_root>/code-worker/work`). A tree is
  found by its `cuck.tree` only; a wipe deletes only a real folder two levels under the canonical trees folder and
  checks `expectHead` with or without `discard`; a tree a session works in is `busy`. Inventory after every connect and
  after each change (at most every 5 s). Local inputs come from the order's `source` (`src-tauri/tool-host/src/worker/tree_inputs.rs`):
  links written to `.git/info/exclude`, parents made one at a time refusing a symlinked parent, every folder and
  resolved location checked by the Rust deny-list (`src-tauri/tool-host/src/input_sources.rs`) as sent and by its real path. The bytes go
  over the hub's HTTPS through the embedder's `HubTransport` (the agent's pinned TLS to the worker gateway); without one
  it announces only `tree.inventory`, `tree.wipe` and `tree.result`. Served over a pipe (`tool-host --worker-stdio
--worker-trees <dir> --worker-own-data <dir>`) the transport is the parent process's
  (`src-tauri/tool-host/src/worker/stdio_transport.rs`), which is how the end-to-end proof drives the real binary. Sandboxes: bubblewrap and docker are DETECTED
  (`src-tauri/tool-host/src/sandbox.rs`) but not announced: `sandboxes` means "places sandbox sessions", which only a runner does
  (`cuck worker --sandbox-config`); the Rust worker refuses a sandbox session instead. So a worker paired through the
  hub, which places no sandboxes, starts at the level the hub allows this app on that agent (the offer's `maxLevel`;
  Sandbox only when no offer says), and takes Direct leases at once (2026-11-23: every agent usable as a
  worker; this app's own host, offered as an agent, too). A level a person set in Settings › Machines is never
  moved by the hub, and their latest choice is restored where an older pairing lowered it. A level nobody set follows
  the hub: up for a machine placing no sandboxes, back to Sandbox off a level the hub chose once the worker says it
  places them (A5.36) (`server/features/machines/hub-levels.ts`). An offer that does not say whether the agent places
  sandboxes counts as none. A tool call with no level asked runs Direct on such a machine where its level allows,
  and the approval card says "directly (no sandbox)". A hub-paired worker and its agent's entry are ONE machine,
  capped by the hub: an offer prefers the (unrevoked) row the built-in worker paired on to any twin by fingerprint
  (`preferWorkerRow`).
- **The remaining risk, kept on purpose**: a built-in worker runs as the agent's account (root / LocalSystem). Running
  sessions as an unprivileged user would add setup steps and take abilities away, so it is not done; the hub's level
  for the agent, the deny-list and the untrusted envelope are what stand in front of it.

Proof: `server/features/machines/verify-hub-workers.test.ts` (mutants: `verify-hub-workers-mutants.sh`); end to end
with the real Rust worker (the `tool-host` binary paired through a fake linked hub, a device tree with a
server-set input, a save-wipe, a forbidden source injected past the server, the fleet stop):
`server/features/machines/verify-rust-worker.test.ts` (needs `TOOL_HOST_RUST_BIN`; mutants:
`verify-rust-worker-mutants.sh`). Unit:
`packages/sdk/src/hub/app-link/hub-workers.test.ts`, `packages/tool-host/src/protocol/input-sources.test.ts`,
`packages/tool-host/src/protocol/worker-trees.fixtures.test.ts`, `tests/unit/features/machines/schemas.test.ts`,
`tests/unit/machines/cross-machine.test.ts`, `tests/unit/machines/worker-output-untrusted.test.ts`; the Rust side:
`cargo test -p app-tool-host` (`protocol15_tests.rs`, `input_sources.rs`, `worker/trees_tests.rs`,
`worker/tree_inputs_tests.rs`, `sandbox.rs`, `worker/side_tests.rs`).

### Off-LAN workers through AutoHUB (link 2.4, ledger A5.38)

A built-in worker whose agent cannot reach this app's worker gateway on the network (a Pi at another house, a laptop
off the owner's LAN) reaches it THROUGH the linked hub. The tunnel carries the worker's TLS bytes, not its messages:
the worker opens TLS exactly as on the LAN (the same pin, WebSocket upgrade, `auth.connect` signed by its own device
key, HTTPS transfer routes); only the socket under that TLS is a tunnel stream, carried agent → its own AutoHUB socket
(frames 0x96/0x97) → the hub's plugin → this link's `workerTunnel.*` frames down and items up. The hub only ever sees
ciphertext; it decides who may tunnel, never what is said, and cannot impersonate either side to a paired peer.

- **Wire** (capability `hubWorkerTunnel`, link 2.4): `packages/sdk/src/hub/app-link/worker-tunnel.ts` (types, limits,
  the 16 close reasons, checkers, `WorkerTunnelAllowance`, `viaHubUrl`). Only the agent opens a tunnel (workers stay
  outbound-only). Credit is end to end: 512 KiB initial window, at most 2 MiB granted and not received; bytes past a
  grant, a grant past the window, or a `seq` gap close that tunnel `protocol`. A new stream or a dropped one closes
  every tunnel `link` on both sides. A 2.3 hub sees none of it.
- **The tunnel door** (`server/features/machines/tunnel-door.ts`): never listens. Each tunnel becomes a server-side
  `TLSSocket` with the gateway's ONE certificate, given to a non-listening `http.Server` that runs the gateway's own
  device-route handlers (`deviceRouteHandlers`, shared with the LAN listener) WITHOUT the LAN swarm's peer endpoints.
  It serves whether or not the gateway has an address; Accept workers off refuses every open (`not-accepting`) and
  closes the open ones. Each agent's transfers count as its own address at the engine (an IPv6 ULA from its id). It
  keeps a listener's timeouts itself (tunnel bytes are untrusted): the TLS handshake within 15 s, each request or
  upgrade within 30 s of the handshake or the answer before it, and no silence past the 120 s idle time.
- **Link frames ↔ streams** (`server/features/machines/hub-tunnel.ts`): `opened` / `close` per open, chunking,
  credit, half-closes, limits (8 per agent, 512 per link), one coalescing queue up (32 items per batch), ignoring
  everything unless the link agreed the capability. The queue is bounded in bytes whatever the hub grants (512 KiB not
  yet posted per tunnel, 16 MiB in all; a write waits for a batch to go up), and a batch that did not go up closes the
  tunnels it named `app`. `server/features/app-link/runner.ts` offers it, routes the frames
  and connects it to each stream.
- **Pairing**: with the capability agreed, `workers.pairingCode` answers `routes`: `['lan', 'hub']` with the gateway's
  URL, or `['hub']` with `https://<16 hex of the fingerprint>.via-hub.invalid` (never dialled) when the gateway has no
  address, instead of `gateway-down`. Without it, exactly the 2.3 answer (the hub's parser is strict).
- **An ordinary worker**: once connected it is a `WorkerLink` like any other: the fleet board, leases on its own
  socket, trees and transfers over its HTTPS road (each request a `transfer` tunnel). `MachinesService.routeOf` /
  `lastRouteOf` keep the road (`direct` or `hub`), a connect on a new road is a `machine.connected` event, and
  `MachineEntry.connection` / `lastRoute` say how each machine is reached (`host`, `direct`, `hub`, `hub-relay` for an
  agent whose worker is not connected, `ssh`). The hub's `agentId` is advisory: a mismatch with the machine's agent is
  logged, the device key decides.
- **The limit, stated**: at pairing the hub carries the code and the pin (as with every hub pairing), so it is trusted
  at that moment; end-to-end authentication holds from the first successful pairing on. Pairing by hand avoids it.

Proof: `server/features/machines/verify-worker-tunnel.test.ts` (the real engine with no gateway address, the stand-in
hub at 2.4, the hub's end in `server/features/app-link/testing/worker-tunnel-hub.ts`, the real TS worker: a hub-only
code, pairing and a Direct lease through the tunnel, `connection.route: 'hub'` and the fleet board, a 3 MiB transfer,
control and a swarm peer refused, no plaintext at the hub, Accept workers off and on, a 2.3 hub unchanged), with
`hub-tunnel.test.ts` and `packages/sdk/src/hub/app-link/worker-tunnel.test.ts`; mutants:
`verify-worker-tunnel-mutants.sh` (door-ignores-accepting, door-serves-swarm-peer, credit-overrun-accepted,
tunnel-without-capability).

## MCP credentials and sign-in (D9, D10)

`src/api/contract/mcp-servers.ts` § credentials and sign-in: an entry's secrets (names only in every read), a stdio
entry's environment mappings, an HTTP entry's header templates (`{{secret:NAME}}`), a hand-registered OAuth client, and
the OAuth connection (`connected`, `expired`, `needs_sign_in`, `error`; per person for personal and hub entries, per
organisation for organisation entries). Storage: `server/features/mcp-servers/migrations/0002_mcp_credentials.sql`.

How it is built (`server/features/mcp-servers/`):

- **Sealed at rest** (`sealing.ts`): AES-256-GCM under an HKDF key of the app secret's `mcp-servers` purpose
  (`server/core/secrets/app-keys.ts`), each value's AAD naming its row (`mcp-secret/<entry>/<NAME>`,
  `mcp-token/<row>/<access|refresh|client>`, `mcp-flow/<sha256(state)>`), so a ciphertext moved to another row fails.
- **Credentials** (`credentials.ts`): reads answer names and timestamps; writes are for whoever may change the entry.
  `deliverCredentials` is the one place a value is opened: the session's exchange (`access.ts`) puts a stdio entry's
  environment and an HTTP entry's filled-in headers in the bridge's job on STDIN (never a command line), so the values
  reach only the server's process (inside the local sandbox) or its requests. Every value opened or written is added to
  the process's held secrets (every log line is scrubbed by them), and the tool's result and error are redacted with
  the delivered values (`[secret:NAME]`, `[secret:OAUTH_TOKEN]`; values under 8 characters are not matched, as for
  every held secret). A mapping or template naming a secret that is not stored refuses the call by the secret's NAME.
- **OAuth** (`oauth.ts`, `oauth-discovery.ts`, `oauth-http.ts`): Connect probes the server, reads the 401's
  `WWW-Authenticate` `resource_metadata` (RFC 9728, with the `.well-known` fallbacks, and the 2025-03-26 fallback), the authorization server's metadata (RFC 8414: `oauth-authorization-server`
  then `openid-configuration`, the issuer checked), registers a client per sign-in (RFC 7591; the redirect URI can change
  between launches) unless the entry names one, and sends PKCE S256, the `resource` (RFC 8707) and a 256-bit `state`
  whose SHA-256 names the stored flow (bound to the person, the owner and the entry; ten minutes; one use). The
  callback (`MCP_OAUTH_CALLBACK_PATH`, a plain page route; its query is never logged: `server/core/app.ts` ›
  `loggableUrl`) exchanges the code and seals the tokens. A token is sent only while the entry's address has the
  origin of the resource it was minted for (`boundToEntry`); moving an entry to another origin drops its sign-ins. Before a call a token ending within a minute is refreshed;
  a 401 refreshes once more and retries; `invalid_grant` leaves the connection `needs_sign_in`. Every OAuth request
  goes through `safeFetch` (no redirects, DNS pinned): the entry's own host may be http or private as the entry is;
  any other host must be https on a public address; the organisation's blocks apply; each request is on the data trail
  (surface `mcp-bridge`, destination `mcp-connector`, the host only). An entry with its own `Authorization` header
  template does not use OAuth.
- **Screens**: Settings › MCP servers (`src/features/code/views/mcp-servers/CredentialsDialog.tsx`: write-only
  values, "Set" / "Not set"; `ConnectionPanel.tsx`: state, whose sign-in, which projects use it, Connect / Reconnect /
  Disconnect) and the Code tab's MCP panel (the sign-in state beside each enabled remote server).
- **Proof**: `server/features/mcp-servers/verify-mcp-auth.test.ts` against fixture servers (`testing/oauth-fixture.ts`,
  `testing/env-probe-server.ts`), with its negative controls (a skipped state check accepts a forged callback; a read
  that echoes a secret is caught by the leak grep).
- **Not built**: revoking tokens at the authorization server on Disconnect (RFC 7009; the tokens are deleted here),
  OAuth for stdio entries, and a scope step-up on a 403 `insufficient_scope`. A stdio server runs in the project's
  sandbox, so its environment secrets are within reach of anything else running there (the project's agents
  included); keeping them from the agent needs the server run outside that sandbox.

## The Claude Code transfer (D11–D14)

`src/api/contract/claude-transfer.ts` and its schemas carry what the person left out (`excluded`, with each item's
`claudeTransferShortId`), notes that may belong to another project (`foreign`), a `parent` source (an ancestor folder's
Claude Code folder, its matched items tagged with it), inherited instruction files
(`instructions/inherited/<depth>/<file>`), and the repo's git state (`git`: history `kept` or `head_only` with its
reason and findings, the uncommitted work on `claude-transfer/uncommitted`, the outer repo it is nested in). The
fixture `tests/unit/claude-transfer/fixture.ts` › `buildFakeNestedBundle` is that shape: a repo with a space in its name,
nested in another checkout, with no Claude Code folder of its own.

## Oversized instruction files (D15)

`packages/agent-runtime/src/tools/instructions/sections.ts`: `instructionSections(text)` lists headings 1–3 with their
line, character range and the always flag (`<!-- always -->` on the heading line, or frontmatter `always:`). An
oversized file is given as its always sections, then its start, then the index, and one section loads through
`read_instructions` `{ path, section }`.

## Proofs

`server/features/machines/worktrees-schema.test.ts` (the tables' rules, each refused case), the working-tree surfaces
(`tests/unit/features/code/worktrees-view.test.tsx`, `tests/unit/features/fleet/device-trees.test.tsx`), tools
(`packages/agent-runtime/src/tools/worktrees/worktrees.test.ts`, `server/features/mcp/worktrees-tools.test.ts`) and
local inputs (`packages/cli/src/worker/tree-inputs.test.ts`), `server/features/mcp-servers/verify-mcp-auth.test.ts`
(credentials and OAuth against fixture servers), the whole chain on a Nested-game-shaped repo
(`server/features/machines/verify-nested-game-devices.test.ts`), the schema type-equality
tests (`tests/unit/features/{machines,mcp-servers}/schemas.test.ts`, `tests/unit/claude-transfer/schema.test.ts` with
the nested bundle and its negative controls) and `tests/node/agent-runtime/tools/instructions/sections.test.ts`.
