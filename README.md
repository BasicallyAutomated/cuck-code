# An open-source coding harness

Agents write, run and test your code, in your own folder or in a sandbox, while you watch: on the desktop, in the
browser and in the terminal. It runs on your own machine, macOS, Windows or Linux: you install it and use it, with no
server to set up and nothing to sign up for (the first time, you make the admin account, kept on your machine). The app is open source under the Apache License 2.0 ([LICENSE](LICENSE),
[NOTICE](NOTICE)), sends no telemetry, and starts safe on a new machine: the network off, every write asked for,
and Bypass held by nobody.

```sh
curl -fsSL https://cuckcode.dev/install.sh | sh        # macOS and Linux
irm https://cuckcode.dev/install.ps1 | iex             # Windows, in PowerShell
cuck open                                              # the app, in your browser
```

**Make it yours.** Every download carries this source with its history: in the app, choose New project and start from
the app's own source. Your project stays connected to the published one, so you can merge each new release into your own
version ([online repositories](docs/architecture/online-repos.md)). The same source is on
[GitHub](https://github.com/BasicallyAutomated/cuck-code).

## Start here

- **[Quickstart](docs/quickstart.md)**: the command line on your own folder (no server, no online account).
- **[Install](docs/install.md)**: every way to install: the desktop app, the command line, `cuck serve` (the engine
  with no window) and workers.
- **[Security policy](SECURITY.md)**: how to report a vulnerability privately, and the disclosure process.
- **[Contributing](CONTRIBUTING.md)**: the DCO sign-off, what a change has to pass, the issue and change templates
  ([docs/templates](docs/templates/README.md)).
- **[Public releases](docs/release.md)**: what a release snapshot contains and what never ships.

## One app, on your own machine

|                 | How                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| Who             | you, with the admin account you make the first time; add people if you want to                           |
| Storage         | one app folder: a SQLite file, the projects under a root you choose, one app secret in the OS keychain   |
| The engine      | one per app folder, shared by the desktop app, the command line and `cuck serve` (the first one runs it) |
| Where code runs | a sandbox on this machine by default, or directly when you choose; paired workers and other instances    |
| On your network | optional: the web page on an interface you choose, with an optional password (a warning without one)     |
| With a hub      | optional: a hub's plugin links to the app with a one-time code; the app dials out, nothing is opened     |

The engine is built from shared packages: the agent runtime (`packages/agent-runtime`), the tool host
(`packages/tool-host`, and the Rust one in `src-tauri/tool-host`), memory and model routing, published as `@`-scoped
packages so other hosts can embed them ([the app](docs/architecture/local-mode.md)).

**Tabs** (`config/features.ts`, in nav order): Chat, Code, Lab, Agents, Approvals, Attention, Integrations and Fleet.
Settings is a dialog; the ⌘K command palette and the notification center are shell capabilities. Each tab is one folder in `src/features/`; `pnpm feature:remove <id>` takes one out, and any subset
passes every gate.

**Stack:** React 19 · TypeScript 6 (strict) · Vite 8 (Rolldown, Lightning CSS) · pnpm 10 · Tauri 2 · Node 24 (the
engine and the command line) · TanStack Query · Base UI · react-virtuoso · unified/remark/rehype + lowlight (in a
worker) · zod · Kysely · Vitest · Playwright · WebdriverIO.

**Built in from day one:**

- a virtualized, append-only streaming chat timeline with lazily paged history; markdown parsing and syntax
  highlighting off the UI thread ([how it works](docs/architecture/chat.md#chat-feature));
- one brand file that drives every color, font, size, icon, window title, installer and package name
  ([rebranding](docs/rebranding.md));
- a capability switchboard (`config/capabilities.ts`): every optional behaviour has a switch, and builds fold a
  switched-off capability out of the bundle;
- generators for tabs, endpoints and components, and one gate, `pnpm verify`;
- strict TypeScript, lint-enforced architecture boundaries, a typed copy catalog (no string literals in UI);
- accessibility (APG feed, focus management, live-region announcements, forced colors, reduced motion, zoom);
- a strict Content-Security-Policy on the web and in the native shell;
- a supply-chain posture: exact pins, 7-day release age for npm and crates, digest-pinned images, a licence gate
  and generated third-party notices ([licensing](docs/licensing.md));
- a secret scan and a private-infrastructure scan over the whole tree (`pnpm check:secrets`,
  `pnpm check:private-infra`).

## Requirements

| Tool       | Version                                              | Needed for                                                    |
| ---------- | ---------------------------------------------------- | ------------------------------------------------------------- |
| Node.js    | `>= 24.15.0` (`.nvmrc`; `engine-strict`)             | everything (scripts run `.ts` files directly)                 |
| pnpm       | `10.34.6` (`packageManager` in `package.json`)       | everything                                                    |
| git        | any recent                                           | the command line, coding projects                             |
| Rust       | `1.99.0` (`rust-toolchain.toml`, rustup installs it) | native builds only                                            |
| Tauri deps | the platform prerequisites Tauri 2 lists for your OS | native builds only                                            |
| Docker     | with buildx                                          | the optional Docker sandbox, containers, Firefox/WebKit tests |

On Linux hosts without WebKitGTK 4.1 (for example EL9), build the native app in the container instead
(`docker/run.sh build-deb`, see [docs/native-builds.md](docs/native-builds.md)).

## Developing

```sh
pnpm install --frozen-lockfile

pnpm dev            # dev server on http://localhost:1420 (dev surfaces on: /__gallery, ?mock=…)
pnpm build:web      # typecheck + production web build → dist/web
pnpm tauri:dev      # native window around the dev server (runs brand-sync first)
pnpm tauri:build    # native bundles for this OS (runs brand-sync, then pnpm build:tauri)
pnpm cli:build      # the command line as one file → packages/cli/dist/cli.js
```

The web app runs against a mock backend in a web worker until it is pointed at an engine: its typed mock responses
are the first draft of the engine's contract ([docs/api-contract.md](docs/api-contract.md), also as OpenAPI 3.1 in
[docs/openapi.json](docs/openapi.json)).

To serve a production build with the real security headers (CSP included):

```sh
pnpm build:e2e && pnpm preview   # dist/e2e on http://localhost:4173
```

`pnpm build:web` output is a static single-page app: serve `index.html` for unknown paths (SPA fallback) and send
the headers from `webSecurityHeaders()` in `config/csp.ts` on every response, worker scripts included.

### Dev surfaces

The dev server and the `--mode e2e` build (never the web or Tauri production builds) include:

- `/__gallery` — every UI-library component in every state, theme and layout (the visual-regression baseline);
  `/__gallery?tune` adds the live design-tuning panel;
- `?mock=<scenario>` — switch the mock backend per endpoint, e.g. `?mock=empty`, `?mock=loading`,
  `?mock=listMessages:error@page3`, `?mock=sendMessage:errorMidStream` (grammar in
  [docs/api-contract.md](docs/api-contract.md#mock-variants-and-the-mock-grammar));
- `?pseudo` — the pseudo-locale: catalog text shows as `⟦…⟧` and ~30% longer, so hard-coded text stands out;
- `/chat/conv-huge` — a 10,000-message conversation;
- `window.__app` — for tests: render counters (`renderCounts()`), the API request log, markdown parse stats
  (`markdownStats()`), `preloadMessages(conversationId, count)` (seed the mock backend and load that many rows) and
  the CSP violation log ([chat dev hooks](docs/architecture/chat-composer-and-modes.md#dev-hooks)).

`scripts/check-thread-boundaries.ts` fails the build check if any of them reaches `dist/web`.

## Scripts

| Script                                | What it does                                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                            | Vite dev server on port 1420 (strict port; the Tauri dev window loads it)                                                                                                                       |
| `pnpm build:web`                      | `tsc -b`, then the production web build into `dist/web`                                                                                                                                         |
| `pnpm build:tauri`                    | production frontend for the native app into `dist/tauri` (Tauri's `beforeBuildCommand`)                                                                                                         |
| `pnpm build:e2e`                      | production transforms plus dev surfaces into `dist/e2e` (what Playwright tests)                                                                                                                 |
| `pnpm preview`                        | `vite preview --mode e2e` on port 4173, sending the web security headers                                                                                                                        |
| `pnpm typecheck`                      | `tsc -b` over the app, worker, Node and e2e projects                                                                                                                                            |
| `pnpm lint`                           | ESLint over the repo, `--max-warnings=0`                                                                                                                                                        |
| `pnpm lint:css`                       | Stylelint over `src/**/*.css`, `--max-warnings=0`                                                                                                                                               |
| `pnpm format` / `pnpm format:check`   | Prettier write / check                                                                                                                                                                          |
| `pnpm test` / `pnpm test:watch`       | Vitest `node` (tooling, scripts, brand) and `unit` (jsdom) projects                                                                                                                             |
| `pnpm test:browser`                   | Vitest `browser` project in real engines (`BROWSERS=chromium,firefox,webkit`; default `chromium`)                                                                                               |
| `pnpm test:browser:chromium`          | the same, Chromium only                                                                                                                                                                         |
| `pnpm test:e2e`                       | Playwright against the e2e build (Chromium projects on the host; Tier B perf excluded)                                                                                                          |
| `pnpm test:perf`                      | Tier B alone: the `perf` project (`PW_PERF=1`; CPU-throttled chat frame budgets, Chromium, one worker)                                                                                          |
| `pnpm brand:sync`                     | regenerate every brand-derived file (Tauri config keys, packaging, icons, install snippets)                                                                                                     |
| `pnpm brand:check`                    | contrast table, `brand:sync --check` (drift fails) and the brand audit (leaked brand literals fail)                                                                                             |
| `pnpm brand:env`                      | print brand-derived names for shells and CI (`--sh`, `--pwsh`, `--github`, `--json`, `--get KEY`)                                                                                               |
| `pnpm brand:variants`                 | list the saved design variants in `brand/variants/` with their contrast summary                                                                                                                 |
| `pnpm brand:use <name>`               | preview a variant in the dev server (`--reset` goes back); builds and tests keep the main brand                                                                                                 |
| `pnpm brand:promote <name>`           | write a variant into `brand/brand.config.ts` and run `brand:sync` (`--dry-run` first)                                                                                                           |
| `pnpm tauri …`                        | `brand:sync`, then the Tauri CLI (a raw `pnpm tauri` cannot skip the sync)                                                                                                                      |
| `pnpm tauri:dev` / `pnpm tauri:build` | `pnpm tauri dev` / `pnpm tauri build`                                                                                                                                                           |
| `pnpm check:threads`                  | bundle boundaries: no parser/highlighter/zod on the main thread, no Tauri or dev surfaces in `dist/web`                                                                                         |
| `pnpm check:size`                     | gzip budgets of `dist/web` in `config/budgets.ts`: the entry, what each lazy route loads, shared scripts, CSS, workers                                                                          |
| `pnpm check:vitals`                   | lab Web Vitals: builds `dist/web`, loads the budgeted tabs cold at 4× CPU on a shaped network, median LCP / TBT / CLS against `VITALS_BUDGETS` in `config/budgets.ts`                           |
| `pnpm check:crates`                   | every crate in `src-tauri/Cargo.lock` is at least 7 days old                                                                                                                                    |
| `pnpm check:secrets`                  | no private key, token or secret-only file in the tree (part of `check:static`; gitleaks covers the history)                                                                                     |
| `pnpm check:private-infra`            | no LAN address, host or machine name, home or NAS path, real email address or SSH key in shipped files (part of `check:static`; [docs/release.md](docs/release.md))                             |
| `pnpm check:dco`                      | every commit of a contribution signed off by its author (`--range main..HEAD`; [CONTRIBUTING.md](CONTRIBUTING.md))                                                                              |
| `pnpm check:licenses`                 | every npm package and crate against the licence policy (`config/licenses.ts`), and the notices current (part of `check:static`)                                                                 |
| `pnpm licenses:gen`                   | write each artifact's notices (the app's in `licenses/`, the backend's next to its code), and `licenses/crates.json` when `Cargo.lock` changed; `pnpm licenses:report`: the inventory           |
| `pnpm docs:gen` / `pnpm check:docs`   | regenerate the design bible's GENERATED regions / check every reference in the bible, recipes and coding standards resolves, and that every `packages/ui/src` export has a row in 08 Components |
| `pnpm check:icons`                    | every icon name mapped; brand glyphs on the 24 grid, inside the keyline, stroke-only, ≤ 4 paths                                                                                                 |
| `pnpm contract:openapi`               | write `docs/openapi.json` (OpenAPI 3.1) from the contract and its zod schemas                                                                                                                   |
| `pnpm check:openapi`                  | fail when `docs/openapi.json` is stale (part of `check:static`)                                                                                                                                 |
| `pnpm new:feature <id>`               | a new feature (tab) end to end: route, manifest, page with four states, copy, API, mocks, tests                                                                                                 |
| `pnpm new:endpoint <feature> <name>`  | an endpoint in the feature's four API fragments, its test line and doc row (`--method`, `--path`)                                                                                               |
| `pnpm new:component <Name>`           | a UI-library component: tsx, CSS, props, export, specimen, test (`--category`, `--section`, `--dir`)                                                                                            |
| `pnpm feature:remove <id>`            | removes a feature and everything registered for it (refuses settings; chat only with `--force`)                                                                                                 |
| `pnpm component:remove <Name>`        | removes a component, its specimens (any section) and their copy; an emptied generated section                                                                                                   |
| `pnpm check:generators`               | throwaway copies: generate → gates (size budgets too) → remove; remove each feature but chat → gates (about 4 min; fewer copies at once on a busy machine)                                      |
| `pnpm verify`                         | THE gate before "done": static, unit, browser, generators, bundles, e2e, rebrand (stops at a failure)                                                                                           |
| `pnpm check:host`                     | every host gate, in order (below)                                                                                                                                                               |
| `pnpm check:containers`               | `docker/run.sh check`: Rust checks, Firefox/WebKit tests, supply-chain scan                                                                                                                     |
| `pnpm check`                          | `check:host` + `check:containers`                                                                                                                                                               |

Container entry points: `docker/run.sh <command>` (Linux builders and smoke matrices: `rust-check`, `build-deb`,
`smoke-deb [distro|all]`, `e2e-linux`, `build-rpm`, `smoke-rpm [distro|all]`, `e2e-el10`, `flatpak-build`,
`flatpak-el9`, `cargo-check-targets`, `lock`, …) and `docker/playwright/run.sh [all|cross|vitest|e2e|perf|exec]`
(Firefox and WebKit). Both print their usage with `--help`.

## Rebrand in one file

Everything that identifies the product comes from `brand/brand.config.ts`: app name, identifier, publisher,
descriptions, colors for both schemes (including syntax highlighting), typography and fonts, spacing, radii,
shadows, motion, layout sizes, breakpoints and optional icon/logo art.

```sh
$EDITOR brand/brand.config.ts
pnpm brand:sync     # regenerates Tauri config keys, Linux/Flatpak packaging, icons, install snippets
pnpm brand:check    # fails on drift, WCAG contrast misses, or old-brand strings left anywhere
```

Some identity values must never change after a release (identifier, Windows upgrade code, `useHttpsScheme`).
Read [docs/rebranding.md](docs/rebranding.md) before shipping a rebrand. `BRAND_FILE=path/to/brand.ts` swaps the
brand for every tool at once (Vite, brand-sync, lint plugins, tests).

## Project layout

```text
AGENTS.md         rules for coding agents: golden rules, map, "how do I", the one gate (CLAUDE.md points here)
brand/            THE brand file (brand.config.ts), its schema + contrast policy, derived names, variants/
config/           features.ts (which tabs ship, in order) · capabilities.ts (optional behaviour) · engine floor ·
                  CSP · API mode + URL allowlists · storage keys · size budgets
src/
  main.tsx        entry: tokens/fonts/base CSS, services, providers, <App/>
  app/            composition root (services.ts), features/ (manifests → routes, nav, settings, commands),
                  router, shell (layout, nav, slot API, page templates, auth, command palette, notifications),
                  markdown/ (shared renderer client, MarkdownPreview)
  features/       one folder per tab: chat/ · code/ · lab/ · agents/ · approvals/ · attention/ · integrations/ ·
                  fleet/; settings/ (the settings dialog) · dev-gallery/ (dev only)
  ui/             the UI library: primitives/ (the only native interactive elements) + components (Chat/ holds
                  the chat kit) + styles/
  api/            contract/<feature>.ts (types, endpoints, client) · ApiClient facade · worker/ (api.worker:
                  http/<feature>.ts schemas, mock/<feature>.ts handlers)
  mocks/          ALL mock data and variants, one <feature>.mock.ts per feature
  workers/        rpc/ (typed worker RPC runtime) · markdown/ (markdown.worker pipeline)
  copy/           typed copy catalog (copy/en/*)
  theme/          theme + zoom controllers, zoom shortcuts
  platform/       Platform adapter: web.ts, tauri/ (the only @tauri-apps importer)
  lib/            shared utilities (storage, keyboard, IME, scheduling, layout, LRU, hash, UUIDv7)
  dev/            dev/e2e instrumentation (compiled out of production)
src-tauri/        native shell crate, the Rust tool host, capabilities, generated icons and config keys
packages/         the shared packages: agent-runtime · tool-host · memory · model-routing · ui (the IDE kit) ·
                  chat-ui (the chat kit) · sdk · cli (the command line)
server/           the engine (Fastify, Kysely on SQLite): main.ts, core/, features/ (one folder per module), migrations
runner/           the optional Docker sandbox runner: the one process that holds the Docker socket
deploy-runner/    the detached deploy runner a session's deploys go through
site/             the static landing page and docs site, built from the brand, config and docs
tools/            vite-plugin-brand · vite-plugin-capabilities · eslint-plugin-local · stylelint-plugin-local
scripts/          gen/ (the generators) · verify · brand-sync · brand-env · brand-audit · brand-variants ·
                  check-thread-boundaries · check-size · check-crate-age · docs-gen · check-docs ·
                  contract-openapi · supply chain
tests/            unit/ (features/<id>/ per feature) · browser/ · e2e/ (shell/<id>.spec.ts per feature) ·
                  native/ (WebdriverIO) · harness/ · fixtures/ (brands)
packaging/        Linux desktop/AppStream files and the Flatpak manifest (generated)
docker/           run.sh (Linux builder) · playwright/run.sh (Firefox/WebKit) · image and smoke scripts
docs/             ci (the CI job list) · recipes/ · coding-standards · design-bible/ · architecture · rebranding · api-contract
                  (+ openapi.json, generated) · compat · native-builds · deploy-web · backlog
```

## Quality gates

Before calling a change done, run `pnpm verify`: `check:static`, `test`, `test:browser:chromium`,
`check:generators`, `check:bundles`, `check:vitals`, the prebuilt e2e suite and `check:rebrand`, in order, stopping at the first
failure (`--from <step>` resumes). `pnpm check:host` runs `check:static` first — `typecheck`, `lint`, `lint:css`, `format:check`, `brand:check`,
`check:crates`, `check:docs`, `check:icons` and `check:openapi` side by side (it stops at the first failure) — then, in order: `test`, `test:browser:chromium`,
`build:e2e`, the web build, `check:threads` (bundle boundaries) and `check:size` (size budgets), the lab vitals (`check:vitals`), `test:e2e` (every Chromium project: desktop,
Pixel, JS fallbacks, 320×256, 200% text on desktop and on a phone), `check:rebrand` (a fixture brand end to end:
title, manifest, tokens, icon, the gallery checks, and no default-brand literal in the build) and `test:perf`
(Tier B: CPU-throttled frame budgets, alone, after everything else). `pnpm check:containers` runs, side by side,
`cargo fmt`/`clippy -D warnings`/`cargo test` (including the capability ACL snapshot) in the Linux builder and
`docker/playwright/run.sh cross` — what the host cannot run: the Vitest browser project on Firefox and WebKit, the
Firefox, WebKit and iPhone e2e projects, and the gallery's visual baselines on the image's Chromium — then
`scripts/ci-supply-chain.sh` (pnpm audit, OSV-Scanner, cargo-deny). `pnpm check` is both, host first.

Much of the architecture is enforced by lint rather than review: ESLint local rules (no literal UI text, no raw
design values, no native interactive elements outside the UI primitives, no route path literals, brand only through
`#brand`), import boundaries per package, cross-engine API bans and XSS-sink bans; Stylelint allows design values
only as generated tokens. See [docs/architecture/enforcement.md](docs/architecture/enforcement.md#enforcement).

Running tests next to other runs of the same checkout (another agent, a worktree, the container):

- give each run its own lane: `E2E_LANE=mine pnpm exec playwright test --project=chromium`. A lane owns its build
  (`dist/e2e-<lane>`), its port (derived from the lane; `E2E_PORT` overrides) and its report folders; rebrand
  and perf runs add `-rebrand` / `-perf` to it by themselves. Vitest keys its dependency cache on the same
  variable, so pass it to `vitest` too;
- cap the workers so lanes share the cores instead of each taking half: `PW_WORKERS=16` (a count or `25%`);
- Firefox and WebKit run in the Playwright container, which honours `E2E_LANE` (default `container`) and
  `PW_WORKERS`: `docker/playwright/run.sh cross` (the complement of the host lane), `e2e [playwright args]`
  (`PW_ALL_BROWSERS=1`: firefox, webkit and iphone added), `vitest [args]` (engines from `BROWSERS`, default
  `firefox,webkit`), `perf` (Tier B alone) or `all` (everything, when no host lane runs). It builds the lane's
  bundle on the host first (`PW_PREBUILT=1`, the default: ~2 s there against ~30 s in the container);
  `--help` lists every mode and variable;
- run Tier B (`pnpm test:perf`) alone, after the rest: its frame budgets hold only on an otherwise idle machine. On a
  busy one it calibrates the CPU throttle by a probe and repeats measurements the load invalidated, printing why.

## Documentation

- [Quickstart](docs/quickstart.md) and [Install](docs/install.md) — run it on your own machine.
- [AGENTS.md](AGENTS.md) — start here to change the app: rules, map, generators, the one gate.
- [Recipes](docs/recipes/README.md) — one short, step-by-step recipe per task: add or remove a tab, an endpoint,
  a component, a setting, a capability, a locale; connect a real backend; strip the template into your app.
- [Coding standards](docs/coding-standards.md) — performance, stability, security and accessibility rules, and
  which tests each kind of change needs.
- [Architecture](docs/architecture/README.md) — layers, threads, data flow and the delta channel, state, the tabs and
  the capability switchboard, routing and the shell slot API, platform adapter, branding (variants, the tuning
  panel), enforcement, and the documents and chat features (state, streams, timeline, follow rules, paging,
  focus and announcements, composer and shortcuts, dev hooks, performance tests).
- [Design bible](docs/design-bible/00-README.md) — the rules for extending or rebranding the UI: principles, copy,
  colour, type, layout, motion, graphics, components (every library export, need → component), accessibility and
  patterns (page types, states, forms, confirmations, panels, capabilities). `pnpm check:docs` keeps it true.
- [Rebranding](docs/rebranding.md) — step by step, what `brand:sync` generates, sticky identity, contrast, fonts,
  icons.
- [API contract](docs/api-contract.md) — endpoints, pagination, SSE events, errors, mock variants; the same contract
  as OpenAPI 3.1 in [docs/openapi.json](docs/openapi.json) (`pnpm contract:openapi`).
- [Compatibility](docs/compat.md) — engine floor, per-engine fallbacks, unsupported engines, known issues.
- [Native builds](docs/native-builds.md) — artifacts per OS, containers, smoke and E2E, supply chain.
- [Deploying the web build](docs/deploy-web.md) — the SPA fallback and the security headers a host must send.
- [Licensing](docs/licensing.md) — can the app be deployed and sold (yes), the obligations, the licence policy
  and gate, and how to add a dependency safely. Not legal advice.
- Backlog — open work by area, and the deliberate non-goals.
- [Public releases](docs/release.md) — the snapshot rule: what ships, what never does, and the scans.
- [Security policy](SECURITY.md) and [Contributing](CONTRIBUTING.md) — reporting a vulnerability, sending a change.

The docs site (`pnpm site:build`, [site/](site/)) renders the quickstart, the install guide and the user guides from
these same files.
