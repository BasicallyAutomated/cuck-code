# Make a tab load instantly

A tab opens without a spinner when two things are ready before the click: its **code** (the route's lazy chunk) and
its **data** (the page's primary query in the TanStack cache). The prefetcher in `src/app/prefetch` gets both early:

- **Intent:** when the pointer rests on a link to the tab for 80 ms (`PREFETCH.hoverDelayMs`), when the link gets
  keyboard focus, or on a touch or a press, it starts the route's chunk and calls the feature's `prefetch`. Every
  in-app link gets this: the nav items (rail, bottom tabs, the More sheet), `Link`, `HoverCard`.
- **Idle:** after the first page has loaded and the main thread is idle, it loads the CODE of the
  `PREFETCH.idleChunks` tabs with the highest `navPriority` (never their data).

It never prefetches the page on screen, does nothing on a connection that asked to save data
(`navigator.connection.saveData`; the idle prefetch also skips 2G), and fetches a page's data at most once per
staleness window (the query client's `staleTime`, `createQueryClient` in `src/app/services.ts`). The same code runs
in Tauri. A disabled tab (not in `config/features.ts`) has nothing to prefetch.

A tab made with `pnpm new:feature` already does all of this. Follow these steps for a tab that does not, or when you
change what a page shows first.

## Steps

1. **Name the primary query.** It is what the page's first screen waits for: the list of a list page, the record
   of a detail page. Only that one: a prefetch that warms everything a page might read costs requests for every
   hover.
2. **Move its options into the feature's `queries.ts`** (next to the hooks): the key and the request as one
   function returning `queryOptions(…)` or `infiniteQueryOptions(…)`, taking the `api` and what the first screen
   asks for. Keep the module light (no React, no copy, no `packages/ui/src` components): the manifest imports it, and
   manifests are part of the entry chunk. In this shape (`pnpm new:feature` writes one):

   ```ts
   export const DASHBOARD_QUERY_KEY = ['dashboard'] as const;

   export function dashboardQuery(api: ApiClient) {
     return queryOptions({ queryKey: DASHBOARD_QUERY_KEY, queryFn: ({ signal }) => api.getDashboard({ signal }) });
   }
   ```

3. **Use it in the hook** with the observer-only options on top: `useQuery(dashboardQuery(api))`, or
   `useQuery({ ...documentListQuery(api, query), placeholderData: keepPreviousData })`. The page and the prefetch
   now cannot ask for different keys.
4. **Declare `prefetch` in the manifest** (`feature.ts`) with the arguments the page uses when the tab opens without
   URL parameters (no search, the default sort, today):

   ```ts
   prefetch: ({ queryClient, api }) => queryClient.query(dashboardQuery(api)),
   ```

   An infinite query uses `queryClient.infiniteQuery(…)`; several go in one Promise.all.
   Leave out the query of a switched-off capability (`CAPABILITIES.x.y ? queryClient.query(…) : null`,
   `src/features/chat/feature.ts`). The context also says the layout, for a page that fetches per layout. If
   working out the arguments needs heavy code (a date library), import the module inside `prefetch`: the page's
   chunk imports it anyway, and the entry stays small.

5. **A control that navigates but is not a link** (a card, a button) spreads `usePrefetchIntent(to)` on itself
   (`src/app/prefetch/intent.ts`). Links need nothing. **Rows that open a record of the page already on screen** (a
   conversation, a file's details, a person's profile) take `const intent = useRowIntent('<id>', prefetchRow)`,
   where `prefetchRow(key, { queryClient, api })` warms the record's queries with the options the page reads them
   with (put those options in `queries.ts` beside the list's). A `VirtualList` takes it as `rowIntent={intent}`; a
   `Link` to `?<param>=<id>` or a `FileTile` as `openIntent={{ intent, key: record.id }}`. The prefetcher's rules
   apply (`record`: never on save-data, once per staleness window per record). The ⌘K palette's "Go to" entries
   prefetch on their own. The chat's conversation rows do it with a VirtualList
   (`src/features/chat/sidebar/ConversationList.tsx`).
6. **Check it by hand:** run `pnpm build:e2e && pnpm preview`, open the browser's network panel on another tab and
   rest the pointer on this tab's nav item: the route chunk is requested, and `window.__app.prefetchLog()` lists the
   `data` prefetch as `ok`. Click: the page shows its content at once.

## What loads with the tab, and what stays out of the start

A tab's first open downloads three things besides the entry, all on demand, so a chat-first start carries none of
them:

- **Its code:** the route's chunk (the router's `load`), started with the entry on a cold load of the tab's URL by
  the route-preload script (`tools/vite-plugin-route-preload`).
- **Its copy:** the manifest's `copy: () => import('../../copy/en/<id>.ts')`. `defineFeature` makes each lazy part
  the manifest lists (routes, settings sections, overlays) wait for it, and the route-preload script starts its chunk
  with the route's. Strings the shell shows before the tab loads (palette commands, settings section titles,
  notification kinds) live in `src/copy/en/<id>.manifest.ts`, part of the start-up catalog (`src/copy/en/core.ts`).
  A tab key read before the catalog loaded logs `copy: a tab's key read before its catalog loaded` in dev and e2e
  builds: move that string to `<id>.manifest.ts`, or read it in the tab's own code.
- **Its mock and schemas** (in api.worker): the feature's lazy entries in the fragment tables
  (`src/api/worker/mock/fragments.ts`, `src/api/worker/http/routes.ts`) load on its first request. That first request
  pays for one extra chunk (a few kB, fetched by the worker): the prefetch on intent pays it before the click. A
  feature the default tab's first screen calls belongs on the boot path instead (a `boot(…)` entry in both tables,
  its variants in `src/mocks/core.ts`), never a tab's own data.

`pnpm check:size` shows each part: the route's row is its load, `worker:api:lazy` every fragment together, and
`pnpm check:size --modules <row>` what a row is made of.

## Settings

`PREFETCH` in `config/app.config.ts`: `intent: false` turns the hover, focus and touch prefetch off (links get no
handlers), `idleChunks: 0` the idle one, and `hoverDelayMs` is how long the pointer must rest.

## Tests to add

- Nothing per tab: `tests/unit/shell/prefetch-pages.test.tsx` runs every enabled feature's `prefetch` against the
  mock backend, opens its page, and fails when a warmed query gets no observer (a key that drifted) or when the page
  asks the server again for what the prefetch fetched. It also fails when a feature with a `queries.ts` declares no
  `prefetch`.
- The rules themselves are tested in `tests/unit/shell/prefetch.test.ts` and end to end in
  `tests/e2e/shell/prefetch.spec.ts`.
- Rows with an intent: a test that focuses a row, sees its record requested once, opens it and sees no second

**Done when:** `pnpm verify` is green.
