# The hub build: this app inside AutoHUB

`pnpm build:hub` (`vite build --mode hub`) builds the web app for AutoHUB's cuck plugin, which shows it as a
same-origin frame of the hub's own page. The person gets this app's real UI, with its own React, router, theme and
portals. The hub serves only the files of the bundle it ships. Every API call is relayed to the person's own app
over the link (capability `hostedUi`, link 2.8). Every fixed name both sides agree on lives in `config/hub.ts`.

## What the build is

| What             | Value                                                                                  | Where                                              |
| ---------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Output           | `dist/hub` (maps and the Vite manifest in `dist/hub-meta`)                             | `HUB.outDir`, `productionOutput` in vite.config.ts |
| Base             | `/api/plugin-frames/cuck/app/` (the plugin's frame door)                               | `HUB.frameBase`, Vite's `base`                     |
| API base         | `/api/plugins/cuck/ui` (`/v1/…`, `/v1/realtime`)                                       | `HUB.apiBase`                                      |
| Marker           | `<meta name="cuck-hosted-by-hub" content="/api/plugins/cuck/ui">`                      | written into index.html by the build (`hubOutput`) |
| Backend          | always http (a `VITE_API_MODE=mock` hub build throws)                                  | `resolveApiMode({ hub: true })`                    |
| Storage keys     | `cuck.hub.v1.*` (theme-boot too)                                                       | `storageKeysFor(HUB.storagePrefix)`                |
| `csp.json`       | the web policy with `frame-ancestors 'self'`, `connect-src 'self'`, `frame-src 'self'` | `hubCspDirectives` in config/csp.ts                |
| `ui-compat.json` | `ui`, `build`, `minEngineVersion`, `minLinkVersion` (2.8), `capability`, both bases    | `hubUiCompat`                                      |
| Constant         | `__HUB_BUILD__` true (false in every other build and in Vitest)                        | `define` in vite.config.ts                         |

The base is absolute, so a deep-link reload (`…/app/chat/<id>`) still finds `assets/`. The build never writes a
root-absolute `/assets/` URL. The marker is static: no server edits the page, so the bytes the plugin ships are the
bytes the browser runs.

## How the page finds its backend

`src/app/local-engine.ts` decides it. In the hub build, the page is connected only when:

- the marker names exactly `HUB.apiBase`;
- the platform has `Platform.hub`, the bridge to the hub's page.

Any other base, or no marker, is `unavailable`. The LAN page's marker and `Platform.localEngine` do not count there.
In every other build the hub marker means nothing.

The worker is handed the base with the placeholder `served-by-the-hub` (`HUB_PAGE_TOKEN`). The worker
(`src/api/worker/local-engine.ts`) then:

- accepts that token with that base only, resolved against its own origin;
- sends no bearer, because the hub's `__Host-` session cookie rides the same-origin fetches;
- adds the hub's CSRF header, `x-csrf-token`, copied from the `csrf_token` cookie, which the main thread reads and
  hands over in the init (`extraHeaders`);
- adds the hub page's business view, `x-autohub-business` (AutoHUB's `REQUEST_BUSINESS_HEADER`), when the hub page is
  in one. The main thread waits up to a second at start for the parent's `cuck-hub:business` answer, and pushes a new
  endpoint to the worker (`retargetEngine`, which also reconnects realtime) whenever the parent says the view changed.

`localEngineHeaders` passes only those two headers, only on the hub page, the CSRF one only as 64 hex characters and
the business one only as an id or slug (`[A-Za-z0-9_-]`, ≤ 128). An engine on loopback and the LAN page never get
them. The realtime socket cannot carry a header: the hub answers it from the sign-in's business.

**Sign-in.** The hub's access cookie lives 15 minutes. A request answered 401 (or a realtime socket closed 4401) asks
the main thread again (`engine.lost`). There, `reaskLocalEngine` asks the hub's page to renew its sign-in through the
bridge. When the hub says it did, the worker gets the same relay marked `renewed`, with the CSRF token read again, and
sends the request once more. Not renewed: the 401 stands. The relay's `server-sign-in-needed` then reads as
`signed_out`, and `ServerAccessGate` shows "Your AutoHUB sign-in ended". Its Sign in again renews through the bridge
and fetches again in place; it never reloads, because a reload lands on the frame door, not on a sign-in form.

Only a 401 asks the hub (`engine.lost { reason }`): an engine that is restarting or unreachable (a network failure,
the relay's 503 `engine-unavailable`, a 502) never does, and a stale CSRF 403 only reads the cookie again (incident
2026-12-01: an engine restart, then one browser asked AutoHUB to refresh 66 times a minute and spent its limit).
`src/platform/hub-session-refresh.ts` holds the asks: one tab at a time (Web Locks), a renewal any tab got in the last
30 s answers yes, a refusal waits (exponential from 5 s to 5 min with jitter, at least the hub's `retryAfterMs`) for
every tab, and after 4 refusals in a row automatic asks stop for 30 min; Sign in again still asks, and a new hub
sign-in (another CSRF cookie) starts over.

## The bridge (`src/platform/hub.ts`)

The hub platform is the web platform. Some of its parts go through the hub's page by `postMessage`. Each message is
`{ type, ...payload }`, read only from `window.parent` on this origin and sent only to this origin.

| Message                      | Way       | Payload                                  | What it does                                                                    |
| ---------------------------- | --------- | ---------------------------------------- | ------------------------------------------------------------------------------- |
| `cuck-hub:title`             | app → hub | `title`                                  | the document's title (watched on `<head>`)                                      |
| `cuck-hub:path`              | app → hub | `path` (app path, no base)               | every navigation, so the hub's URL follows                                      |
| `cuck-hub:path`              | hub → app | `path`                                   | the hub's back/forward or deep link; navigates the router                       |
| `cuck-hub:theme`             | app → hub | none                                     | asks for the hub's theme once at start                                          |
| `cuck-hub:theme`             | hub → app | `theme: 'light' \| 'dark'`               | the hub's resolved theme is this app's "system" theme                           |
| `cuck-hub:open-external`     | app → hub | `url` (already allow-listed)             | opens a link outside the frame                                                  |
| `cuck-hub:toast`             | app → hub | `title`, `body?`, `tag?`                 | system notifications become hub toasts                                          |
| `cuck-hub:refresh-session`   | app → hub | `id`, `manual?: true`                    | renew the hub's sign-in (one tab at a time, backoff after a refusal)            |
| `cuck-hub:session-refreshed` | hub → app | `id`, `ok: boolean`, `retryAfterMs?`     | the answer; no answer in 10 s is a refusal                                      |
| `cuck-hub:business`          | app → hub | none                                     | asks for the hub page's business view once at start                             |
| `cuck-hub:business`          | hub → app | `slug: string \| null`                   | its `/b/<slug>/` view (null: none); sent again on change                        |
| `cuck-hub:preview-door`      | app → hub | `id`                                     | asks for a preview door (hub API 2.10)                                          |
| `cuck-hub:preview-door`      | hub → app | `id`, `base` + `expiresAt`, or `refusal` | the door, or `needs-update` / `not-permitted` / `unavailable`                   |
| `cuck-hub:fullscreen`        | app → hub | none                                     | asks for the hub's fullscreen once at start (answered as below)                 |
| `cuck-hub:fullscreen`        | hub → app | `on`, `available` (booleans)             | the hub's shell fullscreen, on load and on change                               |
| `cuck-hub:fullscreen`        | app → hub | `on: boolean`                            | the account menu's Full screen; an Esc nothing in the app took asks `on: false` |
| `cuck-hub:fullscreen-toggle` | app → hub | `offered: boolean`                       | the toggle is on screen (the hub draws no Exit control), or gone                |

"Copy link" copies the hub's page URL with the link's app path in `?at=` (`/plugins/cuck?at=%2Fl%2Fconversation%2Fc-1`,
`Platform.hub.pageLink`). The hub page's URL is read off `window.parent.location`, which is readable because both are
on the same origin.

## Full screen inside AutoHUB

The hub's shell fullscreen hides AutoHUB's header, sidebar and dock, so this app fills the window. Its one control is
**Full screen**, a setting in the account menu (`AccountControl`, through `src/app/shell/hub-fullscreen.ts`): ticked
while on, on every layout (the rail's picture on desktop, the header's on a phone). It shows only when the hub says
`available`. The hub refuses an enter outside the person's click; the menu item is that click.

- **No hub control over the app.** While the menu is mounted the app offers the toggle (`cuck-hub:fullscreen-toggle
{ offered: true }`), and the plugin's page then asks the hub to draw no Exit tab (the host option `ownExit`). When
  the menu is gone (a gate stands instead of the shell), the hub is told after `HUB_FULLSCREEN_TOGGLE_GRACE_MS`, and at
  once on `pagehide`, so its own Exit comes back and nobody is left without a way out.
- **Esc.** A key pressed in this frame never reaches the hub's page, so the platform forwards an Esc that nothing in
  the app took (`watchFreeEscape`: no modal or menu open when pressed, not composing, not `defaultPrevented` once its
  dispatch is over) as `{ on: false }`. It listens in the capture phase: some handlers stop the key's propagation.
- A page that says its state again hears the offer again, so a page that missed it still learns it.

## What the hub build leaves out

- **The service worker** (`offline.shellCache`, `reach.shareTarget` off, `hubCapabilities`): a worker at the frame's
  path would claim part of the hub's origin. `startShellCache` does nothing, because even the unregister step would
  take the hub's `/sw.js` and `app-shell-*` caches.
- **Self-update** (`lifecycle.autoUpdate` off): the bundle updates with the plugin.
- **The LAN page password**: that marker is never in this document.
- **Server switching**: there is no `Platform.localEngine`.

Previews are no longer left out (hub API 2.10, `hostedPreviews`); see below.

## Previews inside AutoHUB (hub API 2.10)

The Previews panel, the editor's Preview tab (with element picking) and Open work in the hub build too
(2026-11-29: the tab was hidden there, `__HUB_BUILD__` in the panel's `available`).

- **Where a preview opens from** (`src/features/code/views/preview/preview-url.ts`): the API answers a capability path
  (`/pf/<project>/c/<cap>/`, `/pv/…`, `/p/…`) as everywhere. In the hub build the platform asks the hub's page for a
  preview door (`Platform.hub.previewDoor`, the bridge message above): `HUB.previewBase` + a door the plugin MACs to
  the person's own install, an hour. The frame then opens `<door><capability path>` on the hub's origin. It is asked
  again before the earlier of the two ends. No door (a 2.9 app, an older plugin, the gate) is said as
  `code.livePreview.hubUnavailable`, never a frame of the app's own path.
- **The plugin's route** (`GET /api/plugins/cuck/ui/preview/<door>/*`) is a raw route under the HOST's framed sandbox
  policy (an opaque origin, `frame-ancestors 'self'`). It never uses the frame door. It checks the door and the
  install's owner now, then asks the app's page door for the capability path, GET only and with no credential
  (`hostedPreviewRefusal`, the SDK rule both sides apply).
- **The frame's policy** asks for `frame-src 'self'`; the host's frame door grants only the plugin's own routes
  (`<host>/api/plugins/cuck/`), and an older host nothing.
- **The page's scripts** (the live helper and the storage shim) find their capability path inside the page's URL, so
  they work under the door's prefix. The storage shim's save is a write, which the hub never relays: a page's local
  storage lives as long as the page there.

## Code that reads the URL

The router's basename is the base (`createAppRouter(appBasename())`), so `paths.*` stay root-relative. Code that reads
`window.location.pathname` reads it through `appPath()` (`src/app/route-paths.ts`): the prefetcher, the intro and the
new-chat draft key. `router.state.location` keeps the basename, so `followHub` (`src/app/hub-path.ts`) takes it off
before telling the hub.

## Tests

`tests/unit/hub/hub-build.test.ts`:

- `appPath` and the router's basename (negative control: the root basename does not match);
- the marker (negative controls: another base, no marker, any other build);
- the CSRF header (negative control: the LAN page);
- a renewed 401 sent once more (negative control: not renewed);
- `hub-refresh-storm.test.ts`: an engine restart asks the hub 0 times; an expiry in two tabs asks once; a refusal
  waits across tabs and goes quiet;
- the bridge's origin check (negative controls: another origin, another window);
- the prefixed storage keys and theme-boot, the switches, the policy and `ui-compat.json`.

`tests/unit/hub/hub-gate.test.tsx` covers the signed-out screen (negative control: a refused renewal). The build
itself is checked by grepping `dist/hub` for root-absolute `/assets/`, which must be zero; a `--mode web` build has
them, as the control.
