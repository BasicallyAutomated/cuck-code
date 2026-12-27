/**
 * The tables `pnpm affected` reads: which files feed which test project, check and platform. Kept here, away from
 * the graph, so a reviewer sees every rule in one place. scripts/affected.test.ts proves the vitest globs still
 * match vitest.config.ts and that every Playwright spec maps to an area that exists.
 */

/** A vitest project as vitest.config.ts declares it: what it runs, and the files every one of its tests loads. */
export interface VitestProject {
  readonly name: 'node' | 'unit' | 'server' | 'browser';
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  /** setupFiles / globalSetup: an implicit import of every test in the project. */
  readonly setup: readonly string[];
  /** Runs in `pnpm test` (node, unit) or needs more than a Node process (an engine on a SQLite file, a browser). */
  readonly heavy: boolean;
}

export const VITEST_PROJECTS: readonly VitestProject[] = [
  {
    name: 'node',
    include: [
      'tools/**/*.test.ts',
      'scripts/**/*.test.ts',
      'brand/**/*.test.ts',
      'config/**/*.test.ts',
      'tests/node/**/*.test.ts',
      'site/**/*.test.ts',
      'packages/**/*.test.{ts,tsx}',
    ],
    exclude: ['packages/{ui,chat-ui}/**', '**/node_modules/**'],
    setup: [],
    heavy: false,
  },
  {
    name: 'unit',
    include: [
      'src/**/*.test.{ts,tsx}',
      'packages/{ui,chat-ui}/src/**/*.test.{ts,tsx}',
      'tests/unit/**/*.test.{ts,tsx}',
    ],
    exclude: ['{src,packages/ui/src,packages/chat-ui/src}/**/*.browser.test.{ts,tsx}'],
    setup: ['tests/setup/unit.ts'],
    heavy: false,
  },
  {
    name: 'server',
    include: ['server/**/*.test.ts'],
    exclude: [],
    setup: [],
    heavy: true,
  },
  {
    name: 'browser',
    include: [
      'tests/browser/**/*.test.{ts,tsx}',
      'src/**/*.browser.test.{ts,tsx}',
      'packages/{ui,chat-ui}/src/**/*.browser.test.{ts,tsx}',
    ],
    exclude: [],
    setup: ['tests/setup/browser.ts', 'tests/setup/browser-deps.ts'],
    heavy: true,
  },
];

/**
 * What vitest loads before any test: its config, and everything that config imports (vite.config.ts, the Vite
 * plugins and the scripts/lib modules they use). A broken file there fails every test, and a changed plugin changes
 * every transform, so a change in that closure selects every project in full. The data the plugins read (src/,
 * config/, brand/, licenses/) is left out: tests reach it through the ordinary graph.
 */
export const VITEST_CONFIG_ROOTS = ['vitest.config.ts'] as const;
export const VITEST_CONFIG_DATA = [
  'src/**',
  'packages/{ui,chat-ui}/src/**',
  'config/**',
  'brand/**',
  'licenses/**',
  // The browser project's dependency list (its optimizeDeps): a setup file of that project only, so its tests reach
  // it through the setup edges (VITEST_PROJECTS), not every project through the config.
  'tests/setup/browser-deps.ts',
] as const;
/** Changes every project in full besides that closure: the toolchain itself. */
export const VITEST_GLOBAL = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'patches/**',
  'tsconfig*.json',
] as const;

/** The Playwright suite. */
export const E2E_DIR = 'tests/e2e';
/**
 * The app's build inputs beyond its import graph: the Vite config with everything it imports (BUILD_CONFIG_ROOTS,
 * walked: config/csp.ts, config/features.ts, config/capabilities.ts and the others it imports are in it), the HTML
 * entry, public assets, the brand and the Vite plugins. A change here changes every page.
 *
 * config/ is not global as a folder: a config file the build or the app imports is in that closure or on the app's
 * own graph (the boot path, a tab's area), and config/budgets.ts belongs to bundles and vitals only (BUNDLE_INPUTS,
 * VITALS_INPUTS). A config file nothing imports (its reader unknown to the graph) still counts as global:
 * BUILD_GLOBAL_UNREAD. Test files are never build inputs (BUILD_NOT_INPUTS).
 */
export const BUILD_CONFIG_ROOTS = ['vite.config.ts'] as const;
export const BUILD_GLOBAL = [
  'index.html',
  'public/**',
  'brand/**',
  'tools/vite-plugin-*/**',
  'package.json',
  'pnpm-lock.yaml',
  'patches/**',
] as const;
/** Global when no file imports it: its reader is not on the graph, so assume the build. */
export const BUILD_GLOBAL_UNREAD = ['config/**'] as const;
/** Never a build input, wherever it sits (a brand or config test is a vitest file). */
export const BUILD_NOT_INPUTS = ['**/*.test.{ts,tsx}', '**/*.browser.test.{ts,tsx}'] as const;
/** The e2e suite's own config, walked like the build's: every spec runs through it. */
export const E2E_CONFIG_ROOTS = ['playwright.config.ts', 'tests/e2e/global-setup.ts', 'tests/e2e/fixtures.ts'] as const;

/**
 * A spec's area when its file name is not a tab (src/features/<id>) or a folder of src/app: what the spec drives.
 * Anything left unmapped falls back to `shell` (src/app/shell), which the boot path reaches anyway.
 */
export const E2E_AREA_OVERRIDES: Readonly<Record<string, readonly string[]>> = {
  account: ['feature:settings'],
  palette: ['ui:CommandPalette', 'app:shell'],
  locale: ['app:i18n'],
  'pseudo-locale': ['app:i18n'],
  'offline-shell': ['app:offline'],
  notifications: ['app:shell'],
  theme: ['app:personalize'],
  invite: ['app:orgs'],
};

/** Folder of the e2e suite → the area its specs drive. */
export const E2E_FOLDER_AREAS: Readonly<Record<string, readonly string[]>> = {
  chat: ['feature:chat'],
  gallery: ['feature:dev-gallery'],
  rebrand: ['brand'],
};

/** Where an area's code starts (its forward closure, dynamic imports included, is what the area can break on). */
export function areaRoots(area: string): string | null {
  const [kind, id] = area.split(':');
  if (area === 'shell') return 'src/app/shell/';
  if (area === 'brand') return 'brand/';
  if (id === undefined || id === '') return null;
  if (kind === 'feature') return `src/features/${id}/`;
  if (kind === 'app') return `src/app/${id}/`;
  if (kind === 'ui') return `packages/ui/src/${id}/`;
  return null;
}

/** A check the gate runs, and the files whose change makes it due. */
export interface CheckRule {
  readonly name: string;
  readonly command: string;
  /** Globs over repo-relative paths; `**` = any change at all. */
  readonly inputs: readonly string[];
  /** Several GB, or a browser, a container or a long run: never part of a T0. */
  readonly heavy: boolean;
  /** Part of `pnpm check:static` (the cheap set). */
  readonly static?: boolean;
  readonly why: string;
}

const CODE = '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}';
const LOCKS = ['package.json', '**/package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];

export const CHECK_RULES: readonly CheckRule[] = [
  // ── check:static, each step on its own ──
  {
    name: 'typecheck',
    command: 'pnpm typecheck',
    inputs: ['**/*.{ts,tsx,mts,cts}', '**/tsconfig*.json', ...LOCKS],
    heavy: false,
    static: true,
    why: 'TypeScript sources or a tsconfig',
  },
  {
    name: 'lint',
    command: 'pnpm lint',
    inputs: [
      CODE,
      'eslint.config.js',
      'tools/eslint-plugin-local/**',
      // The type-aware rules read the TypeScript programs: a tsconfig or a patched dependency changes them.
      'tsconfig*.json',
      '**/tsconfig*.json',
      'patches/**',
      ...LOCKS,
    ],
    heavy: false,
    static: true,
    why: 'code or the lint rules',
  },
  {
    name: 'lint:css',
    command: 'pnpm lint:css',
    inputs: ['src/**/*.css', 'stylelint.config.js', 'tools/stylelint-plugin-local/**', 'brand/**'],
    heavy: false,
    static: true,
    why: 'CSS, the brand tokens or the Stylelint rules',
  },
  { name: 'format:check', command: 'pnpm format:check', inputs: ['**'], heavy: false, static: true, why: 'any file' },
  {
    name: 'brand:check',
    command: 'pnpm brand:check',
    inputs: ['**'],
    heavy: false,
    static: true,
    why: 'the brand audit scans every file for brand literals',
  },
  {
    name: 'check:crates',
    command: 'pnpm check:crates',
    inputs: ['src-tauri/Cargo.lock', 'scripts/crate-age-allow.json', 'scripts/check-crate-age.ts'],
    heavy: false,
    static: true,
    why: 'the Cargo lockfile or its age allowlist',
  },
  {
    name: 'check:licenses',
    command: 'pnpm check:licenses',
    inputs: [
      ...LOCKS,
      'src-tauri/Cargo.lock',
      'src-tauri/**/Cargo.toml',
      'config/licenses.ts',
      'licenses/**',
      '**/THIRD-PARTY-NOTICES.txt',
      'scripts/licenses.ts',
      'scripts/lib/notices.ts',
      'scripts/lib/spdx.ts',
    ],
    heavy: false,
    static: true,
    why: 'a lockfile, a manifest or the licence policy',
  },
  {
    name: 'check:docs',
    command: 'pnpm check:docs',
    inputs: ['**'],
    heavy: false,
    static: true,
    why: 'the docs and the generated map reference files, exports and scripts anywhere in the tree',
  },
  {
    name: 'check:icons',
    command: 'pnpm check:icons',
    inputs: ['packages/ui/src/Icon/**', 'brand/**', 'scripts/check-icons.ts', 'docs/design-bible/07-graphics.md'],
    heavy: false,
    static: true,
    why: 'the icon set or its grammar',
  },
  {
    name: 'check:locales',
    command: 'pnpm check:locales',
    inputs: ['src/copy/**', 'config/locales.ts', 'scripts/check-locales.ts'],
    heavy: false,
    static: true,
    why: 'a copy catalog or the locale list',
  },
  {
    name: 'check:openapi',
    command: 'pnpm check:openapi',
    inputs: ['src/api/**', 'docs/openapi.json', 'docs/api-contract.md', 'scripts/contract-openapi.ts', ...LOCKS],
    heavy: false,
    static: true,
    why: 'the API contract or its zod schemas',
  },
  {
    name: 'check:secrets',
    command: 'pnpm check:secrets',
    inputs: ['**'],
    heavy: false,
    static: true,
    why: 'any file may hold a secret',
  },
  {
    name: 'check:private-infra',
    command: 'pnpm check:private-infra',
    inputs: ['**'],
    heavy: false,
    static: true,
    why: 'any file may name a machine, a host or a private path (docs/release.md)',
  },
  {
    name: 'identifiers',
    command:
      "if git grep -n -I -E 'p[r]ivateone|p[r]ivatetwo|p[r]ivatethree|p[r]ivatefour|p[r]ivatefive|192\\.168\\.' -- ':!docs/' ':!LEDGER.md' ':!LICENSE' ':!NOTICE' ':!scripts/private-infra.local.json'; then exit 1; fi",
    inputs: ['**'],
    heavy: false,
    why: 'any file may carry a private name',
  },
  // ── the rest of the gate ──
  {
    name: 'check:backend',
    command: 'pnpm check:backend --mock --writes',
    inputs: ['scripts/check-backend/**', 'scripts/mock-server/**'],
    heavy: false,
    why: 'the conformance kit or the mock backend it runs against (plus their import graph)',
  },
  {
    name: 'conformance:rust',
    command: 'pnpm conformance:rust',
    inputs: [
      'src-tauri/tool-host/**',
      'packages/tool-host/**',
      'src-tauri/Cargo.lock',
      'src-tauri/Cargo.toml',
      'rust-toolchain.toml',
    ],
    heavy: true,
    why: 'the Rust tool host or the conformance suite it must pass',
  },
  {
    name: 'check:containers',
    command: 'pnpm check:containers',
    inputs: ['docker/**'],
    heavy: true,
    why: 'the builder images or their scripts',
  },
  {
    name: 'supply-chain',
    command: 'pnpm check:crates && bash scripts/ci-supply-chain.sh',
    inputs: [
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'package.json',
      'src-tauri/Cargo.lock',
      'src-tauri/Cargo.toml',
      '.cargo/lock-policy.toml',
      'scripts/deny.toml',
      'scripts/crate-age-allow.json',
      'scripts/ci-supply-chain.sh',
      'docs/ci.md',
    ],
    heavy: true,
    why: 'a lockfile or a supply-chain policy (docs/ci.md § Weekly)',
  },
];

/** check:generators is due on these, plus any file holding a `@gen` anchor (read from its text). */
export const GENERATOR_INPUTS = ['scripts/gen/**', 'config/features.ts'] as const;
/** check:capabilities runs in full on these (the repo's rule: the switches, or the check itself). */
export const CAPABILITY_INPUTS = [
  'config/capabilities.ts',
  'scripts/check-capabilities.ts',
  'tests/setup/capabilities.ts',
] as const;

/** Bundles, vitals and size: the app's build inputs beyond its import graph. */
export const BUNDLE_INPUTS = [
  'config/budgets.ts',
  'config/size-baseline.json',
  'scripts/check-size.ts',
  'scripts/check-thread-boundaries.ts',
  'scripts/lib/bundle-modules.ts',
] as const;
export const VITALS_INPUTS = ['tests/vitals/**', 'playwright.vitals.config.ts', 'config/budgets.ts'] as const;
export const REBRAND_INPUTS = [
  'brand/**',
  'tests/fixtures/brands/**',
  'tests/e2e/rebrand/**',
  'tools/vite-plugin-brand/**',
  'scripts/brand-*.ts',
  'scripts/lib/brand-*.ts',
] as const;
/** The specs `pnpm check:rebrand` runs (package.json), so a change selecting one of them selects the rebrand run. */
export const REBRAND_SPECS = ['tests/e2e/boot.spec.ts', 'tests/e2e/gallery/', 'tests/e2e/rebrand/'] as const;

/** Rust: a crate is touched by a file under its folder; the workspace files touch every crate. */
export const CARGO_WORKSPACE = 'src-tauri';
export const CARGO_GLOBAL = ['src-tauri/Cargo.lock', 'src-tauri/Cargo.toml', 'rust-toolchain.toml', '.cargo/**'];

/** The platform shards a change needs (DESIGN.md § Test tiers, T1). */
export const WINDOWS_INPUTS = [
  'src-tauri/**',
  'packages/tool-host/**',
  'rust-toolchain.toml',
  '.cargo/**',
  'docker/xwin-debian13/**',
] as const;
/** A file whose text names these needs Windows too (ConPTY and Job Objects live where they are used). */
export const WINDOWS_TEXT = /\bconpty\b|CreatePseudoConsole|job ?object|JOBOBJECT/i;
