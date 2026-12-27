# Add a command

Commands are command palette entries, declared in a feature's manifest. The app derives the list from the enabled
features (`APP_FEATURES.commands`, built by `deriveFeatures()` in `src/app/features/derive.ts`), so a disabled or
removed feature takes its commands with it.

Every feature with a tab already gets a "Go to <title>" command (id `<id>.goTo`). Do not declare that one.

The shell's ⌘K palette (capability `commandPalette`, src/app/shell/command-palette) lists them: "Go to" commands in
one group, a feature's own commands under "Actions" with the shell's (new chat, theme, settings, shortcuts, sign out).
Mod+K, the rail's Search control or the compact header's search button opens it.

To let the palette **search a feature's data** (documents, people…), add a source to the manifest's `search`
instead: `search: [{ id: '<id>.items', titleKey: '<id>.search.title', search: (query, signal, api) => … }]`, which
answers `SearchResult`s (`id`, `title`, `hint?`, `icon?`, `action`). Each source gets its own group; a failing one is
left out. The shell's conversations source (`src/app/shell/command-palette/sources.ts`) is the example.

## Steps

1. **Write its copy** in `src/copy/en/<id>.ts`: the title (a plain key, no `{parameters}`), and optionally a
   keywords key: extra search words, space-separated, so they are translated with the rest.

   ```ts
   commands: {
     newTask: 'New task',
     newTaskKeywords: 'add create todo',
   },
   ```

2. **Declare it** in `src/features/<id>/feature.ts`:

   ```ts
   import { paths } from '../../app/route-paths.ts';

   commands: [
     {
       id: '<id>.new',
       titleKey: '<id>.commands.newTask',
       icon: 'plus',
       keywordsKey: '<id>.commands.newTaskKeywords',
       action: { kind: 'navigate', to: paths.route('<id>') },
     },
   ],
   ```

   - `id` is unique across features: prefix it with the feature id. A duplicate throws at start-up.
   - `icon` is an `IconName` from `packages/ui/src/Icon/names.ts`.
   - `action.kind` is `navigate` (the only kind today); `to` always comes from `paths` in
     `src/app/route-paths.ts`, never a literal.

## Tests to add

- A unit test in `tests/unit/features/<id>/` that calls `appFeatures()` from `src/app/features/registry.ts` with
  the feature enabled and finds the command (title, icon, action), then with the feature left out of the list and
  finds no command with that id.
- `tests/unit/shell/features.test.ts` already checks the "Go to" commands and the uniqueness rule.

**Done when:** `pnpm verify` is green, and the test above exists and passes.
