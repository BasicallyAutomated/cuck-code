# Startup and navigation performance

The cold load, prefetch, caching, real-user metrics, the lab budgets and the offline shell. Overview: [Architecture](README.md).

## Startup and navigation performance

What a cold load and a tab switch cost, and what keeps them cheap. The numbers are `pnpm check:vitals`
(tests/vitals): the production web build behind `vite preview` (HTTP/1.1, the real headers), Chromium, a cold cache
per run, 4× CPU throttling and a 40 ms / 20 Mbit/s link (`VITALS_LAB`), median of 5. "Before" is commit 2612629,
the last before the performance pass.

| Cold load                   | Requests (page's own) | Transfer     | LCP            | TBT     | CLS           |
| --------------------------- | --------------------- | ------------ | -------------- | ------- | ------------- |
| `/chat` before → after      | 50 → 53               | 631 → 641 kB | 1,028 → 888 ms | 0 → 0   | 0.241 → 0.015 |
| `/dashboard` before → after | 17 → 20               | 453 → 462 kB | 960 → 992 ms   | 0 → 0   | 0 → 0         |
| `/calendar` before → after  | 44 → 48               | 524 → 537 kB | 952 → 800 ms   | 56 → 58 | 0 → 0         |

The three extra requests are the route-preload script and two chunks loaded after the first paint (the Web Vitals
observers, the offline shell's registration module). After the page, the idle prefetch adds the code of three more
tabs (78 requests, 707 kB in all). A tab switch, `/chat` → Dashboard, from the click to its populated content: 243 ms
before (a loading state every time); 153 ms after a plain click (its chunk was idle-prefetched; its data still shows
the loading state); 113 ms after resting the pointer on the tab for 200 ms (chunk and data prefetched: no loading
state).

### The cold load

- **One entry chunk.** The `initial` code-splitting group (vite.config.ts) keeps everything the first paint needs in
  the entry, so it has no static imports and there is nothing to `modulepreload` from index.html. Vite still
  preloads a lazy chunk's imports when the chunk loads (its preload helper adds `<link rel="modulepreload">`); the
  modulepreload polyfill is off (`build.modulePreload.polyfill: false`: the engine floor supports it natively).
- **The route starts with the entry.** Without help, a tab's chunk and its ~35 imports were requested only after the
  entry had downloaded and run (~470 ms after the HTML at 4×). `tools/vite-plugin-route-preload` emits a tiny external
  script, first and `async` in the head (no inline script: the CSP), mapping each tab's URL segment to its chunk
  closure and stylesheets; it adds `modulepreload` / `preload as=style` links for the current path, with the href
  and CORS mode Vite's helper uses, so nothing is fetched twice.
- **Chunk merging was measured and not adopted.** Many route imports are under 2 kB (chat: 27 scripts, 20 of them
  small, and 11 stylesheets). An `entriesAware` group for lazy-shared modules (merge threshold 5 kB) cut `/chat` from
  51 to 44 requests and `/calendar` from 45 to 40, with no LCP change once they load in parallel (868 vs 872 ms),
  while Documents grew from 22 to 43 kB and Workspace from 5 to 11 kB. Over HTTP/2 (any real host) the request count
  matters even less.
- **Nothing moves after the first paint.** A route that brings a sidebar column declares `sidebarKey`; while its chunk
  loads, PageFallback registers an empty ShellSidebar under that label, so the column is there from the first paint
  and the page's own sidebar replaces it in the same commit (CLS of `/chat` 0.249 → 0.015).
- **The api worker starts with the entry.** Every page's data comes through api.worker, which the entry used to spawn
  only once it had downloaded and run (its file was requested ~1 s after the HTML at 4× on a busy machine; ~250 ms now),
  and Dashboard's LCP waited for it. A worker has no preload destination (and a `prefetch` started too late to
  help), so the route-preload script SPAWNS it (`earlyWorkers`, on every path) into `window.__earlyWorkers`, and the
  api client adopts it as its first worker (`src/api/early-worker.ts`); one whose script failed to load is
  replaced by a fresh spawn, and a respawn never reuses it. Its file now arrives while the entry is still
  downloading. Measured A/B (interleaved runs, dist/web): `/dashboard` LCP 1,020 → 962 ms (median), FCP 672 →
  684 ms (the worker's download shares the link with the entry), `/chat` unchanged (888 ms).
- **api.worker starts small.** It carries only the build's backend (`__API_MODE__`) and the boot path's fragments
  (the shell and the chat); every other feature's mock, data and schemas load on its first request
  ([api-contract › Composed API](../api-contract.md#composed-api-one-fragment-per-feature)): 278.5 → 80.2 kB gzip at
  start-up in round 3. Each tab's English catalog loads with the tab (`src/copy/en/core.ts` starts): entry 363.0 →
  344.3 kB.
- **A first visit's consent banner paints with the first paint.** The banner (capability `privacy.consentBanner`) is
  the largest paint of a first visit. Its lazy UI was requested after the entry ran, behind the route's files, and
  committed with the route (a Suspense retry): on a cold `/chat` it painted ~550 ms after the first paint, and LCP
  was 1,656 ms. The route-preload script now starts it with the entry while no consent is stored (`firstVisit`), and
  ConsentHost mounts it with a state update: `/chat` LCP 1,068 ms, `/dashboard` 996, `/calendar` 996 (round 3).
- **markdown.worker starts with the app, not before it** (measured and not adopted). Spawning it from the
  route-preload script on the routes that render markdown (chat, documents) put its 202 kB on the link beside the
  entry, and every one of those routes got slower, a markdown-heavy thread included: interleaved A/B, median of 7
  (`/chat` · `/chat/conv-welcome` · `/chat/conv-formatting` · `/documents/doc-weekly-sync`): FCP 768 → 854,
  752 → 840, 764 → 840, 712 → 788 ms; LCP 904 → 986, 1,516 → 1,612, 1,688 → 1,752, 1,020 → 1,092 ms. The first
  paint waits for the entry, and a thread's rows wait for their data as much as for the parser, so the worker is
  spawned by `createServices` once the entry runs, as before.

### Prefetch

`src/app/prefetch` (recipe: [make a tab load instantly](../recipes/make-a-tab-load-instantly.md); settings: `PREFETCH`
in `config/app.config.ts`):

- **Intent.** UiProvider takes a `linkIntent`; every in-app link (Link, NavItem in the rail, the bottom tabs and the
  More sheet, HoverCard) spreads its handlers on its `<a>`. The pointer resting 80 ms, keyboard focus, a touch or a
  press calls the prefetcher with the link's path, which starts the route's chunk and the feature's `prefetch`. A
  control that navigates without being a link uses `usePrefetchIntent(to)`. The ⌘K palette prefetches a "Go to"
  entry (or a search result) once the highlight rests on it for the same delay (`useHighlightIntent`). Rows that
  open a record of the page on screen warm that record (the route is already there, so a link's prefetch has
  nothing to do) through `useRowIntent(routeId, prefetch)`: the chat's conversation rows (its record and newest
  page of messages, VirtualList's `rowIntent`), People's names (the profile, Link's `openIntent`) and the Files
  items (a file's details, a folder's breadcrumbs and listing, FileTile's `openIntent`).
- **The manifest's `prefetch(context)`** warms the page's primary query with the options its hook uses (each
  feature's `queries.ts`); `tests/unit/shell/prefetch-pages.test.tsx` proves the page observes exactly those queries
  and does not fetch them again.
- **Rules** (`createPrefetcher`): only routed pages of enabled features (a disabled tab has no target), never the
  page on screen, nothing on `navigator.connection.saveData`, data at most once per `staleTime`, code once (again
  after a failure). A failure is logged and forgotten; the page shows its own states on arrival. A row's record
  (`record`) follows the last three: never on save-data, once per `staleTime` per record, again after a failure.
- **Idle.** After the first page has loaded and the main thread idles (`onIdle`), the code of the
  `PREFETCH.idleChunks` highest-`navPriority` other tabs; never on save-data or 2G.
- The same code runs in Tauri (no Network Information API there: nothing is skipped for the connection).

### Caching

`config/web-cache.ts`: hashed `/assets/*` are `public, max-age=31536000, immutable`; everything at a fixed name
(index.html for every app URL, the manifest, `sw.js`, `/brand/*`) is `no-cache`. `vite preview` applies it (a
middleware ahead of the static server), `pnpm build:web` writes it into `_headers`, and `web-headers.ts --nginx`
prints both nginx locations with it ([deploy-web](../deploy-web.md#3-caching)).

### Real-user metrics

Capability `metrics.webVitals` (on): after the first commit, production builds load `src/app/metrics/web-vitals.ts`
(1.1 kB) and report LCP, INP, CLS and TTFB of the real session once each is final, as one content-free log line
(`web-vital name=LCP value=1234 rating=good`) through `Platform.log`. No dependency and no beacon. Where they go:

- **Tauri:** plugin-log's stdout and log file, with every other structured line.
- **Web:** nowhere yet: the web adapter's log is silent in production.

**Forward them to a backend** by passing your own sink to `startWebVitals` in `src/app/startup.ts` instead of
`logWebVital(services.platform)`:

1. Add the endpoint to the contract like any other ([add an endpoint](../recipes/add-an-endpoint.md)), e.g. a POST of
   `{ name, value, rating }`, so the real backend's schema and the mock agree.
2. Send it through the API client (`services.api.<yourMethod>(vital)`): the request leaves from the api worker, the
   one place network calls may live, with the session's auth. On the web a metric reported when the page is hidden
   may not finish before it unloads; if that matters, add a `sendBeacon` method to the platform adapter
   (`src/platform`, the other place network APIs may be used) for those.
3. Add the backend's origin to `API_ORIGINS` (`config/app.config.ts`) if it is not there: the CSP `connect-src`
   follows.

Keep the payload content-free: a metric name, a number, a rating — no URLs with ids in them, no user data.

### Lab budgets

`pnpm check:vitals` (`playwright.vitals.config.ts`, `tests/vitals/`) builds dist/web, serves it with `vite preview
--mode web` and loads each route in `VITALS_BUDGETS` (`config/budgets.ts`) `VITALS_LAB.runs` times from a cold cache:
PerformanceObservers installed before the app's first script collect LCP, CLS (largest session window) and long
tasks (TBT: the part over 50 ms, from FCP until the network is idle). The median must stay within the route's
budget (the measured value + headroom). It takes ~50 s, so it is a `pnpm verify` step (after `check:bundles`, which
built dist/web) and a CI job. Results: `test-results/<lane>-vitals/vitals.json`.

**Under load** (other agents, other lanes) every run is slower, so the check calibrates: before and after each
route's runs it times a fixed probe of main-thread work in the same throttled Chromium, and multiplies the timing
budgets (LCP, TBT; never CLS) by the probe's slowdown against the quiet workstation's value
(`VITALS_LAB.calibration`), from 1 up to 2.5. Each result line prints the factor and the probe
(`timings × 1.8: CPU probe 190 ms vs 105 ms quiet`). `VITALS_BUDGET_SCALE=<n>` replaces the calibration with a fixed
factor, for emergencies only (CI calibrates like a workstation). `pnpm verify` likewise caps the Playwright and
vitest workers of its steps when the machine is busy, and `pnpm check:generators` the number of removal copies it
runs at a time and its vitest workers; each prints one line saying so (one rule: `scripts/lib/load.ts`).

### Offline shell

Capability `offline.shellCache` (off; recipe: [enable the offline shell](../recipes/enable-the-offline-shell.md)). The
web build emits `/sw.js` (`tools/vite-plugin-service-worker`: the worker of `src/platform/service-worker` as one classic
script behind this build's precache list); the app registers it after the first paint (`src/app/offline`), and
unregisters it, deleting its caches, when the switch is off. Navigations are network-first with the cached
index.html as the offline fallback; hashed assets cache-first; API calls are never touched. A new deploy waits for
the user: a toast "A new version is ready · Reload". Never in Tauri.
