# Strip the template into your app

This repo is a template: a shell, a UI library and a set of demo tabs and optional behaviours over a mock backend.
Your app keeps some of it, removes the rest and renames what stays. Do it in this order, one step per commit, with
`pnpm check:static && pnpm test` green after each step and `pnpm verify` green at the end.

## Steps

1. **Decide the tabs.** List the ids in `FEATURES` (`config/features.ts`). For each one, decide: keep it as it
   is, keep it and rename it, replace it with your own (remove it, then [add-a-tab](add-a-tab.md)), or drop it.
   Workspace is a generic placeholder resource (a plain paged list): keep it only if your app has that kind of
   page.
2. **Remove the tabs you drop**, one at a time, with [remove-a-tab](remove-a-tab.md):

   ```sh
   pnpm feature:remove <id>
   pnpm check:static && pnpm test
   ```

   Removing every tab but chat is fine: a chat-only app passes every gate (`pnpm check:generators` proves it).
   The generator also takes the tab's capability group, its tagged doc passages and its budgets; the other
   budgets need no edit ([remove-a-tab](remove-a-tab.md) steps 6 and 7).

3. **Switch off the capabilities you do not want** in `config/capabilities.ts` (set the switch to `false`). Their
   code stays and is dropped from the bundle. Tests pin the switches they depend on, so nothing else changes
   (`pnpm check:capabilities` proves every switch either way). To delete one for good later, follow the removal note in its JSDoc
   ([add-a-capability](add-a-capability.md) explains the pattern).
4. **Rebrand** with [rebrand](rebrand.md): colours, type, motion, icons, and your own app identity.
5. **Rename the app identity.** In `brand/brand.config.ts`: the app name, a fresh `app.identifier` and
   `app.windows.upgradeCode` ([sticky identity](../rebranding.md#sticky-identity): decide these before the first
   release, never change them after). Also set `name` in `package.json` and the title of the [README](../../README.md).
6. **Rename what you kept.** A tab's title is copy (`routes` in `src/copy/en/shell.ts`); its URL is
   `ROUTE_SEGMENTS` in `src/app/route-paths.ts`. Renaming a feature's id or folder is a remove and an add, not a
   search and replace.
7. **Replace the demo data, keep the mock backend.** Rewrite `src/mocks/<feature>.mock.ts` with data shaped like
   your domain, and make the contract types match your API. Do **not** delete `src/mocks` or the mock backend: the
   dev server, `?mock=`, the gallery and every test run on it. Real APIs come in through
   [connect-a-real-backend](connect-a-real-backend.md), next to the mocks, not instead of them.
8. **Rewrite the docs that describe the template:** the [README](../../README.md), the endpoint prose in `docs/api-contract.md`, and
   any recipe or bible chapter about something you removed. `feature:remove` already took the passages tagged for
   the tab (`<!-- feature: <id> -->`); `pnpm check:docs` flags any other reference to removed code.

The engine (`server/`) is the app itself: it is not stripped. Its modules come and go one at a time
([the engine › Removing a module](../backend/README.md#removing-a-module)).

## Never remove these

| Path                                      | Why it stays                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------------- |
| `src/app/` (shell, router)                | The layout, navigation, routing, focus and error boundaries every page relies on. |
| `packages/ui/src/`                        | The only source of visuals; lint forbids building UI anywhere else.               |
| `src/copy/`                               | Every visible string; typecheck forbids literals in UI props.                     |
| `src/platform/`                           | Web and native adapters: storage, external links, logging, the Tauri boundary.    |
| `src/api/` and `src/mocks/`               | The contract, the worker transport and the mock backend the tests run on.         |
| `src/features/settings/`                  | A core surface (the dialog other features add sections to).                       |
| `src/features/dev-gallery/`               | Dev builds only; it is the visual-regression and accessibility target.            |
| `config/`, `brand/`, `tools/`, `scripts/` | The switches, the brand, the lint rules and the gates.                            |
| `// @gen:<name>` anchors                  | The generators insert there. Deleting one breaks them.                            |

## A chat-only app

Removing every tab except chat is supported: the tests derive what they check from `config/features.ts` and hold
for a single tab (the shell's unit test adds a stand-in tab of its own; the shell e2e specs use chat as their sample
page, `SAMPLE_PAGE` in `tests/e2e/shell/support.ts`). `pnpm check:generators` removes every removable feature in
one copy and runs the static gates and the unit tests there. A test of yours that drops one feature from
`FEATURES` should do it by position (`enabled.toSpliced(enabled.indexOf(id), 1)`), not by comparing ids: once only
chat is left, the id type is the literal `'chat'` and lint calls the comparison constant.

## Tests to add

None for the stripping itself; each recipe you follow lists its own. At the end, run the generator check once:
`pnpm check:generators` proves new tabs, endpoints and components can still be generated and removed.

**Done when:** `pnpm verify` is green.
