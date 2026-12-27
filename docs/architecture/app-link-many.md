# Several AutoHUBs (accounts phase 4b)

Ask (2026-12-04). [The app
link](app-link.md) holds one row per paired hub, and everything a hub's stream or request touches here is that hub's
link's. The engine half is `server/features/app-link` (`repo.ts`, `per-link.ts`, `runner.ts`, `service.ts`) and
`server/features/machines/hub-agents.ts`; the Settings screen is below ([The screen](#the-screen)); grouping machines and
organisations by hub is Phase 5 (each hub's businesses as organisations: [The AutoHUB directory](hub-directory.md)).

## Links

- `app_links` has one row per hub (migration `0010_app_link_many.sql`): the first hub paired is `link` (the row made
  before 4b keeps that id and every value), every other gets a fresh id. One row per hub address and per install:
  pairing the same hub twice is refused (409). Pairing, unpairing and the switch stay this app's admins'.
- The PRIMARY link is `link` while it is paired, else the oldest. What "the link" meant before (the single-link
  routes, a call that names no hub) is the primary one.
- `app_link_settings` is per link (`link_id`; the one row of before is the first link's). Each link's "Open this app
  inside AutoHUB" decides its own offer of `hostedUi`/`hostedPreviews`; switching one reconnects that link only.
- Unlinking a link (`wipeLink(db, linkId)`) forgets its row and key, its outbox, its hub people, its settings (but the
  first link's, kept for the next first pairing), its agents, game servers and page tunnels; its publishes and hub
  imports stay as history, marked told (no later hub, even one given the id `link` again, hears them). Never another
  link's row, person or agent, and never an account. When the primary goes, unlinked here or by its own hub (the
  `unlinked` frame), the next link reconnects at once as the primary (`handOverPrimary`). Accounts phase 5c: the
  memberships its hub's directory gave end too; its businesses' organisations stay ([the directory](hub-directory.md)).

## One runner per link

`runnerFor(services, linkId)` (made on first use, `per-link.ts`) dials its own hub and owns what its stream feeds: its
event relay (`relayFor(services, linkId)`), its game servers, its page tunnels, its hub's agents. A request frame is
answered with its link's relay, and every op acts for `relay.linkId`:

| Kept per link                  | How the link reaches it                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Project jobs (`projects.*Job`) | `linkJob/linkedJobOf/unlinkJob(…, linkId)`; each hub sees and changes only its own job; the project set it is sent   |
| Hand-offs, turns, work         | per link and hub id (`app_link_handoffs`, `app_link_turns`, `app_link_work`); a work report goes to its link's hub   |
| Page tunnels                   | the link's own `HubTunnels` stamps `TunnelTag.linkId`; the page door asks who a viewer is among that hub's people    |
| `api.call`                     | `hubCallHeaders(linkId)`: its rate bucket (`hub-link`, `hub-link:<id>`), its log line; no `/v1/app-link(s)…` route   |
| Hub agents (L.20)              | `machine_hub_agents` keyed (link, agent); the first link's machine ids unchanged, another's hash its link in         |
| Publishes, hub imports         | rows by (link, id); a hub's move from the frame's link, the person's from the primary's; `hub` source names its link |
| Hub tools, staged publishes    | a session acts for its hub (`sessionLinkOf`: the hub of its last turn, else the primary); cards kept under that link |
| Hub cards                      | a press, read or refresh asks the card's own hub; a hub's decision moves only its own card (`heldCard`)              |
| The hub's credentials          | every hub's offers listed with their link; `credentials.hub_link_id`: a value is asked of that hub only              |
| Hub-linked workers, tunnels    | codes and machines keyed (link, agent) (`autohub_link_id`); level from that hub's offer; one HubTunnels per link     |

A hub's offer retires only its own agents, and a lease close from a hub ends only a lease asked through it. A hub's
`workers.stop` / `workers.resume` reach only its own workers, the primary's included (2026-12-05 and 2026-12-06;
`machine_hub_worker_stops`): no hub turns Accept workers, the person's own switch, on or off.

The same hub ADDRESS paired again (a new link id) gets its agents' machines back (accounts phase 5): the same ids,
un-revoked, with the people assigned to them, their ceilings and notes. `hub_agent_history (hub_url, agent_id) →
machine_id` (machines migration 0017) keeps which machine each agent of an address was; another address never
re-attaches, and the first link's id of another hub's agent gives way to one with the address hashed in
(`hub-agents.ts › #machineIdFor`; `server/features/machines/hub-agents-repair.test.ts`).

## Every hub gets every capability

Every capability is kept per link, so every paired hub is offered all of them (2026-12-05): nothing is the
primary link's only (`appLinkSeams.primaryOnly()` is empty; a proof may give one back to show what that refuses).

## The API

| Endpoint                                     | What                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /v1/app-links`                          | every link's `AppLinkStatus` (with its `linkId`), the primary first                   |
| `DELETE /v1/app-links/:linkId`               | unlinks that link only                                                                |
| `PUT /v1/app-links/:linkId/hosted-ui`        | that link's "Open this app inside AutoHUB"                                            |
| `GET/DELETE /v1/app-link`, `PUT …/hosted-ui` | the primary link, as before; with more than one link a change answers 409 naming each |

## The screen

Settings › Connections › Hub connection (`src/app/app-link/AppLinkSection.tsx`, admins only) reads `GET /v1/app-links`
(`useAppLinks`, polled while one is paired) and never the single-link routes. Each hub is its own outlined card, named
by its heading: its address, its state in words (Reconnecting… when it was heard from before; Applying… while its switch's
change is on its way and the link reconnects for it), its icon-led facts (the last contact as a time ago, its exact time
on hover; its version and who linked it), a quiet "Primary" on the first of several, its own "Open this app inside <hub>"
and Unlink, each by its id (`useHubLinkActions`). "Pair another AutoHUB" opens the pairing form in a dialog; a 409 for
the address of a listed hub (`alreadyPaired`, `src/lib/hub-url.ts`) is said once, beside the address (the error
summary points there). Its dialogs load when opened. What the hubs reach (hiding is the
app's) and the Launch Site jobs (the primary's: their routes name no link) are shown once, below the cards. The mock
keeps one list of links that every link route reads and changes (two hubs in its populated dataset). Proof:
`tests/unit/app-link/` (`app-link`, `app-links`, `pair-another`, `hub-card-polish`, `mock-app-links`) and
`tests/e2e/shell/app-link-hubs.spec.ts`.

## Proof

`many-links-migration.test.ts` (the data kept and per link), `per-link-runtime.test.ts`, `per-link-ops.test.ts`,
`link-admins-only-by-id.test.ts`, `verify-app-link-many.test.ts` (two stand-in hubs paired at once) and
`../machines/hub-agents-per-link.test.ts`, each with its mutants. On the shared two-hub fixture (`testing/two-hubs.ts`):
`hub-unlink-handover.test.ts`, `verify-app-link-many-transfers.test.ts`, `verify-app-link-many-hub-cards.test.ts`,
`verify-app-link-many-credentials.test.ts`, `verify-app-link-many-workers.test.ts`,
`verify-app-link-primary-stop.test.ts` and `verify-app-link-many-offers.test.ts`.
