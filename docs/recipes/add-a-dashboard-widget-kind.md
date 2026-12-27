# Add a dashboard widget kind

Dashboards are **server-composed**: the server sends a list of widgets (`DashboardWidget`, in
`src/api/contract/widgets.ts`) and decides which appear, their order and size; the client decides how each `kind`
looks. `Widget` in `packages/ui/src/Widget/Widget.tsx` renders every kind, for every feature that shows widgets (dashboard,
Lab). A new kind is a contract type, a schema, a renderer, mock data and a specimen.

## Steps

1. **Contract.** In `src/api/contract/widgets.ts`, add an interface that extends the widget base with
   `readonly kind: '<kind>'` and its data fields (text is data, numbers are raw with a `MetricFormat`). Add it to
   the `DashboardWidget` union.
2. **Schema.** In `src/api/worker/http/widgets.ts`, add the kind to the kind-name map at the top of the file and a
   `z.object({ ...widgetBase, kind: z.literal(…), … }).readonly()` entry to `dashboardWidgetSchema`. The type test in
   `tests/unit/api/schemas.test.ts` fails until schema and type match.
3. **Renderer.** In `packages/ui/src/Widget/Widget.tsx`, add the kind to the RENDERERS table (a mapped type: a missing
   kind is a compile error). Build it only from library components (`Stat`, `LineChart`, `BarList`, `Meter`,
   `Table`, `ActivityList`, …). Text it draws itself goes under `ui.widget` in `src/copy/en/ui.ts`.
4. **Mock data.** Add one widget of the new kind to the mock data of a page that shows widgets (seeded, internally
   consistent).
5. **Gallery.** Add one to the WIDGETS list in `src/features/dev-gallery/sections/dashboards.tsx` (every kind
   appears once there).
6. **Docs.** Add a row to the `kind` table under [api-contract › Dashboard](../api-contract.md#dashboard), then run
   `pnpm contract:openapi`.
7. **Look at it:** `pnpm dev`, open `/dashboard` and `/__gallery?section=widgets`, in both themes and all three
   layouts, at every `size` the server may send.

## Tests to add

- A unit test of `Widget` with the new kind: what it renders and its accessible name.
- Regenerate the gallery baselines of the `widgets` section (and `dashboards` if it changed):

  ```sh
  pnpm check:bundles && PW_PREBUILT=1 pnpm exec playwright test tests/e2e/gallery --project=chromium --update-snapshots -g "screenshot: widgets section"
  ```

**Done when:** `pnpm verify` is green, and the tests above exist and pass.
