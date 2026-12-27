/**
 * A project index's status never counts the base on a request (2026-12-01: one `GET /v1/knowledge-bases/:id` of
 * AutoHUB's base froze the engine for 159 s, its untagged-files count scanning every file assignment once per file).
 *
 *  - read      the status answers the state's counters, whatever rows the base holds (a status that counts rows
 *              answers the rows: the old code fails here);
 *  - never     a base whose counters were never written queues one count job (and shows the state meanwhile);
 *  - refresh   `refreshCounters`, slice by slice (more files, symbols and edges than one slice; chunks under every
 *              hash prefix, a non-hex hash too), writes exactly what whole-base counts give, untagged files and
 *              truncated paths included;
 *  - systems   the systems list reads each system's stored counts, and their refresh equals the joined counts.
 */
import { randomUUID } from 'node:crypto';
import { sql, type RawBuilder } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { knowledgeDb } from '../repo.ts';
import { systemsSummary } from '../systems-hook.ts';
import { refreshSystemCounts, SCOPE_MIN_CONFIDENCE, systemsOf } from '../systems/catalogue.ts';
import { COUNT_JOB, refreshCounters, statusOf } from './status.ts';

const FILES = 2_500;
const SYMBOLS = 25_000;
const CALLS = 25_000;
const IMPORTS = 20_000;
const CHUNKS = 3_000;
const MODEL = 'test-embedder';
const DIMS = 4;

describe('the project index status reads counters, never the rows', () => {
  let t: TestServer;
  const baseId = randomUUID();
  const systemId = randomUUID();
  const db = () => knowledgeDb(t.handle.db);

  beforeAll(async () => {
    t = await testServer();
    const now = new Date();
    await db()
      .insertInto('knowledge_bases')
      .values({
        id: baseId,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'Large (code)',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    await db()
      .insertInto('knowledge_index_state')
      .values({
        knowledge_base_id: baseId,
        org_id: LOCAL_ORG_ID,
        project_id: null,
        root_kind: 'folder',
        status: 'idle',
        index_version: 1,
        head_commit: null,
        dirty_hash: null,
        files_total: 0,
        files_indexed: 0,
        files_pending: 0,
        files_skipped: 0,
        chunks_total: 0,
        chunks_embeddable: 0,
        chunks_embedded: 0,
        symbols_total: 0,
        edges_total: 0,
        embed_model: MODEL,
        embed_dims: DIMS,
        reembed_from_model: null,
        reembed_from_dims: null,
        vectors_off_reason: null,
        embed_estimate_usd: null,
        embed_approved_usd: null,
        embed_estimate_tokens: null,
        embed_approved_tokens: null,
        skipped_json: '{}',
        last_error: null,
        started_at: null,
        finished_at: now,
        updated_at: now,
      })
      .execute();
    const at = now.toISOString();
    // Files: every 10th skipped (binary), every 7th words-only, every 11th truncated, every 13th read by lines.
    await sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < ${FILES})
      insert into knowledge_files (id, knowledge_base_id, org_id, path, blob_sha, language, kind, state, skip_rule,
        embed_policy, size_bytes, truncated, analyzer, last_commit, last_author_day, indexed_at)
      select lower(hex(randomblob(16))), ${baseId}, ${LOCAL_ORG_ID}, printf('src/f%05d.ts', i), 'sha', 'typescript',
        case when i % 17 = 0 then 'doc' else 'code' end,
        case when i % 10 = 0 then 'skipped' else 'indexed' end,
        case when i % 10 = 0 then 'binary' when i % 7 = 0 then 'generated' else null end,
        case when i % 10 = 0 or i % 7 = 0 then 'lexical-only' else 'full' end,
        100, case when i % 11 = 0 then 1 else 0 end, case when i % 13 = 0 then 'lines' else 'tree-sitter' end,
        null, null, ${at}
      from n`.execute(t.handle.db);
    await db()
      .insertInto('knowledge_systems')
      .values({
        id: systemId,
        knowledge_base_id: baseId,
        org_id: LOCAL_ORG_ID,
        key: 'core',
        name: 'Core',
        description: '',
        kind: 'module',
        parent_id: null,
        area_id: null,
        status: 'confirmed',
        source: 'module-dir',
        aliases_json: '[]',
        created_at: now,
        updated_at: now,
      })
      .execute();
    // Homes for two files in three; a third of those at confidence 0 (a person's removal: no home).
    await sql`insert into knowledge_item_systems (item_type, item_id, system_id, knowledge_base_id, role, source,
        confidence, evidence)
      select 'file', f.id, ${systemId}, ${baseId}, 'home', 'path-rule',
        case when f.rowid_ % 9 = 0 then 0 else 0.9 end, null
      from knowledge_files f where f.knowledge_base_id = ${baseId} and f.rowid_ % 3 <> 0`.execute(t.handle.db);
    await sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < ${SYMBOLS})
      insert into knowledge_symbols (id, knowledge_base_id, file_id, name, qualified_name, kind, signature, doc,
        start_line, end_line, exported, language)
      select lower(hex(randomblob(16))), ${baseId},
        (select id from knowledge_files
          where knowledge_base_id = ${baseId} and path = printf('src/f%05d.ts', i % ${FILES} + 1)),
        printf('name%d', i % 9000), printf('q.name%d', i), 'function', null, null, 1, 2, 1, 'typescript'
      from n`.execute(t.handle.db);
    for (const [kind, count] of [
      ['calls', CALLS],
      ['imports', IMPORTS],
    ] as const) {
      await sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < ${count})
        insert into knowledge_edges (knowledge_base_id, from_type, from_id, to_type, to_id, kind, confidence,
          resolution, count)
        select ${baseId}, 'symbol', printf('from%d', i), 'symbol', printf('to%d', i), ${kind}, 0.9, 'unique-name', 1
        from n`.execute(t.handle.db);
    }
    // Chunks under every hash prefix (random sha-like hex), plus the ends: below `01`, from `ff`, and not hex at all.
    await sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < ${CHUNKS})
      insert into knowledge_index_chunks (id, knowledge_base_id, org_id, file_id, document_id, position, start_line,
        end_line, symbol_id, heading_path, content_hash, embeddable, display_text, index_text, summary)
      select lower(hex(randomblob(16))), ${baseId}, ${LOCAL_ORG_ID},
        (select id from knowledge_files
          where knowledge_base_id = ${baseId} and path = printf('src/f%05d.ts', i % ${FILES} + 1)),
        null, i, 1, 2, null, null,
        case i when 1 then '0000' when 2 then 'ffff' when 3 then 'zz-not-hex' when 4 then '' else
          lower(hex(randomblob(32))) end,
        case when i % 5 = 0 then 0 else 1 end, 'text', 'text', null
      from n`.execute(t.handle.db);
    await sql`insert into knowledge_embeddings (content_hash, model, dims, vec, bits, created_at)
      select distinct content_hash, ${MODEL}, ${DIMS}, x'00000000', x'00', ${at} from knowledge_index_chunks
      where knowledge_base_id = ${baseId} and position % 4 <> 0`.execute(t.handle.db);
  }, 120_000);

  afterAll(async () => {
    await t.close();
  });

  it('read: the status answers the counters, not a count of the rows', async () => {
    const at = new Date();
    await db()
      .updateTable('knowledge_index_state')
      .set({
        files_total: 7,
        files_indexed: 5,
        files_skipped: 2,
        files_lexical_only: 3,
        files_fallback: 1,
        files_untagged: 4,
        truncated_json: JSON.stringify(['src/big.ts']),
        skipped_json: JSON.stringify({ binary: 2 }),
        chunks_total: 9,
        chunks_embeddable: 8,
        chunks_embedded: 6,
        symbols_total: 11,
        edges_total: 13,
        counted_at: at,
      })
      .where('knowledge_base_id', '=', baseId)
      .execute();
    const status = await statusOf(db(), baseId, randomUUID(), { ai: null, stale: false, enabled: true });
    expect(status.files).toEqual({ total: 7, indexed: 5, pending: 0, lexicalOnly: 3, skipped: 2 });
    expect(status.skipped).toEqual({ binary: 2 });
    expect(status.truncatedPaths).toEqual(['src/big.ts']);
    expect(status.chunks).toEqual({ total: 9, embeddable: 8, embedded: 6 });
    expect(status.symbols).toEqual({ total: 11, fallback: 1, edges: 13 });
    expect(status.systems).toEqual({ confirmed: 1, suggested: 0, untaggedFiles: 4 });
  });

  it('never: a base never counted queues one count job and shows what the state holds', async () => {
    await db()
      .updateTable('knowledge_index_state')
      .set({ counted_at: null })
      .where('knowledge_base_id', '=', baseId)
      .execute();
    const status = await statusOf(db(), baseId, randomUUID(), { ai: null, stale: false, enabled: true });
    expect(status.files.total).toBe(7);
    await statusOf(db(), baseId, randomUUID(), { ai: null, stale: false, enabled: true });
    const jobs = await sql<{ n: number }>`select count(*) as n from jobs
      where type = ${COUNT_JOB} and dedupe_key = ${`count:${baseId}`}`.execute(t.handle.db);
    expect(jobs.rows[0]?.n).toBe(1);
  });

  it('refresh: the slices add up to the whole-base counts', async () => {
    const one = async (query: RawBuilder<{ n: number }>) => (await query.execute(t.handle.db)).rows[0]?.n ?? 0;
    const want = {
      files: await one(sql`select count(*) as n from knowledge_files where knowledge_base_id = ${baseId}`),
      indexed: await one(sql`select count(*) as n from knowledge_files
        where knowledge_base_id = ${baseId} and state = 'indexed'`),
      lexical: await one(sql`select count(*) as n from knowledge_files
        where knowledge_base_id = ${baseId} and state = 'indexed' and embed_policy = 'lexical-only'`),
      fallback: await one(sql`select count(*) as n from knowledge_files where knowledge_base_id = ${baseId}
        and state = 'indexed' and analyzer = 'lines' and kind in ('code', 'test')`),
      chunks: await one(sql`select count(*) as n from knowledge_index_chunks where knowledge_base_id = ${baseId}`),
      embeddable: await one(sql`select count(*) as n from knowledge_index_chunks
        where knowledge_base_id = ${baseId} and embeddable = 1`),
      embedded: await one(sql`select count(*) as n from knowledge_index_chunks c
        where c.knowledge_base_id = ${baseId} and c.embeddable = 1 and exists (select 1 from knowledge_embeddings e
          where e.content_hash = c.content_hash and e.model = ${MODEL} and e.dims = ${DIMS})`),
      rules: Object.fromEntries(
        (
          await sql<{ rule: string; n: number }>`select skip_rule as rule, count(*) as n from knowledge_files
            where knowledge_base_id = ${baseId} and skip_rule is not null group by skip_rule`.execute(t.handle.db)
        ).rows.map((row) => [row.rule, row.n]),
      ),
      truncated: (
        await sql<{ path: string }>`select path from knowledge_files
          where knowledge_base_id = ${baseId} and truncated = 1 order by path`.execute(t.handle.db)
      ).rows.map((row) => row.path),
    };
    const summary = await systemsSummary(db(), baseId);
    // the fixture is larger than one slice of each kind, and its rows are what the counts below expect
    expect(want.files).toBe(FILES);
    expect(want.chunks).toBe(CHUNKS);
    expect(summary.untaggedFiles).toBeGreaterThan(0);
    expect(want.embedded).toBeGreaterThan(0);
    expect(want.embedded).toBeLessThan(want.embeddable);

    await refreshCounters(db(), baseId, new Date());
    const status = await statusOf(db(), baseId, randomUUID(), { ai: null, stale: false, enabled: true });
    expect(status.files).toEqual({
      total: want.files,
      indexed: want.indexed,
      pending: 0,
      lexicalOnly: want.lexical,
      skipped: want.files - want.indexed,
    });
    expect(status.skipped).toEqual(want.rules);
    expect(want.rules).toMatchObject({ binary: FILES / 10 });
    expect(status.truncatedPaths).toEqual(want.truncated);
    expect(status.chunks).toEqual({ total: want.chunks, embeddable: want.embeddable, embedded: want.embedded });
    expect(status.symbols).toEqual({ total: SYMBOLS, fallback: want.fallback, edges: CALLS + IMPORTS });
    expect(status.systems).toEqual({ confirmed: 1, suggested: 0, untaggedFiles: summary.untaggedFiles });
    const counted = await db()
      .selectFrom('knowledge_index_state')
      .select('counted_at')
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
    expect(counted.counted_at).not.toBeNull();
  }, 60_000);

  it("systems: the list reads each system's counts, and their refresh equals the joined counts", async () => {
    await db()
      .updateTable('knowledge_systems')
      .set({ files_count: 3, symbols_count: 5, chunks_count: 7 })
      .where('id', '=', systemId)
      .execute();
    expect((await systemsOf(db(), baseId)).map((system) => system.counts)).toEqual([
      { files: 3, symbols: 5, chunks: 7 },
    ]);
    const joined = (
      await sql<{ files: number; symbols: number; chunks: number }>`select
          (select count(distinct a.item_id) from knowledge_item_systems a where a.system_id = ${systemId}
            and a.item_type = 'file' and a.confidence >= ${SCOPE_MIN_CONFIDENCE}) as files,
          (select count(distinct y.id) from knowledge_item_systems a join knowledge_symbols y on y.file_id = a.item_id
            where a.system_id = ${systemId} and a.item_type = 'file' and a.confidence >= ${SCOPE_MIN_CONFIDENCE})
            as symbols,
          (select count(distinct c.id) from knowledge_item_systems a
            join knowledge_index_chunks c on c.file_id = a.item_id
            where a.system_id = ${systemId} and a.item_type = 'file' and a.confidence >= ${SCOPE_MIN_CONFIDENCE})
            as chunks`.execute(t.handle.db)
    ).rows[0];
    expect(joined?.symbols).toBeGreaterThan(0);
    expect(joined?.chunks).toBeGreaterThan(0);
    await refreshSystemCounts(db(), baseId);
    expect((await systemsOf(db(), baseId)).map((system) => system.counts)).toEqual([joined]);
  });
});
