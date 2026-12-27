/**
 * Project areas (cc/areas): `detectAreas` suggests a monorepo's sub-projects from its workspace declarations (or, with
 * none, from folders holding a manifest and a README), keeps nested manifests inside their area, and sets test
 * fixtures aside; `areaForPath` finds the confirmed area a path belongs to; the contract's unions match the runtime's.
 */
import { describe, expect, it } from 'vitest';
import {
  AREA_KINDS,
  AREA_SOURCES,
  AREA_STATUSES,
  areaForPath,
  cargoWorkspaceGlobs,
  detectAreas,
  globToRegExp,
  normalizeAreaPath,
  pnpmWorkspaceGlobs,
  type AreaKind,
  type AreaSource,
  type AreaStatus,
  type AreaSuggestion,
} from '@cuckcode/agent-runtime/areas';
import {
  PROJECT_AREA_KINDS,
  PROJECT_AREA_SOURCES,
  PROJECT_AREA_STATUSES,
  type ProjectArea,
  type ProjectAreaKind,
  type ProjectAreaSource,
  type ProjectAreaStatus,
} from '../../../src/api/contract/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const pinned: [
  Same<AreaKind, ProjectAreaKind>,
  Same<AreaStatus, ProjectAreaStatus>,
  Same<AreaSource, ProjectAreaSource>,
  // A suggestion is a ProjectArea minus what the store assigns.
  AreaSuggestion extends Pick<ProjectArea, 'path' | 'name' | 'kind' | 'status' | 'source'> ? true : false,
] = [true, true, true, true];

/** A fixture repo: files, with the manifests' text. Files given `''` exist but are never read for content. */
function repo(files: Record<string, string>): {
  paths: string[];
  readFile: (p: string) => string | null;
  reads: string[];
} {
  const reads: string[] = [];
  return {
    paths: Object.keys(files),
    readFile: (p) => {
      reads.push(p);
      return files[p] ?? null;
    },
    reads,
  };
}

const pkg = (name: string, extra: Record<string, unknown> = {}) => JSON.stringify({ name, ...extra });

/** AutoHUB's shape: pnpm workspace over apps, packages and plugins, two fixture plugins, a plugin with a nested web package. */
const AUTOHUB: Record<string, string> = {
  'package.json': pkg('autohub', { private: true }),
  'pnpm-workspace.yaml':
    'packages:\n  - \'apps/*\'\n  - "packages/*"\n  - plugins/*   # games\nonlyBuiltDependencies:\n  - esbuild\n',
  'CLAUDE.md': '',
  'apps/server/package.json': pkg('@autohub/server', { private: true }),
  'apps/server/src/index.ts': '',
  'apps/server/CLAUDE.md': '',
  'apps/web/package.json': pkg('@autohub/web', { private: true, description: 'Next.js frontend' }),
  'apps/web/src/app/page.tsx': '',
  'packages/ui/package.json': pkg('@autohub/ui', { private: true }),
  'packages/ui/src/index.ts': '',
  'plugins/tabletop/package.json': pkg('@autohub-plugin/tabletop', {
    private: true,
    description: 'Board games on one TV',
  }),
  'plugins/tabletop/README.md': '',
  'plugins/tabletop/web/package.json': pkg('@autohub-plugin/tabletop-web', { private: true }),
  'plugins/tabletop/web/src/main.tsx': '',
  'plugins/snake/package.json': pkg('@autohub-plugin/snake', { private: true }),
  'plugins/fixturegame/package.json': pkg('@autohub-plugin/fixturegame', { private: true }),
  'plugins/broken/package.json': pkg('@autohub-plugin/broken', { private: true }),
  'plugins/lobby-check/package.json': pkg('@autohub-plugin/lobby-check', {
    private: true,
    description: 'A plugin the loader tests install',
  }),
  'plugins/notes.md': '',
  'scripts/tool/package.json': pkg('not-in-workspace'),
  'node_modules/left-pad/package.json': pkg('left-pad'),
  '.claude/worktrees/x/apps/web/package.json': pkg('@autohub/web'),
};

describe('detectAreas', () => {
  it('suggests the AutoHUB workspace members, keeps the nested web package inside its plugin, ignores fixtures', async () => {
    const areas = await detectAreas(repo(AUTOHUB));
    expect(areas).toEqual([
      { path: 'apps/server', name: '@autohub/server', kind: 'app', status: 'suggested', source: 'workspace' },
      { path: 'apps/web', name: '@autohub/web', kind: 'app', status: 'suggested', source: 'workspace' },
      { path: 'packages/ui', name: '@autohub/ui', kind: 'package', status: 'suggested', source: 'workspace' },
      {
        path: 'plugins/broken',
        name: '@autohub-plugin/broken',
        kind: 'plugin',
        status: 'ignored',
        source: 'workspace',
      },
      {
        path: 'plugins/fixturegame',
        name: '@autohub-plugin/fixturegame',
        kind: 'plugin',
        status: 'ignored',
        source: 'workspace',
      },
      {
        path: 'plugins/lobby-check',
        name: '@autohub-plugin/lobby-check',
        kind: 'plugin',
        status: 'ignored',
        source: 'workspace',
      },
      {
        path: 'plugins/snake',
        name: '@autohub-plugin/snake',
        kind: 'plugin',
        status: 'suggested',
        source: 'workspace',
      },
      {
        path: 'plugins/tabletop',
        name: '@autohub-plugin/tabletop',
        kind: 'plugin',
        status: 'suggested',
        source: 'workspace',
      },
    ]);
    expect(areas.some((a) => a.path === 'plugins/tabletop/web')).toBe(false);
  });

  it('keeps a nested manifest inside its area even when a deep glob matches it', async () => {
    const areas = await detectAreas(
      repo({ ...AUTOHUB, 'pnpm-workspace.yaml': 'packages: ["apps/*", "plugins/**"]\n' }),
    );
    expect(areas.map((a) => a.path)).toContain('plugins/tabletop');
    expect(areas.map((a) => a.path)).not.toContain('plugins/tabletop/web');
    expect(areas.map((a) => a.path)).not.toContain('packages/ui');
  });

  it('honours a negated glob and package.json workspaces ({ packages })', async () => {
    const areas = await detectAreas(
      repo({
        'package.json': pkg('root', { workspaces: { packages: ['libs/*', '!libs/legacy'] } }),
        'libs/core/package.json': pkg('core'),
        'libs/legacy/package.json': pkg('legacy'),
      }),
    );
    expect(areas).toEqual([
      { path: 'libs/core', name: 'core', kind: 'package', status: 'suggested', source: 'workspace' },
    ]);
  });

  it('reads Cargo [workspace] members and exclude, and the crate name', async () => {
    const areas = await detectAreas(
      repo({
        'Cargo.toml': '[workspace]\nmembers = [\n  "crates/*", # all\n  "tools/gen",\n]\nexclude = ["crates/old"]\n',
        'crates/agent/Cargo.toml': '[package]\nname = "phub-agent"\nversion = "0.1.0"\n',
        'crates/old/Cargo.toml': '[package]\nname = "old"\n',
        'tools/gen/Cargo.toml': '[package]\nname = "gen"\n',
        'tools/gen/package.json': '',
      }),
    );
    expect(areas).toEqual([
      { path: 'crates/agent', name: 'phub-agent', kind: 'package', status: 'suggested', source: 'workspace' },
      { path: 'tools/gen', name: 'gen', kind: 'other', status: 'suggested', source: 'workspace' },
    ]);
  });

  it('without a workspace declaration, suggests folders holding a manifest and a README, outermost only', async () => {
    const areas = await detectAreas(
      repo({
        'package.json': pkg('root'),
        'services/api/package.json': pkg('api'),
        'services/api/README.md': '',
        'services/api/client/package.json': pkg('api-client'),
        'services/api/client/README.md': '',
        'scripts/one-off/package.json': pkg('no-readme'),
        'examples/hello/go.mod': '',
        'examples/hello/readme.txt': '',
      }),
    );
    expect(areas).toEqual([
      { path: 'examples/hello', name: 'hello', kind: 'other', status: 'ignored', source: 'manifest' },
      { path: 'services/api', name: 'api', kind: 'service', status: 'suggested', source: 'manifest' },
    ]);
  });

  it('survives an unreadable or malformed manifest, and reads nothing but manifests', async () => {
    const fixture = repo({
      'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
      'apps/web/package.json': '{ not json',
      'apps/web/src/index.ts': 'never read',
    });
    const areas = await detectAreas({
      paths: fixture.paths,
      readFile: (p) => {
        if (p === 'apps/web/package.json') throw new Error('EACCES');
        return fixture.readFile(p);
      },
    });
    expect(areas).toEqual([{ path: 'apps/web', name: 'web', kind: 'app', status: 'suggested', source: 'workspace' }]);
    expect(fixture.reads).toEqual(['pnpm-workspace.yaml']);
  });
});

describe('workspace parsing', () => {
  it('pnpm-workspace.yaml: block and flow lists, comments, other keys ignored', () => {
    expect(pnpmWorkspaceGlobs("packages:\n  - 'a/*' # x\n  - b\ncatalog:\n  - nope\n")).toEqual(['a/*', 'b']);
    expect(pnpmWorkspaceGlobs('packages: [\'a/*\', "b/**"]\n')).toEqual(['a/*', 'b/**']);
  });

  it('Cargo.toml without [workspace] declares nothing', () => {
    expect(cargoWorkspaceGlobs('[package]\nname = "x"\n')).toEqual({ members: [], exclude: [] });
  });

  it('globs: * is one segment, ** any depth', () => {
    expect(globToRegExp('plugins/*').test('plugins/snake')).toBe(true);
    expect(globToRegExp('plugins/*').test('plugins/snake/web')).toBe(false);
    expect(globToRegExp('plugins/**').test('plugins/snake/web')).toBe(true);
    expect(globToRegExp('**/pkg').test('a/b/pkg')).toBe(true);
    expect(globToRegExp('{apps,libs}/*').test('libs/x')).toBe(true);
  });
});

describe('areaForPath', () => {
  const areas = [
    { path: 'plugins/tabletop', status: 'confirmed' as const, id: 'tt' },
    { path: 'plugins/tabletop/web', status: 'confirmed' as const, id: 'ttw' },
    { path: 'plugins/snake', status: 'suggested' as const, id: 'sn' },
    { path: 'apps/web', status: 'ignored' as const, id: 'w' },
  ];

  it('the longest confirmed prefix wins, segment-wise', () => {
    expect(areaForPath(areas, 'plugins/tabletop/src/game.ts')?.id).toBe('tt');
    expect(areaForPath(areas, './plugins/tabletop/web/src/main.tsx')?.id).toBe('ttw');
    expect(areaForPath(areas, 'plugins/tabletop')?.id).toBe('tt');
    expect(areaForPath(areas, 'plugins/tabletop-x/a.ts')).toBeNull();
  });

  it('suggested and ignored areas, the root and invalid paths match nothing', () => {
    expect(areaForPath(areas, 'plugins/snake/index.ts')).toBeNull();
    expect(areaForPath(areas, 'apps/web/page.tsx')).toBeNull();
    expect(areaForPath(areas, '')).toBeNull();
    expect(areaForPath(areas, '/plugins/tabletop/a.ts')).toBeNull();
    expect(areaForPath(areas, 'plugins/../plugins/tabletop/a.ts')).toBeNull();
  });

  it('normalizeAreaPath: the stored form, null for the root, throws on an escape', () => {
    expect(normalizeAreaPath('./plugins//tabletop/')).toBe('plugins/tabletop');
    expect(normalizeAreaPath('.')).toBeNull();
    expect(() => normalizeAreaPath('../x')).toThrow();
    expect(() => normalizeAreaPath('C:/x')).toThrow();
  });
});

describe('the contract mirrors the runtime', () => {
  it('kinds, statuses and sources are the same lists', () => {
    expect(pinned).toEqual([true, true, true, true]);
    expect([...PROJECT_AREA_KINDS]).toEqual([...AREA_KINDS]);
    expect([...PROJECT_AREA_STATUSES]).toEqual([...AREA_STATUSES]);
    expect([...PROJECT_AREA_SOURCES]).toEqual([...AREA_SOURCES]);
  });
});
