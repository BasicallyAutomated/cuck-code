# The LAN swarm: copies of the app working together

Copies of the app on one network find each other, pair once and work together (ledger L.23). One instance's
sessions lease another's machine: the other instance serves them as a worker, through its own worker gateway
([machines](machines.md) § The worker gateway), under ITS ceiling for that peer. Each instance keeps its own data:
what crosses is leases, tool calls and session events. Each copy keeps its own data ([local mode](local-mode.md)); a
desktop window can instead work ON another copy's data through the relay ([local mode](local-mode.md) § The window on
a server), and the swarm is the only road for copies to share work besides plain workers (`cuck worker`, [machines](machines.md)) and, with AutoHUB
plugged in, the fleet agents, which join as machines through the app link, not the swarm ([machines](machines.md) §
AutoHUB agents as machines, L.20). All three share one ceiling model: the machine's own ceiling (none, sandbox, direct,
full; sandbox by default) decides, read at every session.

| Piece                                          | What it does                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `server/features/swarm/interface.ts`           | the swarm's interface: the gateway's (the LAN page's pick, never a bridge), its broadcast address |
| `server/features/swarm/beacon.ts`              | discovery: one UDP beacon to that network only, every 5 s; only that network's beacons heard      |
| `server/features/swarm/code.ts`                | the pairing code `XXXX-XXXX-TTTT` and its certificate tag                                         |
| `server/features/swarm/peers.ts`               | instances allowed to use THIS machine: the `/v1/swarm/connect` socket and the ceiling per peer    |
| `server/features/swarm/links.ts`               | instances THIS app uses: the device key, the pinned dial, the machine row                         |
| `server/features/swarm/gate.ts`                | the one-frame prelude on each socket, before the worker wire                                      |
| `server/features/swarm/peer-worker.ts`         | what a peer's sessions get beyond tool calls (sync, lanes, terminals, ports, screens), by ceiling |
| `server/features/swarm/peer-control.ts`        | a box's answer to a linked instance's control read (its status and machines) or change            |
| `server/features/swarm/remote-changes.ts`      | this box's rule for changes asked over the swarm (off by default), and their record               |
| `server/features/swarm/tool-port.ts`           | a session's swarm tools: `list_swarm`, the work queues, `run_on_swarm_machine`                    |
| `server/features/swarm/service.ts`, `module`   | the status the settings section shows, and its routes (`src/api/contract/swarm.ts`)               |
| `server/features/swarm/coordination.ts`        | working together: the coordination channels, what each side may call, under the ceiling           |
| `server/features/swarm/coordination-wire.ts`   | the channel's calls and events over one paired socket                                             |
| `server/features/swarm/coordination-rooms.ts`  | the app room across the swarm: served, relayed, received (in memory)                              |
| `server/features/swarm/coordination-queue.ts`  | the work queue: this instance's items, taken in one compare-and-swap                              |
| `server/features/swarm/coordination-routes.ts` | the person's side: `/v1/swarm/room` and `/v1/swarm/work` (six routes)                             |
| `server/features/swarm/engines-host.ts`        | lending this machine's engines (Claude Code, OpenCode) to a peer, under its ceiling               |
| `server/features/swarm/engines-remote.ts`      | a peer's engine as this app's sessions use it (an `ExternalEnginePort`)                           |
| `server/features/swarm/engines-sandbox.ts`     | the sandbox a peer's engine runs in at this machine's Sandbox ceiling, or why there is none       |
| `server/features/engines/confined.ts`          | an engine started inside it: its install, its sign-in read-only, its bridge, its provider         |
| `server/features/sandboxes/local-stream.ts`    | the streaming exec into the local sandbox (bubblewrap): relays in, the provider proxy, out        |
| `server/features/coordination/room-swarm.ts`   | the seam a session's room and swarm tools reach the swarm through (`room: "swarm"`, boundaries)   |

## Finding each other

Every instance sends a beacon (`{ instanceId, name, url, fingerprint, accepting }`, at most 1 KiB) to the directed
broadcast address of its interface's network on `SWARM_PORT` (47803, the same everywhere), every 5 s. The interface
is the one the worker gateway serves on: the person's pick for the LAN page, or the machine's ONE physical private
card, never a Docker, WSL, Hyper-V or VM bridge (L.17); `WORKER_GATEWAY_BIND` / `LAN_BIND` name it instead.

- **Sent on it only.** The sending socket is bound to the interface's own address, and the beacon goes to that
  network's broadcast address, never another card's.
- **Heard from it only.** The listening socket takes the port on every address (on Linux a socket bound to one
  unicast address hears no broadcast; binding a broadcast address fails on Windows), so a datagram whose source is
  not on the chosen network is dropped unread, and so is anything that is not a well-formed beacon.
- **A beacon is an announcement, not a credential.** It says where an instance's gateway is and which certificate
  it presents. Nothing is trusted from it until pairing. An instance not heard from for three beacons is forgotten.

## Pairing once

1. On the computer to be used (B): Settings › Machines & workers › Instances on this network › Make a code. The code
   is the machines module's shape (8 characters, 40 bits, SHA-256 at rest, 10 minutes, one use, at most 5 waiting), plus a
   4-character **tag**: HMAC-SHA256 keyed by the code over B's gateway certificate fingerprint.
2. On the app that will use it (A): type the code next to B's name. A recomputes the tag for the certificate B's
   beacon advertises; another instance (another certificate) gets another tag, so the code never leaves A for the
   wrong machine. A then makes an Ed25519 device key and dials `wss://<B>/v1/swarm/connect`, pinning that
   certificate (`packages/cli/src/worker/pin.ts`: checked on the upgrade, before the challenge is answered), and
   answers B's challenge with `auth.pair` (the worker handshake, `server/features/realtime/worker.ts`).
3. B claims the code with one conditional UPDATE and records A's public key, at B's ceiling **sandbox**. A keeps
   the private half sealed under the app secret's `swarm` key (L.2), the instance id as the AAD.

Every later connection answers a fresh nonce with that key (`auth.connect`). Removing a peer on B deletes its key.

## Working together

After the handshake both ends exchange one pair of frames (`swarm.hello`: who A is; `swarm.welcome`: B's report,
its folders and its ceiling for A), held by `gate.ts` so nothing that arrives meanwhile is lost. Then:

- **On A** the socket is one of A's machines: `MachinesService.registerDialled` makes or refreshes its row (the
  report's columns, `is_hub_host` false, on at A's own ceiling, sandbox by default) and `attach` hands it the
  socket. Leases, the tool audit, the kill switch and revoke are the machines module's, unchanged. A sandbox lease
  needs B to run sandboxes (`SWARM_SANDBOX_CONFIG`, a runner configuration as `worker run --sandbox-config`).
- **On B** one `WorkerSide` per peer serves the sessions, each host made inside B's folders (`PROJECTS_ROOT`).
  **B's ceiling for A decides**, read at every session: none refuses all, sandbox only sandboxed sessions, direct
  and full let A's sessions run as B's user (sandbox optional, on by default; 2026-11-17). Lowering it ends
  at once every session A has open there. A direct command's environment is the basics a shell needs, nothing of
  B's own: not its launch token, not its database URL.
- **Beyond tool calls** (`peer-worker.ts`), B's ceiling for A is read again at every request:

  | B's ceiling | sessions                           | terminals | port forwards                         | screenshots |
  | ----------- | ---------------------------------- | --------- | ------------------------------------- | ----------- |
  | none        | none                               | no        | no                                    | no          |
  | sandbox     | sandboxed only                     | no        | no                                    | no          |
  | direct      | and direct ones (A's prompts kept) | yes       | its sandbox, or B's own loopback port | no          |
  | full        | and permission bypass              | yes       | the same                              | yes         |

  Sync, collect and lanes follow the session (the git runs where its commands run). Their bundles never cross the
  swarm socket: A's hello says where A's own worker gateway serves and which certificate it presents, and B fetches
  each transfer from there, pinned, with that transfer's own token (A's Accept workers must be on). A port forward
  reaches only 1024–65535 (the wire's own rule), and A refuses any other port before sending it
  (`WorkerLink.openPort`, `openLeasePort`): B fails the whole connection on a frame it cannot parse, so one bad request
  would otherwise drop every session on the link.

- **The fleet board.** While A's link to B is up, B is one of the machines on A's fleet board (the app's Machines page),
  marked as a LAN swarm peer with where it serves; offline when the link drops.
- **A CLI or app drives a `cuck serve` box.** `cuck serve status` lists the boxes this app is linked to (online or
  not, where each serves), how many may use this machine, and whether this box takes changes from paired boxes.
  `cuck serve status --peer <box>` and `cuck serve machines --peer <box>` ask this machine's engine, which reads B
  once over a socket of its own (`swarm.hello` with `control: 'status'`, the same device key and pinned certificate,
  no session): B answers with what `cuck serve status` reads there (its web page, its gateway, its machines) from
  its own routes, and closes. `GET /v1/swarm/links/:instanceId/remote` is the same read for the app. B refuses it
  while its ceiling for A is none.
- **Changing a box over the swarm.** `cuck serve ceiling --peer <box> <machine> <level>`, `cuck serve accept-workers
--peer <box> on|off` and the app's `POST /v1/swarm/links/:instanceId/remote/changes` ask B once (`control:
'change'`, the change in the hello) to change one of its machines' ceilings or its Accept workers. **B decides by
  its own rule**: "Allow changes from paired instances" (Settings › Working together, `cuck serve remote-changes
on|off`, the `swarm_settings` row) must be on THERE, and it is off by default. B applies the change through its
  own routes (`PATCH /v1/machines/:id`, `PATCH /v1/worker-gateway`, as this machine with its launch token, so their
  checks apply), and records every change asked, applied or refused with the reason (`swarm_remote_changes`), shown
  on B (`GET /v1/swarm` `remoteChanges`; the settings section lists the latest). B's ceiling for A itself is not
  among what may be changed: an instance never raises what it may do on another. Accept workers off closes every
  connection to B's gateway, the asking one too, so B answers first and turns it off as the answer leaves; from then
  on only B itself can turn it on again.
- **Accept workers off** on B (Settings › Workers) refuses peers at connect too and drops the live ones; A keeps
  redialing (`not-accepting`) and is back when it is on again.
- **Addresses move.** A dials where B's latest beacon says it serves, when that beacon names the pinned certificate.
- **Revoking B's machine on A** removes the link and its key; B removing A stops A's redials (`refused`).

A third instance that never paired sees the beacons and nothing else: it has no machine of the others to lease, a
code it did not get pairs nobody, a socket posing as a paired peer fails the challenge, and a gateway answers
nothing but the device sockets (every other path is `403 local-only`).

## Rooms, work and engines across the swarm

Beside the worker socket, A opens a second socket to each instance it uses, at the same `/v1/swarm/connect` with the
same device key: its `swarm.hello` names the `coordination` channel. B answers it only while its ceiling for A is
above None (lowered to None, the channel closes). Over it either end may call the other and send events, so B's
sessions reach A as well, though A dialled. Nothing is a shared database: every call is answered by the instance whose
data it is, by its own rules.

- **Rooms.** Each instance keeps its own app room (local mode's `org:` room). B reads A's (`room.read`) and posts in
  it (`room.post`, as `<agent> @ Bravo`, under A's chatter guard and `peers_inform_only`). Every post in A's room is
  relayed to the connected instances as a `room.posts` event, except back to the one it came from; B keeps what
  arrives in memory (the latest 200 per instance), never in its database, and hands each session what is new to it
  at its step boundary. The room tools' own description names `room: "swarm"` (packages/agent-runtime/src/tools/
  agents/room.ts). A session's `read_room` with `room: "swarm"` reads its own app room and every connected
  one's; `post_to_room` with `room: "swarm"` posts in its own, which reaches the others. Every post from another
  instance is `untrusted`.
- **Work.** Each instance has a work queue (`swarm_work_items`). Anyone in the swarm posts to their own, and any session
  takes an item from any connected instance's queue: the owning instance makes the claim in ONE conditional update
  (queued, or a holder whose lease ran out), so it is held once however many sessions ask at once. Renewing, finishing
  and giving it back are fenced on the holder and an unexpired lease (10 minutes). Taking work authorises nothing:
  the session still works under its own mode and machines. Settings › Workers › Working together shows the open work
  of every connected instance (Take it, Done, Give it back) and the latest posts of their rooms.
- **Engines.** A's session leases B's Claude Code or OpenCode (`enginePort(B, engine)`, an `ExternalEnginePort`): B
  runs its own binary in its own project folders, signed in with B's own account (the app default pool), and its
  events (text, tool calls, permission prompts answered by A's person, reported costs) come back to A. At B's Direct
  or Full ceiling for A the engine runs as B's user; at B's **Sandbox** ceiling (the default) it runs inside B's local
  sandbox (below, § A peer's engine in the sandbox). Lowering B's ceiling to Sandbox ends A's engines running directly
  there (a sandboxed one goes on); to None, removing A or Accept workers off ends every one, with B's reason.

## A session's swarm tools

A session reaches the swarm with its own tools (packages/agent-runtime/src/tools/agents/swarm.ts, attached by the
coordination wiring through the seam in ../coordination/room-swarm.ts when this app is in a LAN swarm;
`server/features/swarm/tool-port.ts` answers them):

- `list_swarm` (a read): the instances connected now, which ones this app uses (their machine here, online, how far
  each lets this app go, the folders their sessions may open, whether they lend engines), and the open work of every
  connected queue (`yours` when this session holds it).
- `post_swarm_work`, `take_swarm_work`, `finish_swarm_work`, `give_back_swarm_work`: the work queues, as the person's
  Settings view uses them. An item is held by ONE session (its queue's instance decides, in one compare-and-swap); a
  session's port answers only for that session.
- `run_on_swarm_machine` (`execute`, tier 3: the session's own gate asks first): one command on the machine of an
  instance this app uses, in a lease opened for it and ended with it (the machines module's lease, audit, kill switch
  and revoke). Sandbox by default; `direct: true` is refused unless that machine's ceiling for this app is Direct or
  Full. A refusal comes back to the model with the other machine's reason.

These count as talk for the room's chatter guard, except the command.

## A session on a peer's engine

A session can be started on, or moved to, a paired peer's engine (`server/features/sessions/runs-on.ts`, the peer
engine client `server/features/engines/peer-turn.ts`; the session header's **Runs on** control, or
`PATCH /v1/code/sessions/:sessionId/runs-on` with `{ peer: { instance, engine, folder } }`, `instance` an instance id,
its name or `auto`, the first that answers; `peer: null` brings it back here).

- **The peer is asked first.** Moving a session calls the peer's `engine.probe` for that engine in that folder: the peer
  refuses below Sandbox, at Sandbox when it cannot sandbox the engine (§ A peer's engine in the sandbox), outside its
  project folders, or without the engine, and the move is refused here with its reason. The peer checks again at every turn.
- **Its folders are picked, not typed.** The Runs on control lists the folders the peer would run it in
  (`GET /v1/code/sessions/:sessionId/runs-on/folders?instance=`, `auto` for every connected one), asked of the peer at
  once (`engine.folders` on the coordination channel): its project roots and the folders directly inside them (real
  paths; hidden ones and links out of the roots left out; at most 200). The peer answers only while its ceiling for this
  app lets an engine run there (Direct or Full, or Sandbox where it can sandbox one); otherwise at Sandbox it lists none
  and says why, at None its channel is closed so it is no choice at all,
  and an instance never paired is never connected. Its welcome no longer names its folders at None either.
- **The agent can move its own session** (`move_session_to_peer`: an instance by id, name or `auto`, an engine, a
  folder), given beside the swarm tools by the sessions module when this app is in a LAN swarm. It is an action that
  runs things (`execute`, tier 3), so the session's gate decides under its mode (Ask and Accept edits ask the person,
  Auto the reviewer, Plan refuses). The peer is asked again when it runs, on the same path as the person's move; the
  move applies from the session's next turn (a turn's placement is read when it starts), and the agent finishes this
  one here. A subagent does not move, nor a session whose tools run on the person's machine.
- **A turn is one message to the peer's engine.** Its words, tool calls and costs stream back into this instance's
  reply and are saved in this instance's transcript and ledger (reported, not billed here: the peer's account pays);
  the peer keeps no turn of it. The engine's result ends the turn; the engine is then stopped, so the lease goes back
  between turns, and the next turn resumes the engine's own session by its id. A session moved mid-way carries its
  last few turns' words to the peer's fresh engine, since the peer holds none of this instance's data.
- **Approvals are answered here**, on the card or in the approvals center (`server/features/sessions/person-answer.ts`),
  and the answer goes back to the peer's engine. **Stop** stops the engine on the peer (forced after 10 s).
- **The peer going away** mid-turn ends the turn `interrupted` (never done) and the session reads `unavailable` while
  this instance cannot reach the peer; the next turn is refused with the peer named, until it is back or the session is
  moved here.

## A peer's engine in the sandbox

Sandbox is the default ceiling, and sandboxed commands are optional but on by default (2026-11-17), so a box at
its default still lends its engine, confined. At B's Sandbox ceiling for A, B starts the engine in its **local sandbox**
(bubblewrap, the one the agent's own commands use in local mode: `server/features/sessions/local-sandbox.ts`), through a
STREAMING exec (`server/features/sandboxes/local-stream.ts`: the engine's stdin and stdout stay open as pipes, beside the
buffered commands; a small Node relay inside sets up the namespace's ends and then runs the engine). The adapters are
unchanged programs on unchanged streams; only how their child starts differs (`server/features/engines/confined.ts`).

- **Its binary is reachable inside.** The engine's install (its PATH entry's folder, or that folder's parent when it is
  a `bin`, and the folder its real file sits in) is bound back read-only, and so is this Node. The probe a session's
  move makes (`--version`) runs inside too.
- **Its sign-in is carried in read-only.** The account's credentials file is bound read-only into a config folder of
  the engine's own (`swarm-engine-state/<peer>/<engine>/<account>`, beside the sign-ins, kept between turns so the next
  turn resumes the engine's session there). The account's own folder is never written; the rest of the sign-ins root is
  not visible. A subscription's token refresh cannot be saved back from inside (the refreshed token lives for that run).
- **Its own network.** Nothing on B's loopback and nothing outside is reachable, except the permission bridge (the run's
  HTTP MCP server on B's 127.0.0.1, relayed at the same port number inside) and the engine's **provider** through a
  CONNECT proxy (`HTTPS_PROXY` inside): Claude Code reaches `api.anthropic.com`, `console.anthropic.com` and
  `platform.claude.com`; OpenCode its key's vendor (`api.anthropic.com`, `api.fireworks.ai`, `api.openai.com`), all on 443. Anything else is answered 403. Its own processes: B's processes and their environments are not visible.
- **Its own files.** Read-only everywhere but its project folder, its own state and a private /tmp; B's home, this app's
  database, vault and storage, every sign-in, the other peers' engine state and every other project are hidden (empty
  and read-only). OpenCode's local API, which listens inside, is reached from B through the relay the other way.
- **Where there is no sandbox** the lease at Sandbox is refused by name, with the reason: Windows and macOS have no local
  sandbox; a Linux machine where bubblewrap cannot make its namespace; `LOCAL_SANDBOX=off` on B. Direct and Full run as
  before.

## Not built yet

- A sandboxed OpenCode is built (its API reached through the relay) but proven only through the Claude Code stand-in's
  path; a real `opencode serve` in the sandbox (it fetches its model list from models.dev, which is not its provider) is
  untried.
- A rename of this instance from Settings › Machines & workers › Instances on this network (`SWARM_NAME` sets it).

## Proof

The swarm's proofs, each with its mutants: [the LAN swarm's proofs](lan-swarm-proof.md).
