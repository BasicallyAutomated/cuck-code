/**
 * Tagging (design § 7.4; proof row "a file importing two systems gets both touches; person removal tombstone blocks
 * re-add"; mutant: ignore the tombstone). In local mode on SQLite, a fixture project indexed into the real tables
 * (server/test/knowledge-index-fixture.ts), then the real job (./jobs.ts › tagBase):
 *
 *  - edges   raw imports resolve to files and calls to symbols (`stampCosts` through the import map, 0.95);
 *  - tags    a file importing two other systems touches both; a core file imported by two systems touches both
 *            (the design's CostTrackingService example); a doc naming a system's root twice touches it;
 *  - scope   `any` is the union of the systems' subtrees, `all` the files in each, and an unknown name is said;
 *  - FTS     the chunks' `systems` column carries the tokens, so `systems:sys_buildbooks` finds the importer;
 *  - person  a person's removal is a tombstone: the next run does not put it back, the scope and FTS drop the file;
 *  - again   a second run with nothing changed writes nothing.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { knowledgeDb } from '../repo.ts';
import { resolveSystems, scopedFileIds, systemsOfFiles, systemsSummary } from '../systems-hook.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { writeFixtureIndex } from '../../../test/knowledge-index-fixture.ts';
import { LOCAL_ORG_ID } from '../../auth/local.ts';
import { itemSystemsOf, setItemSystems, systemsOf } from './catalogue.ts';
import { tagBase, type TagSources } from './jobs.ts';

const FILES: Record<string, string> = {
  'apps/server/src/modules/launchsite/router.ts': [
    "import { stampCosts } from '../../core/services/CostTrackingService.ts';",
    "import { postInvoice } from '../buildbooks/service.ts';",
    "import { playMedia } from '../media/player.ts';",
    'export function createProject() {',
    '  stampCosts();',
    '  postInvoice();',
    '  playMedia();',
    '}',
  ].join('\n'),
  'apps/server/src/modules/launchsite/phase.ts': 'export function phase() {}\n',
  'apps/server/src/modules/launchsite/budget.ts': 'export function budget() {}\n',
  'apps/server/src/modules/buildbooks/service.ts':
    "import { stampCosts } from '../../core/services/CostTrackingService.ts';\nexport function postInvoice() {\n  stampCosts();\n}\n",
  'apps/server/src/modules/buildbooks/ledger.ts': 'export function ledger() {}\n',
  'apps/server/src/modules/buildbooks/ap.ts': 'export function ap() {}\n',
  'apps/server/src/modules/media/player.ts': 'export function playMedia() {}\n',
  'apps/server/src/modules/media/library.ts': 'export function library() {}\n',
  'apps/server/src/modules/media/channels.ts': 'export function channels() {}\n',
  'apps/server/src/core/services/CostTrackingService.ts': '/** The one sink. */\nexport function stampCosts() {}\n',
  'docs/costs.md':
    '# Costs\n\nInvoices post in apps/server/src/modules/buildbooks and are stamped there.\n\nSee apps/server/src/modules/buildbooks/ap.ts.\n',
};

const sources: TagSources = {
  readFile: (path) => Promise.resolve(FILES[path] ?? null),
  commits: () => Promise.resolve([]),
};

describe('tagging systems (local mode, real tables)', () => {
  let t: TestServer;
  let baseId: string;
  const db = () => knowledgeDb(t.handle.db);
  const fileId = async (path: string) =>
    (
      await db()
        .selectFrom('knowledge_files')
        .select('id')
        .where('knowledge_base_id', '=', baseId)
        .where('path', '=', path)
        .executeTakeFirstOrThrow()
    ).id;
  const scope = async (names: string[], match: 'any' | 'all') => {
    const resolved = await resolveSystems(db(), baseId, names);
    const ids = await scopedFileIds(db(), baseId, { systemIds: resolved.systemIds, match, minConfidence: 0.5 });
    const paths = await db()
      .selectFrom('knowledge_files')
      .select(['id', 'path'])
      .where('knowledge_base_id', '=', baseId)
      .execute();
    return (ids ?? []).map((id) => paths.find((row) => row.id === id)?.path).sort();
  };
  const ftsPaths = async (token: string) =>
    (
      await sql<{ path: string }>`select distinct f.path from knowledge_index_fts x
        join knowledge_index_chunks c on c.rowid_ = x.rowid join knowledge_files f on f.id = c.file_id
        where knowledge_index_fts match ${`systems:${token}`} and c.knowledge_base_id = ${baseId}`.execute(t.handle.db)
    ).rows
      .map((row) => row.path)
      .sort();

  beforeAll(async () => {
    t = await testServer();
    baseId = await writeFixtureIndex(t.handle.db, {
      orgId: LOCAL_ORG_ID,
      projectId: null,
      name: 'fixture (project index)',
      files: FILES,
    });
  });
  afterAll(async () => {
    await t.close();
  });

  it('detects the systems and resolves the edges', async () => {
    const report = await tagBase(t.built.services, baseId, sources);
    expect(report.detected).toBeGreaterThanOrEqual(4);
    expect(report.edges.imports).toBe(4);
    const keys = (await systemsOf(db(), baseId)).map((system) => system.key);
    expect(keys).toEqual(expect.arrayContaining(['buildbooks', 'launchsite', 'media', 'server']));
    const call = await sql<{
      resolution: string;
      confidence: number;
      name: string;
    }>`select e.resolution, e.confidence, s.name
      from knowledge_edges e join knowledge_symbols s on s.id = e.to_id
      join knowledge_symbols f on f.id = e.from_id
      where e.kind = 'calls' and f.name = 'createProject' and s.name = 'stampCosts'`.execute(t.handle.db);
    expect(call.rows).toEqual([{ resolution: 'import-map', confidence: 0.95, name: 'stampCosts' }]);
  });

  it('tags homes and touches: an importer of two systems, a core file imported by two, a doc naming a root', async () => {
    const router = await itemSystemsOf(db(), baseId, 'apps/server/src/modules/launchsite/router.ts');
    expect(router.systems.map((system) => `${system.role}:${system.key}:${system.source}`)).toEqual([
      'home:launchsite:path-rule',
      'touches:buildbooks:import-graph',
      'touches:media:import-graph',
    ]);
    const core = await itemSystemsOf(db(), baseId, 'apps/server/src/core/services/CostTrackingService.ts');
    expect(core.systems.map((system) => `${system.role}:${system.key}`)).toEqual([
      'home:server',
      'touches:buildbooks',
      'touches:launchsite',
    ]);
    expect(core.systems.find((system) => system.key === 'launchsite')?.evidence).toBe(
      'imported by apps/server/src/modules/launchsite/router.ts',
    );
    const doc = await itemSystemsOf(db(), baseId, 'docs/costs.md');
    expect(doc.systems).toEqual([
      {
        key: 'buildbooks',
        role: 'touches',
        source: 'doc-mention',
        confidence: 0.6,
        evidence: 'mentions buildbooks 2×',
      },
    ]);
    const map = await systemsOfFiles(db(), baseId, [await fileId('apps/server/src/modules/launchsite/router.ts')]);
    expect([...map.values()][0]?.[0]).toEqual({ key: 'launchsite', role: 'home' });
    expect(await systemsSummary(db(), baseId)).toMatchObject({ untaggedFiles: 1 });
  });

  it('scopes by any (subtrees) and all, and says what an unknown name matched', async () => {
    expect(await scope(['buildbooks'], 'any')).toEqual([
      'apps/server/src/core/services/CostTrackingService.ts',
      'apps/server/src/modules/buildbooks/ap.ts',
      'apps/server/src/modules/buildbooks/ledger.ts',
      'apps/server/src/modules/buildbooks/service.ts',
      'apps/server/src/modules/launchsite/router.ts',
      'docs/costs.md',
    ]);
    // In both: the router (home launchsite, imports buildbooks), the core file both import, and buildbooks' service
    // (imported by the launchsite router).
    expect(await scope(['launchsite', 'build-books'], 'all')).toEqual([
      'apps/server/src/core/services/CostTrackingService.ts',
      'apps/server/src/modules/buildbooks/service.ts',
      'apps/server/src/modules/launchsite/router.ts',
    ]);
    expect(await scope(['server'], 'any')).toHaveLength(Object.keys(FILES).length);
    const miss = await resolveSystems(db(), baseId, ['buildbook']);
    expect(miss.systemIds).toEqual([]);
    expect(miss.note).toContain('did you mean `buildbooks`?');
  });

  it('writes the system tokens into the chunks’ FTS rows, ancestors included', async () => {
    expect(await ftsPaths('sys_buildbooks')).toEqual([
      'apps/server/src/core/services/CostTrackingService.ts',
      'apps/server/src/modules/buildbooks/ap.ts',
      'apps/server/src/modules/buildbooks/ledger.ts',
      'apps/server/src/modules/buildbooks/service.ts',
      'apps/server/src/modules/launchsite/router.ts',
      'docs/costs.md',
    ]);
    expect(await ftsPaths('sys_server')).toContain('apps/server/src/modules/media/player.ts');
  });

  it('a second run with nothing changed writes nothing', async () => {
    const report = await tagBase(t.built.services, baseId, sources);
    expect(report.assignments).toEqual({ written: 0, removed: 0 });
    expect(report.ftsRows).toBe(0);
  });

  it('a person’s removal is a tombstone the next run never overrides', async () => {
    const path = 'apps/server/src/modules/launchsite/router.ts';
    await setItemSystems(db(), baseId, path, [], ['buildbooks']);
    await tagBase(t.built.services, baseId, sources);
    expect((await itemSystemsOf(db(), baseId, path)).systems.map((system) => system.key)).toEqual([
      'launchsite',
      'media',
    ]);
    expect(await scope(['buildbooks'], 'any')).not.toContain(path);
    expect(await ftsPaths('sys_buildbooks')).not.toContain(path);
    // Adding it back is a person's too.
    await setItemSystems(db(), baseId, path, ['buildbooks'], []);
    await tagBase(t.built.services, baseId, sources);
    expect(
      (await itemSystemsOf(db(), baseId, path)).systems.find((system) => system.key === 'buildbooks'),
    ).toMatchObject({ source: 'person', confidence: 1 });
  });
});

describe('through a barrel (a package imported by name, re-exported from its index)', () => {
  let t: TestServer;
  let baseId: string;
  const BARREL: Record<string, string> = {
    'packages/shared/package.json': '{ "name": "@app/shared" }',
    'packages/shared/src/index.ts': "export * from './policy.ts';\nexport * from './dates.ts';\n",
    'packages/shared/src/policy.ts': 'export function resolvePolicy() {\n  return 1;\n}\n',
    'packages/shared/src/dates.ts': 'export function today() {\n  return 2;\n}\n',
    'apps/server/src/modules/auth/session.ts':
      "import { resolvePolicy } from '@app/shared';\nexport function issue() {\n  return resolvePolicy();\n}\n",
    'apps/server/src/modules/auth/login.ts': 'export function login() {}\n',
    'apps/server/src/modules/auth/lockout.ts': 'export function lockout() {}\n',
    'apps/server/src/modules/media/a.ts': 'export function resolvePolicyOfMedia() {}\n',
    'apps/server/src/modules/media/b.ts': 'export function b() {}\n',
    'apps/server/src/modules/media/c.ts': 'export function c() {}\n',
  };
  const barrelSources: TagSources = {
    readFile: (path) => Promise.resolve(BARREL[path] ?? null),
    commits: () => Promise.resolve([]),
  };

  beforeAll(async () => {
    t = await testServer();
    baseId = await writeFixtureIndex(t.handle.db, {
      orgId: LOCAL_ORG_ID,
      projectId: null,
      name: 'barrel',
      files: BARREL,
    });
    await tagBase(t.built.services, baseId, barrelSources);
  });
  afterAll(async () => {
    await t.close();
  });

  it('a call into a re-exported function resolves by the import map, through the barrel', async () => {
    const call = await sql<{ resolution: string; confidence: number }>`select e.resolution, e.confidence
      from knowledge_edges e join knowledge_symbols s on s.id = e.to_id join knowledge_symbols f on f.id = e.from_id
      where e.kind = 'calls' and f.name = 'issue' and s.name = 'resolvePolicy'`.execute(t.handle.db);
    expect(call.rows).toEqual([{ resolution: 'import-map', confidence: 0.95 }]);
  });

  it('the re-exported file touches the system that calls it, though no import names it', async () => {
    const policy = await itemSystemsOf(knowledgeDb(t.handle.db), baseId, 'packages/shared/src/policy.ts');
    expect(policy.systems.map((system) => `${system.role}:${system.key}:${system.source}`)).toEqual([
      'home:shared:path-rule',
      'touches:auth:reference',
    ]);
    // Negative control: a file of the same barrel nobody calls touches nothing.
    const dates = await itemSystemsOf(knowledgeDb(t.handle.db), baseId, 'packages/shared/src/dates.ts');
    expect(dates.systems.map((system) => system.key)).toEqual(['shared']);
  });
});
