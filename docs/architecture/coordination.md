# The coordination room

One W3 line (lane cc56, A2.41): a room per project that every agent session in it, and the person, reads and posts
to (the organisation room went with server mode, L.7). It sits beside A2.23's direct messages and coordination log
(`server/features/coordination/service.ts`, in memory per app), and unlike them it is stored, so every later session sees
the same room, and with the LAN swarm (L.23) the room spans the instances that work together. Design: DESIGN § Agents talking to each other and
§ Resource reservations (claims are social, reservations are enforced). The endpoints are
`src/api/contract/room.ts`. In `LOCAL_MODULES` since L.7.

## Files (`server/features/coordination/`)

| File                       | Holds                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `room-types.ts`            | A room (`org:<id>`, `project:<id>`), a post, an actor, the post kinds and the authority words that are refused |
| `room.ts`                  | `RoomService`: post, claim, allocate, release, read, deliver, the lead, `claimsFor`; `RoomState` (per app)     |
| `room-store.ts`            | The `RoomStore` the service writes through, and `MemoryRoomStore` (the lanes verify's)                         |
| `room-repo.ts`             | The store; a claim checks and inserts in one transaction (one writer on SQLite)                                |
| `room-render.ts`           | Posts as the model sees them: a `<room_post>` envelope it cannot close, with its author's trust                |
| `room-port.ts`             | The adapter to the runtime's `RoomToolPort` (`read_room`, `post_to_room`, `claim`, `release`)                  |
| `room-session.ts`          | A session's side, per reply: it joins its rooms, gets the tools, and is handed new posts at each step          |
| `room-app.ts`, `routes.ts` | The app's room state, a project's two rooms for a person, and the four endpoints                               |
| `session-inbox.ts`         | Messages kept for one of the person's sessions until its next step on this app (idle or stopped ones too)      |
| `migrations/`              | `coordination_room_posts`, `coordination_room_leads` and `coordination_session_messages`                       |

The tools are in the runtime's `agents` folder (`packages/agent-runtime/src/tools/agents/room.ts`), offered when the
host attaches `ROOM`. The lanes' session wiring (`server/features/lanes/session-tools.ts`) attaches it and appends the
room's text to what the session is handed at a step boundary, after A2.23's inbox.

## The rules

Each is a leg of `node scripts/verify/lanes.ts room`, run through the real tools over the real service, with a mutant
it must catch:

- **A claim says who is using what, until when** (`roomClaimWait`). A machine (`vega`) or a named resource is
  checked across every room of the organisation, a path within its project; a path holds everything under it. A
  second session that claims what another holds is answered `granted: false` with the holder and the end, and a hint:
  wait (claim again later) or use another. `read_room` lists what is held before anyone tries. Claiming again renews
  your own claim. Mutant: claims ignored.
- **A person's post reaches every agent in the room** (`roomPersonReach`): at each step boundary a session is handed
  what arrived in its project's room and its organisation's since the last one (the first time: the latest five posts
  and what is held), every author but itself, once. The person it works for is `trust="your-person"`; everyone else,
  agents and other people, `untrusted`. Mutant: own people only.
- **A release frees the claim, and so does its end** (`roomReleaseFrees`). The holder releases it; another agent
  cannot (it asks in the room). Its person, anyone who works on the project and the room's lead may. Mutant: release
  never frees.
- **Peers inform, they never authorise** (`roomPeerApprove`). A post of an authority kind (approve, deny, answer,
  raise a mode, grant, stop) is refused for everyone, `peers_inform_only`, and nothing is stored; the HTTP schema has
  no such kind at all. An allocation (a resource given to an agent) is the lead's or a person's who works on the
  project; a person names the lead. Mutant: the room takes any kind.
- **A2.23's chatter guard applies** (`roomChatter`): an agent posting more than eight times without progress (a round
  that ran a tool other than talking) is refused, the room gets one notice and the supervisor checks the session once.
  People are never limited. Mutant: no room chatter guard.

The store's own proof is `server/features/coordination/room-local.test.ts` on the engine (through HTTP and a real
session wiring: rows, the claim, the notice surviving its refusal).

## Messages to any of the person's sessions

2026-11-30: an agent may message ANY of the person's sessions in ANY of their projects, idle or stopped ones
too, and discovery finds them all. `send_message` and `list_agents` (the AGENTS port,
`server/features/sessions/session-messages.ts`) read the person's open top-level sessions in the projects the sending
session reaches (`server/features/sessions/reachable-sessions.ts`: the cross-project rule of
`code/cross-project/resolve.ts`; a project whose manager turned `allowCrossProjectReads` off keeps them out), each
with its project's name, title, state and what a message does (`next_step` or `next_turn`). The rules:

- **Same person only.** Another person's session is answered as none of theirs (never named). A session in a
  project the sender may not reach is **withheld**: `list_agents` counts it per project, `send_message` answers
  `withheld: …`. MCP's `list_sessions` and `read_session` use the same rule from a Claude Code run, and the
  connection's own reach (`mcp/tools/reach.ts` › `sessionReachOf`) on `/mcp`.
- **Queued; started only on a wake.** A message to the person's session is kept (`session-inbox.ts`, a table, so it
  survives a restart) and the sender is told `next_step` (a reply of it runs now) or `next_turn`: the receiver reads
  it at its next step boundary on this app's agent or Claude Code (the lanes' `boundary`, the run's hooks), which for
  an idle session is the opening of its next turn. With `wake: true` (2026-12-05) an idle one gets that turn
  queued now (`woken`, below). At most 20 wait per session.
- **Untrusted, and the person sees it.** The model gets it in A2.23's `<peer_message … trust="untrusted">` envelope,
  naming the sending chat and project; the receiving chat shows it as a `peer_message` part (`queued` or `live`),
  kept in the saved reply. The project's coordination log has the line.
- **No ping-pong.** A2.23's chatter guard counts each pair (`CoordinationService.noteMessage`): a ninth message with no
  work between is refused and the supervisor hears; and a wake is capped per pair (3 per 30 minutes), so two agents
  cannot keep each other running.

- **Projectless chats too** (2026-11-30). A chat with no project joins the directory and gets the same AGENTS port and hand-over
  (`lanes/session-tools.ts` with `projectless`: no lanes, no project room), on this app's agent and Claude Code, plus
  `get_session` to read a chat. Every session reaches the person's projectless chats, listed as "Chats (no project)".

Proof: `server/features/sessions/verify-message-any-session.test.ts` (M1 to M4) and, for chats with no project,
`verify-projectless-chat-talk.test.ts` (P1 to P3).

## Control of the person's other sessions

2026-12-05: a chat fully controls the person's other top-level sessions in the projects it reaches (start, stop,
read, send) and a parent its own subagents; an agent never reaches into ANOTHER agent's subagents. The same AGENTS
port (`session-messages.ts`), what each action does in `session-control.ts`:

- **Wake** (`send_message` with `wake: true`): the message is kept as above and a turn of the target is queued
  through the work queue as its person (the supervisor's and schedules' path, `work-queue/turns.ts`), its input
  naming the chat that woke it. A second wake while one waits joins it. Refused in Plan mode.
- **Read** (`read_session`): the last saved turns, in the view MCP's `read_session` shares (`session-read.ts`).
- **Start** (`start_session`): a new chat in a project the caller reaches and may work in, in the caller's mode, its
  first turn queued with the brief under a line naming the chat that started it.
- **Stop** (`stop_session`): the target's running reply is cancelled (nothing deleted); a note from the caller shows at
  once in the stopped reply and is read at its next turn. Start and stop go through the caller's gate (Plan refuses,
  Auto-edit asks the person).
- **Trees** (`session-tree.ts`): a subagent id resolves up its parents. The caller's own subagents (any depth) are
  read and stopped (the crew's stop); anyone else's is refused for every verb, and for MCP `read_session` from a
  session's run, with the parent (or the chat at the top of its tree) to ask instead.

Proof: `server/features/sessions/verify-session-control.test.ts` (C1 to C5).

## The scheduler's seam

`RoomService.claimsFor(machine, { orgId })` answers the claims and allocations active on a machine. Placement does not
read it yet: the fleet's scheduler (`server/features/fleet`, lane cc52) decides from the machine's reservation, which
is enforced; a claim only tells agents. The hook for the fleet is one read:
`roomServiceOver(services, db).claimsFor(machine.name, { orgId })` (from `room-app.ts`), weighed beside the
reservation. A claim must never let a job past a full reservation.

## Not built (Intake)

- Waking an idle agent when a person posts: the post waits for the agent's next reply.
- Presence and delivery cursors are per app: after a restart a session's first boundary is handed the latest posts
  again (harmless, but repeated).
- The project's Messages tab and the Drill Down mirror (A2.23's open items) could show the room too.
