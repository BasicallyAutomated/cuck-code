/**
 * A2.25: the repo map answers "which modules does this change touch" for a fixture repo, with the chain of imports
 * that says why, and code search finds a symbol by name. Negative controls: a map built from files whose imports are
 * hidden finds no dependents, and a different name finds nothing.
 */
import { buildRepoIndex, findSymbol, impactOf, moduleOf } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { FIXTURE_FILES, SIGNAL, fixtureSource } from './fixture.ts';

async function index(files: Readonly<Record<string, string>> = FIXTURE_FILES) {
  return buildRepoIndex(fixtureSource(files), { now: 1, dataFolder: null }, SIGNAL);
}

describe('modules', () => {
  it('finds manifests, looks through container folders and keeps loose files at the root', async () => {
    const map = await index();
    const ids = map.modules.map((module) => module.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'packages/core',
        'apps/web',
        'server/features/billing',
        'server/features/audit',
        'crates/engine',
      ]),
    );
    expect(map.modules.find((module) => module.id === 'packages/core')?.packageName).toBe('@fx/core');
    expect(moduleOf('package.json', new Set())).toBe('.');
  });
});

describe('which modules does this change touch', () => {
  it('names the touched module and every module that imports it, each with the file and line that says why', async () => {
    const map = await index();
    const impact = impactOf(map, ['packages/core/src/util.ts']);
    const byModule = new Map(impact.modules.map((entry) => [entry.module, entry]));
    expect(byModule.get('packages/core')?.relation).toBe('touched');
    expect(byModule.get('apps/web')).toMatchObject({ relation: 'dependent', distance: 1 });
    expect(byModule.get('apps/web')?.why[0]).toContain('apps/web/src/main.ts:1 imports @fx/core');
    expect(byModule.get('server/features/billing')?.distance).toBe(1);
    // audit imports billing, not core: reached in two hops, and the chain keeps both.
    const audit = byModule.get('server/features/audit');
    expect(audit?.distance).toBe(2);
    expect(audit?.why).toHaveLength(2);
    expect(impact.unknownPaths).toEqual([]);
  });

  it('does not invent dependents for a module nothing imports, and reports paths it does not know', async () => {
    const map = await index();
    const impact = impactOf(map, ['apps/web/src/view.ts', 'brand-new/dir/file.ts']);
    expect(impact.modules.map((entry) => entry.module)).toEqual(['apps/web']);
    expect(impact.unknownPaths).toEqual(['brand-new/dir/file.ts']);
  });

  it('negative control: with every import line removed the same question finds no dependents', async () => {
    const stripped = Object.fromEntries(
      Object.entries(FIXTURE_FILES).map(([path, text]) => [path, text.replace(/^import .*$/gm, '')]),
    );
    const impact = impactOf(await index(stripped), ['packages/core/src/util.ts']);
    expect(impact.modules.map((entry) => entry.module)).toEqual(['packages/core']);
  });
});

describe('code search by symbol', () => {
  it('finds a symbol by name, exact before prefix before substring, with file and line', async () => {
    const map = await index();
    const hits = findSymbol(map, 'computeTotal');
    expect(hits[0]).toMatchObject({
      name: 'computeTotal',
      kind: 'function',
      path: 'packages/core/src/index.ts',
      line: 2,
      match: 'exact',
      module: 'packages/core',
    });
    expect(findSymbol(map, 'ledger').map((hit) => [hit.name, hit.match])).toEqual([
      ['ledger', 'exact'],
      ['Ledger', 'case-insensitive'],
      ['LedgerEntry', 'prefix'],
    ]);
  });

  it('reads classes, types, Python, Rust and the export flag', async () => {
    const map = await index();
    expect(findSymbol(map, 'Calc')[0]).toMatchObject({ kind: 'class', path: 'tools/py/calc.py' });
    expect(findSymbol(map, 'Engine')[0]).toMatchObject({ kind: 'struct', exported: true });
    expect(findSymbol(map, 'private')[0]).toMatchObject({ kind: 'function', exported: false });
    expect(findSymbol(map, 'Money')[0]).toMatchObject({ kind: 'type' });
    expect(findSymbol(map, 'hidden')[0]).toMatchObject({ kind: 'const', exported: false });
  });

  it('negative control: a name that is not declared finds nothing', async () => {
    expect(findSymbol(await index(), 'doesNotExistAnywhere')).toEqual([]);
  });
});

describe('refresh', () => {
  it('reuses a file whose size and time did not change and re-reads the one that did', async () => {
    const first = fixtureSource(FIXTURE_FILES, {});
    const map = await buildRepoIndex(first, { now: 1, dataFolder: null }, SIGNAL);
    const edited = {
      ...FIXTURE_FILES,
      'apps/web/src/view.ts': 'export function render2(n: number): string {\n  return String(n);\n}\n',
    };
    const second = fixtureSource(edited, { 'apps/web/src/view.ts': 2 });
    const next = await buildRepoIndex(second, { now: 2, dataFolder: null, previous: map }, SIGNAL);
    expect(second.reads).toEqual(expect.arrayContaining(['apps/web/src/view.ts']));
    expect(
      second.reads.filter(
        (path) => path.endsWith('.ts') && path !== 'apps/web/src/view.ts' && !path.endsWith('package.json'),
      ),
    ).toEqual([]);
    expect(findSymbol(next, 'render2')).toHaveLength(1);
  });
});
