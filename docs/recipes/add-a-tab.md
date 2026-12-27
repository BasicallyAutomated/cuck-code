# Add a tab

A tab is a **feature**: a folder `src/features/<id>/` with a manifest, a page, its copy, its API and its tests.
One generator writes all of it, already green. You then replace its placeholders with the real thing.

## Steps

1. **Pick the id.** Kebab-case (`tasks`, `release-notes`). It becomes the folder, the URL segment, the copy module
   (`src/copy/en/<id>.ts`) and the endpoint path (`/v1/<id>`).
2. **Pick the icon.** Tab icons are the `route*` names in `ICON_NAMES` (`packages/ui/src/Icon/names.ts`), including spare
   generic ones no tab uses yet: `routeTasks`, `routeInbox`, `routeBookmarks`, `routeAnalytics`, `routeAdmin`,
   `routeMap`, `routeShop`, `routeFavorites`, `routeHome`, `routeHelp` (default: `collection`). Don't borrow
   another tab's icon for a different job. If none fits, [add an icon](add-an-icon.md) first; an unknown `--icon`
   makes the generator list the tab icons.
3. **Run the generator:**

   ```sh
   pnpm new:feature tasks --title "Tasks" --icon <IconName> --priority 15 --after chat
   ```

   | Option                | Effect                                                                               |
   | --------------------- | ------------------------------------------------------------------------------------ |
   | `--title "Tasks"`     | The tab and page title (default: the id in sentence case).                           |
   | `--icon <IconName>`   | The nav icon.                                                                        |
   | `--priority <n>`      | `navPriority` (default 10). Higher keeps a phone bottom-bar slot when tabs overflow. |
   | `--after <featureId>` | Its place in `FEATURES` (`config/features.ts`). Default: last.                       |
   | `--no-nav`            | A route without a tab (reachable by link only).                                      |
   | `--no-api`            | No endpoint, mock or schema: a static page.                                          |

4. **Replace every TODO** the generator left (search the new files for `TODO`):
   - `src/api/contract/<id>.ts`: the real item type and endpoint.
   - `src/api/worker/http/<id>.ts`: the zod schema, field for field with the type.
   - `src/mocks/<id>.mock.ts`: realistic populated data and the empty variant.
   - `src/features/<id>/<Id>Page.tsx`: the page's purpose in its JSDoc, and its layout from library components
     ([05 Space and layout](../design-bible/05-space-and-layout.md)).
   - `src/copy/en/<id>.ts`: the page's words ([02 Voice and copy](../design-bible/02-voice-and-copy.md)). Keep
     `regionLabel` different from the page title ("Task list", not "Tasks"): the page's scroller is already a
     region named by the title, and two regions with one name break `getByRole` (the page test says so). The
     catalog loads with the tab (the manifest's `copy`), not at start-up: a string the manifest itself shows before
     the tab opens (a palette command, a settings section title, a notification kind) goes in
     `src/copy/en/<id>.manifest.ts` instead, listed in `src/copy/en/core.ts` and merged back in
     `src/copy/en/index.ts` (`<id>: mergeCatalog(enCore.<id>, <id>)`; Finance does it). The copy test
     (`tests/unit/i18n/lazy-copy.test.ts`) fails when a manifest key is missing there.
   - `src/features/<id>/queries.ts`: the page's primary query. The manifest's `prefetch` warms it when a link
     to the tab is hovered, focused or touched; if the first screen asks for something else (a filter, a default
     sort), change it here and both follow ([make a tab load instantly](make-a-tab-load-instantly.md)).
     The tab's mock and schemas load on its first request: the generator added a lazy line to each fragment table
     (`src/api/worker/mock/fragments.ts`, `src/api/worker/http/routes.ts`) and a `<id>MockFragment` (handlers and
     variants) to its mock file. If its mock reads another feature's state (`mock.agents`, `mock.apps`), name that
     feature's API in the fragment's `needs` ([api-contract › Composed API](../api-contract.md#composed-api-one-fragment-per-feature)).
5. **More data?** [Add an endpoint](add-an-endpoint.md) per extra request.
6. **Settings or commands?** [Add a setting](add-a-setting.md), [add a command](add-a-command.md).
7. **Refresh the OpenAPI file:** `pnpm contract:openapi`. The generator wrote it for the placeholder types; your
   real types and schemas change it (`pnpm check:static` fails while it is stale).
8. **Look at it.** `pnpm dev`, open `/<id>`, then `?mock=empty`, `?mock=error` and `?mock=loading`. Check light
   and dark, and a narrow window (the compact layout).
9. **Run its e2e spec:**

   ```sh
   E2E_LANE=mine PW_WORKERS=25% pnpm exec playwright test tests/e2e/shell/<id>.spec.ts --project=chromium --project=pixel
   ```

## Tests to add

- The generator writes `tests/unit/features/<id>/page.test.tsx` (the four states),
  `tests/unit/features/<id>/schemas.test.ts` (schema ⇄ type) and `tests/e2e/shell/<id>.spec.ts` (the states
  matrix: every state × theme × layout, with axe). Keep them, and extend them:
  - one unit test per interaction you add (a click that filters, a dialog that saves);
  - one e2e test per user flow that crosses components (open, edit, see the result).
- Mock data with rules of its own (totals that must add up, dates in order) gets a mock-data test in
  `tests/unit/features/<id>/mock-data.test.ts` (the shared rules are in `tests/unit/api/mock-data.test.ts`).

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
