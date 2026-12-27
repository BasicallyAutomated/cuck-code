# The LAN page: the desktop app on your own network

The desktop app can optionally serve its web page on the person's own network, so a phone on the same Wi-Fi opens
it (A1.20, finished by L.17). It is off by default; Settings › Open on my network turns it on. It belongs to local
mode ([local mode](local-mode.md)): one person, their own machine, the engine on loopback with its launch token.

## Two listeners in front of the engine

The engine keeps listening on loopback with its launch token. While the switch is on, two more listeners run in the
engine's process, both on ONE private IPv4 address of the interface the person chose (never `0.0.0.0`):

| Listener                                          | Port (`LAN_PORT`, `LAN_PREVIEW_PORT`) | Serves                                                                                         |
| ------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| The page (`server/core/lan/gateway.ts`)           | 47800                                 | the web build, `/v1/*`, the realtime socket, the sign-in (`/__lan/login`), the password change |
| Its preview origin (`server/core/lan/preview.ts`) | 47801                                 | `/p/…` and `/pv/…` only: previews and published builds (A2c.3)                                 |

Both are HTTPS, with the app's own certificate (§ TLS). Each port also answers plain HTTP, only with a redirect.

**The page.** It serves the web build (`LAN_WEB_ROOT`) and proxies `/v1/*` and the realtime socket to the engine. On
every forwarded request it strips the phone's own cookie, `Authorization` and any `x-cuck-*` or `x-forwarded-*`
header, then adds the launch token as `Authorization`. The phone never sees it. A page signed in with the password
also gets the person's press key (Approve / Publish on a hub card, [app-link-23.md › Who may press](app-link-23.md#who-may-press));
a loopback peer without a session and an open page never do.

- **The relative API base.** The page it serves carries `<meta name="cuck-served-by-engine" content="lan">`, added on
  the fly (the build is never changed). `src/app/local-engine.ts` reads it when the build has local mode but no
  `Platform.localEngine` (a browser, not the desktop app) and hands api.worker the RELATIVE base `/` with the
  placeholder `served-by-the-engine-gateway` (`src/api/worker/local-engine.ts`). The worker resolves `/` against its
  own origin, so the same build talks to whoever served it, with no URL baked in at build time. A relative
  `VITE_API_BASE_URL` is resolved the same way.
- **Realtime through the proxy.** The gateway forwards the upgrade with the launch token as `Authorization`. In
  local mode the hub accepts the token on the upgrade or in the `hello` (`server/features/realtime/hub.ts`, L.4).
  The phone's `hello` names only the placeholder (the web app's socket does not connect without some token). The
  same hello sent straight to the engine is closed 4401.
- **The page's own headers.** Its files get the web build's CSP and security headers (`config/csp.ts`
  `webSecurityHeaders`): `connect-src 'self'` covers `/v1` and the socket on the page's origin. The page's
  `frame-src` names the preview origin now in use and `'self'` (`previewFrameSrc`), because the editor's Preview tab
  frames `/pf/…` on the page's origin and a CSP checks the redirect hop too. Without them the tab showed Chrome's
  "This content is blocked" (2026-11-29). The policy is part of the page's ETag, so a cached page never keeps an old
  preview origin through a 304. Proof: `tests/node/lan/page-frame-src.test.ts`.

**The preview origin.** Previews run on the page's own second origin: the same address, another port. They never
run on the page's origin, even before their CSP `sandbox` makes them opaque (A0.6). It forwards only the preview
routes and adds no credential; the capability in the URL is the only key, as on a hub. A phone's page cookie reaches
it too (cookies ignore the port) and is dropped. The page answers `/p/…`, `/pv/…` and `/pf/…` with a 307 to the same
path there, after its own password check. It is HTTPS with the same certificate as the page.

## The interface, and moving networks

`server/core/lan/network.ts` lists every IPv4 interface with its address and network. It marks as virtual the
Docker, libvirt, LXC, Podman, Kubernetes, VMware, VirtualBox, Hyper-V and WSL (`vEthernet (…)`) adapters and the VPN
tunnels, by name and by MAC prefix. Only private addresses can serve the page.

- **The person picks** (a radio list in Settings, the virtual ones marked). With nothing picked, the controller takes
  the machine's ONE private physical interface. With none, or with several, it answers `choose-interface` and waits.
  A virtual bridge is never taken for the person, however the OS orders it. Measured on a Windows PC
  (2026-11-17): Windows lists `vEthernet (WSL (Hyper-V firewall))` 172.18.176.1 and `vEthernet (Default Switch)`
  before `Ethernet` 10.10.12.162. A1.20's "first private address" took the WSL switch.
- **Its fingerprint** is the interface's name plus its network (`Ethernet|10.10.12.0/24`), recorded the first time
  the page runs after being turned on. The controller re-reads the interfaces every 5 s:
  - **another network** (same card, another Wi-Fi): the page turns OFF, saved, with `network-changed`. It stays off,
    even back home, until the person turns it on again, and that network is then the one remembered;
  - **the card gone** (sleep, a reconnect): it stops serving (`no-network`) and resumes on the same network;
  - **a renewed address** on the same network: it rebinds.
    A café network with the same name and subnet as home looks the same; that is the fingerprint's known limit.
- **`LAN_BIND`** overrides the pick with one address and turns the watch off (tests, a headless box).

## The password, and no password

- **One generic password, no accounts.** It is stored only as a scrypt hash in `lan.json` beside the database, at
  owner-only permissions. A phone signs in at `/__lan/login` and gets an HttpOnly `SameSite=Strict` cookie that
  lasts 30 days from the sign-in (it does not slide). Over HTTPS the cookie is also `Secure`, so the browser never
  sends it over plain HTTP. Five wrong passwords lock that address out for a minute (the lockout is in memory).
  A loopback peer (the desktop app, localhost) is never asked.
- **The deploy runner's routes need no password** (D.7, `server/core/lan/health-routes.ts`): `GET /__lan/build` (this
  build's id), `GET /__lan/ready` (the engine's `/readyz` as a bit), `GET /__lan/login` (the form, 200 for anyone) and
  `POST /__lan/deploys/alerts` (passed to the incidents route with the caller's own bearer token, never the launch
  token). They hold no data; the runner pins the page's certificate. Everything else still asks.
- **Sign-ins outlive a restart** (2026-11-23). They are kept in the app's database (`lan_sessions`, the lan
  module's migration; rules in `server/core/lan/sessions.ts`) as the SHA-256 of the cookie's token, never the
  token, with when each was made, last used and ends. A restart of the app (a deploy, an update) keeps every
  browser, phone and linked desktop window signed in; before, they were in the engine's memory and every restart
  signed them all out. They end on sign-out, after 30 days (an expired one is refused and deleted when seen, and the
  rest at start and every hour), when the password is set, changed or removed in the app, when the page turns off
  (the person's switch, or another network), when plain HTTP is turned on or off (a token that crossed in clear never
  outlives the switch back to HTTPS) and when another interface is picked. A start-up reset to the password already
  stored (a container that keeps `SERVE_PASSWORD_RESET=1`) is no change and ends none. A change from the page itself
  keeps that browser and ends the others. At most 200 are kept. A sign-out that starts while a request is reading its
  row is never undone by that read: the store's cache of sign-ins seen valid re-reads the row once the sign-out
  finished (`generation` in `sessions.ts`), so a stolen cookie sent without pause does not outlive a password
  change.
- **A served instance's start-up password seeds; it never overwrites** (2026-11-19). `cuck serve --password-stdin`
  (a container's `SERVE_PASSWORD` / `SERVE_PASSWORD_FILE`, docker/serve/entrypoint.sh) is sent as the start-up
  settings (`startup` in the PUT, never sent by Settings). It is stored when no password is, and follows a changed
  start-up password while nobody set one in the app; a password set in the app (Settings › Network, `cuck serve
password`) wins at every later start. A `--no-password` start never clears a stored password. `--reset-password`
  (`SERVE_PASSWORD_RESET=1`) replaces the stored one with the start-up choice, logged without the password. The
  status carries `passwordSource` (`app` | `startup`) and `served`; Settings shows the source ("Set here" /) and, on a served instance, the one-line reset. A `lan.json` written before the source
  was kept reads as `app` until a start-up password matches it.
- **A terminal signs in the same way.** `cuck transfer --to https://<address>:47800` checks the certificate by its
  fingerprint first (asked once, then remembered), posts the password as JSON to `/__lan/login` and sends the cookie
  it gets on every request, then signs out at `/__lan/logout` (`packages/cli/src/transfer/served.ts`,
  [the transfer recipe](../recipes/transfer-from-claude-code.md)).
- **No password is allowed** (2026-11-17). It is a choice made explicitly (`skipPassword`), never a
  block. While it is on, the settings answer carries `warnings: ['no-password', …]` and Settings shows a danger
  callout that strongly recommends one. Nothing is capped without one: the gateway forwards every request
  unchanged, so a phone gets the desktop's own principal and permissions. Sandboxed commands stay the default, and a
  project or machine set to direct stays direct; both are decided by the engine, not by the page.
- **The control route is local.** `GET/PUT /v1/lan` answers only a loopback peer holding the launch token. The
  gateway never forwards it, however the path is spelled (`isControlPath`), signed in or not. The one exception is
  below.

## By account, once the admin exists (accounts plan, phase 1)

Everything above holds until first-run onboarding makes the app's admin (`server/features/auth/onboarding.ts`;
any door may onboard, the first to finish wins). From then on (`GatewayOptions.account`,
`server/core/auth/admin-account.ts`, read through a 2 s cache):

- **The page is never open**, and its form asks for an email and a password. The admin account's argon2id password
  signs in; the email may be left out while there is one account (the linked desktop window sends only a password).
- **A sign-in remembers whose it is** (`lan_sessions.user_id`), and only a sign-in by the account counts: one made
  with the old shared password, and that password, are refused.
- **The browser that onboarded stays in**: when the engine answers its `POST /v1/auth/onboarding` with 200, the
  gateway makes its sign-in the account's before the answer reaches it, and ends the other shared sign-ins.
- **Every way of setting the page's password sets the account's**: the page's own change, Settings (the admin's
  reset from the desktop; "no password" is refused) and the start-up reset (`cuck serve --reset-password
--password-stdin`, the headless way back). A start-up seed never touches the account. The status says
  `passwordSource: 'account'`. Proof: `tests/node/lan/account-sign-in.test.ts`, `account-passwords.test.ts`.
- **Every person signs in by their own account** (accounts phase 2c, `GatewayOptions.people`,
  `server/core/auth/person-accounts.ts`, the same 2 s cache): an email names an enabled person and their own password
  signs in; an email-less sign-in still means the admin. A sign-in counts while its person is enabled, and reaches the
  engine as that person with its key (`x-cuck-signed-in`, `x-cuck-sign-in`, the forwarder's mark). Disabling a person
  or resetting their password ends their sign-ins at once (`removeFor`, through the lan module's `endLanSignInsOf`); a
  person changing their own (`POST /v1/directory/me/password`) keeps the page they did it from. The page's own
  password change stays the admin's. Proof: `tests/node/lan/people-sign-in.test.ts`,
  `server/features/directory/directory.test.ts`.

## The page's own "Change password"

The rule above means a page signed in by password never controls its door. One narrow write is the exception
(2026-11-19): a person on the page can change its password. Without it, a password typed into a phone at a friend's
house, or seeded by a served instance's start-up settings, could only be changed back at the machine.

- **The route is the gateway's**, `POST /__lan/password` (`server/core/lan/page-password.ts`), never forwarded to the
  engine and never under `/v1/lan`, which stays refused.
- **It changes the password and nothing else.** It cannot turn the page off, remove the password (a page with none
  answers `no-password`), pick the interface or force plain HTTP.
- **It needs the session cookie AND the current password.** The controller checks the current one against the
  stored hash inside its serialised section (`changeFromPage`), so a change made at the desktop at the same moment
  cannot slip between the check and the write. A wrong current password is a 401 that counts toward the sign-in's
  lockout (five per address, then a minute, for both). It counts even when the new password breaks the rules.
- **Same origin.** The Origin must be this page: `null` and a missing Origin are refused, unlike the sign-in form.
  The body must be JSON, which a cross-site form cannot send, and the cookie is `SameSite=Strict` already. Over plain
  HTTP on a TLS port it is refused before it is read, like the sign-in.
- **The same rules as Settings**: 8 to 200 characters, typed twice. A new password that breaks them is never hashed.
- **Stored as set in the app** (`passwordSource: 'app'`), so a served instance's start-up password does not
  overwrite it at the next start. The page keeps running: the gateway reads the hash per request.
- **Every OTHER signed-in browser is signed out**; the one that changed it stays in. It answers `{ changed: true,
signedOut }`.
- **Logged and audited, never with the password.** One log line with the address, and one audit entry
  (`lanPage.passwordChanged`, target `lanPage`, labelled by the page's address).
- **The page's side.** The page has no `Platform.localEngine`, so Settings › Open on my network shows a small
  Password card instead of the desktop-only notice (`src/app/code/local/PagePassword.tsx`): current, new, confirm,
  then "Changed. Other signed-in browsers were signed out." `Platform.lanPage` (`src/platform/lan-page.ts`) exists
  only on a document carrying the gateway's marker.

## TLS: the app's own certificate, checked by its fingerprint

The page and its preview origin serve HTTPS (L.17). They use the certificate the worker gateway already presents
and every worker pins (L.18, [machines](machines.md) § The worker gateway). It is ONE self-signed ECDSA P-256
certificate per app folder, and its key is sealed under the app secret. The LAN feature does not import the machines
feature, which already reads the LAN page. Instead, machines hands its certificate over through a per-app hook,
`provideLanCertificate` (`server/core/lan/tls.ts`).

- **One port, both protocols.** Each listener reads a connection's first byte. A TLS handshake record (0x16) goes to
  the HTTPS server; anything else goes to a plain-HTTP answerer (`createTlsListener`). A phone typing
  `10.10.1.5:47800` sends plain HTTP first, as browsers do. It gets a 308 to `https://` on the same address and
  port. The target is the address the page is bound to, never the request's Host header, so the redirect cannot be
  pointed elsewhere.
- **Nothing else is answered over plain HTTP.** Only a GET or HEAD is redirected. Every other request gets 403
  `https-required`, a `ws://` upgrade gets 426, and the cookie is never read. A sign-in posted to `/__lan/login`
  over plain HTTP is refused BEFORE its body is read. The password is never parsed or checked, and is not counted
  as an attempt: six wrong ones in a row lock nothing out. It is not redirected either: a 307 or 308 would make the
  browser send the password again, and the first copy already crossed in clear. The page itself never offers a form
  over plain HTTP, so a person following the redirect only ever types the password on HTTPS.
- **Trusting it: the fingerprint.** No authority vouches for the certificate, so a phone warns once per origin.
  Settings › Open on my network shows a QR code of the page's address and the certificate's SHA-256 fingerprint
  (`fingerprint` in `GET /v1/lan`, the same as Settings › Workers). The person opens the certificate details on the
  phone and checks that the fingerprint matches before accepting. That check is what makes the warning safe to
  accept: an attacker in the middle would present another fingerprint. `cuck serve` prints the fingerprint too. The
  QR code carries the address only, because nothing a page shows can prove its own certificate.
- **A certificate of the person's own.** `LAN_TLS_CERT` + `LAN_TLS_KEY` (PEM, both or neither) replace the app's
  certificate on the page and its preview origin. The worker gateway keeps its own. This suits a certificate from
  the person's own authority, which phones that trust it open with no warning. The desktop app passes
  `<app data>/lan-tls/cert.pem` and `key.pem` when both are files (`src-tauri/src/engine.rs` `lan_tls_files`). The
  engine checks that the key belongs to the certificate. If the files cannot be read or do not match, the page
  waits with `no-certificate` and NEVER falls back to plain HTTP.
- **Plain HTTP only by the person's choice** (`PUT /v1/lan` `{ plainHttp: true }`, behind a confirm in Settings).
  It exists for a device that cannot open the HTTPS page. While it is on, the answer carries `warnings:
['plain-http']`, and Settings shows a danger callout saying that the password and everything sent cross the
  network in clear. `plainHttp: false` goes back. The choice is kept in `lan.json`; a missing or odd value is HTTPS.
- **Known limits.** Browsers apply no HSTS to an IP address, so a person who forces `http://` in the address bar
  still only gets the redirect. The certificate names no address (the address moves with the network), so a
  browser's warning also says the name does not match. The fingerprint is what is checked, not the name.

The decision recorded on 2026-11-17 (no TLS yet) was superseded when L.18's certificate existed: its reasons 3 and 4
(no way to make a certificate, and "the real fix comes with L.18") were the blockers, and the fingerprint flow
answers reason 1.

## Windows: the firewall prompt

The bundled runtime (`<binary>-node.exe`, A1.17) is a program the firewall has never seen. A Windows PC
(2026-11-17, through rq `--class windows`) has `NotifyOnListen` on for all three profiles and no inbound default
configured. Its wired LAN is categorised **Public**. So the first time the page listens, Windows asks whether to
allow the app. A Private-only allow would leave that LAN blocked, and a dismissed prompt blocks it silently.

The check:

- A listener on 10.10.12.162 under the system `node.exe`, which carries allow rules for Private and Public, was
  reached from the Linux build host.
- A never-seen program was NOT run, so that no prompt appeared on the owner's desktop.

Settings therefore tells a Windows user to allow the app, public networks included when Windows calls the home
network public. The prompt itself, seen on the owner's desktop, is part of the real-phone walk.

## Config and proof

Config: `LAN_PORT` (47800), `LAN_PREVIEW_PORT` (47801), `LAN_WEB_ROOT`, `LAN_STATE_FILE`, `LAN_BIND`,
`LAN_TLS_CERT` and `LAN_TLS_KEY` (`server/.env.example`). The desktop app passes `LAN_WEB_ROOT` = `<resources>/web/` when the bundle carries it
(`src-tauri/src/engine.rs` `web_root`; `scripts/native/engine-bundle.ts` bundles `dist/tauri` as `web/`, because a
Tauri build opened in a browser runs on the web adapter).

Proof: `server/features/lan/verify-lan-page.test.ts`. It runs a real local-mode server on SQLite with the page on,
behind a fake Docker bridge and WSL switch, and covers the relative base, realtime, the preview origin, no password
and a password, and a network change. It also covers TLS: the page and the preview origin present the certificate
the worker gateway pins, and every request goes through that pin. Plain HTTP only redirects, to the bound address. A
sign-in over plain HTTP is refused before it is read, and the cookie is `Secure`. Forcing plain HTTP carries its
warning.

Its mutants are in `verify-lan-page-mutants.sh`:

- a bridge auto-picked;
- a fingerprint blind to the network;
- the preview forwarding the cookie;
- the redirect following the Host header;
- a plain-HTTP sign-in redirected instead of refused;
- the page presenting a certificate other than the pinned one.

Its negative control is the pre-change page, which accepts a sign-in over HTTP.

Sign-ins across a restart: `server/features/lan/verify-lan-sessions.test.ts` boots a real engine, signs in on the
page, then boots the same data folder again: the sign-in still opens `/v1` and the realtime socket, only its hash is
stored, sign-out and both password changes end what they should (still ended after a restart), and an expired one
is refused and deleted, while running and at start. Its mutants (`verify-lan-sessions-mutants.sh`): the sign-ins
kept in memory, a password set in the app leaving them standing, an expired one accepted, the token stored as is,
the page turned off or another network leaving them, plain HTTP leaving them, a reset re-hashing the same password,
and a read overtaken by a sign-out caching the ended sign-in. The page's own password change is
in the proof too (over HTTPS, the other browser signed out, the audit entry without either password). Its refusals
are in `tests/node/lan/page-password.test.ts`: the cookie, the current password and the lockout, the origin, the
rules, the source after a restart, `/v1/lan` still refused, each paired with the request made right; all twelve fail
on the pre-change gateway. Also: `tests/node/lan/lan.test.ts` (the gateway on the real LAN address),
`server/features/lan/tls.test.ts` (the plain-HTTP answers, the person's own certificate, one port for both),
`tests/unit/code/local-network.test.tsx` (the settings view, QR code, fingerprint and the plain-HTTP confirm, and
the served page's Password card), `tests/unit/platform/lan-page.test.ts`, and
`engine_tests.rs` `the_lan_page_gets_the_bundled_web_build_when_there_is_one` and
`the_lan_page_gets_the_persons_own_certificate_only_when_both_files_are_there`.

**Still open.** The real-phone check (D10, final wave), with the Windows prompt seen on a desktop. That check covers
the phone's certificate warning and fingerprint view, and whether the bundled build loads over HTTPS.
