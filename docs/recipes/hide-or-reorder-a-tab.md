# Hide or reorder a tab

`config/features.ts` decides which tabs ship and in what order. Everything else (routes, nav, settings sections,
commands, the test matrices) is derived from it, so these are one-line edits.

## Hide a tab

1. Delete its id from `FEATURES` in `config/features.ts`. Its code stays in the repo, unused.
2. If it was `DEFAULT_FEATURE`, set `DEFAULT_FEATURE` to the tab `/` should open. (Otherwise `/` lands on the
   first enabled tab.)
3. Its own tests skip themselves while it is disabled. Nothing else changes.

To delete the code too, use [remove-a-tab](remove-a-tab.md) instead.

## Reorder tabs

1. Reorder `FEATURES`. The order there is the nav order (rail and bottom bar).
2. On phones, at most `COMPACT_NAV_MAX_TABS` tabs fit the bottom bar. With more, the tabs with the highest
   `navPriority` (in each feature's `src/features/<id>/feature.ts`) keep a slot and the rest go under "More".
   Change a feature's `nav.navPriority` to move it in or out of the bar.
3. A tab with `nav.end: true` (the Lab) is pinned to the bottom of the rail, whatever its place in `FEATURES`.

## Pick where `/` lands

Set `DEFAULT_FEATURE` in `config/features.ts` to an enabled feature id.

## Tests to add

None: the shell's tests derive from `config/features.ts`. Check the result by hand on a phone-sized window, and
run `tests/e2e/shell/navigation.spec.ts`:

```sh
E2E_LANE=mine PW_WORKERS=25% pnpm exec playwright test tests/e2e/shell/navigation.spec.ts --project=chromium --project=pixel
```

**Done when:** `pnpm verify` is green.
