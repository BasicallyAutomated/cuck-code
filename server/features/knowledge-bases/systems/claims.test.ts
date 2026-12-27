/**
 * A system's own docs claim what they name (./claims.ts, tagging layer 4b; A5.65). Pure: ./tag.ts ›
 * computeAssignments over AutoHUB's shape, a module whose shared services live outside its folder and are reached
 * through a DI container (no import names them):
 *
 *  - path     a unique path or path suffix the module's CLAUDE.md names puts that file in the module's scope;
 *  - symbol   a distinctive exported name the doc names puts its one defining file in scope;
 *  - cap      a hub file 15 systems import stays in the scope of the module whose doc claims it, ahead of the
 *             import edges (MAX_SCOPED_TOUCHES keeps the claim; mutant: no claim priority in the cap, red);
 *  - refused  an ambiguous name (`index.ts`, defined twice), a word-like symbol, the module's own files, and a doc with
 *             no home (the root CLAUDE.md) claim nothing.
 *
 * Mutant (the claim layer removed from computeAssignments): `path` and `symbol` fail.
 */
import { describe, expect, it } from 'vitest';
import { docClaims, isDistinctiveName } from './claims.ts';
import { computeAssignments, MAX_SCOPED_TOUCHES, type TagInput, type TagSystem } from './tag.ts';
import { SCOPE_MIN_CONFIDENCE } from './tokens.ts';

const system = (key: string, root: string): TagSystem => ({
  id: `sys-${key}`,
  key,
  name: key,
  status: 'confirmed',
  parentId: null,
  aliases: [],
  rules: [{ kind: 'path-glob', pattern: `${root}/**`, role: 'home', source: 'detected' }],
});

const files = [
  { id: 'doc-files', path: 'apps/server/src/modules/files/CLAUDE.md', isDoc: true },
  { id: 'doc-root', path: 'CLAUDE.md', isDoc: true },
  { id: 'files-router', path: 'apps/server/src/modules/files/router.ts', isDoc: false },
  { id: 'place', path: 'apps/server/src/core/services/file-access/place.ts', isDoc: false },
  { id: 'chunked', path: 'apps/server/src/plugins/lib/chunkedUploadRoutes.ts', isDoc: false },
  { id: 'layout', path: 'apps/server/src/core/services/home/HomeScreenLayoutService.ts', isDoc: false },
  { id: 'index-a', path: 'apps/server/src/core/services/a/index.ts', isDoc: false },
  { id: 'index-b', path: 'apps/server/src/core/services/b/index.ts', isDoc: false },
  { id: 'settings', path: 'apps/server/src/core/services/settings.ts', isDoc: false },
];

const systems = [system('files', 'apps/server/src/modules/files'), system('core', 'apps/server/src/core')];

const DOC = [
  '# Files',
  'Who reads what: one function, `core/services/file-access/place.ts`, and the chunked route',
  'plugins/lib/chunkedUploadRoutes.ts. The layout sink is HomeScreenLayoutService.',
  'Barrels: index.ts. Settings come from Settings. Our router.ts is ours.',
].join('\n');

const input = (over: Partial<TagInput> = {}): TagInput => ({
  files,
  systems,
  imports: [],
  importSpecs: new Map(),
  references: [],
  docText: new Map([
    ['doc-files', DOC],
    ['doc-root', DOC],
  ]),
  definitions: new Map([
    ['HomeScreenLayoutService', 'layout'],
    ['Settings', 'settings'],
  ]),
  commits: [],
  person: [],
  ...over,
});

const claimed = (assignments: ReturnType<typeof computeAssignments>, systemId: string) =>
  assignments
    .filter(
      (a) =>
        a.itemType === 'file' &&
        a.systemId === systemId &&
        a.role === 'touches' &&
        a.confidence >= SCOPE_MIN_CONFIDENCE &&
        a.evidence?.includes('named in') === true,
    )
    .map((a) => a.itemId)
    .sort();

describe("a system's own docs claim what they name", () => {
  it('path and symbol: the module doc puts its DI-reached shared files in its scope', () => {
    const assignments = computeAssignments(input());
    expect(claimed(assignments, 'sys-files')).toEqual(['chunked', 'layout', 'place']);
    const place = assignments.find((a) => a.itemId === 'place' && a.systemId === 'sys-files');
    expect(place?.evidence).toBe('named in apps/server/src/modules/files/CLAUDE.md');
    const layout = assignments.find((a) => a.itemId === 'layout' && a.systemId === 'sys-files');
    expect(layout?.evidence).toBe('defines HomeScreenLayoutService, named in apps/server/src/modules/files/CLAUDE.md');
  });

  it('refused: ambiguous names, word-like symbols, its own files and a doc with no home claim nothing', () => {
    const claims = docClaims({
      files,
      docText: new Map([
        ['doc-files', DOC],
        ['doc-root', DOC],
      ]),
      definitions: new Map([['Settings', 'settings']]),
      home: new Map([
        ['doc-files', 'sys-files'],
        ['files-router', 'sys-files'],
        ['place', 'sys-core'],
        ['chunked', 'sys-core'],
      ]),
      meaningful: (home, target) => home !== target,
    });
    const ids = claims.map((c) => c.fileId);
    expect(ids).not.toContain('index-a');
    expect(ids).not.toContain('index-b');
    expect(ids).not.toContain('files-router');
    expect(ids).not.toContain('settings');
    expect(claims.every((c) => c.systemId === 'sys-files')).toBe(true);
    expect(isDistinctiveName('Settings')).toBe(false);
    expect(isDistinctiveName('register')).toBe(false);
    expect(isDistinctiveName('HomeScreenLayoutService')).toBe(true);
    expect(isDistinctiveName('stamp_costs_for_day')).toBe(true);
  });

  it('without the docs nothing is claimed (the negative control)', () => {
    expect(claimed(computeAssignments(input({ docText: new Map() })), 'sys-files')).toEqual([]);
  });

  it('cap: a hub file every module imports stays in the scope of the module whose doc claims it', () => {
    const keys = Array.from({ length: 15 }, (_, i) => `m${String(i).padStart(2, '0')}`);
    const hub = { id: 'hub', path: 'core/prisma/vaultScope.ts', isDoc: false };
    const own = system('data', 'modules/data');
    const all = [system('core', 'core'), own, ...keys.map((key) => system(key, `modules/${key}`))];
    const files = [
      hub,
      { id: 'doc-data', path: 'modules/data/CLAUDE.md', isDoc: true },
      ...keys.map((key) => ({ id: `f-${key}`, path: `modules/${key}/a.ts`, isDoc: false })),
    ];
    // Every other module imports the hub five times (0.5 + 0.1 × 5 = 1.0); the data module never imports it.
    const imports = keys.flatMap((key) => Array.from({ length: 5 }, () => ({ from: `f-${key}`, to: 'hub', count: 1 })));
    const out = computeAssignments(
      input({
        files,
        systems: all,
        imports,
        docText: new Map([['doc-data', 'The vault scope lives in `vaultScope.ts`.']]),
        definitions: new Map(),
      }),
    );
    const inScope = out.filter(
      (a) => a.itemId === 'hub' && a.role === 'touches' && a.confidence >= SCOPE_MIN_CONFIDENCE,
    );
    expect(inScope).toHaveLength(MAX_SCOPED_TOUCHES);
    expect(inScope.map((a) => a.systemId)).toContain('sys-data');
  });
});
