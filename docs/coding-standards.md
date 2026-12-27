# Coding standards

How code in this repo must behave: fast, stable, safe and accessible. Each rule says why, and how it is enforced,
with the same tags as the [design bible](design-bible/00-README.md#how-to-use-it): `[lint: rule]`,
`[stylelint: rule]`, `[typecheck]`, `[test: path]`, `[review]` (you are the check). MUST is a hard rule; SHOULD
means "unless you can say why not, in the commit message". The how-to for each kind of change is in the
[recipes](recipes/README.md).

## Performance

- **Virtualize long lists.** A list that can grow past a screenful of rows (messages, items, logs) MUST render
  through `VirtualList`, never a mapped array of rows. Why: a list of 10,000 rows renders as fast as one of 50.
  [lint: restrict/virtuoso-imports] [test: tests/e2e/chat/perf.spec.ts]
- **Collections load in pages.** Server collections load in pages (`CursorPage`) behind `CollectionPage` or an
  infinite query, never all at once. Why: the first paint never waits on the whole collection. [review]
- **Parse in workers.** Markdown, syntax highlighting and schema validation run in a worker (`src/workers`,
  `src/api/worker`), never on the main thread. Why: the UI thread keeps every frame for input and paint.
  [lint: restrict/main-thread-parser-imports] (`pnpm check:threads` checks the built bundles too.)
- **No derived state in effects.** Compute what you can from props, state and query data during render (or in a
  `select`). MUST NOT copy one state into another with an effect. Why: each such effect is an extra render, and a
  window where the two disagree. [lint: react/hooks] [review]
- **Query keys are owned and stable.** Each feature defines its keys once (its `queries.ts` next to its hooks, or a
  constant like `SETTINGS_QUERY_KEY` in `src/app/server-settings.ts`) as `as const` arrays, starting with the
  feature id. Never build a key inline in a component. Why: cache writes, invalidation, pending-state lookups and
  the prefetch must hit the same key. [review]
- **A tab warms its first screen.** A feature with server state declares a manifest `prefetch` that runs the page's
  PRIMARY query with the very options its hook uses (one function in `queries.ts` for both), so a link that is
  hovered, focused or touched opens the page populated ([make-a-tab-load-instantly](recipes/make-a-tab-load-instantly.md)).
  Only the primary query, never a switched-off capability's, and nothing heavy in the manifest's imports: it is in
  the entry chunk. Why: a click should show content, not a spinner, without a request per hover.
  [test: tests/unit/shell/prefetch-pages.test.tsx] [test: tests/e2e/shell/prefetch.spec.ts]
- **Streaming rows stay cheap.** A row that may stream (or sit next to one that does) is memoized with primitive
  props, subscribes to its own data only, and holds no context of its own. A token MUST re-render the streaming
  row and nothing else. Why: a reply at 60 tokens/s must not repaint the list.
  [test: tests/unit/features/chat/render-gate.test.ts] [test: tests/unit/features/code/big-session.test.tsx]
- **Memoize on evidence.** Use `memo`, `useMemo` and `useCallback` where a render-count test or a profile shows the
  cost, and on streaming rows. Elsewhere they add noise. [review]
- **Stay inside the bundle budgets.** A new route is a lazy chunk and gets the default budget; a heavy import is
  lazy-loaded or moved to a worker. Raising a budget in `config/budgets.ts` is a reviewed decision, in the commit
  that grows it, with the reason. `pnpm check:size` (part of `pnpm check:bundles`) fails over budget. [review]
- **The entry and the workers grow on purpose only.** Besides its budget, the entry and every worker row may grow at
  most 2 kB (gzip) over the recorded build (`config/size-baseline.json`). Over that, `pnpm check:size` fails and
  names the row, its files and the modules that grew; `pnpm check:size --modules <row>` lists a row's biggest
  modules. Intended growth: `pnpm check:size --record` after the build, and the reason in the commit. Why: the
  budgets keep headroom, so the start path used to grow a few kB per wave unseen. [test: scripts/check-size.test.ts]
- **A tab's copy loads with the tab.** A tab's catalog (`src/copy/en/<id>.ts`) is its manifest's `copy`, loaded with
  its routes, settings sections and overlays; only what the shell shows before the tab loads (palette commands,
  settings section titles, notification kinds) goes in `src/copy/en/<id>.manifest.ts`, part of the start-up
  catalog (`src/copy/en/core.ts`). MUST NOT read a tab's key outside that tab's code before its catalog loaded: dev
  and e2e builds log it as an error. Why: every tab's English used to ride in the entry (about 75 kB raw).
  [test: tests/unit/i18n/lazy-copy.test.ts] [review]
- **A feature's mock and schemas load on its first request.** api.worker starts with the boot path only (the shell's
  and the chat's fragments: the core entries of `src/api/worker/mock/fragments.ts` and `src/api/worker/http/routes.ts`);
  every other feature's fragment is a lazy entry, loaded the first time one of its endpoints is called (a chunk of
  its own on the web, inlined and evaluated then in the desktop app). A feature joins the boot path only when the
  first screen of the default tab calls it, in both tables. A production build carries only the backend its
  `__API_MODE__` names. Why: the chat's first messages wait for api.worker; it once loaded every feature's mock data
  and zod schemas (278 kB gzip) first. [test: tests/unit/api/fragments.test.ts] [lint: restrict/worker-lazy-modules]
- **Load a rarely used library part on demand.** A part only some instances need (ActionBar's More menu: Base UI's
  menu, ~13.5 kB) is a lazy chunk with a same-looking stand-in that keeps focus and a press
  (`packages/ui/src/ActionBar/MoreMenu.tsx`), so pages that never show it never download it. [review]
- **Stay inside the lab vitals.** A cold load of each budgeted tab (production build, 4× CPU, a shaped network) keeps
  its LCP, TBT and CLS within `VITALS_BUDGETS` (`config/budgets.ts`), raised only with a reason like a size budget.
  Nothing may shift the page after its first paint: reserve the room for what arrives later (a sidebar route
  declares `sidebarKey`). `pnpm check:vitals`, a `pnpm verify` step. [test: tests/vitals/vitals.spec.ts]
- **Hashed files are forever, fixed names revalidate.** Everything under `/assets/` carries a content hash and is
  served `immutable`; anything at a fixed URL (index.html, the manifest, `sw.js`) is `no-cache`. Never give a
  changing file a fixed name under `/assets/`, or a hashed name outside it. One source: `config/web-cache.ts`.
  [test: tests/e2e/boot.spec.ts]
- **Imports have no effects.** A module runs nothing on import but declarations: package.json `sideEffects` tells
  the bundler so, which is what lets a route ship only the library components it renders. A module that must
  act on import (a stylesheet, the dev probes, a worker entry) is listed there. Why: an unlisted effect is
  silently dropped from production when nobody uses the module's exports. [test: tests/node/side-effects.test.ts]

## Stability

- **Error boundaries exist; do not add your own.** The router wraps every page in `PageErrorBoundary` and the shell
  in `AppErrorBoundary`; a crashed or failed lazy page shows the page fallback, not a blank screen. A feature
  MUST NOT catch render errors to hide them. [test: tests/unit/shell/errors.test.tsx]
- **Four states, always.** Every fetched section renders through `StateView` (via `toAsyncState()`) with loading,
  error (with retry), empty and populated. The page heading stays outside it. Why: no fetched view is ever blank
  or stuck. [test: tests/unit/pages/page-states.tsx] [test: tests/e2e/shell/route-states.ts]
- **Retries come from the contract.** The query client retries once, and only when the error is `retryable`
  (`createQueryClient` in `src/app/services.ts`); a feature MUST NOT add blanket retries. Errors show the catalog
  text for their `code` (`ErrorState`), never the server's `message`. [review]
- **Mutations write the answer, not a guess.** A mutation's `onSuccess` writes the server's answer into the cache
  with `setQueryData`; the UI shows the pending value from `useMutationState` until it lands. The cache only ever
  holds what the server said, so a failed mutation needs no rollback; it shows a toast with the error's copy.
  Model: `src/features/settings/use-settings.ts` (`useUpdateSettings()` writes the answer,
  `useOptimisticSettings()` overlays the pending values). The Lab's use-lab.ts, when the Lab ships, does the same
  per item (an experiment toggle, a suite run). [review]
- **Mutation keys are constants** next to the query key, so pending state can be found from anywhere
  (`useMutationState` filters by `mutationKey`). [review]
- **Mock data covers every state** (`populated`, `empty`, `error`, `loading`) for every endpoint, so `?mock=` can
  reach each one. [test: tests/unit/api/schemas.test.ts]
- **No timing guesses.** Never wait with a fixed timeout in code or tests; wait for the condition (an event, a
  query state, a locator). Use `src/lib/schedule.ts` instead of `requestIdleCallback` or `scheduler.*`.
  [lint: restrict/scheduling-apis] [review]

## Security

- **No HTML-string sinks.** `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `srcdoc`, `insertAdjacentHTML`
  and `document.write` are banned however spelled. Markdown is rendered from a sanitized tree, not HTML.
  [lint: restrict/xss-sinks]
- **Links go through the allowlist.** External URLs open only through the platform's `openExternal`, which accepts
  the schemes in `EXTERNAL_URL_SCHEMES` (`config/app.config.ts`); markdown links are reduced to absolute http(s)
  and mailto by the worker pipeline. Never open a URL by hand. [test: tests/unit/platform/web.test.ts]
- **Tokens never reach the main thread.** The engine's launch token lives in api.worker (`HttpBackend`); the UI sees only a
  `Session`. MUST NOT add a token, key or secret to the contract, a store, storage or the bundle.
  [test: tests/unit/api/http-auth-uploads.test.ts]
- **Network and storage only in their owners.** `fetch` and WebSocket only in `src/api/worker` and
  `src/platform`; `localStorage` only behind `src/lib/storage.ts` and the platform adapter.
  [lint: restrict/network-globals, restrict/storage-globals]
- **The CSP stays strict.** No inline script or style, no remote origins except API origins in `API_ORIGINS`
  (`config/app.config.ts`); remote images load only through the media proxy. One source: `config/csp.ts`. A CSP
  violation fails the e2e run. [test: tests/e2e/boot.spec.ts]
- **Log content-free.** Logs carry ids, codes and counts, never message text, request bodies or personal data.
  [review]

## Accessibility

The rules are [09 Accessibility](design-bible/09-accessibility.md). The basics every change keeps:

- Stay inside the library: it owns roles, focus rings, keyboard behaviour and names.
  [lint: local/restricted-elements]
- Every control has a visible label or, icon-only, a `label`; every focusable region and list has a name.
  [typecheck]
- One h1 per page (the shell draws it); keyboard only works everywhere; focus moves only where the architecture
  says. [test: tests/harness/focusSampler.ts]
- axe passes in every state, theme and layout. [test: tests/harness/a11y.ts]

## Testing matrix

What each kind of change needs, besides `pnpm verify`. "Unit" is Vitest (`pnpm test`), "browser" the Vitest
browser project, "e2e" Playwright, "baseline" the gallery screenshots, "perf" the chat performance tiers.

| Change                               | Unit                 | Browser                            | E2E          | Baseline                    | Perf | Recipe                                                                                               |
| ------------------------------------ | -------------------- | ---------------------------------- | ------------ | --------------------------- | ---- | ---------------------------------------------------------------------------------------------------- |
| New tab (feature)                    | yes                  |                                    | yes          |                             |      | [add-a-tab](recipes/add-a-tab.md)                                                                    |
| New endpoint                         | yes                  |                                    |              |                             |      | [add-an-endpoint](recipes/add-an-endpoint.md)                                                        |
| New or changed library component     | yes                  | if it measures, focuses or scrolls | via gallery  | yes                         |      | [add-a-component](recipes/add-a-component.md)                                                        |
| New setting, command or Lab view     | yes                  |                                    | yes          |                             |      | [recipes](recipes/README.md)                                                                         |
| New capability                       | yes (off and on)     |                                    | if it has UI |                             |      | [add-a-capability](recipes/add-a-capability.md)                                                      |
| Icon, widget kind or gallery section | yes                  |                                    |              | yes                         |      | [recipes](recipes/README.md)                                                                         |
| Copy only                            | if a test asserts it |                                    |              |                             |      | [add-copy-and-a-locale](recipes/add-copy-and-a-locale.md)                                            |
| Chat timeline, streaming, markdown   | yes                  | yes                                | yes          |                             | yes  | [architecture › Performance](architecture/chat-composer-and-modes.md#performance-and-contract-tests) |
| Brand values                         |                      |                                    |              | if the default look changed |      | [rebrand](recipes/rebrand.md)                                                                        |
| `src/api/worker` transport           | yes                  | yes                                |              |                             |      | [connect-a-real-backend](recipes/connect-a-real-backend.md)                                          |

- A bug fix comes with the test that would have caught it. [review]
- MUST NOT weaken, skip or delete a test to make a change pass. A known miss is marked `test.fail` with the reason,
  so it turns red once fixed. [review]
- **E2E time is pinned; tests never read the machine's.** Every e2e page starts at the mock universe's "now"
  (`MOCK_EPOCH_MS`, 2026-09-30 15:00, a Wednesday afternoon) in UTC and runs on from there, and the mock backend
  takes the page's clock (`ApiWorkerInit.pageClockMs`), so "Today", relative times and the month the mock data
  fills are the same at any hour in any zone (tests/e2e/clock.ts). A test that needs another moment uses the `clock`
  fixture (`clock.pin(clock.atHour(9))`) and computes runner-side times from `clock.now()`, never from the runner's
  own clock. `E2E_NOW=<ISO instant | real>` and `E2E_TIMEZONE=<IANA zone | system>` run the suite at another moment
  or zone to prove a change does not depend on one. Unit tests run in the machine's zone on purpose (a date that moves a day
  in UTC+14 is a bug): a calendar date (`YYYY-MM-DD`) is formatted in UTC (`packages/ui/src/lib/dates.ts`), and a test
  that needs a calendar day builds it in local time, not from an instant. [test: tests/node/e2e-clock.test.ts]
  [test: tests/browser/api/page-clock.test.ts]

## Git hygiene and the definition of done

- **One change per commit**, with a message that says what and why. A budget raise, a new dependency or a lint
  exception says why in the message. [review]
- **Commit generated output with its source:** `pnpm brand:sync` output with the brand file, `pnpm docs:gen`
  regions with what they describe, `docs/openapi.json` (`pnpm contract:openapi`) with the contract, regenerated
  baselines with the visual change. The gates fail on drift. [test: scripts/contract-openapi.test.ts]
- **Never commit** secrets, `.env` files, build output or test reports. [review]
- **Done means** (the same list as [AGENTS.md](../AGENTS.md#definition-of-done)): `pnpm verify` is green; new UI
  has its four states and works in both themes, every layout, by keyboard and at 200% text; new text is in the
  catalog; new visuals are in `packages/ui/src` with a specimen; generated TODOs are replaced; the docs that describe the
  change are updated.
