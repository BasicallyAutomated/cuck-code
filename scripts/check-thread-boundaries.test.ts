import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkMainThread,
  checkWebBuild,
  DEV_SURFACE_IDENTIFIERS,
  DEV_SURFACE_MODULES,
  isBannedOnMainThread,
  MAIN_THREAD_ALLOWED,
  packageOf,
  reachableChunks,
  type Violation,
} from './check-thread-boundaries.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { makeTempDir } from './lib/testing.ts';

const pnpmPath = (pkg: string, file = 'index.js'): string =>
  `../../node_modules/.pnpm/${pkg.replace('/', '+')}@1.0.0/node_modules/${pkg}/${file}`;

function writeTree(root: string, tree: Record<string, string>): void {
  for (const [file, content] of Object.entries(tree)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
}

const map = (sources: string[], extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ version: 3, sources, names: [], mappings: '', ...extra });

describe('packageOf / isBannedOnMainThread', () => {
  it('extracts the innermost package from pnpm and Windows paths', () => {
    expect(packageOf(pnpmPath('unified'))).toBe('unified');
    expect(packageOf('..\\..\\node_modules\\.pnpm\\@scope+x@1\\node_modules\\@scope\\x\\a.js')).toBe('@scope/x');
    expect(packageOf('../../src/main.tsx')).toBeUndefined();
  });

  it('bans the parser/highlighter/validation families except the main-thread adapter', () => {
    for (const pkg of [
      'unified',
      'remark-gfm',
      'rehype-sanitize',
      'mdast-util-gfm',
      'micromark-core-commonmark',
      'hast-util-sanitize',
      'lowlight',
      'highlight.js',
      'zod',
      'vfile',
      'vfile-location',
    ]) {
      expect(isBannedOnMainThread(pkg), pkg).toBe(true);
    }
    for (const pkg of ['react', 'hast-util-to-jsx-runtime', 'unist-util-position', 'property-information', 'zustand']) {
      expect(isBannedOnMainThread(pkg), pkg).toBe(false);
    }
  });

  it("keeps the allowlist in step with hast-util-to-jsx-runtime's own runtime imports", () => {
    const pkgDir = realpathSync(path.join(REPO_ROOT, 'node_modules/hast-util-to-jsx-runtime'));
    const source = readFileSync(path.join(pkgDir, 'lib/index.js'), 'utf8');
    const imports = [...source.matchAll(/^import\s.*?from\s+'([^'./][^']*)'/gm)].map((m) => m[1] ?? '');
    const bannedWithoutAllowlist = imports.filter((pkg) => !MAIN_THREAD_ALLOWED.has(pkg) && isBannedOnMainThread(pkg));
    expect(bannedWithoutAllowlist).toEqual([]);
    expect(imports.filter((pkg) => MAIN_THREAD_ALLOWED.has(pkg)).sort()).toEqual([
      'hast-util-whitespace',
      'vfile-message',
    ]);
  });
});

describe('checkMainThread', () => {
  const tmp = makeTempDir('thread-boundaries');
  const e2e = path.join(tmp.dir, 'e2e');
  let violations: Violation[] = [];

  beforeAll(() => {
    writeTree(e2e, {
      '.vite/manifest.json': JSON.stringify({
        'index.html': {
          file: 'assets/index-a.js',
          isEntry: true,
          imports: ['_shared-b.js'],
          dynamicImports: ['src/features/chat/route.tsx'],
        },
        '_shared-b.js': { file: 'assets/shared-b.js' },
        'src/features/chat/route.tsx': {
          file: 'assets/route-c.js',
          isDynamicEntry: true,
          imports: ['_shared-b.js'],
          css: ['assets/route-c.css'],
        },
        'src/theme/theme-boot.ts': { file: 'assets/theme-boot-d.js', isEntry: true },
        // Worker bundles are emitted as separate assets: nothing imports them.
        'src/workers/markdown/markdown.worker.ts': { file: 'assets/markdown.worker-e.js' },
      }),
      'assets/index-a.js.map': map([
        pnpmPath('react'),
        '../../src/main.tsx',
        pnpmPath('hast-util-to-jsx-runtime', 'lib/index.js'),
        pnpmPath('hast-util-whitespace'),
        pnpmPath('vfile-message', 'lib/index.js'),
      ]),
      'assets/shared-b.js.map': map([pnpmPath('zod', 'v4/core/core.js')]),
      'assets/route-c.js.map': map([
        pnpmPath('unified', 'lib/index.js'),
        pnpmPath('remark-gfm'),
        '../../src/features/chat/route.tsx',
      ]),
      'assets/theme-boot-d.js.map': map(['../../src/theme/theme-boot.ts']),
      'assets/markdown.worker-e.js.map': map([
        pnpmPath('unified'),
        pnpmPath('lowlight'),
        pnpmPath('highlight.js', 'lib/core.js'),
      ]),
    });
    violations = checkMainThread(e2e);
  });
  afterAll(() => {
    tmp.cleanup();
  });

  it('walks static and dynamic imports from every entry, but never into worker assets', () => {
    const manifest = JSON.parse(readFileSync(path.join(e2e, '.vite/manifest.json'), 'utf8')) as Parameters<
      typeof reachableChunks
    >[0];
    expect(reachableChunks(manifest).sort()).toEqual([
      'assets/index-a.js',
      'assets/route-c.js',
      'assets/shared-b.js',
      'assets/theme-boot-d.js',
    ]);
  });

  it('reports each banned package once per chunk, including in lazily imported routes', () => {
    expect(violations.map((v) => `${v.file}: ${v.detail.split(' ')[0] ?? ''}`).sort()).toEqual([
      'assets/route-c.js: remark-gfm',
      'assets/route-c.js: unified',
      'assets/shared-b.js: zod',
    ]);
  });

  it('fails loudly when the manifest or a sourcemap is missing', () => {
    expect(checkMainThread(path.join(tmp.dir, 'nope'))[0]?.detail).toContain('manifest missing');
    writeTree(tmp.dir, {
      'nomap/.vite/manifest.json': JSON.stringify({ 'index.html': { file: 'assets/i.js', isEntry: true } }),
    });
    expect(checkMainThread(path.join(tmp.dir, 'nomap'))[0]?.detail).toContain('sourcemap missing');
  });

  it("accepts Rolldown's mapless runtime-helper chunk, but only while it stays helper-sized", () => {
    const manifest = JSON.stringify({
      'index.html': { file: 'assets/i.js', isEntry: true, imports: ['_rt'] },
      _rt: { file: 'assets/rolldown-runtime-x1.js' },
    });
    writeTree(tmp.dir, {
      'rt/.vite/manifest.json': manifest,
      'rt/assets/i.js.map': map(['../../src/main.tsx']),
      'rt/assets/rolldown-runtime-x1.js': 'var e=Object.create;',
    });
    expect(checkMainThread(path.join(tmp.dir, 'rt'))).toEqual([]);
    writeTree(tmp.dir, { 'rt/assets/rolldown-runtime-x1.js': 'x'.repeat(9 * 1024) });
    expect(checkMainThread(path.join(tmp.dir, 'rt'))[0]?.detail).toContain('unexpectedly large');
  });
});

describe('checkWebBuild', () => {
  const tmp = makeTempDir('web-build');
  afterAll(() => {
    tmp.cleanup();
  });

  it('flags native code and dev surfaces, ignoring comments kept in sourcesContent', () => {
    writeTree(tmp.dir, {
      'index.html': '<!doctype html><script type="module" src="/assets/index.js"></script>',
      'assets/index.js': 'console.log(1);',
      'assets/index.js.map': map(['../../src/platform/index.ts'], {
        sourcesContent: ['// the Tauri adapter (@tauri-apps/api) is only imported in Tauri builds'],
        names: ['parseMockScenario'],
      }),
      'assets/native.js': 'window.__TAURI_INTERNALS__.invoke()',
      'assets/gallery.js.map': map(['../../src/features/dev-gallery/route.tsx']),
      // The tuning panel, inlined elsewhere: its brand math and its entry point are markers on their own.
      'assets/tune.js.map': map(['../../tools/vite-plugin-brand/contrast.ts'], { names: ['GalleryTuner'] }),
      'assets/tune.js': 'function tunedBrand(){}',
      // The probes module ships (its exports fold to no-ops); only its dev-only functions are markers.
      'assets/probes.js.map': map(['../../src/dev/probes.ts'], { names: ['installDevProbes', 'useRenderProbeDev'] }),
      'assets/clean.js.map': map(['../../src/mocks/scenario.ts', '../../src/dev/probes.ts'], {
        names: ['DEFAULT_SCENARIO', 'useRenderProbeOff', 'registerDevApi'],
      }),
    });
    const found = checkWebBuild(tmp.dir)
      .map((v) => `${v.check} ${v.file}: ${v.detail}`)
      .sort();
    expect(found).toEqual([
      'dev-surface assets/gallery.js.map: bundles dev-only module ../../src/features/dev-gallery/route.tsx',
      'dev-surface assets/index.js.map: ships dev-only parseMockScenario()',
      'dev-surface assets/probes.js.map: ships dev-only installDevProbes()',
      'dev-surface assets/probes.js.map: ships dev-only useRenderProbeDev()',
      'dev-surface assets/tune.js.map: bundles dev-only module ../../tools/vite-plugin-brand/contrast.ts',
      'dev-surface assets/tune.js.map: ships dev-only GalleryTuner()',
      'dev-surface assets/tune.js: ships dev-only tunedBrand()',
      'native-in-web assets/native.js: contains "__TAURI_INTERNALS__"',
    ]);
  });

  it('exempts the third-party notices, which name @tauri-apps packages as text, and nothing larger', () => {
    const notices = `NOTICES\n@tauri-apps/api 2.12.1 - MIT\n${'x'.repeat(2000)}\n`;
    writeTree(tmp.dir, {
      'notices-web/licenses.txt': notices,
      'notices-web/assets/THIRD-PARTY-NOTICES-a1.js': `var e=${JSON.stringify(notices)};export{e as default};`,
      // The same text plus code that imports Tauri: the marker count gives it away.
      'notices-web/assets/sneaky.js': `${JSON.stringify(notices)};import "@tauri-apps/api";`,
      'notices-web/assets/padded.js': `${JSON.stringify(notices)}${' '.repeat(5000)}`,
    });
    const found = checkWebBuild(path.join(tmp.dir, 'notices-web'), undefined, notices)
      .map((v) => `${v.check} ${v.file}`)
      .sort();
    expect(found).toEqual(['native-in-web assets/padded.js', 'native-in-web assets/sneaky.js']);
  });

  it('reads the hidden source maps the build moved to <webDir>-meta', () => {
    writeTree(tmp.dir, {
      'meta-web/assets/index.js': 'console.log(1);',
      'meta-web-meta/assets/index.js.map': map(['../../src/features/dev-gallery/route.tsx'], {
        names: ['installDevProbes'],
      }),
      'meta-web-meta/.vite/manifest.json': '{"x":"@tauri-apps is named in JSON that is not a map"}',
    });
    const found = checkWebBuild(path.join(tmp.dir, 'meta-web'))
      .map((v) => `${v.check} ${v.file}: ${v.detail}`)
      .sort();
    expect(found).toEqual([
      'dev-surface ../meta-web-meta/assets/index.js.map: bundles dev-only module ../../src/features/dev-gallery/route.tsx',
      'dev-surface ../meta-web-meta/assets/index.js.map: ships dev-only installDevProbes()',
    ]);
  });

  it('only uses dev-surface markers that are still declared in src/', () => {
    const sources = readdirSync(path.join(REPO_ROOT, 'src'), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
      .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8'))
      .join('\n');
    for (const name of DEV_SURFACE_IDENTIFIERS) {
      expect(sources, name).toMatch(new RegExp(String.raw`\bfunction\s+${name}\b`));
    }
    for (const prefix of DEV_SURFACE_MODULES) {
      expect(existsSync(path.join(REPO_ROOT, prefix)), prefix).toBe(true);
    }
  });
});
