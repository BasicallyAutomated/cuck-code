import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeAffected, readCrates, specAreas, summary, type AffectedInput } from './affected.ts';
import { buildGraph, closure, readCodeImports, RUNTIME_EDGES, VIRTUAL_BRAND } from './lib/affected/graph.ts';
import { areaRoots, E2E_CONFIG_ROOTS, VITEST_PROJECTS } from './lib/affected/rules.ts';
import { GALLERY_SPEC, selectShards, T3_ONLY } from './lib/affected/shards.ts';
import { REPO_ROOT } from './lib/paths.ts';

/** A tree in memory: path → text. */
function tree(files: Readonly<Record<string, string>>): Pick<AffectedInput, 'files' | 'read' | 'root'> {
  return { root: '/fixture', files: Object.keys(files), read: (file) => files[file] ?? null };
}

const FIXTURE: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify({ name: 'fixture', imports: { '#brand': './brand/brand.config.ts' } }),
  'packages/sdk/package.json': JSON.stringify({ name: '@fx/sdk', exports: { '.': './src/index.ts' } }),
  'packages/sdk/src/index.ts': "export { low } from './low.ts';",
  'packages/sdk/src/low.ts': 'export const low = 1;',
  'packages/sdk/test/sdk.test.ts': "import { low } from '../src/index.ts';",
  'packages/cli/src/main.ts': "import { low } from '@fx/sdk';",
  'packages/cli/test/cli.test.ts': "import '../src/main.ts';",
  'packages/cli/test/types-only.test.ts': "import type { low } from '@fx/sdk';",
  'src/lib/far.ts': 'export const far = 2;',
  'src/lib/far.test.ts': "import { far } from './far.ts';",
  'src/main.tsx': "import './app/shell/Shell.tsx'; import brand from '#brand';",
  'src/app/shell/Shell.tsx': "export const routes = [() => import('../../features/lab/route.tsx')];",
  'src/features/lab/route.tsx': "import { far } from '../../lib/far.ts';",
  'src/features/lab/only-lab.ts': 'export const x = 1;',
  'src/features/lab/route.test.tsx': "import './only-lab.ts';",
  'brand/brand.config.ts': 'export default {};',
  'index.html': '<script type="module" src="/src/main.tsx"></script>',
  'tests/setup/unit.ts': "import './helpers.ts';",
  'tests/setup/helpers.ts': 'export {};',
  'tests/e2e/boot.spec.ts': '',
  'tests/e2e/shell/lab.spec.ts': '',
  'tests/e2e/shell/sidebar.spec.ts': '',
  'vitest.config.ts': "import config from './vite.config.ts'; import { DEPS } from './tests/setup/browser-deps.ts';",
  'tests/setup/browser-deps.ts': "import '../../config/features.ts'; export const DEPS = [];",
  'tests/setup/browser.ts': '',
  'tests/browser/lab.test.tsx': "import '../../src/features/lab/only-lab.ts';",
  'config/features.ts': "export const FEATURES = ['lab'];",
  'config/budgets.ts': 'export const BUDGETS = {};',
  'config/orphan.json': '{}',
  'scripts/check-size.ts': "import { BUDGETS } from '../config/budgets.ts';",
  'brand/brand.test.ts': "import brand from './brand.config.ts';",
  'server/core/db.ts': "import { low } from '@fx/sdk';",
  'server/core/db.test.ts': "import './db.ts';",
  'eslint.config.js': 'export default [];',
  'scripts/flaky-quarantine.json': '{}',
  'tests/e2e/gallery/gallery.spec.ts': '',
  'vite.config.ts': "import plugin from './tools/vite-plugin-x/index.ts';",
  'tools/vite-plugin-x/index.ts': "import { quote } from '../../scripts/lib/quote.ts';",
  'scripts/lib/quote.ts': 'export const quote = 1;',
  'scripts/where.ts': 'export const where = 1;',
  'scripts/where.test.ts': "import { where } from './where.ts';",
  'scripts/gen/new-feature.ts': 'export {};',
  'src/copy/en/index.ts': '// @gen:copy-imports\nexport {};',
  'docs/recipes/a.md': 'Above the `// @gen:capabilities` anchor (in a code span).',
  'config/capabilities.ts': 'export const CAPABILITIES = {};',
  'tests/unit/features/files/files.test.ts': "import '../../../../src/lib/far.ts';",
  'src-tauri/Cargo.toml':
    '[package]\nname = "app-shell"\n[workspace]\nmembers = [".", "tool-host"]\n[dependencies]\napp-tool-host = { path = "tool-host" }\n',
  'src-tauri/src/lib.rs': '',
  'src-tauri/tool-host/Cargo.toml': '[package]\nname = "app-tool-host"\n',
  'src-tauri/tool-host/src/pty.rs': '',
  'packages/tool-host/src/spawn.ts': '// Windows: a ConPTY when the host has one\nexport {};',
};

const affected = (changed: readonly string[], overrides: Readonly<Record<string, string>> = {}) =>
  computeAffected({ ...tree({ ...FIXTURE, ...overrides }), changed });

describe('readCodeImports', () => {
  it('reads static, type-only, dynamic, mocked, URL and glob imports', () => {
    const raws = readCodeImports(
      'src/a.ts',
      [
        "import { a } from './a.ts';",
        "import type { T } from './t.ts';",
        "import { type U } from './u.ts';",
        "export * from './e.ts';",
        "export type { V } from './v.ts';",
        "// import './commented.ts';",
        "const lazy = () => import('./lazy.ts');",
        "vi.mock('./mocked.ts');",
        "new Worker(new URL('./w.worker.ts', import.meta.url));",
        "const files = import.meta.glob('/help/*.md');",
      ].join('\n'),
    );
    expect(raws.map((raw) => `${raw.kind} ${raw.spec}`)).toEqual([
      'static ./a.ts',
      'type ./t.ts',
      'type ./u.ts',
      'static ./e.ts',
      'type ./v.ts',
      'dynamic ./lazy.ts',
      'static ./mocked.ts',
      'static ./w.worker.ts',
      'static /help/*.md',
    ]);
  });
});

describe('buildGraph', () => {
  it('resolves relative, root-relative, #imports, workspace packages and virtual:brand', () => {
    const { files, read, root } = tree({
      ...FIXTURE,
      'src/x.ts':
        "import '#brand'; import '@fx/sdk'; import 'virtual:brand-assets'; import 'react'; import '/src/lib/far.ts';",
    });
    const graph = buildGraph(root, files, read);
    expect(graph.deps.get('src/x.ts')?.map((edge) => edge.to)).toEqual([
      'brand/brand.config.ts',
      'packages/sdk/src/index.ts',
      VIRTUAL_BRAND,
      'src/lib/far.ts',
    ]);
    expect(graph.deps.get(VIRTUAL_BRAND)?.map((edge) => edge.to)).toEqual(['brand/brand.config.ts']);
  });

  it("resolves a workspace package's subpath pattern export (`./internal/*`) to the file it names", () => {
    const { files, read, root } = tree({
      ...FIXTURE,
      'packages/ui/package.json': JSON.stringify({
        name: '@fx/ui',
        exports: { '.': './src/index.ts', './code': './src/code.ts', './internal/*': './src/*' },
      }),
      'packages/ui/src/index.ts': 'export {};',
      'packages/ui/src/code.ts': 'export {};',
      'packages/ui/src/Button/Button.tsx': 'export {};',
      'src/y.ts': "import '@fx/ui'; import '@fx/ui/code'; import '@fx/ui/internal/Button/Button.tsx';",
    });
    expect(
      buildGraph(root, files, read)
        .deps.get('src/y.ts')
        ?.map((edge) => edge.to),
    ).toEqual(['packages/ui/src/index.ts', 'packages/ui/src/code.ts', 'packages/ui/src/Button/Button.tsx']);
  });

  it('follows a file named by path.join/resolve with literal segments (a bundle entry, a spawned script)', () => {
    const { files, read, root } = tree({
      'packages/cli/build.ts':
        "const HERE = import.meta.dirname; build({ entryPoints: [path.join(HERE, 'src/cli.ts')] });",
      'packages/cli/src/cli.ts': "import { low } from './low.ts';",
      'packages/cli/src/low.ts': '',
      'packages/cli/test/e2e.test.ts': "import { build } from '../build.ts';",
      'scripts/x.ts': "readFileSync(join(REPO_ROOT, 'packages', 'cli/src/low.ts')); join(base, name, 'x.ts');",
    });
    const graph = buildGraph(root, files, read);
    expect(graph.deps.get('packages/cli/build.ts')).toEqual([{ to: 'packages/cli/src/cli.ts', kind: 'path' }]);
    expect(graph.deps.get('scripts/x.ts')).toEqual([{ to: 'packages/cli/src/low.ts', kind: 'path' }]);
    expect(closure(['packages/cli/src/low.ts'], graph.importers, RUNTIME_EDGES, true)).toContain(
      'packages/cli/test/e2e.test.ts',
    );
  });

  it('a file read as text (path.join to HTML/JSON) depends on that file, not on what it links to', () => {
    const { files, read, root } = tree({
      'index.html': '<script type="module" src="/src/main.ts"></script>',
      'src/main.ts': '',
      'site/content.test.ts': "readFileSync(path.join(ROOT, 'index.html'), 'utf8');",
    });
    const graph = buildGraph(root, files, read);
    expect(graph.deps.get('site/content.test.ts')).toEqual([{ to: 'index.html', kind: 'read' }]);
    expect(closure(['index.html'], graph.importers, RUNTIME_EDGES, true)).toContain('site/content.test.ts');
    expect(closure(['src/main.ts'], graph.importers, RUNTIME_EDGES, true)).not.toContain('site/content.test.ts');
    expect(closure(['site/content.test.ts'], graph.deps, RUNTIME_EDGES)).toEqual(
      new Set(['site/content.test.ts', 'index.html']),
    );
  });

  it('keeps the literal path of an import whose file is gone, so its importers are still found', () => {
    const { files, read, root } = tree({ 'a.ts': "import './gone.ts';" });
    const graph = buildGraph(root, files, read);
    expect(closure(['gone.ts'], graph.importers, RUNTIME_EDGES, true)).toEqual(new Set(['gone.ts', 'a.ts']));
  });
});

describe('computeAffected: vitest', () => {
  it('selects the tests that reach a low-level module, across packages (the negative-control shape)', () => {
    const result = affected(['packages/sdk/src/low.ts']);
    expect(result.vitest.node.files).toEqual(['packages/cli/test/cli.test.ts', 'packages/sdk/test/sdk.test.ts']);
    expect(result.vitest.unit.files).toEqual([]);
    expect(result.e2e.files).toEqual([]);
  });

  it('leaves a test that only imports types alone (types are erased before a test runs)', () => {
    expect(affected(['packages/sdk/src/low.ts']).vitest.node.files).not.toContain(
      'packages/cli/test/types-only.test.ts',
    );
  });

  it("selects every test of a project when its setup file's imports change", () => {
    const result = affected(['tests/setup/helpers.ts']);
    expect(result.vitest.unit.files).toEqual([
      'src/features/lab/route.test.tsx',
      'src/lib/far.test.ts',
      'tests/unit/features/files/files.test.ts',
    ]);
    expect(result.vitest.node.files).toEqual([]);
  });

  it("selects everything when a file vitest's config imports changes", () => {
    const result = affected(['scripts/lib/quote.ts']);
    expect(result.vitest.node.all).toBe(true);
    expect(result.vitest.unit.all).toBe(true);
    expect(result.vitest.node.reasons).toEqual(['scripts/lib/quote.ts (vitest config)']);
    expect(result.e2e.all).toBe(true);
  });

  it('selects a changed test itself', () => {
    expect(affected(['scripts/where.test.ts']).vitest.node.files).toEqual(['scripts/where.test.ts']);
  });
});

describe('computeAffected: e2e', () => {
  it('selects every spec for a change on the boot path', () => {
    const result = affected(['src/app/shell/Shell.tsx']);
    expect(result.e2e.all).toBe(true);
    expect(result.e2e.files).toHaveLength(4);
  });

  it("selects a tab's spec for a change only that tab loads", () => {
    const result = affected(['src/features/lab/only-lab.ts']);
    expect(result.e2e.all).toBe(false);
    expect(result.e2e.files).toEqual(['tests/e2e/shell/lab.spec.ts']);
    expect(result.e2e.areas).toEqual(['feature:lab']);
  });

  it('maps a spec to its tab, a src/app folder, an override or the shell', () => {
    const features = new Set(['lab', 'chat']);
    const app = new Set(['help']);
    expect(specAreas('tests/e2e/shell/lab.spec.ts', features, app)).toEqual(['feature:lab']);
    expect(specAreas('tests/e2e/shell/lab.extra.spec.ts', features, app)).toEqual(['feature:lab']);
    expect(specAreas('tests/e2e/shell/help.spec.ts', features, app)).toEqual(['app:help']);
    expect(specAreas('tests/e2e/shell/palette.spec.ts', features, app)).toEqual(['ui:CommandPalette', 'app:shell']);
    expect(specAreas('tests/e2e/chat/agent.spec.ts', features, app)).toEqual(['feature:chat']);
    expect(specAreas('tests/e2e/shell/sidebar.spec.ts', features, app)).toEqual(['shell']);
    expect(specAreas('tests/e2e/boot.spec.ts', features, app)).toEqual(['shell']);
  });
});

describe('computeAffected: checks', () => {
  const names = (changed: readonly string[], overrides?: Readonly<Record<string, string>>) =>
    affected(changed, overrides).checks.map((check) => check.name);

  it('runs lint for what the type-aware rules read: a tsconfig anywhere, a patched dependency', () => {
    for (const file of ['tsconfig.json', 'packages/sdk/tsconfig.json', 'patches/x.patch'])
      expect(names([file]), file).toContain('lint');
  });

  it('runs check:capabilities in full only for the switches; a changed group test gets --only <group>', () => {
    expect(names(['config/capabilities.ts'])).toContain('check:capabilities');
    expect(names(['src/lib/far.ts'])).not.toContain('check:capabilities');
    expect(names(['tests/unit/features/files/files.test.ts'])).toContain('check:capabilities --only files');
  });

  it('runs check:generators for scripts/gen and for a code file holding a @gen anchor, not for prose naming one', () => {
    expect(names(['scripts/gen/new-feature.ts'])).toContain('check:generators');
    expect(names(['src/copy/en/index.ts'])).toContain('check:generators');
    expect(names(['docs/recipes/a.md'])).not.toContain('check:generators');
  });

  it('an unrelated change selects nothing heavy', () => {
    const result = affected(['docs/recipes/a.md']);
    expect(result.heavy).toBe(false);
    expect(result.checks.every((check) => !check.heavy)).toBe(true);
    expect(result.vitest.node.files).toEqual([]);
    expect(result.e2e.files).toEqual([]);
    expect(summary(result, 'test')).toContain('heavy           no');
  });
});

describe('computeAffected: the build inputs', () => {
  it('a config file something imports is not global; one nothing imports is (its reader is unknown)', () => {
    expect(affected(['config/budgets.ts']).e2e.all).toBe(false);
    expect(affected(['config/orphan.json']).e2e.all).toBe(true);
    expect(affected(['config/orphan.json']).e2e.reasons).toEqual([
      'config/orphan.json (read by no import: assumed a build input)',
    ]);
  });

  it('a test file under brand/ or config/ is no build input', () => {
    expect(affected(['brand/brand.test.ts']).e2e.all).toBe(false);
    expect(affected(['brand/brand.config.ts']).e2e.all).toBe(true);
  });

  it("the browser project's dependency list selects the browser tests only, not every project", () => {
    const result = affected(['tests/setup/browser-deps.ts']);
    expect(result.vitest.unit.all).toBe(false);
    expect(result.vitest.node.all).toBe(false);
    expect(result.vitest.browser.files).toEqual(['tests/browser/lab.test.tsx']);
  });
});

/** The shard names a change selects (scripts/lib/affected/shards.ts). */
const shardsFor = (changed: readonly string[]): string[] =>
  selectShards(affected(changed)).shards.map((shard) => shard.name);

describe('selectShards: a change selects only the shards whose inputs it touches', () => {
  it('prose: the fast static steps and the history scan, nothing else', () => {
    expect(shardsFor(['docs/recipes/a.md'])).toEqual(['static-fast', 'secrets']);
  });

  it("a unit test: the types, its lint part, that test and its capability group's flips; no browser, no build", () => {
    const selection = selectShards(affected(['tests/unit/features/files/files.test.ts']));
    expect(selection.shards.map((shard) => shard.name)).toEqual([
      'static-fast',
      'static-types',
      'lint-rest',
      'unit',
      'capabilities-*',
      'secrets',
    ]);
    expect(selection.unit).toEqual({ all: false, files: ['tests/unit/features/files/files.test.ts'] });
    expect(selection.capabilities?.all).toBe(false);
    expect(selection.capabilities?.groups).toContain('files');
    expect(selection.e2e).toBeNull();
  });

  it("a tab's own file: that tab's spec, its tests, the src lint part; not the gallery, not the server", () => {
    const selection = selectShards(affected(['src/features/lab/only-lab.ts']));
    const names = selection.shards.map((shard) => shard.name);
    expect(names).toContain('e2e-chromium-*');
    expect(names).toContain('lint-src');
    expect(names).toContain('browser-chromium');
    for (const absent of ['e2e-gallery-*', 'server', 'lint-server', 'lint-packages', 'generators-*'])
      expect(names).not.toContain(absent);
    expect(selection.e2e).toEqual({ all: false, specs: ['tests/e2e/shell/lab.spec.ts'] });
    expect(selection.unit).toEqual({ all: false, files: ['src/features/lab/route.test.tsx'] });
  });

  it('a package module: the lint parts of every file that imports it, types included', () => {
    const selection = affected(['packages/sdk/src/low.ts']);
    expect(Object.keys(selection.lintParts).sort()).toEqual(['packages', 'server']);
    expect(shardsFor(['packages/sdk/src/low.ts'])).toContain('server');
  });

  it("ESLint's own inputs select every lint part", () => {
    for (const file of ['eslint.config.js', 'tsconfig.json', 'pnpm-lock.yaml', 'patches/x.patch', 'src/env.d.ts'])
      expect(
        shardsFor([file]).filter((name) => name.startsWith('lint-')),
        file,
      ).toEqual(['lint-src', 'lint-packages', 'lint-server', 'lint-rest']);
  });

  it('the generators on scripts/gen and on the feature list', () => {
    expect(shardsFor(['scripts/gen/new-feature.ts'])).toContain('generators-*');
    expect(shardsFor(['config/features.ts'])).toContain('generators-*');
    expect(shardsFor(['src/lib/far.ts'])).not.toContain('generators-*');
  });

  it('every capability flip on the switches', () => {
    const selection = selectShards(affected(['config/capabilities.ts']));
    expect(selection.capabilities).toEqual({ all: true, groups: [] });
  });

  it('bundles and vitals on their budgets, without the e2e suite', () => {
    const names = shardsFor(['config/budgets.ts']);
    expect(names).toContain('bundles');
    expect(names).toContain('vitals');
    expect(names).not.toContain('e2e-chromium-*');
  });

  it('the gallery shards only when the gallery spec is owed', () => {
    const boot = selectShards(affected(['src/app/shell/Shell.tsx']));
    expect(boot.e2e).toEqual({ all: true, specs: [] });
    expect(boot.shards.map((shard) => shard.name)).toEqual(expect.arrayContaining(['e2e-chromium-*', 'e2e-gallery-*']));
    expect(GALLERY_SPEC).toBe('tests/e2e/gallery/gallery.spec.ts');
  });

  it('Rust: the rust shard and Windows', () => {
    const names = shardsFor(['src-tauri/tool-host/src/pty.rs']);
    expect(names).toContain('rust');
    expect(names).toContain('windows');
  });

  it('the quarantine re-runs every gated test shard in full', () => {
    const selection = selectShards(affected(['scripts/flaky-quarantine.json']));
    expect(selection.unit).toEqual({ all: true, files: [] });
    expect(selection.e2e).toEqual({ all: true, specs: [] });
    expect(selection.shards.map((shard) => shard.name)).toEqual(
      expect.arrayContaining(['browser-chromium', 'e2e-chromium-*', 'e2e-gallery-*']),
    );
  });

  it('never selects a T3-only shard', () => {
    const names = shardsFor(['src/app/shell/Shell.tsx', 'src-tauri/src/lib.rs', 'config/capabilities.ts']);
    for (const only of T3_ONLY) expect(names).not.toContain(only);
  });
});

describe('computeAffected: crates and platforms', () => {
  it('reads the workspace members and their path dependencies', () => {
    const read = (file: string) => FIXTURE[file] ?? null;
    expect(readCrates(read)).toEqual([
      { name: 'app-shell', dir: 'src-tauri/', deps: ['app-tool-host'] },
      { name: 'app-tool-host', dir: 'src-tauri/tool-host/', deps: [] },
    ]);
  });

  it('a tool-host file touches its crate and its dependents, and needs Windows', () => {
    const result = affected(['src-tauri/tool-host/src/pty.rs']);
    expect(result.crates).toEqual(['app-shell', 'app-tool-host']);
    expect(result.platforms.windows.needed).toBe(true);
    // No macOS shard (LANE-PROTOCOL rule 17): the platforms are Windows only.
    expect(Object.keys(result.platforms)).toEqual(['windows']);
  });

  it('a shell-only file touches the shell crate only', () => {
    expect(affected(['src-tauri/src/lib.rs']).crates).toEqual(['app-shell']);
  });

  it('a file naming ConPTY needs the Windows shard, and nothing selects a macOS one', () => {
    const result = affected(['packages/tool-host/src/spawn.ts']);
    expect(result.platforms.windows.needed).toBe(true);
    expect(result.commands.map((command) => command.rqClass)).not.toContain('macos');
  });
});

describe('the shard plan matches scripts/t3.sh', () => {
  const t3 = readFileSync(path.join(REPO_ROOT, 'scripts/t3.sh'), 'utf8');

  it("static-fast, static-types and the lint parts are exactly check:static's steps", () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    const steps = /\^\(([^)]+)\)\$/.exec(pkg.scripts['check:static'] ?? '')?.[1]?.split('|') ?? [];
    const fast = /^STATIC_FAST='([^']+)'/m.exec(t3)?.[1]?.split('|') ?? [];
    expect(steps.length).toBeGreaterThan(10);
    expect([...fast, 'typecheck', 'lint'].sort()).toEqual([...steps].sort());
    expect(pkg.scripts['lint']).toBe('node scripts/lint.ts');
    expect(t3).toContain("shard static-types linux 8 LINT 'pnpm typecheck'");
    expect(t3).toContain('for part in src packages server rest; do');
  });

  it('every shard the merge gate can select is declared there', () => {
    const declared = [...t3.matchAll(/^\s*shard "?([a-z0-9-]+)/gm)].map((m) => m[1] ?? '');
    const families = [...t3.matchAll(/^\s*shard "([a-z0-9-]+)-\$/gm)].map((m) => `${m[1] ?? ''}-*`);
    const everything = selectShards(
      affected([
        'src/app/shell/Shell.tsx',
        'eslint.config.js',
        'config/capabilities.ts',
        'scripts/gen/new-feature.ts',
        'src-tauri/tool-host/src/pty.rs',
        'config/budgets.ts',
        'brand/brand.config.ts',
        'scripts/check-backend/cli.ts',
      ]),
    ).shards.map((shard) => shard.name);
    expect(everything.length).toBeGreaterThan(15);
    for (const name of everything) {
      if (name.endsWith('-*'))
        expect(families.includes(name) || declared.some((d) => d.startsWith(name.slice(0, -1))), name).toBe(true);
      else if (name.startsWith('lint-')) expect(t3, name).toContain('shard "lint-$part"');
      else expect(declared, name).toContain(name);
    }
  });
});

describe('the shard inputs hold what the shards load', () => {
  // t3.sh's E2E set leaves out the in-process tests (tests/unit, tests/node, tests/browser, packages' test/ folders)
  // and vitest.config.ts, so a green e2e shard carries forward across a unit-test fix. That is only right while
  // nothing the e2e suite or the app's build loads reaches them.
  const listed = spawnSync('git', ['ls-files'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const files = listed.status === 0 ? listed.stdout.split('\n').filter((file) => file !== '') : [];
  it.skipIf(files.length === 0)(
    'the e2e suite, its config and the app build reach nothing outside the E2E inputs',
    () => {
      const graph = buildGraph(REPO_ROOT, files);
      const specs = files.filter((file) => file.startsWith('tests/e2e/') && file.endsWith('.spec.ts'));
      const roots = [...specs, ...E2E_CONFIG_ROOTS, 'playwright.vitals.config.ts', 'vite.config.ts', 'index.html'];
      const reached = [...closure(roots, graph.deps, RUNTIME_EDGES)];
      const outside = reached.filter((file) =>
        ['tests/unit/**', 'tests/node/**', 'tests/browser/**', 'packages/*/test/**', 'vitest.config.ts'].some((glob) =>
          path.posix.matchesGlob(file, glob),
        ),
      );
      expect(outside).toEqual([]);
      // And everything they reach is in t3.sh's E2E set (plus the quarantine's, which every gated shard adds), so a
      // change to it changes the e2e shards' cache key: a file left out would let a stale green carry forward.
      const t3 = readFileSync(path.join(REPO_ROOT, 'scripts/t3.sh'), 'utf8');
      const set = (name: string): string[] =>
        (new RegExp(`^${name}=\\(([^)]*)\\)`, 'm').exec(t3)?.[1] ?? '')
          .split(/\s+/)
          .map((word) => word.replace(/^'|'$/g, ''))
          .filter((word) => word !== '');
      const inputs = [...set('E2E'), ...set('QUARANTINE')];
      expect(inputs.length).toBeGreaterThan(10);
      const covered = (file: string): boolean =>
        inputs.some((input) => {
          const depth = input.split('/').length;
          return path.posix.matchesGlob(file.split('/').slice(0, depth).join('/'), input);
        });
      const tracked = new Set(files);
      expect(reached.filter((file) => tracked.has(file) && !covered(file))).toEqual([]);
    },
    120_000,
  );
});

describe('the rules match the repository', () => {
  it("every vitest project's globs are vitest.config.ts's", () => {
    const config = readFileSync(path.join(REPO_ROOT, 'vitest.config.ts'), 'utf8');
    for (const project of VITEST_PROJECTS) {
      expect(config).toContain(`name: '${project.name}'`);
      for (const glob of [...project.include, ...project.exclude]) expect(config).toContain(`'${glob}'`);
      for (const setup of project.setup.filter((file) => !file.endsWith('browser-deps.ts')))
        expect(config).toContain(`'${setup}'`);
    }
  });

  it('every Playwright spec maps to areas whose code exists', () => {
    // The tracked files; a tree that is not a git checkout (check:generators' copies) is read from disk instead.
    const listed = spawnSync('git', ['ls-files', 'tests/e2e', 'src'], { cwd: REPO_ROOT, encoding: 'utf8' });
    const tracked = listed.status === 0 ? listed.stdout.split('\n').filter((file) => file !== '') : [];
    const files =
      tracked.length > 0
        ? tracked
        : ['tests/e2e', 'src'].flatMap((dir) =>
            readdirSync(path.join(REPO_ROOT, dir), { recursive: true, encoding: 'utf8' }).map((file) =>
              path.posix.join(dir, file.split(path.sep).join('/')),
            ),
          );
    const dirs = (prefix: string) =>
      new Set(files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length).split('/')[0] ?? ''));
    const specs = files.filter((file) => file.endsWith('.spec.ts'));
    expect(specs.length).toBeGreaterThan(0);
    for (const spec of specs) {
      for (const area of specAreas(spec, dirs('src/features/'), dirs('src/app/'))) {
        const root = areaRoots(area);
        expect(root, `${spec}: ${area}`).not.toBeNull();
        expect(existsSync(path.join(REPO_ROOT, root ?? '')), `${spec}: ${area}`).toBe(true);
      }
    }
  });
});
