# Add a view to a tab

Some tabs show their content as views: a row of tabs inside the page, the current one in the URL (`?view=<id>`).
Each such tab keeps two lists in its folder:

- `params.ts`: the view id union, and the list of ids the build ships, in tab order. THE list to reorder views. The
  first is the default, and a link to it leaves `?view=` out;
- `views.tsx`: a record keyed by view id. Each entry has its catalog title (`titleKey`), an `icon` (all but Finance)
  and its panel, `lazy(() => import('./views/<Name>View.tsx').then(…))`, so each panel is its own chunk.

An optional view reads its capability switch in BOTH lists, so with the switch off it has no tab, makes no request and
ships no code. The page maps the ids to library `Tabs` and shows the chosen panel inside a suspense boundary with a
`Spinner`: nothing to change there. Each panel takes no props and owns its fetching (its `StateView`) and its overlays
(sheets, dialogs).

An AI surface (an assistant, prompt, memory, eval or trace view) is not a view of this kind: it is a workbench
module, which `config/workbench.ts` places in the Lab, on its owner's page, in its own tab or in Settings. See
[add a workbench module](add-a-workbench-module.md).

## Steps

1. **The switch** (an optional view): add it to the tab's group in `config/capabilities.ts`, with its line in the
   group's JSDoc saying what it adds and what "off" means ([add a capability](add-a-capability.md)).
2. **The id.** In `src/features/<tab>/params.ts`, add it to the view id union and to the shipped list where the tab
   should sit: `...(CAPABILITIES.<tab>.<switch> ? (['<view>'] as const) : [])`. The id is the `?view=` value.
3. **The panel.** Write `src/features/<tab>/views/<Name>View.tsx`, exporting a component of the same name. Build it from library
   components; look at the tab's other views for its list, sheet and dialog patterns.
4. **The entry** in `src/features/<tab>/views.tsx`, behind the same switch:

   ```tsx
   ...(CAPABILITIES.<tab>.<switch>
     ? { <view>: { titleKey: '<tab>.views.<view>', icon: '<icon>', Panel: lazy(() =>
         import('./views/<Name>View.tsx').then((module) => ({ default: module.<Name>View }))) } }
     : {}),
   ```

5. **Its words.** The title goes under `views` in `src/copy/en/<tab>.ts`, the view's own words in a block of their
   own. A palette command that opens it goes in `src/copy/en/<tab>.manifest.ts` (shown before the tab loads).
6. **Arrivals.** A command or link that opens the view uses `?view=<view>` (plus `&new` to open its "new" dialog
   where the tab supports it). Gate the command on the same switch in the manifest.
7. **Look at it:** `pnpm dev`, open `/<tab>?view=<view>` directly, then switch views and reload.

## Per tab

<!-- feature: agents -->

- **Agents:** its views are workbench modules (`AGENT_MODULES` in `src/features/agents/modules.ts`), placed by
  `config/workbench.ts`: follow [add-a-workbench-module](add-a-workbench-module.md) instead.

<!-- /feature -->
<!-- feature: developers -->

- **Developers:** `DEVELOPER_VIEWS` in `src/features/developers/views.tsx`; ids in `DEVELOPER_VIEW_IDS`
  (`src/features/developers/params.ts`); switches in `CAPABILITIES.developers` (one switch may ship two views:
  `apiDocs` ships the reference and the event catalog). Titles under `developers.views` in `src/copy/en/developers.ts`.

<!-- /feature -->
<!-- feature: integrations -->

- **Integrations:** `INTEGRATIONS_VIEWS` in `src/features/integrations/views.tsx`; ids in `INTEGRATIONS_VIEW_IDS`
  (`src/features/integrations/params.ts`). A view may read a switch outside the tab's group: Plugins reads
  `CAPABILITIES.plugins.runtime`. Titles under `integrations.views` in `src/copy/en/integrations.ts`.

<!-- /feature -->

## Remove it

Delete the panel file, its entry in both lists, its title and words, and its switch.

## Tests to add

- `tests/unit/features/<tab>/views.test.tsx`: the view's tab is listed in order, selecting it shows the panel and
  sets `?view=`, and each interaction in the panel works against the mock.
- The off-state: with the switch off, there is no tab, `?view=<view>` falls back to the first view, and the view's
  requests are never made.
  <!-- feature: agents -->
  `tests/unit/features/agents/view-off.test.tsx` does this for Memory.
  <!-- /feature -->
  With every switch off, `tests/unit/features/<tab>/capabilities-off.test.tsx` checks the tab ships no view.
- `tests/e2e/shell/<tab>.spec.ts`: open `/<tab>?view=<view>` directly and check the panel.

**Done when:** the view opens from its tab and its URL, is gone with its switch off, and `pnpm verify` is green.
