# The app link 2.3 (AutoHUB from a session, up to the person's press)

Hub API 2.3 adds to [the app link](app-link.md) what a session needs to work on AutoHUB itself (2026-11-23:
a session). The wire is `packages/sdk/src/hub/app-link/` (`hub-tools.ts`, `hub-tools-parse.ts`, `client.ts`,
`transfers.ts`; the plugin vendors it byte for byte); the app's half is `server/features/app-link/hub-tools/`; the
tools are `packages/agent-runtime/src/tools/autohub/`; the cards are `src/api/contract/hub-cards.ts`.

## The capabilities

Two, each used only when both sides offer it (a 2.2 hub gets neither, and no `autohub` tool is made):

- `hubTools`: the session reads AutoHUB through its AI tools and SQL views (`POST /app/hub-tools/list`, `call`),
  answered at the hub for the person who linked the app, with that person's AutoHUB permissions. A READ answers at
  once. A WRITE only PARKS a proposal at the hub and answers `pending`: nothing at the hub changes before the
  person's Approve. A decision made at a hub door (its inbox, its approve page, its Code tab) comes down as
  `hubTools.decided`.
- `stagedPublish`: `POST /app/builds { stage: true }` opens a STAGED request; the build travels as a publish does
  (one chunked transfer), and the hub keeps it staged (not served, not listed) until the person's Publish. A hub that
  answers without `stage: true` would publish live: the app closes that request as failed and sends nothing.

## The tools

`autohub_list_tools` and `autohub_call_tool` are reads (neither changes anything: the hub's approval card is the gate
for a write, and Plan refuses a write before it is sent). `autohub_stage_front_page` is a network action: the
session's gate asks per its mode. Claude Code runs are lent all three by
[engine-run-tools](agent-sessions.md) like every tool folder. Everything the hub answers carries
`{ source: 'autohub', untrusted: true }`.

## The cards

A parked proposal is a `hub_approval` part ("Change in AutoHUB: <title> — <org>", the hub's preview, Approve /
Reject, Open in AutoHUB); a staged build a `hub_publish` part (Publish / Discard). Both are kept in
`app_link_hub_cards` and drawn by `src/features/code/views/hub-cards/` in the Code tab and the phone's timeline; the
CLI shows them read only. A press goes to `POST /v1/app-link/hub-cards/{approvals,publishes}/:id/decide`: the
person's own only (below), for a card this app holds, with the hash the card showed, claimed once
(`waiting → deciding`) and relayed over the link. No mode, rule or reviewer presses a card: Bypass stages and parks,
and stops there. A card left claimed by a relay that died gets its buttons back at the next read (or its end, from
the hub).

## Who may press

The launch token proves nothing about a person: it is in the app folder's attach file, which a session's own process
can read (a Claude Code run's Bash; a native session running unsandboxed). So a press must also carry the person's
**press key** (`x-cuck-person-press`, `server/core/auth/person-press.ts`): 32 random bytes made per engine process,
kept in memory, never in a file, the environment, a log or a URL, and held by exactly two clients:

- the desktop app's window: the engine says it once on the app's own pipe (`engine-press key=<hex>`, before
  `engine-ready`; `src-tauri/src/engine.rs`), and the window sends it with every request;
- a page signed in with the LAN page's password (a served instance, a desktop app connected to a server): the gateway
  adds it to that page's requests, never to a loopback peer without a session or an open page.

A request without it (the CLI, an open LAN page, a window on an engine another launcher holds, a script holding the
token) reads a card and cannot press it; the card says to press in the app's window, on the signed-in page, or in
AutoHUB (whose doors need the person's AutoHUB session).

## The session's notes

How a card ended reaches its session as a note: one fixed line in the app's own words (`[AutoHUB] A proposed change
in this session was approved — it ran (ok).`), then the hub's words (title, result, address) fenced as data in
`<autohub-data untrusted="true">`, a closing tag inside them defused: the hub's result can hold text other people
wrote, and it never reads as the person's instruction. It is a continuation turn when the person pressed in that
session's own card while it was idle, otherwise the start of its next turn (`server/features/sessions/turn-notes.ts`),
marked delivered only once that turn started. The open cards are read again at every new stream, so a decision made
while the app was away still lands. A build staged after the tool stopped waiting (15 minutes) keeps its card and
leaves a note; calling the tool again with the same title shows that card, with no second build. A staged build is
the card's alone: it never appears in the project's publish status until the person's Publish makes it live.

**Not as the contract says** (§8.4): a note never steers a turn that is already running (this app has no way to add
words to a running turn); it waits for the next one.

## Proof

`server/features/app-link/verify-app-link-hub-tools.test.ts` (with `.support.ts` and the stand-in's
`testing/hub-tools-hub.ts`): a Claude Code run through the stand-in `claude`, linked to a 2.3 stand-in hub — the
tools lent, a read without a card, a write parked with its card and changing nothing until Approve, Reject, a stale
hash refused, Plan refusing a write before it is sent, the stage asked then Publish / Discard, Bypass never
publishing, only the person pressing, a hub door's decision reaching the card and the next turn, and a 2.2 hub
offering nothing. Mutants caught: Plan's refusal off, the stage as a read, the hash not bound, hub calls, other
principals and the token alone let through. `verify-app-link-hub-tools-press.test.ts`: a press with the launch token
alone refused 403 through the real route with nothing reaching the hub (the window's press passes), a stage the hub
opened live never built or sent, a stale zip hash going nowhere, the notes' fence, notes kept until their turn
started, a late staged build, a claimed card given back; mutants caught: the press key not required, the live
request sent, the zip hash not bound. `tests/node/lan/lan-person-press.test.ts`: the gateway adds the key for a
signed-in page only. `packages/sdk/src/hub/app-link/hub-tools.test.ts` holds the wire's parsers.
