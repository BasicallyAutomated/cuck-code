# AGENTS.md

Instructions for coding agents (and people) changing this repo. Follow them literally. When this file and the
tooling disagree, the tooling wins: fix this file.

## What this repo is

A **template** for chat-style apps: React 19 + TypeScript 6 (strict) + Vite 8, shipped on the web and as a Tauri 2
desktop app. It has no product logic and no backend: every page renders typed responses from a mock backend in a
web worker (`src/api/worker`), and those types are the draft API contract. The app is a set of **features** (tabs),
each a folder in `src/features/<id>/` with a manifest; `config/features.ts` decides which ship. Everything visual
comes from one UI library (`packages/ui/src`) styled by one brand file (`brand/brand.config.ts`).

## Start here

AGENTS.md, one feature card and one recipe are enough for any one change:

1. **Find it:** `pnpm where <thing>` finds a tab, registry, capability switch, script or glossary term by name,
   even a near miss. It prints the card, the files, the recipe and the tests.
2. **Read its card:** [docs/map](docs/map/README.md) has one card per tab (`docs/map/features/<id>.md`). Each card
   holds a hand-written Purpose, Invariants and Gotchas, then generated sections: files per layer, endpoints,
   switches, what it plugs into the shell, extension points, interactions with other tabs, and its recipes and
   tests.
3. **Follow its recipe:** [How do I…](docs/map/how-do-i.md) maps every common task to its recipe. Every list the
   template is extended through is in [registries](docs/map/registries.md), each with an "add a …" recipe.
4. **How it runs:** [architecture](docs/architecture/README.md) gives the layers, then one page per system.

## Golden rules

1. Text: every visible or announced string comes from the copy catalog (`src/copy/en/*`) through `t()`/`useCopy()`.
   Check a page with `?pseudo`: catalog text shows as `⟦…⟧`, so anything without the marks is hard-coded.
2. Styles: CSS uses brand tokens (`var(--token)`) only, logical properties, inside `@layer`; no raw design values in TS.
3. Visuals: build UI only from `packages/ui/src` exports. No native interactive elements, no `className`/`style` on them.
4. Isolation: a feature never imports another feature. Shared code moves to `packages/ui/src` (visual) or `src/app` (behaviour).
   What only one feature uses lives with it, so `feature:remove` takes it: its URL params
   (`src/features/<id>/params.ts`), its e2e helpers (its own spec), its capability group (keyed by its id), and any
   doc line naming its files (tagged `<!-- feature: <id> -->`).
5. States: every fetched section renders through `StateView` with all four states: loading, error, empty, populated.
6. Routes: never write a path literal; use `paths.*` from `src/app/route-paths.ts`.
7. Tabs: add, remove and reorder features with the generators and `config/features.ts`, never by hand-wiring.
   Optional behaviour that is not a tab is a switch in `config/capabilities.ts`, read as
   `CAPABILITIES.<group>.<key>` (nothing else: builds fold that read). Off means no UI, no requests, no holes.
   A test that depends on a switch pins it (`withSwitches`, `tests/setup/capabilities.ts`), never the default.
8. Data: mock data lives only in `src/mocks`; the API shape lives only in `src/api/contract`.
9. Generated files are never hand-edited: the `brand:sync` outputs, the generated regions of docs, the system map
   (except each card's hand-written block), and `licenses/` (but `licenses/texts/`). Regenerate them.
10. Never silence a check. A lint disable needs a `-- reason` comment on the same line, and only when the rule is wrong.
11. Done means `pnpm verify` is green. Not "it compiles", not "the one test passes".
12. Licences: every new dependency must pass `pnpm check:licenses` (policy in `config/licenses.ts`); run
    `pnpm licenses:gen` and commit what it writes (`licenses/`, each artifact's notices) with the lockfile. Never add a GPL/AGPL package to shipped code, and
    never except one: [licensing](docs/licensing.md#adding-a-dependency-safely).

## Map

The full map is [docs/map](docs/map/README.md): the tabs' cards, [packages](docs/map/packages.md),
[scripts](docs/map/scripts.md) and the [glossary](docs/map/glossary.md). The places to know first:

| Path                                                        | What lives there                                                                                      |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `config/features.ts`                                        | `FEATURES` (enabled tabs, in nav order), `DEFAULT_FEATURE`, `COMPACT_NAV_MAX_TABS`                    |
| `config/capabilities.ts`                                    | `CAPABILITIES`: every optional behaviour's switch, with its removal note                              |
| `src/features/<id>/`                                        | one feature: `feature.ts` (manifest), `route.tsx`, page, hooks, CSS module                            |
| `src/app/features/`                                         | manifest types, `manifests.ts` (FEATURE_REGISTRY), derivations (routes, nav, …)                       |
| `src/app/route-paths.ts`                                    | `ROUTE_SEGMENTS` and `paths.*`                                                                        |
| `src/app/shell/`                                            | shell, nav, `ShellPage`/`ShellHeader`, `CollectionPage`, `toAsyncState`                               |
| `src/app/approvals/`                                        | approvals any tab files or shows: `APP_APPROVAL_REGISTRY`, `useDecideApproval`, `ApprovalRequestView` |
| `packages/ui/src/`                                          | the UI library: `index.ts` (exports), `types.ts` (every prop type), components                        |
| `packages/ui/src/Icon/names.ts`, `registry.ts`              | semantic icon names and the glyph each maps to                                                        |
| `src/copy/en/`                                              | one module per owner (`shell.ts`: tab titles); `core.ts` loads at start, a tab’s module with it       |
| `src/api/contract/<f>.ts`                                   | a feature's types, endpoints and client methods (`defineApi`)                                         |
| `src/api/worker/http/<f>.ts`, `mock/<f>.ts`                 | its zod schemas and mock handlers, in `http/routes.ts`, `mock/fragments.ts` (loaded on first use)     |
| `src/mocks/<f>.mock.ts`                                     | its mock data and variants (populated, empty, error, loading)                                         |
| `brand/brand.config.ts`, `brand/variants/`                  | THE brand: name, colours, type, spacing, motion, icons; saved design variants                         |
| `tests/unit/features/<id>/`, `tests/e2e/shell/<id>.spec.ts` | a feature's own tests (removed with it)                                                               |
| `scripts/gen/`                                              | the generators (below)                                                                                |
| `scripts/map/`                                              | the system map's sources: registries, script docs, glossary, backend checklists                       |
| `docs/recipes/`, `docs/coding-standards.md`                 | how to do each task, and how code must behave                                                         |
| `docs/openapi.json`                                         | the contract as OpenAPI 3.1, generated by `pnpm contract:openapi` (never hand-edited)                 |
| `docs/handoff/task-bank.md`                                 | tasks that prove a weaker agent can work from these docs; results in `docs/handoff-scorecard.md`      |
| `packages/`                                                 | the tool host, the SDK and the CLI ([packages](docs/map/packages.md))                                 |
| `site/`                                                     | the static landing + docs site (workspace package `@cuckcode/site`), built from the brand             |
| `server/`                                                   | the engine (Fastify on SQLite, one person): [the engine](docs/backend/README.md)                      |

## Generators

| Task                    | Command                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| Add a tab               | `pnpm new:feature <id> --icon routeTasks`, then replace its TODOs and write its card's hand-written block. |
| Remove a tab            | `pnpm feature:remove <id>`: its code, capability group, budgets, help, tagged docs, card and graph edges.  |
| Add an endpoint         | `pnpm new:endpoint <feature> <name> --method … --path /v1/…`                                               |
| Add a UI component      | `pnpm new:component <Name>`; remove one with `pnpm component:remove <Name>`.                               |
| Regenerate derived docs | `pnpm docs:gen` (bible tables, the system map, the hand-off scorecard), `pnpm contract:openapi`.           |

The generators print every file they create or edit, refuse to overwrite, and change nothing when a check fails.
They insert at `// @gen:<name>` anchor comments (the list:
[architecture › Anchors](docs/architecture/routing-and-shell.md#route-registry-feature-manifests)). Never delete or
move those anchors. They are safe to pipe (`| head`).

## Gates

**Before you say "done"**, run the one gate and read its summary:

```sh
pnpm verify          # check:static → test → check:capabilities → test:browser:chromium → check:generators → check:bundles → check:vitals → e2e → check:rebrand
pnpm verify --from check:bundles   # resume at the step that failed, after fixing it (steps before it are not re-run)
```

On a busy machine verify prints a `verify: the machine is busy …` line and caps the workers (override:
`PW_WORKERS=<n>`, `VITEST_MAX_WORKERS=<n>`, `GEN_COPIES=<n>` for `check:generators`). `check:vitals` and
`pnpm test:perf` scale or re-measure under load, and say so. Budgets never change silently. If a step fails only
under load, re-run it (`pnpm verify --from <step>`) before changing code.

Inner loop while working (fast, run often):

```sh
pnpm typecheck                     # tsc -b, all four projects
pnpm lint && pnpm lint:css         # ESLint, Stylelint
pnpm test                          # unit + node tests (pnpm exec vitest run <path> for one file)
pnpm format                        # Prettier write
pnpm check:docs                    # docs, the system map and its coverage; pnpm docs:gen fixes the generated parts
pnpm contract:openapi              # after changing the API contract or a zod schema
pnpm check:generators              # after touching scripts/gen, an aggregator file or a @gen anchor
pnpm check:capabilities --only files   # after touching a capability or its tests: its tests with each switch flipped
E2E_LANE=mine PW_WORKERS=25% pnpm exec playwright test tests/e2e/shell/<id>.spec.ts --project=chromium --project=pixel
```

`pnpm check:docs` also enforces the hand-off docs:

- every tab has a card with its hand-written block filled in (no `TODO(card)`);
- every capability, registry, package and script is documented;
- every recipe ends with the tests to add and a "Done when" line;
- every registry has a recipe, and every backend API has a checklist or a listed gap;
- this file has at most 200 lines, and each architecture page at most 300.

## Definition of done

For every change:

- **Done means the person can use it in the app.** Anything they can see, choose or would expect to use (a setting, a
  limit, a level, a mode, a switch, a status, a list, an action) is done only when it is in the UI, with copy in
  en/es/pt, and checked there the way they will use it. A backend, API, agent tool or env setting alone is unfinished;
  an obstacle (a migration, a design question) is work to do, not a reason to stop. If any part is not in the UI yet,
  the first line of your reply says so. The turn-end check `ui-follows` sends back a turn that changes the contract
  without touching the app's screens (2026-12-11).
- `pnpm verify` is green (all steps), and nothing it touched is left uncommitted by accident.
- New UI has its four states, works in light and dark, compact/medium/expanded, keyboard only and at 200% text.
- New user-facing text is in the copy catalog; new visuals are in `packages/ui/src` with a gallery specimen.
- A generated feature or endpoint has its TODOs replaced (types, schema, mock data, page purpose).
- A new library component: gallery baselines regenerated (the command `pnpm new:component` prints).
- Docs that describe what you changed are updated (the architecture page, the api-contract endpoint table, a
  recipe, this file), and `docs/openapi.json` is regenerated after a contract change.

For every wave (a set of changes that adds a capability to the template), in addition:

- The card of each tab it touched has true Purpose, Invariants and Gotchas, and `pnpm docs:gen` changes nothing.
- Every new registry or extension point is in `scripts/map/registries.ts` and has an "add a …" recipe.
- New visuals have their design-bible section (and a `docs/design-bible/08-components.md` row per component).
- Rows here (map, generators) or in [How do I…](docs/map/how-do-i.md) for anything a newcomer must find.
- AI coverage: once the AI tool layer (wave 6U) exists, the AI tools and permissions the wave adds appear in its cards.
- One new weak-agent task in the [task bank](docs/handoff/task-bank.md) that exercises the wave.

## Forbidden

- `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `stylelint-disable` without a `-- reason`; `any` to make types pass.
- Raw colours, px, font stacks or `style=` in features; `!important`; editing `packages/ui/src` styles from a feature.
- Importing one feature's folder from another, or anything of a feature but `route.tsx` / `feature.ts`.
- Network (`fetch`, sockets), storage (`localStorage`) or `@tauri-apps/*` outside their owner modules.
- `dangerouslySetInnerHTML`, `innerHTML` and other HTML-string sinks.
- Hand-editing generated files, `src-tauri/gen/`, `public/brand/` or the generated regions of docs.
- Raising a size budget (`config/budgets.ts`) without saying why in the commit; deleting `@gen` anchors.
- Adding a dependency without checking `pnpm-workspace.yaml` (7-day release age, trust policy), the lockfile and
  its licence (`pnpm check:licenses`).
- Weakening a test to make it pass, or skipping a gate step.

## Read next

- [docs/design-bible/00-README.md](docs/design-bible/00-README.md): the design rules (copy, colour, type, layout,
  motion, components, accessibility, patterns). Its [08 Components](docs/design-bible/08-components.md) maps every
  need to a component; [10 Patterns](docs/design-bible/10-patterns.md) shows how pages and interactions are built.
- [docs/architecture/README.md](docs/architecture/README.md): layers, then one page per system (threads and data,
  tabs and capabilities, routing and the shell, performance, enforcement, the chat).
- [docs/api-contract.md](docs/api-contract.md): endpoints, mock variants and the `?mock=` grammar, the composed API.
- [docs/rebranding.md](docs/rebranding.md): changing the brand safely.
- [docs/licensing.md](docs/licensing.md): what the owner may do with the app (deploy, sell), the obligations, the
  licence policy and how to add a dependency safely.
- [docs/recipes/](docs/recipes/README.md): one recipe per task.
- [docs/coding-standards.md](docs/coding-standards.md): performance, stability, security, and which tests each
  change needs.
