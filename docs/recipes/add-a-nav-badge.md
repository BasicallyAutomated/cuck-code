# Add a nav badge

A nav badge is a count on a tab's destination (unread mail, tasks waiting for review): a bare number in the rail,
the bottom tabs and the "More" sheet ("99+" past 99), described for assistive technology. A feature declares it in
its manifest's `nav.badge`; the shell (`src/app/shell/nav-badge.ts`, `PrimaryNav`) runs it on every page while the
feature ships, so removing or disabling the feature takes the badge with it.

The count comes from one of the feature's own queries: give the badge the page's `queryKey` and the same request, so
the badge and the page share one cache entry and one request, and opening the tab costs nothing more.

## Steps

1. **Have a query that answers the count** (a summary endpoint is best: an overview, not a list). Keep its key in the
   feature's `queries.ts`, which stays light: the manifest is part of the entry chunk.
2. **Declare the badge** in `src/features/<id>/feature.ts`, behind its capability:

   ```ts
   import { defineFeature, defineNavBadge } from '../../app/features/manifest.ts';
   import type { TaskOverview } from '../../api/contract/index.ts';
   import { TASK_KEYS } from './queries.ts';

   nav: {
     icon: 'routeTasks',
     titleKey: 'shell.routes.tasks',
     navPriority: 20,
     ...(CAPABILITIES.tasks.badge
       ? {
           badge: defineNavBadge<TaskOverview>({
             queryKey: TASK_KEYS.overview, // the page's own key
             load: (api, signal) => api.getTaskOverview({ signal }),
             count: (overview) => overview.waitingCount,
             refetchOn: (resource) => resource.startsWith('task'),
           }),
         }
       : {}),
   },
   ```

   - `count` returns a number; zero or less shows nothing.
   - `refetchOn` decides which realtime `resource.changed` hints refetch it; a `realtime.resync` always does.
   - Off (the capability, or no `badge`): no request, no listener.

3. **Keep the page's mutations honest:** anything that changes the count invalidates the same key, so the badge
   follows without code of its own.

## Tests to add

- A unit test of the manifest with the capability off: `feature.nav?.badge` is undefined.
- The shell's own behaviour is tested once (`tests/unit/shell/nav-badge.test.tsx`): the count, the refetch on a
  matching change, no request without a badge.

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
