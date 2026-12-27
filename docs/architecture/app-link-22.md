# The app link 2.2 (Code-tab parity)

Hub API 2.2 adds to [the app link](app-link.md) what the AutoHUB plugin needs to match this app's own Code tab: the
model picker (with Auto), the crew's live card and typing into a terminal. The wire is
`packages/sdk/src/hub/app-link/` (`remote.ts`, `wire.ts`, `events.ts`; the plugin vendors it byte for byte), the
app's half is `server/features/app-link/` (`ops/sessions.ts`, `ops/terminals.ts`, `events.ts`, `dispatch.ts`).

## The capabilities

The hub's module does what the app's own composer does (2026-11-22). Four capabilities, each used only when both sides offer it (a 2.1 hub gets none):

- `turnOptions`: `sessions.start` and `sessions.steer` (and the AutoHUB plugin's own `sessions.steerFiles`, which this
  app does not serve yet) carry `modelId` (a model id from `GET /v1/models`, or `auto`), `effort` and `context`
  (`AppLinkTurnOptions`), into the same `SendCodeMessageRequest` fields the composer fills
  (`server/features/app-link/ops/sessions.ts`). Without the capability they are dropped, so a turn runs as before.
- `crewEvents`: the crew's live card (`code.crew`) rides the session topic after the turn event it follows
  (`<turn>:<offset>+crew<n>`, not replayed: the next snapshot replaces it; a resubscribe after one continues at that
  turn event) and the project's realtime feed (`rt:<n>`), for sessions the hub may see.
- `terminalInput`: `terminals.input` / `terminals.resize` do what the realtime `code.terminal.input|resize` actions do,
  only for a terminal opened through the link (the relay's own rule for its output; anything else `not_found`), one
  terminal's ops kept in order by the dispatcher (`server/features/app-link/ops/terminals.ts`).
- `routing`: this app routes a session's main turn over its routing ladder ([Agent sessions › Main-turn
  Auto](agent-sessions.md#main-turn-auto-a239)). No new op: the hub reads and writes the ladder and the modes with
  `api.call` on `/v1/models/ladder`, `/v1/models/routing-mode` and `/v1/models`, and offers Auto only with it.

Card answers and review-hunk verdicts have no endpoint in the app either (`actOnCodePart` refuses them), and language
servers do not cross the link yet.

## Proof

`server/features/app-link/verify-app-link-22.test.ts` runs the same engine, its hosting routing main turns like
the app's own, against a 2.2 stand-in hub: the handshake agrees the four capabilities; a steer's model, effort and
context reach the model call, `auto` routes the turn (one router call, the entry's model) even with the session's
routing off (set by the hub through `api.call`), and `sessions.start` carries them to its first turn; the crew card
comes up on the session topic (`…+crew1`, no gap) and on the realtime feed; the hub types into a terminal it opened and
its output comes up, resizes it, and another terminal is `not_found`; the hub reads the ladder and a session's mode.
Negative control: the same app linked to a 2.1 hub — `terminals.input` `unsupported`, a steer's model and effort
dropped (the host's default, no router call), no crew card. The options check was also run against a mutant that
honours them without the capability (caught).
Main-turn Auto itself is proven by `server/features/sessions/verify-main-route.test.ts`
([Agent sessions › Main-turn Auto](agent-sessions.md#main-turn-auto-a239)).
