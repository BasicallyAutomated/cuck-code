/**
 * The tag job as production runs it (./jobs.ts › runTagSystems, the handler in ../systems-hook.ts), in local mode on
 * SQLite with the index writer's own rows (server/test/knowledge-index-fixture.ts → index/write.ts › writeFile):
 *
 *  - partial  the index writes a base in steps: tagging waits for the pass to be complete (a retry is queued), and
 *             detection then sees EVERY module, not the first step's (mutant: detect on the first run, complete or
 *             not, as before);
 *  - removed  a system a person deleted is not detected back by the next pass;
 *  - overlap  two runs of one base never overlap (the second joins the first, which goes once more), two raw runs at
 *             once both finish (idempotent inserts; mutant: no `onConflict`), and a second base waits its turn;
 *  - FTS      a row tagging rewrote holds exactly the words the index writer wrote, apart from `systems` (mutant:
 *             the old builders, `ident` from the index text);
 *  - scope    the word index's `sys_` tokens and scopedFileIds give the SAME files for every system, with a
 *             tombstone and an ignored system in the tree (mutant: subtrees stop at an ignored system).
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { knowledgeDb } from '../repo.ts';
import { resolveSystems, scopedFileIds, TAG_SYSTEMS_JOB, tagSystemsJob } from '../systems-hook.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { writeFixtureFile, writeFixtureIndex } from '../../../test/knowledge-index-fixture.ts';
import { LOCAL_ORG_ID } from '../../auth/local.ts';
import { deleteSystem, setItemSystems, setSystemStatus, systemsOf } from './catalogue.ts';
import { forgetTagged, runTagSystems, tagBase, type TagSources } from './jobs.ts';
import { systemToken } from './rules.ts';

const module = (name: string): Record<string, string> => ({
  [`apps/server/src/modules/${name}/router.ts`]: `export function ${name}Router() {}\n`,
  [`apps/server/src/modules/${name}/service.ts`]: `export function ${name}Service() {}\n`,
  [`apps/server/src/modules/${name}/repo.ts`]: `export function ${name}Repo() {}\n`,
});

const FIRST = { ...module('launchsite'), ...module('buildbooks') };
const SECOND = { ...module('media'), ...module('stockyard'), ...module('drilldown') };
const ALL: Record<string, string> = { ...FIRST, ...SECOND };
const sourcesOf = (files: Record<string, string>): TagSources => ({
  readFile: (path) => Promise.resolve(files[path] ?? null),
  commits: () => Promise.resolve([]),
});

describe('the tag job (local mode, real tables, the index writer’s rows)', () => {
  let t: TestServer;
  const db = () => knowledgeDb(t.handle.db);
  const setState = async (baseId: string, state: { status: 'idle' | 'indexing'; pending: number }) => {
    await db()
      .updateTable('knowledge_index_state')
      .set((eb) => ({
        status: state.status,
        files_pending: state.pending,
        finished_at: state.status === 'idle' ? new Date() : null,
        index_version: eb('index_version', '+', 1),
      }))
      .where('knowledge_base_id', '=', baseId)
      .execute();
  };
  const newBase = async (name: string, files: Record<string, string>) =>
    writeFixtureIndex(t.handle.db, { orgId: LOCAL_ORG_ID, projectId: null, name, files });
  const keys = async (baseId: string) => (await systemsOf(db(), baseId)).map((system) => system.key).sort();
  const retries = async (baseId: string) =>
    (
      await sql<{ dedupe_key: string }>`select dedupe_key from jobs where type = ${TAG_SYSTEMS_JOB}
        and status = 'pending' and payload like ${`%${baseId}%`}`.execute(t.handle.db)
    ).rows.map((row) => row.dedupe_key);

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  it('partial: a base written in two steps is tagged once complete, and detection sees every module', async () => {
    const baseId = await newBase('two steps', FIRST);
    await setState(baseId, { status: 'indexing', pending: Object.keys(SECOND).length });
    // Mid-pass: an incremental request waits (its retry is queued), and even a catalogue retag (allowed mid-pass)
    // detects nothing from a half-written index.
    await tagSystemsJob(t.built.services, { baseId, fileIds: [] });
    expect(await retries(baseId)).toEqual([`tag:${baseId}:inc:a`]);
    expect(await keys(baseId)).toEqual([]);
    const full = await runTagSystems(t.built.services, baseId, { full: true, sources: sourcesOf(FIRST) });
    expect(full).toMatchObject({ ran: true, report: { detected: 0 } });
    expect(await keys(baseId)).toEqual([]);
    // The second step, and the pass is complete.
    for (const [path, text] of Object.entries(SECOND))
      await writeFixtureFile(t.handle.db, baseId, LOCAL_ORG_ID, path, text);
    await setState(baseId, { status: 'idle', pending: 0 });
    const done = await runTagSystems(t.built.services, baseId, { sources: sourcesOf(ALL) });
    expect(done.ran).toBe(true);
    expect(await keys(baseId)).toEqual(
      expect.arrayContaining(['buildbooks', 'drilldown', 'launchsite', 'media', 'stockyard']),
    );
    // The same index version is not tagged twice; a retry of a finished pass costs one look.
    expect(await runTagSystems(t.built.services, baseId, { sources: sourcesOf(ALL) })).toEqual({
      ran: false,
      reason: 'tagged',
    });
  });

  it('removed: a system a person deleted is not detected back by the next pass', async () => {
    const baseId = await newBase('deleted', ALL);
    await runTagSystems(t.built.services, baseId, { sources: sourcesOf(ALL) });
    const media = (await systemsOf(db(), baseId)).find((system) => system.key === 'media');
    if (media === undefined) throw new Error('no media system');
    await deleteSystem(db(), baseId, media.id);
    await writeFixtureFile(t.handle.db, baseId, LOCAL_ORG_ID, 'apps/server/src/modules/media/new.ts', 'export {};\n');
    await setState(baseId, { status: 'idle', pending: 0 });
    expect(await runTagSystems(t.built.services, baseId, { sources: sourcesOf(ALL) })).toMatchObject({ ran: true });
    expect(await keys(baseId)).not.toContain('media');
  });

  it('overlap: one run per base (a second request joins it), raw runs at once both finish, a second base waits', async () => {
    const baseId = await newBase('overlap', ALL);
    const other = await newBase('other', ALL);
    forgetTagged();
    const first = runTagSystems(t.built.services, baseId, { sources: sourcesOf(ALL) });
    const second = await runTagSystems(t.built.services, baseId, { sources: sourcesOf(ALL) });
    expect(second).toEqual({ ran: false, reason: 'joined' });
    expect(await runTagSystems(t.built.services, other, { sources: sourcesOf(ALL) })).toEqual({
      ran: false,
      reason: 'busy',
    });
    expect((await first).ran).toBe(true);
    // A busy request queues its retry through the handler.
    // Two raw runs over a base with systems and no assignments yet: both compute the same rows and insert them.
    await db().deleteFrom('knowledge_item_systems').where('knowledge_base_id', '=', other).execute();
    await runTagSystems(t.built.services, other, { full: true, sources: sourcesOf(ALL) });
    await db().deleteFrom('knowledge_item_systems').where('knowledge_base_id', '=', other).execute();
    const results = await Promise.allSettled([
      tagBase(t.built.services, other, sourcesOf(ALL)),
      tagBase(t.built.services, other, sourcesOf(ALL)),
    ]);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
  });

  it('FTS: a row tagging rewrote holds the index writer’s words, only its systems differ', async () => {
    const files: Record<string, string> = {
      ...ALL,
      'apps/server/src/modules/launchsite/costs.ts': [
        "import { buildbooksService } from '../buildbooks/service.ts';",
        '/** Stamps the costs of a project (CostTrackingService). */',
        'export class ProjectCosts {',
        '  stampCostsForDay(dayKey: string) {',
        '    return buildbooksService(dayKey);',
        '  }',
        '}',
        'export const MAX_FILE_BYTES = 10;',
      ].join('\n'),
      'docs/launch-site.md': '# Launch Site\n\nProjects, phases and `stampCostsForDay`.\n',
    };
    const baseId = await newBase('fts', files);
    await sql`create virtual table if not exists temp.kb_vocab using fts5vocab('main', 'knowledge_index_fts', 'instance')`.execute(
      t.handle.db,
    );
    const words = async () =>
      (
        await sql<{ doc: number; col: string; term: string; n: number }>`select v.doc, v.col, v.term, count(*) as n
          from temp.kb_vocab v join knowledge_index_chunks c on c.rowid_ = v.doc
          where c.knowledge_base_id = ${baseId} and v.col != 'systems' group by v.doc, v.col, v.term`.execute(
          t.handle.db,
        )
      ).rows
        .map((row) => `${String(row.doc)}|${row.col}|${row.term}|${String(row.n)}`)
        .sort();
    const systemsWords = async () =>
      (
        await sql<{ term: string }>`select distinct v.term from temp.kb_vocab v
          join knowledge_index_chunks c on c.rowid_ = v.doc
          where c.knowledge_base_id = ${baseId} and v.col = 'systems'`.execute(t.handle.db)
      ).rows.map((row) => row.term);
    const before = await words();
    expect(before.some((word) => word.includes('|ident|stamp'))).toBe(true);
    expect(before.some((word) => word.includes('|symbols|stampcostsforday'))).toBe(true);
    const report = await runTagSystems(t.built.services, baseId, { full: true, sources: sourcesOf(files) });
    expect(report).toMatchObject({ ran: true });
    if (report.ran) expect(report.report.ftsRows).toBeGreaterThan(0);
    expect(await words()).toEqual(before);
    expect(await systemsWords()).toEqual(expect.arrayContaining([systemToken('launchsite'), systemToken('server')]));
  });

  it('scope: the word index and scopedFileIds give the same files for every system', async () => {
    const baseId = await newBase('scope', {
      ...ALL,
      'docs/inventory.md': '# Inventory\n\nWhat is on hand.\n',
      'apps/server/src/modules/launchsite/uses.ts':
        "import { buildbooksService } from '../buildbooks/service.ts';\nimport { mediaService } from '../media/service.ts';\nexport function uses() {\n  buildbooksService();\n  mediaService();\n}\n",
    });
    await runTagSystems(t.built.services, baseId, { sources: sourcesOf(ALL) });
    const systems = await systemsOf(db(), baseId);
    const byKey = (key: string) => {
      const found = systems.find((system) => system.key === key);
      if (found === undefined) throw new Error(`no ${key}`);
      return found;
    };
    // A tombstone, and an ignored system under `server` that a person put a file outside `server` in.
    await setItemSystems(db(), baseId, 'apps/server/src/modules/launchsite/uses.ts', [], ['media']);
    await setItemSystems(db(), baseId, 'docs/inventory.md', ['stockyard'], []);
    await setSystemStatus(db(), baseId, byKey('stockyard').id, 'ignored', new Date());
    await runTagSystems(t.built.services, baseId, { full: true, sources: sourcesOf(ALL) });
    const pathOf = new Map(
      (
        await db()
          .selectFrom('knowledge_files')
          .select(['id', 'path'])
          .where('knowledge_base_id', '=', baseId)
          .execute()
      ).map((row) => [row.id, row.path]),
    );
    const viaWords = async (key: string) =>
      (
        await sql<{ path: string }>`select distinct f.path from knowledge_index_fts x
          join knowledge_index_chunks c on c.rowid_ = x.rowid join knowledge_files f on f.id = c.file_id
          where knowledge_index_fts match ${`systems:${systemToken(key)}`} and c.knowledge_base_id = ${baseId}`.execute(
          t.handle.db,
        )
      ).rows
        .map((row) => row.path)
        .sort();
    const viaFiles = async (key: string) => {
      const resolved = await resolveSystems(db(), baseId, [key]);
      const ids = await scopedFileIds(db(), baseId, { systemIds: resolved.systemIds, match: 'any', minConfidence: 0 });
      return (ids ?? []).map((id) => pathOf.get(id) ?? id).sort();
    };
    for (const system of systems.filter((row) => row.key !== 'stockyard')) {
      expect(await viaFiles(system.key), system.key).toEqual(await viaWords(system.key));
    }
    expect(await viaFiles('media')).not.toContain('apps/server/src/modules/launchsite/uses.ts');
    // The ignored system's files stay in `server`'s scope, the one a person put there too.
    expect(await viaFiles('server')).toContain('apps/server/src/modules/stockyard/router.ts');
    expect(await viaFiles('server')).toContain('docs/inventory.md');
  });
});
