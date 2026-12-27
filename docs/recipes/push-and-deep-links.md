# Push and deep links

Getting people back into the app: links that open the right screen (on the web, in the desktop app, later on
phones) and the installed web app as a share target. Capability group `reach` in `config/capabilities.ts`. Web push
and the notification preferences matrix went with server mode (L.11, `archive/server-mode`): the app reaches its
person through desktop OS notifications, and, when it is linked to a hub, through the hub's own web push (L.21).
The title keeps "push" so links to this page stay valid.

| Piece                                     | Switch              | Default | Where                                               |
| ----------------------------------------- | ------------------- | ------- | --------------------------------------------------- |
| Deep links, Copy link, the desktop scheme | `reach.deepLinks`   | on      | `src/app/deep-links`, `src-tauri/src/deep_links.rs` |
| The share target ("Share to…")            | `reach.shareTarget` | off     | `src/app/share`, the worker's `shareTarget` part    |

The share target is off by default because it ships a service worker, which outlives the deploy that installed it
(the same reason as `offline.shellCache`). In dev and e2e builds `?shareTarget` turns it on for one page load.

## One service worker

`/sw.js` is composed of parts (`src/platform/service-worker/parts.ts`): the offline shell and the share target. The
build compiles in the parts whose switches are on (`tools/vite-plugin-service-worker`); the page asks for the ones it
wants in the worker's URL (`/sw.js?parts=shellCache`, `src/app/offline/parts.ts`). A part runs only when both say so;
no part, no worker (the page unregisters it). The worker is one classic script without `eval`, so the CSP's
`worker-src 'self'` covers it; it never touches API requests.

## Deep links

One router (`src/app/deep-links/router.ts`) turns a link into an in-app path from the link kinds the shipped
features declare in their manifest (`links`, `defineLink`): `conversation`, `message`, `document`, `app`, `file`,
`project`, `task`, `event`. Three forms are accepted, all the same link:

- `/l/<kind>/<id>…` in the app (a push notification's link, the `/l/` route);
- `https://<origin>/l/<kind>/<id>…` on the page's own origin or one of `DEEP_LINKS.webOrigins` (`config/app.config.ts`);
- `<brand-slug>://<kind>/<id>…` in the desktop app.

Anything else (another origin, an unknown kind, a value that is not a plain id) is the not-found page; nothing ever
redirects out of the app. "Copy link" on messages and documents copies the web form (the desktop app: the first
`DEEP_LINKS.webOrigins`, else the scheme). A feature adds a link by declaring it; a mail feature, for one, would
declare `defineLink({ kind: 'mail-thread', params: ['threadId'], to: (v) => … })`.

### The desktop app's scheme

`tauri-plugin-deep-link` registers `<brand-slug>://` (brand-sync writes `plugins.deep-link.desktop.schemes` in
`src-tauri/tauri.conf.json` from the brand's name), and `tauri-plugin-single-instance` hands a second launch's link to
the running app. Rust delivers each URL to the page (`src-tauri/src/deep_links.rs`, no IPC permission), where the
router decides. Per OS:

- **macOS**: the bundler adds the URL types (CFBundleURLTypes) to the app's Info.plist; the scheme works once the app is in
  /Applications (or opened once).
- **Windows**: the NSIS and MSI installers register the scheme in the registry (per user for the default
  `currentUser` install).
- **Linux**: the .deb, .rpm and AppImage add `x-scheme-handler/<scheme>` to the app's .desktop file; the AppImage
  needs an AppImage launcher (or `register_all`, which development builds call).

### Universal links and app links

Phones open `https://<origin>/l/…` in the installed app when the origin serves two files naming it. Fill
`DEEP_LINKS.appleTeamIds` and `DEEP_LINKS.androidCertFingerprints`; a web build with `reach.deepLinks` on then emits
`/.well-known/apple-app-site-association` (served as `application/json`, never redirected) and
`/.well-known/assetlinks.json` for the brand's `app.identifier` (`tools/vite-plugin-brand/app-links.ts`).
`pnpm app-links` prints both, with placeholders for what is missing. The mobile builds then need the associated
domains (iOS entitlement `applinks:<host>`) and an `autoVerify` intent filter for `/l/` (Android), set up with
`tauri android init` / `tauri ios init` (docs/native-builds.md).

## Share target

With `reach.shareTarget` on, the web manifest gets `share_target` (a multipart POST to `/share-target`), and an
installed web app appears in the OS share sheet. The worker's `shareTarget` part keeps what arrived (title, text,
link, up to 10 files and 50 MB; the rest is counted as left out) in a cache and redirects to `/share`, the "Share
to…" picker: a new chat or a recent conversation (the composer opens with the text, never sent), a new document,
or Files. Only the tabs that ship are offered. Shares are deleted once used, and after a day.

## Backend checklist

- [ ] Apply mutes and blocks before every in-app notification.
- [ ] Deep links: serve the web app on `DEEP_LINKS.webOrigins`; check that every link's id is one the user may open
      (a link is not a permission: the page's own request decides).
- [ ] Universal / app links: the team ids and certificate fingerprints filled in; the two files served without a
      redirect.

## Remove a piece

- **`deepLinks`**: delete `src/app/deep-links/`, the manifests' `links`, the `link` route segment and route, Copy link
  in chat and documents, then the Tauri plugins (`tauri-plugin-deep-link`, `tauri-plugin-single-instance`,
  `src-tauri/src/deep_links.rs`, its brand-sync key) and `DEEP_LINKS`.
- **`shareTarget`**: delete `src/app/share/`, the worker's `shareTarget` part, `src/platform/share-inbox.ts`, the
  `share` route segment and route, and the manifest's `share_target`.

Every switch has an off-state test (tests/unit/reach/reach-off.test.ts). The UI parts are the library's
(`packages/ui/src/Reach`; the gallery's Reach section).

## Tests to add

- A new link kind: its `defineLink` in the feature's manifest; tests/unit/reach/deep-links.test.ts covers every
  declared kind by itself.
- A new worker part: a `SwPart`, its module, its test next to tests/unit/reach/service-worker-parts.test.ts.

**Done when:** `pnpm verify` is green.
