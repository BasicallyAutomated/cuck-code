# Enforcement

How the rules are enforced: ESLint and Stylelint plugins, feature isolation and size budgets, types, tests and build checks. Overview: [Architecture](README.md).

## Enforcement

The architecture is enforced mechanically. A rule that only exists in a review checklist does not exist.

### ESLint (`eslint.config.js`, `tools/eslint-plugin-local`)

- **Base**: typescript-eslint `strictTypeChecked` + stylistic, react-hooks 7 (compiler-ready), react-refresh,
  jsx-a11y-x strict, `eslint-plugin-compat` against the engine floor, eval family, `no-console` outside `src/dev`.
- **Local rules**:
  - `local/no-literal-ui-text` — user-facing strings come from the copy catalog; in `src/{ui,features,app,theme,platform}`
    any prose-like string literal is flagged, not only JSX text. UI text props are typed `CopyText`, which only
    `t()`/`useCopy()` produce, so an indirect literal fails typecheck as well.
  - `local/no-raw-design-values` — no color, length or font-stack literals in TS/TSX, no `style` attribute outside
    `packages/ui/src`.
  - `local/restricted-elements` — native interactive elements (`button`, `a`, `input`, `textarea`, `select`, `dialog`,
    `label`, `form`, …), content elements with library equivalents (`img`, `svg`, `h1`–`h6`, `hr`, `kbd`, `table`, …),
    interactive roles, `tabIndex` other than -1 and pointer/key handlers on intrinsic elements are allowed only in
    `packages/ui/src/primitives` (content elements also elsewhere in `packages/ui/src`).
  - `local/no-route-literals`, `local/no-path-imports` (brand only through `#brand`), `local/no-invisible-characters`
    (Trojan Source).
- **Boundaries** (`restrict/<name>`, static and dynamic `import()` alike): Base UI only in `packages/ui/src`; react-router
  `Link`/`NavLink`/`Form` only in `ui/Link` and `ui/NavItem`; lucide only in `ui/Icon/registry.ts`; react-virtuoso
  only in `ui/VirtualList`, `ui/Code/VirtualTree` and `features/chat/timeline/ChatTimeline.tsx`; `@tauri-apps/*` only in `platform/tauri`;
  parsers, highlighters and zod only in worker code (type imports allowed); SVG imports only in `packages/ui/src`; network
  APIs only in `src/api/worker` and `src/platform`; `localStorage`/`sessionStorage` only in the platform adapter and
  `src/lib/storage.ts`.
- **E2E navigation** (`restrict/e2e-navigation`): specs reach the app only through the scenario fixture
  (`scenario.goto`, `gotoPath`, `reload`), never a bare `page.goto` / `page.reload`, which waits for `load` and
  Playwright's Firefox sometimes never reports it (`tests/e2e/fixtures.ts`; the harness spec is exempt).
- **Cross-engine bans**: `requestIdleCallback`, `scheduler.*` (use `src/lib/schedule.ts`), `navigator.userAgentData`,
  `CloseWatcher`, invoker commands / `closedby`, `popover="hint"`.
- **Workers**: no `import()`, no `importScripts`, no `new Worker`/`SharedWorker` inside worker code.
- **XSS sinks**: `dangerouslySetInnerHTML`, `innerHTML`/`outerHTML`/`srcdoc`, `insertAdjacentHTML`, `document.write`
  and their aliases are banned however they are spelled.

### Feature isolation and size budgets

- **Never import one feature from another** (`local/feature-boundaries`, types included): a feature is a folder
  you can delete. Move shared code to `packages/ui/src` (visual: e.g. `Widget`, the server-widget renderer used by dashboard
  and lab) or `src/app` (behaviour: e.g. `app/markdown`, `app/server-settings.ts`), and import it from there.
- **Reach a feature from outside `src/features` only through its entry files**: `route.tsx` (the lazy route module)
  and `feature.ts` (the manifest). Everything else in the folder is private to it. Tests under `tests/` are exempt.
- **Stay inside the size budgets** (`pnpm check:size`, run by `check:bundles` and CI): `scripts/check-size.ts`
  compares the gzip size of the entry chunk, each lazy chunk, shared scripts, all CSS and each worker in
  `dist/web` with `config/budgets.ts`. A lazy chunk's size is what opening it downloads: its chunk and the shared
  chunks it loads that are not loaded already (the entry's, or its importer's). Code moving between a route's chunk
  and a shared one (removing a tab folds what it shared into the remaining route's chunk) leaves that number as it
  was, so `feature:remove` needs no budget edit, while anything a route loads still counts against it.
  A new route gets `lazyDefault`. When a chunk is over, lazy-load or remove the
  heavy import; raise a budget only on purpose, in the commit that grows it, and say why.
- **Tree-shaking needs `sideEffects`**: package.json lists the modules that act on import (stylesheets, the dev
  probes, worker entries); every other module is dropped when unused, so the entry holds the shell and what it
  renders, and each lazy route the components only it uses (`tests/node/side-effects.test.ts` keeps the list
  exact). The `initial` code-splitting group in vite.config.ts then keeps everything the entry reaches in one
  chunk. Never list a re-exporting module (the packages/ui/src barrel): the group would pull all it re-exports into the
  entry. Production builds also stub the gallery's sample copy (`src/copy/en/gallery.ts`) to an empty namespace.
- **Capability switches fold at build time**: `tools/vite-plugin-capabilities` replaces every
  `CAPABILITIES.<group>.<key>` read in `src/` with its literal (web, Tauri and e2e builds, worker bundles included;
  tests and the dev server read the real object), so a switched-off capability's branch, the modules only it
  reached and its lazy chunks drop out (`chat.math` off: KaTeX leaves the markdown worker). A lazy chunk whose
  `import()` was dropped can still be emitted; `check:size` lists it as `unreachable:` (nothing can request it)
  instead of budgeting it.

### Stylelint (`stylelint.config.js`, `tools/stylelint-plugin-local`)

- Design-bearing properties take `var(--token)` or a neutral keyword (`declaration-strict-value` +
  `local/shorthand-tokens`); `local/known-token` checks every `var()` exists; `local/token-math` keeps raw values out
  of `calc()`, fallbacks and private `--_x` properties. Hex, named colors, color functions and `px` are banned
  outright; these rules cannot be disabled inline.
- `local/layer-by-path`: `src/features` and `src/app` in `@layer features`, `packages/ui/src` in `@layer components`, so the
  library always wins; `!important` is banned. `local/scrollbar-gate`: scrollbar styling only in
  `packages/ui/src/styles/scrollbars.css`, behind `@supports`. `local/logical-css` (RTL), `local/media-no-literal-length`
  (breakpoints come from the brand via `data-layout`).
- Feature and app modules style only their own classes: no type, attribute (except `data-layout`), universal or id
  selectors, no `composes`.
- `stylelint-no-unsupported-browser-features` against the engine floor.

### Types, tests and build checks

- Strict TypeScript 6 (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `erasableSyntaxOnly`, target
  ES2023) over four projects: app, worker, Node, e2e.
- `packages/ui/src/public-props.test.ts`: no public UI prop accepts `className`, `style` or `render` (one documented exception:
  the virtualizer's scroller viewport).
- `tests/unit/api/schemas.test.ts`: each zod schema infers exactly its contract interface;
  `worker-holds-no-data.test.ts`: api.worker contains protocol constants only, never content.
- `scripts/check-thread-boundaries.ts`: no parser, highlighter or zod in the main-thread graph; no Tauri code and no
  dev surfaces in `dist/web`.
- `scripts/check-local-imports.ts` (run by its test in `pnpm test`): no module the app keeps imports a
  module L.11 removed (developers, quotas, presence, core mail and the rest), nor Postgres; the
  pieces they share live in `server/core/` (webhooks, fleet minutes, mode ceilings, the notification-channel set),
  and every folder under `server/features` is classified as kept, support or cut.
- `pnpm brand:check`: generated files match the brand, contrast passes, no brand literal outside allowed files.
- Vitest (`node`, `unit`, `browser` projects), Playwright (axe and `data-ui` assertions across routes × states ×
  themes × layouts, forced JS fallbacks, 320×256 and 200 % text projects), WebdriverIO against the native app.
- The pseudo-locale run (`tests/e2e/shell/pseudo-locale.spec.ts`): every enabled route and the settings dialog
  with `?pseudo` (every catalog string marked `⟦…⟧` and ~30% longer, `src/copy/pseudo.ts`); any visible or
  announced text without the marks is hard-coded and fails.
- `pnpm check:docs`: every token, path, script, identifier, lint rule and link named in the design bible, the
  recipes and the coding standards exists, every `packages/ui/src/index.ts` export has a row in
  [08 Components](../design-bible/08-components.md), and the GENERATED regions are current.
- `pnpm check:generators`: the generators round-trip in throwaway copies (see Route registry).
- `pnpm check:vitals`: lab LCP, TBT and CLS of the production build against `VITALS_BUDGETS`
  ([Startup and navigation performance](performance.md#startup-and-navigation-performance)).
- **The one gate:** `pnpm verify` runs `check:static`, `test`, `test:browser:chromium`, `check:generators`,
  `check:bundles` (builds, `check:threads`, `check:size`), `check:vitals`, the e2e suite and `check:rebrand` in
  order, stopping at the first failure (`--from <step>` resumes).
