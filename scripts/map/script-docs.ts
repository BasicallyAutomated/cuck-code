/**
 * One line per package.json script, for every package of the workspace: what it does and when to run it.
 * `pnpm docs:gen` renders docs/map/scripts.md from it; `pnpm check:docs` fails when a script has no line here (or a
 * line names a script that is gone). Keys: the root's scripts by name, a workspace package's as `<dir>#<script>`.
 *
 * Add a script: its package.json line, then its line here, then `pnpm docs:gen`.
 */

export type ScriptGroup = 'develop' | 'test' | 'gate' | 'generate' | 'brand' | 'build' | 'release' | 'packages';

export interface ScriptDoc {
  readonly group: ScriptGroup;
  /** One line: what it does, and when to run it. Backticked paths and `pnpm <script>` names are checked. */
  readonly doc: string;
  /** Uses several GB of memory: run it through the machine's memory gate where there is one. */
  readonly heavy?: boolean;
}

export const SCRIPT_GROUPS: Readonly<Record<ScriptGroup, string>> = {
  develop: 'Develop',
  test: 'Tests',
  gate: 'Gates (`pnpm verify` runs them)',
  generate: 'Generators and generated files',
  brand: 'Brand',
  build: 'Builds',
  release: 'Release and supply chain',
  packages: 'Workspace packages',
};

export const SCRIPT_DOCS: Readonly<Record<string, ScriptDoc>> = {
  // ── Develop ──
  dev: {
    group: 'develop',
    doc: 'The app in the browser with hot reload, on the mock backend (`?mock=` picks variants).',
  },
  preview: { group: 'develop', doc: 'Serves the last `pnpm build:e2e` output (what the e2e suite runs against).' },
  tauri: { group: 'develop', doc: 'The Tauri CLI, after syncing the brand into `src-tauri/` (`pnpm tauri info`, …).' },
  'tauri:dev': { group: 'develop', doc: 'The desktop app in development (Rust rebuilds on change).' },
  'mock:server': {
    group: 'develop',
    doc: 'The mock backend as a real HTTP server, to point another client (or `pnpm check:backend`) at.',
  },
  // The engine's scripts (server/: the app's local engine).
  'server:dev': { group: 'develop', doc: 'The engine in watch mode on SQLite: migrates, then serves 127.0.0.1:8787.' },
  'server:start': { group: 'develop', doc: 'The engine as the app runs it (environment only).' },
  'server:migrate': { group: 'develop', doc: 'Applies the engine’s pending migrations and exits.' },
  'server:test': {
    group: 'test',
    doc: 'The engine’s tests, each on a fresh SQLite database; pass paths to narrow them.',
    heavy: true,
  },
  // End of the engine's scripts.
  where: {
    group: 'develop',
    doc: 'Finds anything by name: a tab, a registry, a capability switch, a script or a term (`pnpm where mail`).',
  },
  'site:dev': { group: 'develop', doc: 'The landing and docs site (`site/`) with hot reload.' },
  'site:preview': { group: 'develop', doc: 'Serves the built site.' },
  'cli:link': { group: 'develop', doc: 'Links the built CLI (`packages/cli`) onto the PATH for trying it.' },

  // ── Tests ──
  test: {
    group: 'test',
    doc: 'The unit tests (node and jsdom projects); the first test to run after a change.',
    heavy: true,
  },
  'test:watch': { group: 'test', doc: 'The unit tests in watch mode.', heavy: true },
  'test:browser': {
    group: 'test',
    doc: 'Component tests in real browsers (vitest browser mode, every engine).',
    heavy: true,
  },
  'test:browser:chromium': { group: 'test', doc: 'The browser component tests in Chromium only.', heavy: true },
  'test:e2e': { group: 'test', doc: 'The Playwright end-to-end suite against an e2e build.', heavy: true },
  'test:perf': { group: 'test', doc: 'The performance specs (long lists, streaming) with their budgets.', heavy: true },
  'site:smoke': { group: 'test', doc: 'The site’s smoke tests (pages render, axe passes).', heavy: true },
  'conformance:rust': {
    group: 'test',
    doc: 'Builds the Rust tool host and runs the tool-host conformance suite against it.',
    heavy: true,
  },

  // ── Gates ──
  verify: { group: 'gate', doc: 'THE gate: every check a change must pass, in order. Green = done.', heavy: true },
  'check:static': {
    group: 'gate',
    doc: 'The static gates at once: typecheck, lint, stylelint, Prettier, brand, crates, licenses, docs, icons, locales, OpenAPI, secrets.',
    heavy: true,
  },
  typecheck: { group: 'gate', doc: 'TypeScript over every project (`tsc -b`).', heavy: true },
  lint: { group: 'gate', doc: 'ESLint with the repo’s rules (layering, copy, a11y), zero warnings.' },
  'lint:css': { group: 'gate', doc: 'Stylelint over the CSS (tokens only, no raw values), zero warnings.' },
  format: { group: 'gate', doc: 'Prettier writes every file.' },
  'format:check': { group: 'gate', doc: 'Prettier checks every file.' },
  'check:docs': {
    group: 'gate',
    doc: 'The docs are true: code spans, links and tags resolve, the map is fresh and complete, size caps hold.',
  },
  'check:icons': { group: 'gate', doc: 'Every icon name has a glyph and every glyph is used.' },
  'check:portability': {
    group: 'test',
    doc: 'Mounts each shareable package (`scripts/portability/packages.ts`) in a bare host with no app or server code and scans its build for eval, app code, a second React and global CSS.',
  },
  'ui-strings': {
    group: 'generate',
    doc: 'Regenerates the UI kit’s string-key list (`packages/ui/src/strings/keys.generated.ts`) from the English catalog; run after adding a kit string.',
  },
  'check:ui-strings': { group: 'gate', doc: 'The UI kit’s generated string-key list is current.' },
  'kit-contract': {
    group: 'generate',
    doc: 'Regenerates the app types the UI kits name (`packages/ui/src/contract/app-contract.generated.ts`) from the contract, brand and tool-host sources; run after a kit names another contract type.',
  },
  'check:kit-contract': { group: 'gate', doc: 'The UI kits’ generated copy of the app types they name is current.' },
  'check:locales': { group: 'gate', doc: 'Every locale has the source catalog’s keys and placeholders.' },
  'check:secrets': { group: 'gate', doc: 'No secret-looking string is committed.' },
  'check:private-infra': {
    group: 'gate',
    doc: 'No LAN address, machine or host name, home or NAS path, real email address or SSH key in a shipped file (docs/release.md).',
  },
  'check:dco': {
    group: 'gate',
    doc: 'Every commit of a contribution is signed off by its author (`--range main..HEAD`; CONTRIBUTING.md).',
  },
  'check:telemetry': {
    group: 'gate',
    doc: 'No analytics endpoint, vendor host, beacon or OTel exporter in the source (`--dist <dir>` scans a built bundle).',
  },
  'check:openapi': { group: 'gate', doc: 'The committed OpenAPI file matches the contract.' },
  'check:licenses': { group: 'gate', doc: 'Every dependency’s licence is on the allow-list; the notices are current.' },
  'check:crates': { group: 'gate', doc: 'Every Rust crate in the lockfile is older than the minimum release age.' },
  'check:size': { group: 'gate', doc: 'The built bundles fit their budgets (`config/budgets.ts`).' },
  'check:vitals': {
    group: 'gate',
    doc: 'Builds for the web and measures load and navigation vitals against budgets.',
    heavy: true,
  },
  affected: {
    group: 'gate',
    doc: 'Maps a change (`git diff <base>...HEAD` plus the working tree) to the tests, specs, checks, crates and platform shards it needs, without running them (`--json`, `--why <file>`).',
  },
  'check:threads': { group: 'gate', doc: 'Nothing heavy is bundled on the UI thread (worker boundaries hold).' },
  'check:bundles': {
    group: 'gate',
    doc: 'Builds the e2e and web bundles, then checks thread boundaries and sizes.',
    heavy: true,
  },
  'check:generators': {
    group: 'gate',
    doc: 'Runs every generator and remover on copies of the repo and proves the result passes the gates.',
    heavy: true,
  },
  'check:capabilities': {
    group: 'gate',
    doc: 'Flips every capability switch on a copy and runs its owner’s tests and the typecheck.',
    heavy: true,
  },
  'check:rebrand': {
    group: 'gate',
    doc: 'Boots the app under a test brand and checks nothing of the old brand shows.',
    heavy: true,
  },
  'check:backend': {
    group: 'gate',
    doc: 'Probes a running backend against the contract (`pnpm check:backend --url …`).',
  },
  'check:links': { group: 'gate', doc: 'Every link of the site resolves.' },
  'check:host': {
    group: 'gate',
    doc: 'Every gate that runs on the host, then the browser, e2e, rebrand and perf suites.',
    heavy: true,
  },
  'check:containers': {
    group: 'gate',
    doc: 'The container builds and their checks (`docker/run.sh check`).',
    heavy: true,
  },
  check: { group: 'gate', doc: 'Everything: `pnpm check:host`, then `pnpm check:containers`.', heavy: true },

  // ── Generators ──
  'new:feature': {
    group: 'generate',
    doc: 'Scaffolds a tab: folder, manifest, route, copy, API, mock, tests, map card.',
  },
  'new:endpoint': { group: 'generate', doc: 'Adds an endpoint to a feature’s API: contract, both backends, docs row.' },
  'new:component': {
    group: 'generate',
    doc: 'Scaffolds a UI library component with its props, CSS, test and specimen.',
  },
  'feature:remove': { group: 'generate', doc: 'Removes a tab and everything it owns (files, lines, docs, map card).' },
  'workbench:place': {
    group: 'generate',
    doc: 'Moves a workbench module (lab, owner, tab, settings, admin, off): rewrites its config/workbench.ts line; old addresses redirect.',
  },
  'component:remove': { group: 'generate', doc: 'Removes a UI library component and its references.' },
  'docs:gen': { group: 'generate', doc: 'Regenerates every generated doc: the bible’s tables and the system map.' },
  'contract:openapi': { group: 'generate', doc: 'Regenerates the OpenAPI file from the contract.' },
  'licenses:gen': {
    group: 'generate',
    doc: 'Regenerates the third-party notices of each shipped artifact (the app, the reference backend).',
  },
  'licenses:report': { group: 'generate', doc: 'Prints every dependency with its licence.' },
  'build:email': { group: 'generate', doc: 'Renders the transactional email templates for the backend.' },
  'app-links': { group: 'generate', doc: 'Prints the universal-link and app-link files for the brand.' },
  'handoff:scorecard': {
    group: 'generate',
    doc: 'Regenerates the hand-off scorecard from the proof rounds’ result files (`docs/handoff/results`).',
  },

  // ── Brand ──
  'brand:sync': {
    group: 'brand',
    doc: 'Writes the brand into the files that cannot import it (Tauri config, icons, manifest).',
  },
  'brand:check': {
    group: 'brand',
    doc: 'The brand is synced, passes its audit (contrast, sizes), and its variants are valid.',
  },
  'brand:env': { group: 'brand', doc: 'Prints the brand as environment variables (CI, deploy scripts).' },
  'brand:variants': { group: 'brand', doc: 'Lists the saved brand variants.' },
  'brand:use': { group: 'brand', doc: 'Previews a saved variant as the brand.' },
  'brand:promote': { group: 'brand', doc: 'Makes a saved variant the brand.' },

  // ── Builds ──
  'build:web': { group: 'build', doc: 'The production web build (typecheck first).', heavy: true },
  'build:tauri': { group: 'build', doc: 'The web build the desktop app bundles.', heavy: true },
  'build:e2e': { group: 'build', doc: 'The build the e2e suite runs (dev surfaces and test hooks on).', heavy: true },
  'build:hub': { group: 'build', doc: 'The build AutoHUB’s cuck plugin frames (dist/hub).', heavy: true },
  'tauri:build': { group: 'build', doc: 'The desktop app installers for this OS.', heavy: true },
  'site:build': { group: 'build', doc: 'Builds the site and checks its budgets.', heavy: true },
  'cli:build': { group: 'build', doc: 'Bundles the CLI into one file.' },

  // ── Release ──
  change: { group: 'release', doc: 'Records a change for the next release notes.' },
  'release:status': { group: 'release', doc: 'Shows the pending changes and the next version.' },
  'release:version': { group: 'release', doc: 'Bumps the version from the pending changes.' },
  'release:notes': { group: 'release', doc: 'Writes the release notes from the pending changes.' },
  'release:check': { group: 'release', doc: 'Checks a release tag matches the version.' },
  sbom: { group: 'release', doc: 'Writes the software bill of materials.' },

  // ── Workspace packages ──
  'packages/cli#build': {
    group: 'packages',
    doc: 'The CLI bundled into one file (the root’s `pnpm cli:build` runs it).',
  },
  'packages/cli#test': { group: 'packages', doc: 'The CLI’s tests (also part of `pnpm test`).' },
  'packages/sdk#test': { group: 'packages', doc: 'The SDK’s tests (also part of `pnpm test`).' },
  'packages/tool-host#test': { group: 'packages', doc: 'The tool host’s tests (also part of `pnpm test`).' },
  'packages/agent-runtime#build': {
    group: 'packages',
    doc: 'Builds the package to JavaScript and declarations (`dist/`) for the private registry.',
  },
  'packages/agent-runtime#prepack': { group: 'packages', doc: 'Runs the build before `npm pack` or a publish.' },
  'packages/model-routing#build': {
    group: 'packages',
    doc: 'Builds the package to JavaScript and declarations (`dist/`) for the private registry.',
  },
  'packages/model-routing#prepack': { group: 'packages', doc: 'Runs the build before `npm pack` or a publish.' },
  'packages/tool-host#build': {
    group: 'packages',
    doc: 'Builds the package to JavaScript and declarations (`dist/`) for the private registry.',
  },
  'packages/tool-host#prepack': { group: 'packages', doc: 'Runs the build before `npm pack` or a publish.' },
  'packages/sdk#build:hub': {
    group: 'packages',
    doc: 'Builds `@cuckcode/sdk/hub` (the hub link) to JavaScript and declarations (`dist/hub`).',
  },
  'packages/sdk#prepack': { group: 'packages', doc: 'Runs `build:hub` before `npm pack` or a publish.' },
  'packages/tool-host#conformance': {
    group: 'packages',
    doc: 'The tool-host conformance suite, against the Node host.',
  },
  'site#dev': { group: 'packages', doc: 'The site’s dev server (the root’s `pnpm site:dev`).' },
  'site#build': {
    group: 'packages',
    doc: 'Builds the site, then checks its page budgets (the root’s `pnpm site:build`).',
  },
  'site#preview': { group: 'packages', doc: 'Serves the built site (the root’s `pnpm site:preview`).' },
  'site#check:links': { group: 'packages', doc: 'Every link of the site resolves (the root’s `pnpm check:links`).' },
  'site#test:smoke': { group: 'packages', doc: 'The site’s Playwright smoke tests (the root’s `pnpm site:smoke`).' },
};
