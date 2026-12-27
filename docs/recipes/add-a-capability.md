# Add a capability

A capability is optional behaviour that is **not a whole tab**: a realtime connection, notifications, uploads in
the composer, a sign-in gate. Tabs are switched in `config/features.ts`; everything else optional is switched in
**`config/capabilities.ts`** (`CAPABILITIES`), the switchboard.

The contract of a switch: with it set to `false`, its UI disappears, its requests are never made, nothing else
changes, and every gate stays green.

## Steps

1. **Add the switch** above the `// @gen:capabilities` anchor in `config/capabilities.ts`. Group switches by area,
   and give each a JSDoc that says what it does, what turning it off hides, and how to remove it for good:

   ```ts
   // An example: the real keys are the ones in the file.
   export const CAPABILITIES = {
     /** Live updates over the realtime WebSocket. */
     realtime: {
       /**
        * Typing indicators in conversations. Off: no indicator, no typing frames sent.
        * Remove: delete the TypingIndicator use in the chat timeline and `sendTyping` calls (docs/recipes/…).
        */
       typing: true as boolean,
     },
     // @gen:capabilities (new capability groups go above this line)
   } as const;
   ```

   The file stays dependency-free: no imports except types. Every value is a literal widened to its type
   (`true as boolean`, `'none' as 'none' | 'optional' | 'required'`), so lint does not call a branch on it
   constant; the build still folds it to the literal.

2. **Read it in one place**, the module that owns the behaviour, exactly as `CAPABILITIES.<group>.<switch>`.
   Builds fold that expression to its literal (`tools/vite-plugin-capabilities`), so a switched-off branch is dead
   code: the minifier drops it, every module only it imported, and the lazy chunks only it loaded. Anything else
   defeats the fold and ships the code: copying the switch into another object (`const TOOLS = { search:
CAPABILITIES.x.y }`, then `TOOLS.search`), destructuring the group, state, context or the store. A derived
   top-level constant is fine (`const EDITING: boolean = CAPABILITIES.calendar.editing;`).
3. **Gate everything** the capability adds: its UI (render nothing), its requests and subscriptions (never start
   them), its shortcuts and commands, its settings rows. One read site per entry point is enough; do not scatter
   checks through child components.
4. **Give the read site a test seam.** The component or hook takes the switch as a parameter or prop that defaults
   to the constant, so a test can pass `false` (the same pattern as `AppShell`, whose `navEntries` prop defaults to
   `APP_FEATURES.nav`).
5. **Prove "off" end to end once:** set the switch to `false`, run `pnpm verify`, then set it back. Fix anything
   that breaks; it means something outside the read site depends on the capability. While it is off, also check
   the code went: `pnpm exec vite build --mode web && pnpm check:size` shows the chunks shrink (a lazy chunk only
   the capability loaded shows as `unreachable:`, which no page can request).
6. **Write the removal note.** In the JSDoc (step 1) list what to delete to remove the capability for good: the
   files, the read sites, the copy keys, the endpoints (then `pnpm contract:openapi`). If that is more than a few
   lines, write a recipe in `docs/recipes/` and link it from the JSDoc.

## Tests to add

Every test that depends on a switch **pins it**, on or off, so it holds whatever `config/capabilities.ts` ships: a
team turning a switch off must never meet a red test of the on-behaviour (or the reverse). Pin it in the test file
with `withSwitches` from `tests/setup/capabilities.ts`:

```ts
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { files: { upload: true } }),
);
```

- **An off-state test** (required): the switch pinned away from its default (`false`, or `true` for a switch that
  ships off) with `withSwitches` as above, inside the TestProviders wrapper from `tests/unit/shell/harness.tsx`;
  assert its UI is absent and that the API methods it would call were never called (spy on them with `vi.spyOn`, or
  read the in-process client's request log), and that the rest still works. A seam test (step 4) is welcome but
  does not count: `pnpm check:docs` fails for a switch no test pins through `withSwitches` (the map's
  capabilities index lists each switch's test), unless its JSDoc says "No off-state test: <why>". In e2e,
  `window.__app.requestLog()` lists every request the page made, and a spec skips what the build leaves out
  (`test.skip(!CAPABILITIES.x.y, …)`).
- **An on-state test** for what the capability does, with the switch pinned `true`: in its own file when the rest
  of the file must run with the shipped value (`upload.test.tsx` beside `files.test.tsx`).
- **Prove both ways:** `pnpm check:capabilities` (part of `pnpm verify`) flips every switch to each value it does not
  ship with, one at a time, and runs the owner's unit tests against it (`CAPABILITIES_FILE`, `vitest.config.ts`),
  plus one typecheck with every switch flipped. A new group needs its test folders in `GROUP_TESTS`
  (`scripts/check-capabilities.ts`); a switch's value must be widened (`true as boolean`). One switch alone:
  `pnpm check:capabilities --only files.upload`.

**Done when:** `pnpm verify` is green (it includes `check:capabilities`), and both tests exist and pass.
