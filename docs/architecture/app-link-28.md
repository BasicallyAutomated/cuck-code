# The app link 2.8 (this app's own UI inside AutoHUB)

Hub API 2.8 adds to [the app link](app-link.md) one capability, `hostedUi` (2026-11-24: AutoHUB's Cuck Code
plugin shows the REAL app UI, isolated with its own React). The hub serves the UI's files from its plugin package, in a
same-origin frame, and carries only the UI's data to this app: its `/v1` calls and its realtime socket. It never
relays HTML or script from the app, so a compromised engine cannot run code on the hub's origin. The wire is
`packages/sdk/src/hub/app-link/hosted-ui.ts` and `worker-tunnel.ts` (the plugin vendors both byte for byte); the app's
half is `server/features/app-link/hosted-ui.ts`, `page-door.ts` and `coalesce.ts`.

## Page tunnels

The 2.4 worker-tunnel frames (`workerTunnel.open/opened/data/credit/end/close`, [machines](machines.md)) with a new
kind, `page`:

- only the HUB opens one, and only when both sides agreed `hostedUi`. Without it the frame goes to the worker tunnels,
  which refuse a page kind `no-route` when they are agreed (and stay silent when they are not, the 2.3 rule);
- `agentId` names the hub person the page is for (advisory: limits, logs, the address the engine counts it as);
- they have their own pool, `APP_LINK_PAGE_TUNNEL_MAX_PER_LINK` (64), apart from the workers' per-agent and per-link
  counts. The app serves them with a second `HubTunnels` (`kinds: 'page'`): a page never reaches the tunnel door and a
  worker never the page door;
- inside is plain HTTP/1.1: the link is the authenticated transport, and the hub's plugin is the HTTP client end.
  Credit, `seq`, `end`, `close` and idle are the worker tunnel's.

## The page door

`createPageDoor` is a non-listening `http.Server`. Each page tunnel is handed to it as a connection.

- It serves `/v1/*` and the realtime upgrade (`/v1/realtime`) through the LAN page's forwarders
  (`server/core/lan/forward.ts`), with the launch token the gateway adds. JSON answers go back compressed when the hub
  asks; an event stream is written on as the engine writes it.
- It refuses, before a byte reaches the engine (`hostedUiRefusal`, the same rules the hub checks first):
  `/v1/lan…` and `/v1/app-link…` with 403 `local-only`; everything outside `/v1` (the page's files, previews `/p/…` and
  `/pv/…`) with 404 `not-found`; a path a proxy could read two ways (a `.`, `..` or empty segment, an encoded slash,
  backslash or dot, a NUL or control character, a fragment) with 400 `bad-path`. An upgrade to anything but the
  realtime socket is refused.
- It names who each request is and adds the PRESS key only for the link's owner (below). Before
  2.11 the hub admits a page tunnel only for the hub person who owns the link, never while impersonating, so Approve
  and Publish inside the hosted app are the owner's (decided 2026-11-24). The price, said beside the setting:
  anyone who holds that hub session can press here too.
- `cookie`, `authorization`, `origin`, `x-cuck-*` and `x-forwarded*` from inside the tunnel are dropped; the engine's
  `Set-Cookie` never goes back. Each hub person counts at the engine as an address of its own (`pageClientAddress`).
- A connection waiting for its next request ends after the tunnel's idle time; a request in flight is not timed here,
  and an upgraded socket keeps its own heartbeat.

## Who the page is (2.11, accounts phase 4a)

Decided 2026-12-04: the hub vouches for the person it signed in over the link that is already authenticated,
with no second sign-in (no OIDC redirect). A 2.11 hub's page `open` carries `viewer { subject, name, email }`
(`AppLinkPageViewer`, `checkPageViewer`: a malformed one, or one on a worker's tunnel, refuses the open). The tunnel
keeps it (`TunnelTag.viewer`), and `page-identity.ts` decides on EVERY request and realtime upgrade, from the
link's row and `hub_people` (`hub-people.ts`, migration `0009`: link id, the hub person's id, the app person,
`created` or `linked`; one hub person per app person on a link; unlinking the app forgets the rows):

| The link and the open                      | The engine hears                                        | Press                 |
| ------------------------------------------ | ------------------------------------------------------- | --------------------- |
| 2.11, a viewer mapped to an enabled person | that person (`forwardedPerson`, with the mark)          | only the link's owner |
| 2.11, a viewer mapped to a disabled person | nothing: the door answers 401 `password-required`       | -                     |
| 2.11, a viewer mapped to nobody            | a hub viewer (`forwardedHubViewer`), welcome paths only | none                  |
| older than 2.11, or no viewer              | the person who paired the link, else the first person   | yes                   |
| no link                                    | nothing: 401                                            | -                     |

The press is one key of the process, not a person's, and Approve or Publish with it act at the hub as the link's owner:
another hub person never inherits it. A hub viewer reaches only `HUB_VIEWER_PATHS` (the welcome, `/v1/status`); any
other path, and the realtime socket, is 401 `hub-welcome-required` at the door, and the engine refuses every signed-in
route to a marked hub viewer on its own (`requestPrincipal`: never the admin by default). The headers carry this
process's forwarder mark, and every `x-cuck-*` a tunnel or a browser sends is dropped first, so no door forwards a
forged person or viewer. Each hub person counts at the engine as the address of their `viewer.subject`.

### The welcome

A hub viewer's first visit (`hub-welcome.ts`; `GET`/`POST /v1/auth/hub-welcome`, anonymous in the contract because
they have no session, so the handlers check the launch token and believe a viewer only with the mark) offers a choice:

- **a new account**: a person made exactly as an admin's new person is (`directory/service.ts › insertPerson`: their
  row, a personal organisation they own; never an admin, whatever they are at the hub) with NO password, named from
  the hub. Refused (409) when the hub has no email for them, or the address already belongs to a person here: never an
  account merged by email, only linking works then (`addressTaken` says so first). Accounts phase 5: when that
  account has no password (another hub's directory or welcome made it), `takenFrom` names its hub(s), and the page
  says the path: open the app from there, set a password in Settings › Sign-in methods, come back and link it
  (`server/features/app-link/hub-welcome-taken-from.test.ts`);
- **link an existing account**: its email and password, checked as the LAN page's sign-in checks them
  (`core/auth/sign-in.ts`, shared: an enabled person with a password; a wrong email costs a wrong password's time;
  five wrong from one page address, then a minute: 429). Not an account already linked to another hub person on this
  link (409).

The row, the person and the audit entry (`account.hubCreated`, `account.hubLinked`: the hub and the hub id, no
secret) are one transaction; the answer is the new session, and the page's next request is that person. Anyone else
who asks is told `{ required: false }`.

On the page (`src/app/shell/onboarding/HubWelcomeGate.tsx`, `HubWelcomeScreen.tsx`; its copy `hubWelcome` loads with
it) the welcome stands instead of the app and of its sign-in state (`SignInGates.tsx`: it sits outside
`ServerAccessGate`), with the two choices as cards: a new account (the name and email it takes; unavailable, with the
reason, when `addressTaken` or no email) and "Link and continue" (403, 429 and 409 said plainly; a 409 asks the welcome
again). The hub build waits for the answer (its loading and its error with Retry); elsewhere the app shows at once. A
success fills the session, marks the welcome done and fetches again what was refused: no reload. The mock:
`?mock=getHubWelcome:empty` is a new person, `completeHubWelcome:errorOnce` refuses the new account as taken (the
welcome then offers only linking), and a link signs in the sample person's email only (five others lock it).

### Sign-in methods

A person reads their own ways in (`GET /v1/directory/me/sign-in-methods`: a password or not, each AutoHUB link with its
hub's name, when and how it was made) and removes a link (`DELETE /v1/directory/me/autohub-links/:linkId`, audited
`account.hubUnlinked`) only while another way in remains: an account made at the welcome must set a password first
(`changeOwnPassword` without `current`, accepted ONLY while they have none; then the LAN page signs them in by email
and `current` is required as for everyone). The page's next request after an unlink is a hub viewer again. The admins'
people list carries each person's `signIn` (a password or not, how many AutoHUB links); nobody else's list does.

In the app, Settings › Sign-in methods (`src/app/accounts/SignInSection.tsx`, the section that was "Your password")
shows both: the password set or not, with the form that changes it or, with none, sets the first one (no current
field, only `{ password }` sent); and each linked AutoHUB by name and date with Unlink, confirmed, disabled with the
reason when it is the last way in. An unlink asks the welcome again, so on the hub page it stands in at once. Settings
› People shows the admins each person's methods as quiet facts under their name (Password, AutoHUB).

## The switch

Settings › Hub connection › "Open this app inside AutoHUB" (`PUT /v1/app-link/hosted-ui`, `AppLinkStatus.hostedUi`; with
several hubs each card has its own, "Open this app inside <hub>", `PUT /v1/app-links/:linkId/hosted-ui`; on by default, `app_link_settings`, kept across unlinking). Off, this app does not offer `hostedUi` at pairing or at the
handshake, every page tunnel ends `not-accepting`, and the link reconnects at once so the hub hears it.

## Batches up, coalesced

Before 2.8 every post up was its own signed batch, one round trip each, in a line. Now (`coalesce.ts`) a post onto an
idle link goes at once; posts made while a batch is in flight go up together in the next one (at most 256 items and
3 MiB of JSON; a post is never split). Inside `HubTunnels`, a tunnel's writes made while its last data item waits in
the queue join that item (up to 64 KiB), and a batch is bounded by data bytes (2 MiB) rather than 32 items. The hub
handles a batch by kind, each kind in order, which is all any caller relies on.

Measured (`page-tunnel.bench.test.ts`: a link whose batches take 40 ms and whose frames down take 15 ms, a session's
events going up every 50 ms; median of 3):

| Shape                         | 100 small requests | batches | items | first event, idle | first event, during them |
| ----------------------------- | ------------------ | ------- | ----- | ----------------- | ------------------------ |
| 2.7 (per-write items, a line) | 6504 ms            | 162     | 645   | 136 ms            | 402 ms                   |
| 2.8, 6 connections            | 2053 ms            | 50      | 166   | 96 ms             | 121 ms                   |
| 2.8, 16 connections           | 823 ms             | 20      | 142   | 96 ms             | 121 ms                   |

With events every 10 ms (faster than a batch), the 2.7 line never drains: every round trip queues more than it sends.

## Proof

- `packages/sdk/src/hub/app-link/hosted-ui.test.ts`: the capability and version, the page kind, and every path rule.
- `server/features/app-link/page-door.test.ts` against a real engine stand-in on loopback: the token and the press key
  forwarded and the tunnel's own headers dropped; `/v1/lan` and `/v1/app-link` 403 with the engine never hearing them;
  outside `/v1` and two-way paths refused; an event stream's second event written only once the first arrived; the
  realtime upgrade forwarded and any other refused; a whole exchange, and a 900 KiB answer past the first window,
  through page tunnels; the negative control: a page tunnel without `hostedUi` reaches neither door nor engine.
  Mutants caught: control paths forwarded, no press key, cookie kept, any upgrade forwarded, a page open routed
  without the agreement, a worker kind into the page door, the switch ignored.
- `packages/sdk/src/hub/app-link/page-viewer.test.ts` (2.11): viewer shapes taken and refused, none on a worker's
  tunnel, a 2.10 open as before; fast-check properties of the checker.
- `server/features/app-link/page-identity.test.ts` (2.11): the real engine behind the real door and identity: a mapped
  viewer is that person on `/v1` and the socket; the press for the link's owner only; an unknown viewer reaches the
  welcome only, and the engine refuses every signed-in route to a marked viewer; a disabled person 401; a 2.10 link or
  no viewer the person who paired it, else the admin; another link's row never maps; forged headers through the page
  door, the LAN page and straight at the engine name nobody. Mutants caught: every viewer the admin (allowAll), a lookup
  that ignores the link.
- `server/features/app-link/hub-welcome.test.ts` (2.11): the welcome for a new viewer and nothing else; `{ required:
false }` for anyone else; 401 without the token, from a foreign host, or for another link's viewer; create makes a
  password-less person with a personal organisation, not an admin, mapped and audited; create refused on a taken
  address or with no email; link with the right password (the owner's admin account); five wrong passwords lock that
  page's address for a minute, not another's; a disabled account, one with no password and one linked already refused.
- `server/features/directory/sign-in-methods.test.ts` (4a): the welcome's person has no password and one link, which
  stays (409); a first password with no `current`, then the LAN page signs them in and `current` is required (403
  without it or wrong); with a password the link goes and the page is a hub viewer again; the admins' list says how
  each person signs in, a shared organisation's owner's does not; the owner's first password is still onboarding's.
- `server/features/app-link/coalesce.test.ts`: one in flight, the rest together and in order, bounds, a failed batch
  fails only its own posts; the 2.7 shape (`maxItems: 1`) as the control.
