/**
 * ESLint 10 flat config — the architecture's rules, enforced mechanically (lint, not discipline).
 *
 * Plain ESM on purpose: ESLint loads a .js config natively, and Node 24 strips types from the local
 * plugin and config/targets.ts it imports (no jiti, no unstable flag).
 *
 * Layers, in order:
 *  1. base: @eslint/js + typescript-eslint strict/stylistic (type-checked via the project service),
 *     eval family, strict whitespace, invisible/bidi characters;
 *  2. environments: browser / worker / node globals by path;
 *  3. React: hooks (compiler-ready), react-refresh, jsx-a11y-x strict (plus the two focus patterns the
 *     primitives own); eslint-plugin-compat against the engine floor in config/targets.ts;
 *  4. local rules (tools/eslint-plugin-local), scoped by path below — UI text, design values, native
 *     elements, route literals, brand imports through '#brand';
 *  5. restrictions: import boundaries (static AND dynamic import()), network/storage/scheduling APIs
 *     however they are reached, cross-engine bans, worker shape and XSS sinks — each its own
 *     `restrict/<name>` rule so path scopes never overwrite each other (see
 *     tools/eslint-plugin-local/restrictions.ts).
 */
import path from 'node:path';
import js from '@eslint/js';
import compat from 'eslint-plugin-compat';
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import reactHooks from 'eslint-plugin-react-hooks';
import { reactRefresh } from 'eslint-plugin-react-refresh';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { BROWSERSLIST } from './config/targets.ts';
import local, { restrictions } from './tools/eslint-plugin-local/index.ts';

const CODE = ['**/*.{js,mjs,cjs,ts,tsx}'];
// The app's source and the UI kits it is built from (packages/ui, packages/chat-ui: the same rules apply).
const KIT = 'packages/{ui,chat-ui}/src';
const SRC = ['src/**/*.{ts,tsx}', `${KIT}/**/*.{ts,tsx}`];
const SRC_TESTS = ['src/**/*.test.{ts,tsx}', `${KIT}/**/*.test.{ts,tsx}`];
/** Worker bundles: one self-contained file each, worker globals only. */
const WORKER_ENTRIES = ['src/**/*.worker.ts', 'src/api/worker/**/*.ts'];
const WORKER_CODE = [...WORKER_ENTRIES, 'src/workers/**/*.ts'];
/** The only worker modules that may `import()`: api.worker's fragment tables and the mock's first-send replies. */
const WORKER_LAZY_LOADERS = [
  'src/api/worker/mock/fragments.ts',
  'src/api/worker/http/routes.ts',
  'src/api/worker/mock-backend.ts',
];
// A wrapper module and its own unit test may touch the API it wraps.
const STORAGE_OWNERS = ['src/platform/**', 'src/lib/storage{,.test}.ts'];
const SCHEDULE_OWNERS = ['src/lib/schedule{,.test}.ts'];
// The two modules that resolve reduced motion: the root attribute's writer and the library's reader.
const MOTION_OWNERS = ['src/theme/personalize-controller{,.test}.ts', 'packages/ui/src/lib/motion{,.test}.ts'];
const NODE_CODE = [
  '*.{js,mjs,cjs,ts}',
  'tools/**/*.ts',
  'scripts/**/*.ts',
  'config/**/*.ts',
  'brand/**/*.ts',
  'tests/node/**/*.ts',
  'tests/e2e/**/*.ts',
  'tests/vitals/**/*.ts',
  'tests/native/**/*.ts',
  'site/**/*.ts',
  // The workspace packages (the tool host, the SDK): Node code, plus environment-neutral modules the api worker
  // also compiles (its typecheck catches a Node-only global there). The CLI's terminal UI is React (Ink): .tsx.
  'packages/**/*.{ts,tsx}',
  // The packages' build helper (packages/fix-dts-extensions.mjs).
  'packages/*.mjs',
  // The reference backend (docs/backend/README.md).
  'server/**/*.ts',
];

/** `/^(?:a|b)$/` for esquery attribute selectors. */
const exactly = (/** @type {readonly string[]} */ names) => `/^(?:${names.join('|')})$/`;

/**
 * Reading a global API as a property of ANY object — `window.fetch`, `(globalThis as T).fetch`,
 * `const g: T = globalThis; g.scheduler` (the typed-view idiom of src/lib/schedule.ts) — and by
 * destructuring. `delete self.fetch` (worker hardening) stays allowed.
 * @param {readonly string[]} names
 * @param {string} message
 */
const propertyAccess = (names, message) =>
  [
    `MemberExpression[computed=false]:not(UnaryExpression[operator='delete'] > MemberExpression) > Identifier.property[name=${exactly(names)}]`,
    `ObjectPattern > Property > Identifier.key[name=${exactly(names)}]`,
  ].map((selector) => ({ selector, message }));

/**
 * The same API named by a string: `window['fetch']`, `` window[`fetch`] ``, `'fetch' in window`,
 * `const { 'fetch': f } = globalThis`.
 * @param {readonly string[]} names
 * @param {string} message
 */
const stringAccess = (names, message) =>
  [
    `MemberExpression[computed=true]:not(UnaryExpression[operator='delete'] > MemberExpression) > Literal.property[value=${exactly(names)}]`,
    `MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0] > TemplateElement[value.cooked=${exactly(names)}]`,
    `BinaryExpression[operator='in'] > Literal.left[value=${exactly(names)}]`,
    `ObjectPattern > Property > Literal.key[value=${exactly(names)}]`,
  ].map((selector) => ({ selector, message }));

const NETWORK_APIS = ['fetch', 'EventSource', 'XMLHttpRequest', 'WebSocket'];
const STORAGE_APIS = ['localStorage', 'sessionStorage'];
const IDLE_APIS = ['requestIdleCallback', 'cancelIdleCallback'];
const WORKER_CONSTRUCTORS = ['Worker', 'SharedWorker'];
const HTML_PROPERTIES = ['innerHTML', 'outerHTML', 'srcdoc'];
/** Receivers that are documents: `document`, `doc`, `contentDocument`, `ownerDocument`, `iframeDocument`. */
const DOCUMENT_NAME = '/^(?:document|doc)$|Document$/';
const NETWORK_MESSAGE = 'Network access happens in the API worker (src/api/worker) behind ApiClient.';
const STORAGE_MESSAGE = 'Use platform.storage / src/lib/storage.ts (try/catch + validation, versioned keys).';
const SCHEDULER_MESSAGE = 'scheduler.* is missing on WebKit/Firefox; use yieldToMain() from src/lib/schedule.ts.';
const IDLE_MESSAGE = 'requestIdleCallback is missing on WebKit; use onIdle() from src/lib/schedule.ts.';
const UA_DATA_MESSAGE = 'navigator.userAgentData is Chromium-only; use src/lib/platform-detect.ts.';
const CLOSE_WATCHER_MESSAGE =
  'CloseWatcher is missing on WebKit/Firefox; dialogs and popups handle Escape through packages/ui/src.';
const REDUCED_MOTION_MESSAGE =
  "Reduced motion is the person's choice, else the OS: use usePrefersReducedMotion() / prefersReducedMotion() from packages/ui/src/lib/motion.ts.";
const XSS_MESSAGE = 'HTML-string sinks are banned (XSS). Render text, or markdown through the worker pipeline.';

export default defineConfig([
  globalIgnores(
    [
      'dist/',
      'coverage/',
      'node_modules/',
      'src-tauri/target/',
      'src-tauri/gen/',
      'artifacts/',
      'public/brand/',
      'playwright-report/',
      // Runs inside a packed download, beside files that exist only there (scripts/release-portable.ts).
      'packaging/portable/launch.mjs',
      'test-results/',
      // Claude Code agent worktrees (full repo copies) and local settings.
      '.claude/',
      // Plain-JS fixture app used by the brand plugin's build test (not part of any TS project).
      'tests/fixtures/**/*.js',
      // The static site's generated pages and build output.
      'site/.gen/',
      'site/dist/',
      // The CLI's build output (pnpm cli:build).
      'packages/*/dist/',
      // react-virtuoso with its one patch applied: upstream's built output, not our source.
      'packages/react-virtuoso/lib/',
      // Copies of machine scripts installed on the deploy machines (buildbox, apphost: private deploy notes, plain Node
      // outside every TS project).
      'docs/design/deploy/',
    ],
    'ignores',
  ),

  // ── 1. base ─────────────────────────────────────────────────────────────────────────────────────
  {
    name: 'base/plugins',
    plugins: { local },
    linterOptions: { reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' },
  },
  {
    name: 'base/typescript',
    files: CODE,
    extends: [js.configs.recommended, tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        // Root JS configs belong to no tsconfig; they get the Node settings of tsconfig.node.json. So do the
        // packages' build helper and the serve image's health check (one file each, outside every package).
        projectService: {
          allowDefaultProject: ['*.js', '*.mjs', 'packages/*.mjs', 'docker/serve/healthcheck.ts'],
          defaultProject: 'tsconfig.node.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
      // Eval family (the type-aware no-implied-eval replaces the core rule in strictTypeChecked).
      'no-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/no-implied-eval': 'error',
      // Trojan Source: irregular whitespace anywhere, plus invisible/bidi controls (local rule).
      'no-irregular-whitespace': [
        'error',
        { skipStrings: false, skipComments: false, skipRegExps: false, skipTemplates: false, skipJSXText: false },
      ],
      'local/no-invisible-characters': 'error',
      // `x!` is forbidden (no-non-null-assertion, strict); this stylistic rule asks for `x!` instead of `x as T`,
      // so the two would chase each other. Narrow with a check instead (tools/eslint-plugin-local/config.test.ts).
      '@typescript-eslint/non-nullable-type-assertion-style': 'off',
    },
  },

  {
    // The serve image's resolve hook imports the engine at its path inside the container (/app/engine/resolve.ts),
    // which no tsconfig here resolves: it is linted without type information.
    name: 'base/container-paths',
    files: ['docker/serve/register.ts'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // ── 2. environments ─────────────────────────────────────────────────────────────────────────────
  {
    name: 'env/browser',
    files: [...SRC, 'tests/unit/**/*.{ts,tsx}', 'tests/browser/**/*.{ts,tsx}', 'tests/setup/**/*.ts'],
    ignores: WORKER_ENTRIES,
    languageOptions: { globals: globals.browser },
  },
  { name: 'env/worker', files: WORKER_ENTRIES, languageOptions: { globals: globals.worker } },
  // The UI kits are browser code (env/browser), not the Node packages around them.
  { name: 'env/node', files: NODE_CODE, ignores: [`${KIT}/**`], languageOptions: { globals: globals.node } },

  // ── 3. React, accessibility, engine floor ───────────────────────────────────────────────────────
  {
    name: 'react/hooks',
    files: [...SRC, 'tests/unit/**/*.{ts,tsx}', 'tests/browser/**/*.{ts,tsx}', 'packages/cli/**/*.tsx'],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    name: 'react/refresh-a11y',
    files: ['src/**/*.tsx', `${KIT}/**/*.tsx`],
    extends: [reactRefresh.configs.vite(), jsxA11y.configs.strict],
  },
  {
    // Focus wiring is owned by the primitives (local/restricted-elements bans tabIndex / key handlers on
    // native elements everywhere else, packages/ui/src components included), and they implement two patterns
    // jsx-a11y does not model: the keyboard-scrollable region (axe scrollable-region-focusable; used by
    // CodeBlock and ScrollArea) and the APG feed, whose articles are focusable and handle Page Up/Down
    // (ChatTimeline, VirtualList). `tabpanel` matches jsx-a11y's own recommended config. Strict's other
    // options are repeated because flat config replaces a rule's options wholesale.
    name: 'react/a11y-primitives',
    files: ['packages/ui/src/primitives/**/*.tsx'],
    rules: {
      'jsx-a11y-x/no-noninteractive-tabindex': [
        'error',
        { tags: ['article'], roles: ['region', 'tabpanel', 'article'] },
      ],
      'jsx-a11y-x/no-noninteractive-element-interactions': [
        'error',
        {
          body: ['onError', 'onLoad'],
          iframe: ['onError', 'onLoad'],
          img: ['onError', 'onLoad'],
          article: ['onKeyDown'],
        },
      ],
      // The APG date picker grid is a native table with role="grid" (GridBase): its cells become gridcells.
      // jsx-a11y's recommended config allows exactly this; strict drops the exception.
      'jsx-a11y-x/no-noninteractive-element-to-interactive-role': ['error', { table: ['grid'] }],
    },
  },
  {
    name: 'compat/engine-floor',
    files: SRC,
    plugins: { compat },
    settings: { browsers: [...BROWSERSLIST] },
    rules: { 'compat/compat': 'error' },
  },

  // ── 4. local rules ──────────────────────────────────────────────────────────────────────────────
  {
    name: 'local/ui-text',
    files: SRC,
    ignores: ['src/copy/**', 'src/mocks/**', ...SRC_TESTS],
    rules: { 'local/no-literal-ui-text': 'error' },
  },
  {
    // Outside JSX too: any prose-like literal in the layers that render UI.
    name: 'local/ui-text-sentences',
    files: ['src/{features,app,theme,platform}/**/*.{ts,tsx}', `${KIT}/**/*.{ts,tsx}`],
    // The contract slice and the key-name table moved from src/api and src/lib (outside this rule): machine
    // diagnostics, example payloads and key names, not UI text.
    ignores: [
      ...SRC_TESTS,
      'packages/ui/src/contract/**',
      'packages/ui/src/lib/keyboard.ts',
      'packages/ui/src/adapters/conformance/**',
    ],
    rules: { 'local/no-literal-ui-text': ['error', { sentences: true }] },
  },
  {
    // Mocks and copy are data/text, not styling; tests assert concrete computed values.
    name: 'local/design-values',
    files: SRC,
    ignores: ['src/copy/**', 'src/mocks/**', ...SRC_TESTS],
    rules: { 'local/no-raw-design-values': 'error' },
  },
  {
    name: 'local/design-values-ui',
    files: [`${KIT}/**/*.{ts,tsx}`],
    ignores: SRC_TESTS,
    rules: { 'local/no-raw-design-values': ['error', { allowStyleAttribute: true }] },
  },
  { name: 'local/elements', files: SRC, rules: { 'local/restricted-elements': ['error', { scope: 'app' }] } },
  {
    name: 'local/elements-ui',
    files: [`${KIT}/**/*.{ts,tsx}`],
    rules: { 'local/restricted-elements': ['error', { scope: 'library' }] },
  },
  {
    name: 'local/elements-primitives',
    files: ['packages/ui/src/primitives/**/*.{ts,tsx}'],
    rules: { 'local/restricted-elements': ['error', { scope: 'primitives' }] },
  },
  {
    // One brand specifier, so BRAND_FILE can swap the brand everywhere. Resolved against the importing
    // file: only the root brand/ directory counts, not an unrelated src folder named brand.
    name: 'local/brand-imports',
    files: SRC,
    rules: {
      'local/no-path-imports': [
        'error',
        {
          directory: path.join(import.meta.dirname, 'brand'),
          root: import.meta.dirname,
          alias: '#brand',
          reason: 'honours BRAND_FILE',
          allowTypeImports: true,
        },
      ],
    },
  },
  {
    // Features are removable folders: none imports another, and the rest of src reaches one only through its
    // entry files (route.tsx = lazy route module, feature.ts = manifest). Shared code: packages/ui/src or src/app.
    name: 'local/feature-boundaries',
    files: SRC,
    rules: {
      'local/feature-boundaries': [
        'error',
        {
          directory: path.join(import.meta.dirname, 'src/features'),
          entries: ['route.tsx', 'feature.ts'],
          root: import.meta.dirname,
        },
      ],
    },
  },
  {
    name: 'local/route-literals',
    files: SRC,
    ignores: ['src/app/route-paths.ts', ...SRC_TESTS],
    rules: { 'local/no-route-literals': 'error' },
  },
  {
    // Diagnostics go through platform.log (structured, content-free); src/dev/** is dev-only tooling.
    name: 'console',
    files: SRC,
    ignores: ['src/dev/**'],
    rules: { 'no-console': 'error' },
  },

  // ── 5. restrictions ─────────────────────────────────────────────────────────────────────────────
  ...restrictions([
    // Import boundaries: each third-party UI/runtime package has exactly one owner.
    {
      name: 'base-ui-imports',
      kind: 'imports',
      files: SRC,
      ignores: [`${KIT}/**`],
      options: [
        {
          patterns: [
            {
              group: ['@base-ui/*'],
              message: 'Base UI is wrapped by the UI library; import components from @cuckcode/ui instead.',
            },
          ],
        },
      ],
    },
    {
      // The kits are packages (A1.11): a host mounts them, and type-checks their source, without the app. No import
      // of the app's code, its brand, its generated virtual modules, its router or its server, types included: the
      // app types the kits name come from packages/ui/src/contract/app-contract.generated.ts (pnpm kit-contract).
      name: 'kit-portable-imports',
      kind: 'imports',
      files: [`${KIT}/**/*.{ts,tsx}`],
      ignores: [`${KIT}/**/*.test.{ts,tsx}`, `${KIT}/**/*.browser.test.{ts,tsx}`, 'packages/ui/src/brand-link.ts'],
      options: [
        {
          patterns: [
            {
              group: ['**/src/**', '**/server{,/**}', '**/brand/**', '**/config/**', '#brand', 'virtual:*'],
              allowTypeImports: false,
              message:
                "The UI kits import none of the app's code, brand or generated modules: take it through an adapter (packages/ui/src/adapters), move the code into the kit, or (a contract type) add it to KIT_CONTRACT_TYPES in scripts/kit-contract-types.ts.",
            },
          ],
          paths: ['react-router', 'react-router/dom'].map((name) => ({
            name,
            message: 'The kits import no router: links go through packages/ui/src/adapters/router.ts.',
          })),
        },
      ],
    },
    {
      name: 'router-link-imports',
      kind: 'imports',
      files: SRC,
      ignores: ['packages/ui/src/Link/**', 'packages/ui/src/NavItem/**'],
      options: [
        {
          paths: ['react-router', 'react-router/dom'].map((name) => ({
            name,
            importNames: ['Link', 'NavLink', 'Form'],
            message: 'Router links render raw <a>/<form>; use Link / NavItem from @cuckcode/ui.',
          })),
        },
      ],
    },
    {
      name: 'icon-imports',
      kind: 'imports',
      files: SRC,
      ignores: ['packages/ui/src/Icon/registry.ts'],
      options: [
        {
          patterns: [
            {
              group: ['lucide-react', 'lucide-react/*'],
              message: 'Icons come from the registry (packages/ui/src/Icon/registry.ts); render <Icon name="…" />.',
            },
          ],
        },
      ],
    },
    {
      // The 3D engine is one lazy chunk (packages/ui/src/ThreeD/runtime.ts): an import of three or @react-three/* anywhere
      // else would pull it into the entry or a route's chunk.
      name: 'three-imports',
      kind: 'imports',
      files: SRC,
      ignores: ['packages/ui/src/ThreeD/**'],
      options: [
        {
          patterns: [
            {
              group: ['three', 'three/*', '@react-three/*'],
              message:
                '3D goes through Scene3D / ModelViewer (packages/ui/src/ThreeD, a lazy chunk); never import three here.',
            },
          ],
        },
      ],
    },
    {
      name: 'virtuoso-imports',
      kind: 'imports',
      files: SRC,
      // Library tests may wrap a virtualized component in Virtuoso's jsdom mock context (VirtuosoMockContext).
      ignores: [
        'packages/ui/src/VirtualList/**',
        'packages/ui/src/Code/VirtualTree/**',
        // The one chat transcript engine (one-chat step 13, owner-approved 2026-12-09): its long form virtualizes.
        'packages/chat-ui/src/ChatTranscript/**',
        `${KIT}/**/*.test.tsx`,
      ],
      options: [
        {
          patterns: [
            {
              group: ['react-virtuoso', 'react-virtuoso/*'],
              message:
                'Virtualization goes through VirtualList, VirtualTree (packages/ui/src) or ChatTranscript (packages/chat-ui); nothing in src/features uses Virtuoso directly.',
            },
          ],
        },
      ],
    },
    {
      // The one public UI component that takes `style` (Virtuoso positions its scroller): only the two
      // virtualizer owners may render it, so it cannot become a feature's restyled scroller or click target.
      name: 'scroll-viewport-imports',
      kind: 'imports',
      files: SRC,
      ignores: [`${KIT}/**`],
      options: [
        {
          patterns: [
            {
              regex: '(?:^|/)ui(?:/index(?:\\.tsx?)?)?$',
              importNames: ['ScrollAreaViewport'],
              message:
                'Virtualizer scroller only (VirtualList and the transcript engines); use ScrollArea or VirtualList.',
            },
            {
              group: ['**/ScrollArea/ScrollAreaViewport', '**/ScrollArea/ScrollAreaViewport.tsx'],
              message:
                'Virtualizer scroller only (VirtualList and the transcript engines); use ScrollArea or VirtualList.',
            },
          ],
        },
      ],
    },
    {
      name: 'tauri-imports',
      kind: 'imports',
      files: SRC,
      ignores: ['src/platform/tauri/**'],
      options: [
        {
          patterns: [
            {
              group: ['@tauri-apps/*'],
              message: 'Tauri APIs live behind the platform adapter (src/platform/tauri); use getPlatform().',
            },
          ],
        },
      ],
    },
    {
      // Parsing/highlighting/validation stay off the UI thread and out of the main bundle graph.
      // Type-only imports are erased, so they cannot pull a package into the bundle.
      name: 'main-thread-parser-imports',
      kind: 'imports',
      files: [...SRC, 'config/**/*.ts'],
      ignores: [...WORKER_CODE, ...SRC_TESTS],
      options: [
        {
          patterns: [
            {
              group: [
                'unified',
                'remark-*',
                'rehype-*',
                'mdast-*',
                'micromark*',
                'katex',
                'katex/*',
                'lowlight',
                'lowlight/*',
                'highlight.js',
                'highlight.js/*',
                'hast-util-*',
                '!hast-util-to-jsx-runtime',
                'zod',
                'zod/*',
              ],
              allowTypeImports: true,
              message:
                'Parser/highlighter/validation packages run only in workers (src/workers, src/api/worker), brand/, tools/, scripts/ and tests.',
            },
          ],
        },
      ],
    },
    {
      name: 'svg-imports',
      kind: 'imports',
      files: SRC,
      ignores: [`${KIT}/**`],
      options: [
        {
          patterns: [
            { group: ['*.svg', '*.svg?*'], message: 'SVG assets are rendered by the UI library (Icon, BrandMark).' },
          ],
        },
      ],
    },

    // Network and storage APIs: the API worker and the platform adapter own them. Bare globals via
    // no-restricted-globals; property access through any object (typed views of globalThis included),
    // computed access and destructuring via syntax selectors.
    {
      name: 'network-globals',
      kind: 'globals',
      files: SRC,
      ignores: ['src/api/worker/**', 'src/platform/**'],
      options: NETWORK_APIS.map((name) => ({ name, message: NETWORK_MESSAGE })),
    },
    {
      name: 'network-members',
      kind: 'syntax',
      files: SRC,
      ignores: ['src/api/worker/**', 'src/platform/**'],
      // Deleting them (markdown.worker hardening) is allowed; reading/calling them is not.
      options: [...propertyAccess(NETWORK_APIS, NETWORK_MESSAGE), ...stringAccess(NETWORK_APIS, NETWORK_MESSAGE)],
    },
    {
      name: 'storage-globals',
      kind: 'globals',
      files: SRC,
      ignores: STORAGE_OWNERS,
      options: STORAGE_APIS.map((name) => ({ name, message: STORAGE_MESSAGE })),
    },
    {
      name: 'storage-members',
      kind: 'syntax',
      files: SRC,
      ignores: STORAGE_OWNERS,
      options: [...propertyAccess(STORAGE_APIS, STORAGE_MESSAGE), ...stringAccess(STORAGE_APIS, STORAGE_MESSAGE)],
    },

    // Cross-engine bans: APIs missing on the WebKit floor (Safari 17.5 / WebKitGTK 2.50).
    {
      name: 'scheduling-apis',
      kind: 'syntax',
      files: SRC,
      ignores: SCHEDULE_OWNERS,
      options: [
        { selector: `Identifier[name=${exactly(IDLE_APIS)}]`, message: IDLE_MESSAGE },
        ...stringAccess(IDLE_APIS, IDLE_MESSAGE),
        ...propertyAccess(['scheduler'], SCHEDULER_MESSAGE),
        ...stringAccess(['scheduler'], SCHEDULER_MESSAGE),
      ],
    },
    {
      name: 'scheduling-globals',
      kind: 'globals',
      files: SRC,
      ignores: SCHEDULE_OWNERS,
      options: [{ name: 'scheduler', message: SCHEDULER_MESSAGE }],
    },
    {
      name: 'ua-client-hints',
      kind: 'syntax',
      files: SRC,
      options: [
        { selector: "Identifier[name='userAgentData']", message: UA_DATA_MESSAGE },
        ...stringAccess(['userAgentData'], UA_DATA_MESSAGE),
      ],
    },
    {
      name: 'cross-engine-apis',
      kind: 'syntax',
      files: SRC,
      options: [
        { selector: "Identifier[name='CloseWatcher']", message: CLOSE_WATCHER_MESSAGE },
        ...stringAccess(['CloseWatcher'], CLOSE_WATCHER_MESSAGE),
        {
          // Native elements only: a component prop named `command` (a command palette) is not the attribute.
          selector:
            'JSXOpeningElement[name.type="JSXIdentifier"][name.name=/^[a-z]/] > JSXAttribute[name.name=/^(?:commandfor|commandFor|command|closedby|closedBy)$/]',
          message:
            'Invoker commands / closedby are missing on the WebKit floor; use packages/ui/src Dialog/Menu/Popover.',
        },
        {
          selector: "JSXAttribute[name.name='popover'][value.value='hint']",
          message: 'popover="hint" is missing on the WebKit floor; use packages/ui/src Tooltip/Popover.',
        },
        {
          selector:
            "CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^(?:commandfor|command|closedby)$/]",
          message:
            'Invoker commands / closedby are missing on the WebKit floor; use packages/ui/src Dialog/Menu/Popover.',
        },
        {
          selector: "AssignmentExpression[left.property.name='popover'][right.value='hint']",
          message: 'popover="hint" is missing on the WebKit floor; use packages/ui/src Tooltip/Popover.',
        },
      ],
    },

    // Workers load code on demand only through api.worker's fragment tables (src/api/worker/fragments.ts): the web
    // build fetches those modules as worker chunks, the desktop build inlines them (WebView2 hangs on chunk fetches
    // from packaged workers, vite.config.ts › worker), so every other worker module stays statically imported.
    {
      name: 'worker-lazy-modules',
      kind: 'syntax',
      files: WORKER_CODE,
      ignores: [...SRC_TESTS, ...WORKER_LAZY_LOADERS],
      options: [
        {
          selector: 'ImportExpression',
          message:
            'No dynamic import() in worker code outside the fragment tables (src/api/worker/fragments.ts): add the module to a table instead.',
        },
      ],
    },

    // Workers never load scripts by hand and never spawn workers themselves (they are spawned from the main thread).
    {
      name: 'worker-single-file',
      kind: 'syntax',
      files: WORKER_CODE,
      ignores: SRC_TESTS,
      options: [
        {
          selector: "CallExpression[callee.name='importScripts']",
          message: 'No importScripts(): workers are single-file bundles.',
        },
        ...[
          `NewExpression[callee.name=${exactly(WORKER_CONSTRUCTORS)}]`,
          `NewExpression > MemberExpression.callee[computed=false] > Identifier.property[name=${exactly(WORKER_CONSTRUCTORS)}]`,
          `NewExpression > MemberExpression.callee[computed=true] > Literal.property[value=${exactly(WORKER_CONSTRUCTORS)}]`,
        ].map((selector) => ({
          selector,
          message: 'Workers are spawned only from the main thread (no nested or shared workers).',
        })),
      ],
    },

    // XSS sinks (ported from the house lint config, widened): render user content as text / through the markdown
    // adapter. Model output is untrusted input, so every HTML-string entry point is closed, however spelled.
    {
      name: 'xss-sinks',
      kind: 'syntax',
      files: CODE,
      options: [
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML is banned (XSS). Render text.',
        },
        {
          // Identifier, quoted and computed keys: `{ dangerouslySetInnerHTML }`, `{ 'dangerouslySetInnerHTML': … }`.
          selector: "Property[key.name='dangerouslySetInnerHTML'], Property[key.value='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML is banned (XSS), including via spread props.',
        },
        {
          selector: `AssignmentExpression[left.property.name=${exactly(HTML_PROPERTIES)}]`,
          message: 'innerHTML/outerHTML/srcdoc assignment is banned (XSS).',
        },
        {
          selector: `AssignmentExpression[left.computed=true][left.property.value=${exactly(HTML_PROPERTIES)}]`,
          message: 'innerHTML/outerHTML/srcdoc assignment is banned (XSS).',
        },
        {
          // `Object.assign(el, { innerHTML })` and friends (reading via destructuring is fine).
          selector: `ObjectExpression > Property[key.name=${exactly(HTML_PROPERTIES)}], ObjectExpression > Property[key.value=${exactly(HTML_PROPERTIES)}]`,
          message: 'Setting innerHTML/outerHTML/srcdoc through an object is banned (XSS).',
        },
        {
          selector: 'JSXAttribute[name.name=/^(?:srcDoc|srcdoc)$/]',
          message: 'iframe srcDoc renders an HTML string (XSS); render content through packages/ui/src.',
        },
        {
          selector: String.raw`CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^(?:srcdoc|on\w+)$/i]`,
          message: 'Setting srcdoc / inline event-handler attributes is banned (XSS).',
        },
        {
          selector:
            'CallExpression[callee.property.name=/^(?:insertAdjacentHTML|setHTMLUnsafe|createContextualFragment|parseHTMLUnsafe)$/]',
          message: XSS_MESSAGE,
        },
        {
          selector: "CallExpression[callee.property.name='execCommand'][arguments.0.value=/^insertHTML$/i]",
          message: XSS_MESSAGE,
        },
        {
          // `document.write`, `doc.write`, `iframe.contentDocument.write`, `el.ownerDocument.writeln`.
          selector: `CallExpression[callee.property.name=/^(?:write|writeln)$/][callee.object.name=${DOCUMENT_NAME}], CallExpression[callee.property.name=/^(?:write|writeln)$/][callee.object.property.name=${DOCUMENT_NAME}]`,
          message: 'document.write is banned.',
        },
      ],
    },
    {
      // E2E specs reach the app only through the scenario fixture (tests/e2e/fixtures.ts `navigateToApp`): a bare
      // page.goto / page.reload waits for `load`, which Playwright's Firefox sometimes never reports. The harness
      // spec tests navigation itself (data: URLs, probe pages that are not the app).
      name: 'e2e-navigation',
      kind: 'syntax',
      files: ['tests/e2e/**/*.ts'],
      ignores: ['tests/e2e/fixtures.ts', 'tests/e2e/harness.spec.ts'],
      options: [
        {
          selector: "CallExpression[callee.object.name='page'][callee.property.name=/^(?:goto|reload)$/]",
          message:
            'Navigate with the scenario fixture (scenario.goto, scenario.gotoPath, scenario.reload): it waits for the app, not for `load`.',
        },
      ],
    },
    {
      // App code only: tests legitimately parse fixture / served markup to inspect it.
      name: 'xss-sinks-src',
      kind: 'syntax',
      files: SRC,
      ignores: SRC_TESTS,
      options: [
        {
          selector: "CallExpression[callee.property.name='parseFromString']",
          message:
            'DOMParser turns an HTML string into DOM (XSS once inserted); markdown goes through the worker pipeline.',
        },
        {
          // An alias hides document.write (and every other document sink) from the selectors in xss-sinks.
          selector:
            "VariableDeclarator > Identifier.init[name='document'], AssignmentExpression > Identifier.right[name='document']",
          message:
            'Do not alias `document`; it hides document.write and other sinks from lint. Use `document` directly.',
        },
      ],
    },
    {
      // Script-driven motion reads the resolved choice, never the OS query (CSS has the stylelint twin).
      name: 'reduced-motion-query',
      kind: 'syntax',
      files: SRC,
      ignores: MOTION_OWNERS,
      options: [
        { selector: 'Literal[value=/prefers-reduced-motion/]', message: REDUCED_MOTION_MESSAGE },
        { selector: 'TemplateElement[value.raw=/prefers-reduced-motion/]', message: REDUCED_MOTION_MESSAGE },
      ],
    },
  ]),
]);
