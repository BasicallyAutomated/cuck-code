# Add a command palette search source

The command palette (⌘K, capability `commandPalette`) searches data as well as commands. A search source is a
`FeatureSearchSource` (`src/app/features/manifest.ts`): an `id`, a group title (`titleKey`) and a
`search(query, signal, api)` function that answers `SearchResult`s. A feature lists its sources in its manifest's
`search`. The shell keeps its own in `SHELL_SEARCH_SOURCES` (`src/app/shell/command-palette/sources.ts`), each tied to
the feature whose data it reads. `deriveFeatures()` collects the enabled features' sources
(`APP_FEATURES.searchSources`), so a disabled or removed feature takes its sources with it.

No tab declares one yet. The example is the shell's conversations source, `searchConversations()` in sources.ts: it
reads the conversation list through the API client, never the chat feature's code.

How the palette asks (`CommandPaletteDialog.tsx`): `SEARCH_DEBOUNCE_MS` after the last key press, with the trimmed
query (never empty) and a signal that aborts when the query changes or the palette closes. `runSearch()` asks every
source at once. A source that fails or is aborted is left out; the others still show. Each source's results are listed
under its title as they are: the source decides what matches.

## Steps

1. **Pick its home.** Data of one tab: the tab's manifest `search`. A source the shell keeps working whatever UI a tab
   has (like the conversations one): an `AppSearchSource` in `SHELL_SEARCH_SOURCES`, with the `featureId` it needs.
   `searchSourcesFor()` uses it only while that feature is enabled.
2. **Write the search.** `(query, signal, api) => Promise<readonly SearchResult[]>`:
   - pass `signal` to the request (`api.<endpoint>(…, { signal })`), so a stale search stops;
   - ask the server when it has a search endpoint; else filter one small page on the client (the conversations source
     scans the 100 most recent and lists 8);
   - each result has an `id` (unique within the source), a `title` (data, shown as-is), an optional `hint` and `icon`
     (an `IconName` from `packages/ui/src/Icon/names.ts`), and `action: { kind: 'navigate', to }`, where `to` comes from `paths`
     (`src/app/route-paths.ts`) or the tab's own path builders, never a literal.

   The manifest is part of the start-up bundle: keep the function in a light module (API client calls and path
   builders only, like a tab's `params.ts`), never the page's code.

3. **Declare it** in `src/features/<id>/feature.ts`:

   ```ts
   search: [{ id: '<id>.items', titleKey: '<id>.search.title', search: searchItems }],
   ```

   The `id` is unique across features: prefix it with the feature id. A duplicate throws at start-up. Behind a switch,
   spread it in like the mail manifest's notification kinds:
   `...(CAPABILITIES.<id>.search ? { search: […] } : {})`.

4. **Name the group.** The palette shows the title before the tab's catalog loads, so it goes in the start-up
   catalog: `src/copy/en/<id>.manifest.ts`, the same namespace as the tab's catalog. A tab without one yet creates it
   and adds it to `enCore` in `src/copy/en/core.ts`. A shell source's title goes under `shell.palette.sources` in
   `src/copy/en/shell.ts`.
5. **Look at it:** `pnpm dev`, press ⌘K and type a word that matches, then one that does not. The rail's Search control
   opens the same palette without a keyboard.

## Remove it

Delete the entry (and its function and title). A shell source goes with its feature on its own: nothing to do there
when the tab is removed.

## Tests to add

- A unit test of the search function with a fake API (`createFakeApi` from `tests/unit/shell/harness.tsx`): what
  matches, the order, each result's action. The "search sources" block of
  `tests/unit/shell/command-palette/palette.test.tsx` is the model.
- A shell source: extend "the shell's sources apply only while their feature is enabled" in the same file.
- A tab's source: in `tests/unit/features/<id>/`, the manifest lists it with its switch on and not with it off (the
  tab's off-state test).
- `tests/unit/i18n/lazy-copy.test.ts` already fails when the group title is not in the start-up catalog.

**Done when:** the source's group shows in the palette for a matching query, and `pnpm verify` is green with the tests
above.
