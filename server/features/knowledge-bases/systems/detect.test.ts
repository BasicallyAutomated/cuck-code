/**
 * Detecting systems (design § 7.2–7.3; proof row "AutoHUB/Sampleshop detection snapshot on the real trees (read-only):
 * every listed system found"; mutant: drop the alias join):
 *
 *  - rules: globs (`**`, `*`, `{a,b}`), specificity, name patterns, key normalization and the join key;
 *  - detection on fixtures: module holders, docs (heading, description, `(Product)` joins), the root product list,
 *    manifests as aliases, file-name shapes as touches rules, layers and parents, areas (status kept);
 *  - the real trees, read from git objects at the design's pinned commits (never the working tree), when present:
 *    every system § 7.3 lists for AutoHUB and Sampleshop is found, with its joined roots.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { detectSystems, readDoc, readProducts, type SystemCandidate } from './detect.ts';
import { expandNamePattern, joinKey, matchesGlob, normalizeKey, specificity, systemToken } from './rules.ts';

const run = promisify(execFile);

describe('system rules', () => {
  it('match globs', () => {
    expect(matchesGlob('apps/server/src/modules/launchsite/**', 'apps/server/src/modules/launchsite/router.ts')).toBe(
      true,
    );
    expect(matchesGlob('apps/server/src/modules/launchsite/**', 'apps/server/src/modules/launchsite2/router.ts')).toBe(
      false,
    );
    expect(matchesGlob('**/CLAUDE.md', 'CLAUDE.md')).toBe(true);
    expect(matchesGlob('**/CLAUDE.md', 'a/b/CLAUDE.md')).toBe(true);
    expect(matchesGlob('src/*.ts', 'src/a/b.ts')).toBe(false);
    expect(matchesGlob('sampleshop/api/{conceptcor,storycor}_routes.py', 'sampleshop/api/storycor_routes.py')).toBe(true);
    expect(matchesGlob('a/b.ts', 'a/bxts')).toBe(false);
  });

  it('rank specificity by literal segments before the first wildcard', () => {
    expect(specificity('apps/server/src/modules/launchsite/**')).toBeGreaterThan(specificity('apps/server/**'));
    expect(specificity('sampleshop/api/conceptcor_routes.py')).toBeGreaterThan(specificity('sampleshop/api/**'));
  });

  it('expand name patterns, normalize keys and join names', () => {
    expect(expandNamePattern('sampleshop/api/{name}_routes.py', ['conceptcor', 'concept'])).toEqual([
      'sampleshop/api/conceptcor_routes.py',
      'sampleshop/api/concept_routes.py',
    ]);
    expect(normalizeKey('executiveDirection')).toBe('executive-direction');
    expect(normalizeKey('Launch Site')).toBe('launch-site');
    expect(normalizeKey('plugin:Tabletop')).toBe('plugin:tabletop');
    expect(joinKey('launch-site')).toBe(joinKey('launchsite'));
    expect(joinKey('the-depo')).toBe(joinKey('thedepo'));
    expect(joinKey('theme')).toBe('theme');
    expect(joinKey('executive-direction')).toBe(joinKey('executiveDirection'));
    expect(systemToken('plugin:tabletop')).toBe('sys_plugin_3a_tabletop');
  });
});

describe('detecting systems (fixtures)', () => {
  const files = (texts: Record<string, string>) => (path: string) => Promise.resolve(texts[path] ?? null);

  it('joins a module across trees, reads docs and products, keeps shapes as touches', async () => {
    const paths = [
      'CLAUDE.md',
      'apps/server/src/modules/launchsite/router.ts',
      'apps/server/src/modules/launchsite/service.ts',
      'apps/server/src/modules/launchsite/CLAUDE.md',
      'apps/server/src/modules/launchsite/types.ts',
      'apps/web/src/app/(apps)/launch-site/page.tsx',
      'apps/web/src/app/(apps)/launch-site/a.tsx',
      'apps/web/src/app/(apps)/launch-site/b.tsx',
      'apps/server/src/modules/buildbooks/a.ts',
      'apps/server/src/modules/buildbooks/b.ts',
      'apps/server/src/modules/buildbooks/c.ts',
      'apps/server/src/modules/tiny/a.ts',
      'apps/server/src/index.ts',
      'compositor/CLAUDE.md',
      ...Array.from({ length: 10 }, (_, i) => `compositor/core/n${String(i)}.py`),
      'frontend/src/modules/compcor/a.tsx',
      'frontend/src/modules/compcor/b.tsx',
      'frontend/src/modules/compcor/c.tsx',
      ...['launchsite', 'buildbooks', 'compcor'].map((name) => `shared/api/${name}_routes.py`),
      'packages/shared/package.json',
      'packages/shared/src/a.ts',
      'packages/shared/src/b.ts',
      'packages/shared/src/c.ts',
      'packages/ui/src/a.ts',
      'packages/ui/src/b.ts',
      'packages/ui/src/c.ts',
    ];
    const systems = await detectSystems({
      paths,
      areas: [{ id: 'area-ui', path: 'packages/ui', name: '@app/ui', kind: 'package', status: 'confirmed' }],
      readFile: files({
        'CLAUDE.md': '# App\n\n**Products:** CompCor (VFX compositor), Launch Site (project management)\n',
        'apps/server/src/modules/launchsite/CLAUDE.md': '# Launch Site — projects\n\nProject management.\n\n## More',
        'compositor/CLAUDE.md': '# Compositor Engine (CompCor)\n\nThe compositing engine.\n',
        'packages/shared/package.json': '{ "name": "@app/common-lib" }',
      }),
    });
    const by = (key: string): SystemCandidate | undefined => systems.find((system) => system.key === key);
    const roots = (key: string) =>
      by(key)
        ?.rules.filter((rule) => rule.kind === 'path-glob')
        .map((rule) => rule.pattern);

    expect(roots('launchsite')).toEqual([
      'apps/server/src/modules/launchsite/**',
      'apps/web/src/app/(apps)/launch-site/**',
    ]);
    expect(by('launchsite')).toMatchObject({
      name: 'Launch Site',
      description: 'Project management.',
      parentKey: 'server',
    });
    expect(by('launchsite')?.aliases).toContain('launch-site');
    // The doc-stated pair: compositor/ is CompCor (and not a system of its own).
    expect(roots('compcor')).toEqual(['compositor/**', 'frontend/src/modules/compcor/**']);
    expect(by('compositor')).toBeUndefined();
    // Shapes: a touches rule on each system they name, never a home.
    expect(by('buildbooks')?.rules).toContainEqual({
      kind: 'name-pattern',
      pattern: 'shared/api/{name}_routes.py',
      role: 'touches',
    });
    // Areas keep their status; manifests give aliases; a holder with several packages is their layer.
    expect(by('ui')).toMatchObject({ status: 'confirmed', areaId: 'area-ui', parentKey: 'packages' });
    expect(by('shared')?.aliases).toContain('common-lib');
    expect(by('packages')?.kind).toBe('layer');
    expect(by('server')?.kind).toBe('layer');
    // Too few files is not a module.
    expect(by('tiny')).toBeUndefined();
  });

  it('reads a doc heading and a product list', () => {
    expect(readDoc('# CutCor — Video Editing Backend\n\nDedicated backend (port 4204).\nMore.\n\n## Next')).toEqual({
      name: 'CutCor',
      parenthetical: [],
      description: 'Dedicated backend (port 4204). More.',
    });
    expect(readDoc('# Compositor Engine (CompCor)\n').parenthetical).toEqual(['CompCor']);
    expect(readProducts('**Products:** Sampleshop (shared infrastructure), CutCor (video editing)')).toEqual([
      { name: 'Sampleshop', description: 'shared infrastructure' },
      { name: 'CutCor', description: 'video editing' },
    ]);
  });
});

/** A repo's tracked paths and small files at a commit, from git objects (never the working tree). */
async function treeAt(repo: string, commit: string) {
  const listed = await run('git', ['-C', repo, 'ls-tree', '-r', '--name-only', commit], { maxBuffer: 1 << 28 });
  const paths = listed.stdout.split('\n').filter((line) => line !== '');
  const readFile = async (path: string) => {
    try {
      const shown = await run('git', ['-C', repo, 'show', `${commit}:${path}`], { maxBuffer: 1 << 22 });
      return shown.stdout.slice(0, 65_536);
    } catch {
      return null;
    }
  };
  return { paths, readFile };
}

const AUTOHUB = { repo: '/home/alex/dev/autohub', commit: '6b16932b4' };
const SAMPLESHOP = { repo: '/home/alex/Sampleshop', commit: '9cf8c6b4d' };
const has = (repo: string, commit: string) =>
  existsSync(repo) &&
  (() => {
    try {
      return run('git', ['-C', repo, 'cat-file', '-e', `${commit}^{commit}`]).then(
        () => true,
        () => false,
      );
    } catch {
      return Promise.resolve(false);
    }
  })();

describe('detecting systems (the real trees, read-only)', () => {
  it(
    'AutoHUB: every § 7.3 system, modules joined across server, web and core services',
    { timeout: 60_000 },
    async () => {
      if (!(await has(AUTOHUB.repo, AUTOHUB.commit))) return;
      const systems = await detectSystems({ ...(await treeAt(AUTOHUB.repo, AUTOHUB.commit)), areas: [] });
      const keys = new Set(systems.map((system) => system.key));
      for (const key of [
        'launchsite',
        'buildbooks',
        'thedepo',
        'drilldown',
        'ithelpdesk',
        'llmchat',
        'executive-direction',
        'auth',
        'media',
        'mcp',
        'files',
        'p-box',
        'task-graph',
        'storage',
        'personal-storage',
        'personal-health',
        'my-health',
        'delivery-routes',
        'ai-tools',
        'file-access',
        'security',
        'geotab-mirror',
        'money',
        'shared',
        'ui',
        'db',
        'i18n',
        'plugin-sdk',
        'plugin-cli',
        'federation-protocol',
        'game-hub',
        'game-room',
        'sim',
        'plugin:cuckcode',
        'plugin:tabletop',
        'plugin:clubpenguin',
        'agent',
        'cp-server',
        'server',
        'web',
        'packages',
      ])
        expect(keys, key).toContain(key);
      const roots = (key: string) =>
        systems
          .find((system) => system.key === key)
          ?.rules.filter((rule) => rule.kind === 'path-glob')
          .map((rule) => rule.pattern) ?? [];
      expect(roots('launchsite')).toEqual([
        'apps/server/src/modules/launchsite/**',
        'apps/web/src/app/[locale]/(shell)/(apps)/launch-site/**',
      ]);
      expect(roots('buildbooks')).toContain('apps/web/src/app/[locale]/(shell)/(apps)/build-books/**');
      expect(roots('thedepo')).toContain('apps/web/src/app/[locale]/(shell)/(apps)/the-depo/**');
      expect(roots('drilldown')).toEqual(
        expect.arrayContaining([
          'apps/server/src/core/services/drilldown/**',
          'apps/server/src/modules/drilldown/**',
          'apps/web/src/app/[locale]/(shell)/(apps)/drill-down/**',
        ]),
      );
      expect(systems.find((system) => system.key === 'launchsite')?.parentKey).toBe('server');
      expect(systems.find((system) => system.key === 'server')?.kind).toBe('layer');
    },
  );

  it(
    "Sampleshop: every product, CompCor holding compositor/, the shared backend's routes as touches",
    { timeout: 60_000 },
    async () => {
      if (!(await has(SAMPLESHOP.repo, SAMPLESHOP.commit))) return;
      const systems = await detectSystems({ ...(await treeAt(SAMPLESHOP.repo, SAMPLESHOP.commit)), areas: [] });
      const by = (key: string) => systems.find((system) => system.key === key);
      for (const key of [
        'cutcor',
        'compcor',
        'gencor',
        'polycor',
        'soundcor',
        'motioncor',
        'framecor',
        'storycor',
        'vizcor',
        'conceptcor',
        'scoutcor',
        'plancor',
        'floorcor',
        'setcor',
        'sampleshop',
        'shared',
        'frontend',
        'server',
        'studiohost',
        'dev-verify',
      ])
        expect(by(key), key).toBeDefined();
      const roots = (key: string) =>
        by(key)
          ?.rules.filter((rule) => rule.kind === 'path-glob')
          .map((rule) => rule.pattern) ?? [];
      expect(roots('cutcor')).toEqual(['cutcor/**', 'frontend/src/modules/cutcor/**']);
      expect(roots('compcor')).toEqual(['compositor/**', 'frontend/src/modules/compcor/**']);
      expect(by('compositor')).toBeUndefined();
      expect(roots('storycor')).toEqual(['frontend/src/modules/storycor/**', 'sampleshop/modules/storycor/**']);
      expect(by('conceptcor')?.rules).toContainEqual({
        kind: 'name-pattern',
        pattern: 'sampleshop/api/{name}_routes.py',
        role: 'touches',
      });
      expect(by('cutcor-native')?.parentKey).toBe('cutcor');
      expect(by('sampleshop')?.kind).toBe('layer');
      expect(by('frontend')?.kind).toBe('layer');
    },
  );
});
