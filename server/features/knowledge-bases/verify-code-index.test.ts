/**
 * The project index's lane-A proof (docs/architecture/knowledge-index.md), in local mode on SQLite through the real
 * routes and jobs, on a fixture repository that holds one file for every exclusion rule:
 *
 *  1. every rule   each fixture file lands under its rule; the status' `skipped` equals the rows; generated, large
 *                  data and minified files are searchable by their words and never embeddable; a 70 MB text file is
 *                  indexed up to MAX_FILE_BYTES_INDEXED (a word at 30 MB is found, one past 64 MB is not) and listed
 *                  in `truncatedPaths`; the app's data folder is skipped except its transferred plans; the base is
 *                  linked to its project (a session there searches it).
 *  2. incremental  one changed file: only its chunks are rewritten (the others keep their ids), and the next
 *                  embedding run sends exactly its new chunks (vectors are reused by content hash).
 *  3. FTS scope    `systems:` any-of and all-of on a three-system fixture.
 *  4. resident     the 1-bit coarse pass rescored exactly overlaps the exact top 150 by ≥ 0.95.
 *  5. legacy       an uploaded document's JSON vectors become Float32 blobs byte for byte (never re-embedded), and the
 *                  search finds what today's ranking found.
 *
 * Mutants (./verify-code-index-mutants.sh): drop-large-files, re-embed-everything, swap-and-or, oversample-10,
 * skip-legacy-conversion — each must fail this file.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile as writeText } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestEmbedder, type EmbedderPort } from '@cuckcode/memory';
import type { KnowledgeIndexSearchResult, KnowledgeIndexStatus } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { rankPassages } from './indexing.ts';
import { migrateLegacy } from './index/documents.ts';
import { embedRun } from './index/embed.ts';
import { runIndexJob } from './index/jobs.ts';
import { MAX_FILE_BYTES_INDEXED } from './index/classify.ts';
import { writeFile as writeIndexedFile } from './index/write.ts';
import { knowledgeDb, searchBases } from './repo.ts';
import { lexicalList } from './search/lexical.ts';
import { forgetResident } from './search/resident.ts';
import { exactVectorList, vectorList } from './search/vector.ts';
import { encodeVector, normalized, vecBlob, vecOf } from './search/vectors.ts';

const git = promisify(execFile);
const GIT_ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false'];

describe('the project index (local mode)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  let dir = '';
  let baseId = '';

  const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(200);
    return response.json<T>();
  };
  const commit = async (message: string) => {
    await git('git', ['-C', dir, ...GIT_ID, 'add', '-A']);
    await git('git', ['-C', dir, ...GIT_ID, 'commit', '--quiet', '--no-verify', '-m', message]);
  };
  const put = async (rel: string, text: string | Uint8Array) => {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeText(path.join(dir, rel), text);
  };
  const fileRow = (rel: string) =>
    knowledgeDb(t.handle.db)
      .selectFrom('knowledge_files')
      .selectAll()
      .where('knowledge_base_id', '=', baseId)
      .where('path', '=', rel)
      .executeTakeFirst();
  /** Runs jobs until none is left (one drain runs what is ready; a run queues its continuation while running). */
  const drainAll = async () => {
    for (let round = 0; round < 50; round += 1) if ((await t.runJobs()) === 0) return;
  };
  const search = (query: string, extra: Record<string, unknown> = {}) =>
    call<KnowledgeIndexSearchResult>('POST', `/v1/code/projects/${projectId}/knowledge-index/search`, {
      query,
      ...extra,
    });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'code-index-'));
    t = await testServer({ PROJECTS_ROOT: root });
    projectId = (
      await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Fixture', source: { kind: 'empty' } })
    ).id;
    dir = (await folderOfProject(t.built.services, projectId)) ?? '';
    const data = t.config.PROJECT_FOLDER;
    await put('CLAUDE.md', '# Fixture\n\nThe fixture project. The ledger lives in src/ledger.ts.\n');
    await put(
      'src/ledger.ts',
      'export function stampLedgerEntry(amount: number) {\n  // quokkabalance keeps the books even\n  return amount;\n}\n',
    );
    await put('docs/guide.md', '# Guide\n\n## Uploads\n\nChunked uploads go in eight mebibyte parts, wombatparts.\n');
    await put(`${data}/scratch/notes.md`, 'private scratch, never indexed: lemurscratch\n');
    await put(`${data}/knowledge/claude/plans/rollout.md`, '# Rollout\n\nThe plan says narwhalplan.\n');
    await put('assets/logo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
    await put('blob.weird', new Uint8Array([1, 2, 0, 3, 4, 0, 5]));
    await put('pnpm-lock.yaml', 'lockfileVersion: 9\npangolinlock: true\n');
    await put('vendor/lib/util.js', 'export const vendored = "okapivendor";\n');
    await put('src/schema.generated.ts', 'export const generatedName = "axolotlgenerated";\n');
    await put('src/emitted.ts', '// @generated by the fixture\nexport const emittedName = "tapiremitted";\n');
    await put(
      'data/big.json',
      `[${Array.from({ length: 60_000 }, (_, i) => `{"n":${String(i)},"w":"capybaradata"}`).join(',')}]`,
    );
    await put('web/app.min-ish.js', `var a=${'"x",'.repeat(5_000)}"marmotminified";\n`);
    // 70 MB of text: a word at 30 MB (indexed) and one past 64 MB (beyond the bound, said in truncatedPaths)
    const line = 'row of the huge dump with plain words in it\n';
    const block = line.repeat(Math.floor((1024 * 1024) / line.length));
    const parts: string[] = [];
    for (let mb = 0; mb < 70; mb += 1) {
      parts.push(mb === 30 ? `${block}zanzibarmarker\n` : mb === 66 ? `${block}beyondboundmarker\n` : block);
    }
    await put('fixtures/huge-dump.txt', parts.join(''));
    await commit('fixture');
    // a gitlink (a submodule entry) with no checkout behind it
    await git('git', [
      '-C',
      dir,
      ...GIT_ID,
      'update-index',
      '--add',
      '--cacheinfo',
      '160000,1234567890123456789012345678901234567890,deps/submodule',
    ]);
    await git('git', ['-C', dir, ...GIT_ID, 'commit', '--quiet', '--no-verify', '-m', 'submodule']);
    const first = await call<KnowledgeIndexStatus>('GET', `/v1/code/projects/${projectId}/knowledge-index`);
    baseId = first.knowledgeBaseId;
    expect(['queued', 'indexing']).toContain(first.status);
    await drainAll();
  }, 300_000);

  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('1. every rule: each file under its rule, counted, the big file chunked whole up to the bound', async () => {
    const status = await call<KnowledgeIndexStatus>('GET', `/v1/code/projects/${projectId}/knowledge-index`);
    expect(status.status).toBe('idle');
    const expectations: Record<string, { state: string; rule: string | null; policy: string }> = {
      'CLAUDE.md': { state: 'indexed', rule: null, policy: 'full' },
      'src/ledger.ts': { state: 'indexed', rule: null, policy: 'full' },
      [`${t.config.PROJECT_FOLDER}/scratch/notes.md`]: { state: 'skipped', rule: 'app-data', policy: 'lexical-only' },
      [`${t.config.PROJECT_FOLDER}/knowledge/claude/plans/rollout.md`]: {
        state: 'indexed',
        rule: null,
        policy: 'full',
      },
      'deps/submodule': { state: 'skipped', rule: 'submodule', policy: 'lexical-only' },
      'assets/logo.png': { state: 'skipped', rule: 'binary', policy: 'lexical-only' },
      'blob.weird': { state: 'skipped', rule: 'binary', policy: 'lexical-only' },
      'pnpm-lock.yaml': { state: 'skipped', rule: 'lockfile', policy: 'lexical-only' },
      'vendor/lib/util.js': { state: 'skipped', rule: 'vendored', policy: 'lexical-only' },
      'src/schema.generated.ts': { state: 'indexed', rule: 'generated', policy: 'lexical-only' },
      'src/emitted.ts': { state: 'indexed', rule: 'generated', policy: 'lexical-only' },
      'data/big.json': { state: 'indexed', rule: 'data-large', policy: 'lexical-only' },
      'web/app.min-ish.js': { state: 'indexed', rule: 'minified', policy: 'lexical-only' },
      'fixtures/huge-dump.txt': { state: 'indexed', rule: 'data-large', policy: 'lexical-only' },
    };
    for (const [rel, want] of Object.entries(expectations)) {
      const row = await fileRow(rel);
      expect(row, rel).toBeDefined();
      expect({ state: row?.state, rule: row?.skip_rule, policy: row?.embed_policy }, rel).toEqual(want);
    }
    // the status counts are the rows' (no silent cap: nothing outside a rule is missing)
    const rules = await sql<{ rule: string; n: number }>`select skip_rule as rule, count(*) as n from knowledge_files
      where knowledge_base_id = ${baseId} and skip_rule is not null group by skip_rule`.execute(t.handle.db);
    expect(status.skipped).toEqual(Object.fromEntries(rules.rows.map((r) => [r.rule, r.n])));
    const tracked = (await git('git', ['-C', dir, 'ls-files'])).stdout.trim().split('\n').length;
    expect(status.files.total).toBe(tracked);
    expect(status.truncatedPaths).toEqual(['fixtures/huge-dump.txt']);
    expect(MAX_FILE_BYTES_INDEXED).toBe(64 * 1024 * 1024);
    // words-only files are found by their words and never embeddable
    expect((await search('axolotlgenerated')).hits[0]?.path).toBe('src/schema.generated.ts');
    expect((await search('tapiremitted')).hits[0]?.path).toBe('src/emitted.ts');
    expect((await search('marmotminified')).hits[0]?.path).toBe('web/app.min-ish.js');
    expect((await search('capybaradata')).hits[0]?.path).toBe('data/big.json');
    const huge = await search('zanzibarmarker');
    expect(huge.hits[0]?.path).toBe('fixtures/huge-dump.txt');
    expect(huge.hits[0]?.startLine).toBeGreaterThan(500_000);
    expect((await search('beyondboundmarker')).hits).toHaveLength(0);
    const embeddableHuge = await sql<{ n: number }>`select count(*) as n from knowledge_index_chunks c
      join knowledge_files f on f.id = c.file_id where f.path = 'fixtures/huge-dump.txt' and c.embeddable = 1`.execute(
      t.handle.db,
    );
    expect(Number(embeddableHuge.rows[0]?.n)).toBe(0);
    // skipped and app-data files are never searchable; the transferred plans are
    expect((await search('lemurscratch')).hits).toHaveLength(0);
    expect((await search('okapivendor')).hits).toHaveLength(0);
    expect((await search('narwhalplan')).hits[0]?.path).toContain('plans/rollout.md');
    // a hit is a pointer with its lines and the report says what was searched
    const hit = (await search('quokkabalance')).hits[0];
    expect(hit).toMatchObject({ path: 'src/ledger.ts', startLine: 1, kind: 'code' });
    // the base serves its project (a session there searches it: the transfer's base never had this link)
    const linked = await knowledgeDb(t.handle.db)
      .selectFrom('knowledge_base_projects')
      .select('project_id')
      .where('knowledge_base_id', '=', baseId)
      .execute();
    expect(linked.map((row) => row.project_id)).toContain(projectId);
  });

  it('2. incremental: one changed file rewrites only its chunks; embedding sends only its new chunks', async () => {
    const embedder = new TestEmbedder({ dimensions: 64 });
    const counted: EmbedderPort = {
      model: embedder.model,
      dimensions: embedder.dimensions,
      embed: async (texts) => {
        sent.push(...texts);
        return embedder.embed(texts);
      },
    };
    const sent: string[] = [];
    const first = await embedRun(t.built.services, {
      baseId,
      embedder: counted,
      embedderNote: null,
      usdPerMillionTokens: null,
      maxMs: 60_000,
    });
    expect(first.state).toBe('ran');
    const all = sent.length;
    expect(all).toBeGreaterThan(0);
    const before = new Map(
      (
        await knowledgeDb(t.handle.db)
          .selectFrom('knowledge_index_chunks as c')
          .innerJoin('knowledge_files as f', 'f.id', 'c.file_id')
          .select(['c.id', 'f.path'])
          .where('c.knowledge_base_id', '=', baseId)
          .execute()
      ).map((row) => [row.id, row.path]),
    );
    await put(
      'src/ledger.ts',
      'export function stampLedgerEntry(amount: number) {\n  return amount * 2; // emuchanged\n}\n',
    );
    await commit('change one file');
    sent.length = 0;
    const run = await runIndexJob(t.built.services, { baseId, mode: 'changed' });
    expect(run).toMatchObject({ finished: true, written: 1 });
    const after = await knowledgeDb(t.handle.db)
      .selectFrom('knowledge_index_chunks as c')
      .innerJoin('knowledge_files as f', 'f.id', 'c.file_id')
      .select(['c.id', 'f.path'])
      .where('c.knowledge_base_id', '=', baseId)
      .execute();
    const rewritten = after.filter((row) => !before.has(row.id));
    expect(rewritten.length).toBeGreaterThan(0);
    expect(new Set(rewritten.map((row) => row.path))).toEqual(new Set(['src/ledger.ts']));
    const again = await embedRun(t.built.services, {
      baseId,
      embedder: counted,
      embedderNote: null,
      usdPerMillionTokens: null,
    });
    expect(again.state).toBe('ran');
    expect(sent.length).toBe(rewritten.length);
    expect(sent.length).toBeLessThan(all);
    // the spend guard: a first embedding estimated above $5 waits for approval, nothing sent
    sent.length = 0;
    await sql`delete from knowledge_embeddings`.execute(t.handle.db);
    const waiting = await embedRun(t.built.services, {
      baseId,
      embedder: counted,
      embedderNote: null,
      usdPerMillionTokens: 1_000_000,
    });
    expect(waiting.state).toBe('waiting-approval');
    expect(sent).toHaveLength(0);
  }, 120_000);

  it('3. FTS scope: systems any-of and all-of inside the words index', async () => {
    const scopeBase = randomUUID();
    const db = knowledgeDb(t.handle.db);
    const now = new Date();
    await db
      .insertInto('knowledge_bases')
      .values({
        id: scopeBase,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'scope',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    const files: Record<string, readonly string[]> = {
      'a.ts': ['alpha'],
      'ab.ts': ['alpha', 'beta'],
      'g.ts': ['gamma'],
    };
    const ids: Record<string, string> = {};
    for (const [rel, systems] of Object.entries(files)) {
      const written = await writeIndexedFile(
        db,
        {
          baseId: scopeBase,
          orgId: LOCAL_ORG_ID,
          path: rel,
          sha: rel,
          language: 'typescript',
          kind: 'code',
          state: 'indexed',
          rule: null,
          embedPolicy: 'full',
          size: 10,
          truncated: false,
        },
        {
          analyzer: 'lines',
          chunks: [
            {
              startLine: 1,
              endLine: 1,
              text: 'shared kinkajou word',
              headingPath: null,
              symbol: null,
              symbolNames: [],
            },
          ],
          symbols: [],
          edges: [],
          imports: [],
          fallback: false,
        },
        systems,
        now,
      );
      ids[rel] = written.fileId;
    }
    const pathsOf = async (rowids: readonly number[]) =>
      new Set(
        (
          await db
            .selectFrom('knowledge_index_chunks as c')
            .innerJoin('knowledge_files as f', 'f.id', 'c.file_id')
            .select('f.path')
            .where('c.rowid_', 'in', rowids.length === 0 ? [-1] : [...rowids])
            .execute()
        ).map((row) => row.path),
      );
    const none = { kinds: null, globs: null, fileIds: null };
    expect(
      await pathsOf(
        await lexicalList(db, ['kinkajou'], { baseIds: [scopeBase], systems: ['alpha', 'gamma'], match: 'any' }, none),
      ),
    ).toEqual(new Set(['a.ts', 'ab.ts', 'g.ts']));
    expect(
      await pathsOf(
        await lexicalList(db, ['kinkajou'], { baseIds: [scopeBase], systems: ['alpha', 'beta'], match: 'all' }, none),
      ),
    ).toEqual(new Set(['ab.ts']));
    expect(
      await pathsOf(
        await lexicalList(db, ['kinkajou'], { baseIds: [scopeBase], systems: ['beta'], match: 'any' }, none),
      ),
    ).toEqual(new Set(['ab.ts']));
    // another base's rows never answer (the base token is inside the match)
    expect(await lexicalList(db, ['kinkajou'], { baseIds: [baseId], systems: [], match: 'any' }, none)).toHaveLength(0);
  });

  it('4. resident: the coarse pass rescored exactly overlaps the exact top 150 by at least 0.95', async () => {
    const vecBase = randomUUID();
    const db = knowledgeDb(t.handle.db);
    const now = new Date();
    await db
      .insertInto('knowledge_bases')
      .values({
        id: vecBase,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'vectors',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    // 160 clusters of 100 vectors in 768 dimensions (embeddings are clustered, not uniform); measured 0.988 overlap
    let seed = 7;
    const uniform = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648 - 0.5;
    };
    // roughly Gaussian (a sum of six uniforms, unit variance)
    const random = () => (uniform() + uniform() + uniform() + uniform() + uniform() + uniform()) / Math.sqrt(0.5);
    const dims = 768;
    const centers = Array.from({ length: 160 }, () => Array.from({ length: dims }, random));
    const model = 'fixture-768';
    // the chunk check (file or document) refuses orphan rows: they belong to one document
    const documentId = randomUUID();
    await db
      .insertInto('knowledge_documents')
      .values({
        id: documentId,
        knowledge_base_id: vecBase,
        org_id: LOCAL_ORG_ID,
        attachment_id: null,
        name: 'vectors',
        mime_type: 'text/plain',
        size_bytes: 0,
        status: 'ready',
        chunk_count: 0,
        error: null,
        added_at: now,
      })
      .execute();
    // Seeding 16 000 rows takes seconds in one transaction: fixture loading, not a request, so the strict hold limit
    // (server/core/db/connection-guard.ts) is off for it.
    t.handle.strictHolds(false);
    await t.handle.db.transaction().execute(async (tx) => {
      let position = 0;
      for (let c = 0; c < centers.length; c += 1) {
        for (let k = 0; k < 100; k += 1) {
          const hash = `vec-${String(c)}-${String(k)}`;
          const { vec, bits } = encodeVector((centers[c] ?? []).map((x) => x + random() * 0.5));
          await knowledgeDb(tx)
            .insertInto('knowledge_embeddings')
            .values({ content_hash: hash, model, dims, vec, bits, created_at: now })
            .execute();
          await knowledgeDb(tx)
            .insertInto('knowledge_index_chunks')
            .values({
              id: randomUUID(),
              knowledge_base_id: vecBase,
              org_id: LOCAL_ORG_ID,
              file_id: null,
              document_id: documentId,
              position: position++,
              start_line: null,
              end_line: null,
              symbol_id: null,
              heading_path: null,
              content_hash: hash,
              embeddable: 1,
              display_text: hash,
              index_text: hash,
              summary: null,
            })
            .execute();
        }
      }
    });
    t.handle.strictHolds(true);
    forgetResident();
    const base = { id: vecBase, model, version: 1 };
    let overlap = 0;
    const queries = 10;
    for (let q = 0; q < queries; q += 1) {
      const query = { values: (centers[q * 13] ?? []).map((x) => x + random() * 0.5), model };
      const exact = await exactVectorList(db, base, query, 150);
      const coarse = await vectorList(db, [base], query, { kinds: null, globs: null, fileIds: null }, { limit: 150 });
      const set = new Set(exact);
      overlap += coarse.filter((id) => set.has(id)).length / Math.max(1, exact.length);
    }
    expect(overlap / queries).toBeGreaterThanOrEqual(0.95);
    // the stored vector reads back as the normalized Float32 it was
    const sample = normalized([3, 4]);
    expect([...vecOf(vecBlob(sample))]).toEqual([...sample]);
  }, 120_000);

  it('5. legacy: JSON vectors become Float32 blobs byte for byte, and the search finds what the old ranking found', async () => {
    const db = knowledgeDb(t.handle.db);
    const now = new Date();
    const legacyBase = randomUUID();
    const documentId = randomUUID();
    await db
      .insertInto('knowledge_bases')
      .values({
        id: legacyBase,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'Runbooks',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    await db
      .insertInto('knowledge_documents')
      .values({
        id: documentId,
        knowledge_base_id: legacyBase,
        org_id: LOCAL_ORG_ID,
        attachment_id: randomUUID(),
        name: 'runbook.md',
        mime_type: 'text/markdown',
        size_bytes: 10,
        status: 'ready',
        chunk_count: 2,
        error: null,
        added_at: now,
      })
      .execute();
    const embedder = new TestEmbedder({ dimensions: 64 });
    const texts = [
      'Restart the media worker when the transcode queue stalls: pelicanqueue.',
      'Rotate the audit key only with the server stopped: heronaudit.',
    ];
    const vectors = texts.map((text) => embedder.vector(text).map((x) => Math.round(x * 1e6) / 1e6));
    for (const [position, text] of texts.entries()) {
      await db
        .insertInto('knowledge_chunks')
        .values({
          id: randomUUID(),
          document_id: documentId,
          knowledge_base_id: legacyBase,
          org_id: LOCAL_ORG_ID,
          position,
          text,
          embedding: JSON.stringify(vectors[position]),
        })
        .execute();
    }
    const moved = await migrateLegacy(t.built.services, { id: embedder.model, dims: 64 });
    expect(moved.documents).toBeGreaterThanOrEqual(1);
    const stored = await sql<{ vec: Uint8Array; text: string }>`select e.vec, c.display_text as text
      from knowledge_index_chunks c join knowledge_embeddings e on e.content_hash = c.content_hash and e.model = ${embedder.model}
      where c.document_id = ${documentId} order by c.position`.execute(t.handle.db);
    expect(stored.rows).toHaveLength(2);
    stored.rows.forEach((row, index) => {
      expect(Buffer.from(row.vec).equals(Buffer.from(vecBlob(normalized(vectors[index] ?? []))))).toBe(true);
    });
    // a second run moves nothing (idempotent)
    expect((await migrateLegacy(t.built.services, { id: embedder.model, dims: 64 })).documents).toBe(0);
    // the old ranking and the new search agree on the best passage, words and meaning
    const query = 'how do I restart the media worker';
    const old = rankPassages(
      query,
      texts.map((text, index) => ({
        id: String(index),
        documentName: 'runbook.md',
        text,
        embedding: vectors[index] ?? null,
      })),
      embedder.vector(query),
    );
    const now2 = await searchBases(db, LOCAL_ORG_ID, [legacyBase], query, {
      values: embedder.vector(query),
      model: embedder.model,
    });
    expect(now2[0]?.text).toBe(old[0]?.text);
    expect(now2[0]?.documentName).toBe('runbook.md');
  });
});
