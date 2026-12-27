# Add a feature overlay

A feature overlay is a layer a feature keeps over the whole app while it ships, whatever page is open: a call that
rings or floats over other tabs. It is a `FeatureOverlay` (`src/app/features/manifest.ts`) in the manifest's
`overlays`: an `id` and a `load` that resolves to a module exporting `Overlay`. This is the manifest's app-wide slot,
not a dialog or sheet a page opens: those are library components the page renders itself.

How the shell runs them:

- `deriveFeatures()` collects the enabled features' overlays in config order (`APP_FEATURES.overlays`, each an
  `AppOverlay` with its `featureId`); a duplicate `id` throws at start-up;
- `AppShell` renders `FeatureOverlays` (`src/app/shell/FeatureOverlays.tsx`) after the pages, the settings host and
  the shell services. It waits until the shell is idle (at most 4 s), lazy-loads each overlay once and keeps it
  mounted for the rest of the session, so it survives navigation;
- each overlay renders in its own suspense boundary with no fallback; one that fails to load is logged
  (`shell.overlay.load_failed`) and renders nothing;
- `defineFeature()` makes `load` fetch the feature's copy catalog first, so the overlay can use the tab's words.

<!-- feature: chat -->

The example is the chat's calls: `chat.calls` in `src/features/chat/feature.ts` loads
`src/features/chat/calls/CallOverlay.tsx`, whose `Overlay` renders nothing without a call controller and otherwise
composes `IncomingCall`, `CallStage` and `CallDock` from the library.

<!-- /feature -->

## Steps

1. **Write the layer** as `src/features/<id>/<part>/<Name>Overlay.tsx`, exporting `Overlay` (no props):
   - render `null` until there is something to show; it is mounted on every page;
   - build it from library components only, with the feature's copy;
   - keep its state in a store or controller of the feature, and subscribe and clean up in effects: it lives for the
     whole session.
2. **Declare it** in `src/features/<id>/feature.ts`, gated on its capability so a switched-off one is never loaded:

   ```ts
   overlays: CAPABILITIES.<id>.<switch>
     ? [{ id: '<id>.<name>', load: () => import('./<part>/<Name>Overlay.tsx') }]
     : [],
   ```

   The `id` is unique across features: prefix it with the feature id.

3. **Its words** go in the feature's own catalog (`src/copy/en/<id>.ts`): the overlay loads after it.
4. **Look at it:** `pnpm dev`, trigger the layer, then move between tabs: it stays. With its switch off, no request
   for its chunk shows in the network panel.

## Remove it

Delete the layer's file and its `overlays` entry. Removing the whole feature removes it with the manifest.

## Tests to add

- An on/off test of the manifest: `overlays` lists `<id>.<name>` with the switch on and is empty with it off.
  <!-- feature: chat -->
  `tests/unit/media/media-on.test.tsx` and `tests/unit/media/media-off.test.tsx` do this for `chat.calls`.
  <!-- /feature -->
- A unit test of the layer: it renders nothing when idle and shows its UI when there is something to show. To test
  it in the shell, `AppShell` takes `overlays` as a test seam (mounting the shell: `tests/unit/shell/shell.test.tsx`).
- An e2e test that opens the layer and navigates to another tab with it still on screen.
  <!-- feature: chat -->
  `tests/e2e/chat/media.spec.ts` covers a call.
  <!-- /feature -->

**Done when:** the layer shows over every page while its feature and switch are on, loads nothing when off, and
`pnpm verify` is green.
