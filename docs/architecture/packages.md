# Shareable packages

The app's reusable parts are workspace packages under one npm scope, `@cuckcode/*`, so the app, the AutoHUB
plugin, AutoHUB's LLM Chat and later hosts depend on the same code at pinned versions instead of copies. This page
says what each package holds, what it may import and how the app is wired to it. The generated list of every
workspace package is [docs/map/packages.md](../map/packages.md).

## The packages

| Package                   | Folder                    | Holds                                                                                         | Seams a host implements                                                                            |
| ------------------------- | ------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `@cuckcode/ui`            | `packages/ui/`            | The IDE kit: components, the theme-token list, the command registry, the code workspace seam  | strings (`StringsProvider`), transport (`RealtimeTransport`, `CodeWorkspaceBackend`), theme tokens |
| `@cuckcode/chat-ui`       | `packages/chat-ui/`       | The chat kit: the conversation components and, later, the session view                        | `SessionTransport` (`packages/chat-ui/src/adapters/session.ts`)                                    |
| `@cuckcode/memory`        | `packages/memory/`        | The memory engine's types, ports and host-neutral tool shape (the engine lands behind them)   | storage, visibility, exclusion, embedder and jobs ports                                            |
| `@cuckcode/model-routing` | `packages/model-routing/` | Tiers, roles, chains, account pools, rollover and the routing ladder, as pure types and logic | none: pure, no I/O                                                                                 |

Entry points (`exports`):

- `@cuckcode/ui`: `.` (components and adapters), `./apps` (the page format for blocks pages, AutoHUB's Front Pages
  included: the document types, `validateAppDocument`, the expression language, the block components, `AppView`,
  the builder, and the `StringsProvider` and `UiProvider` they need; the same modules `src/api/contract/app-*.ts`
  re-exports. The code-app frame is left out: it needs Vite's `?raw` and `import.meta.env`, so a host passes its own
  sandboxed frame to `AppView` as `code`), `./code` (`CodeWorkspaceBackend`, `RealtimeTransport` and the kit's
  implementation over a host's link, `createRealtimeTransport`),
  `./commands` (the registry, no React), `./tokens` (`CC_TOKENS`, no React), `./theme/default.css` (the default
  theme, which only the app loads).
- `@cuckcode/chat-ui`: `.` (components), `./session` (`SessionTransport`), `./types` (the message and part types).
- `./internal/*` on both kits: every module by path. It is the seam the move left (`@cuckcode/chat-ui` reaches
  `@cuckcode/ui`'s primitives through it, and the app's few deep imports do too); A1.11 narrows it.

## Rules

- **Direction.** `@cuckcode/chat-ui` depends on `@cuckcode/ui`, never the reverse. The chat parts the rest of the
  IDE kit uses (`format`, `person`, `FileThumb`, `AttachmentChip`, `AttachmentTile`, `MentionSuggest`,
  `SuggestionPopup`) stay in `packages/ui/src/Chat/` for that reason.
- **Peers, not copies.** The kits peer-depend on `react`, `react-dom` and `@tanstack/react-query`; a host brings its
  own. `pnpm check:portability` reports a second React in a package's build.
- **No eval, no global CSS.** The same check scans each package's build for `eval`, `new Function` and computed
  `import()`, and its CSS for rules on `:root`, `html`, `body` or `*`.
- **The kit names its seams.** Text through `useT(namespace)`, data and realtime through the transport adapters,
  colours for engines through `useThemeTokens()`; a colour token holds a whole colour value, never a channel triple.

## What the kits import (A1.11)

The kits import nothing of the app's runtime. Everything a kit needs from its host comes through an adapter, each in
`packages/ui/src/adapters/`:

| Seam                                  | Adapter                                                                                                                                                                                                                                  | The app's binding                                                                                                                                                |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text                                  | `StringsProvider`, `useT(namespace)`, `t(key)` (keys type-checked against `strings/keys.generated.ts`, made by `pnpm ui-strings`)                                                                                                        | `src/app/strings-adapter.ts`, over `src/copy`                                                                                                                    |
| Colours, spacing, type                | `--cc-*` custom properties only (`CC_TOKENS`); `useThemeTokens()` for canvases, editors and terminals                                                                                                                                    | `virtual:brand-tokens.css` declares each `--cc-x` as an alias of the brand's `--x` until the default theme (`theme/default.css`) is emitted by `brand/derive.ts` |
| Links                                 | `installRouterAdapter` (four hooks); none installed: plain anchors                                                                                                                                                                       | `src/app/kit-router.ts`, over react-router                                                                                                                       |
| Logo, icon family, scrollbar strategy | `installKitBrand`                                                                                                                                                                                                                        | `src/app/boot-lang.ts`                                                                                                                                           |
| Language                              | the document's `lang` (`strings/locale.ts`), set before the kit loads                                                                                                                                                                    | `src/app/boot-lang.ts`                                                                                                                                           |
| Emoji names                           | `installEmojiNames` (chat kit)                                                                                                                                                                                                           | `src/copy/emoji.ts`                                                                                                                                              |
| Data and live events                  | `CodeWorkspaceBackend`, `RealtimeTransport` (`adapters/transport.ts`, implemented over a host's `RealtimeLink` by `transport/realtime.ts`), conformance suites (`adapters/conformance/workspace.ts`, `adapters/conformance/realtime.ts`) | the Code tab's server backend (`backend/server-backend.ts`), `src/app/code/local/`                                                                               |

Code the kit used from the app moved into the kit: `contract/` (the Apps document and validator, approvals, events, quotas,
the search-query grammar; `src/api/contract/*` re-exports each so the contract stays one definition), and `lib/` (`keyboard`,
`ime`, `layout`, `mailto`, `external-url`, `rich-text`, `uuid`, `gltf`, `base64`; `src/lib/*` re-exports them). The Mail and
Spreadsheet components were removed with their tabs.

The app types the kits name (contract shapes, the brand's scale steps, the tool-host protocol types they reach) come
from `packages/ui/src/contract/app-contract.generated.ts`: a type-only copy, made by `pnpm kit-contract` from the files
that define them (which the app and the server keep importing) and checked by `pnpm check:kit-contract`. So every import
of a kit's source resolves inside the packages, and a host's tsc can read them; the `kit-portable-imports` lint rule
refuses a type import of the app too. A kit that needs another contract type adds its name to `KIT_CONTRACT_TYPES` in
`scripts/kit-contract-types.ts`. Their tests still import the app (they run in this repo only).
The kits' global styles (`styles/`) belong to the app and are not imported by the package entry.

## Wiring in the app

- The root `package.json` depends on each package (`workspace:*`); pnpm links them into `node_modules/@cuckcode/`,
  and Vite and TypeScript resolve them through their `exports`.
- The kits compile with the app (`tsconfig.app.json` includes `packages/ui/src` and `packages/chat-ui/src`);
  `@cuckcode/memory` and `@cuckcode/model-routing` are projects of their own (`tsconfig.json` references).
- Their tests run in the app's Vitest projects: `unit` (jsdom) and `browser` for the kits, `node` for the rest.
- ESLint and Stylelint apply the app's rules to the kits (`KIT` in `eslint.config.js`, `local/layer-by-path`).
- Vite's dev server may read `packages/ui` and `packages/chat-ui` (`server.fs.allow`).
