/**
 * The project index's safety proof (docs/architecture/knowledge-index.md › What is indexed, Jobs, Search, Spend), in
 * local mode on SQLite through the real routes and jobs, on a small fixture repository (./verify-code-index.test.ts
 * holds the large one):
 *
 *  A. links       a tracked symlink to a file outside the project and an untracked link to an outside folder are
 *                 listed under `symlink` and never read: their targets' words are never found.
 *  B. unreadable  a file the app cannot read (untracked, and tracked) is listed under `unreadable` and never fails the
 *                 run; git's hash batch survives one; it is indexed once readable; a failed base is tried again at a
 *                 search after FAILED_RETRY_MS; a file whose read fails mid-run is still listed (never dropped).
 *  C. moves       a deleted file and a renamed one leave the index (rows, words, paths trigram), the new name is found;
 *                 an UNCOMMITTED edit makes the status stale, and is found after the run; a second edit of an
 *                 already-dirty file is seen too.
 *  D. rewrite     rewriting a file's FTS `systems` column (the systems lane, after tagging) leaves every chunk's row
 *                 as a fresh write made it: the same bm25 score for a symbol the chunk defines, not its first one only.
 *  E. spend       vectors still to make wait when they cost over $5 even after some exist; an unknown price waits over
 *                 its token bound; an OK is the server's estimate (a lower number is refused, a larger one approves
 *                 only the estimate) and covers one remainder; past the day's spend cap nothing is sent.
 *  F. models      a query vector of no model, or of another model, is compared with nothing.
 *  G. rerank      a linked base whose project refuses the reranker's vendor never has a candidate sent to it; the
 *                 chat withholds a base whose project blocks an AI vendor of its own.
 *  H. resident    a large resident index whose version moved answers from what it has while one background reload
 *                 runs (it never reloads in the search's path).
 *  I. cascade     deleting a base removes its words with no explicit FTS delete (the triggers), and the paths and
 *                 names trigrams follow.
 *
 * Mutants (./verify-code-index-mutants.sh): follow-symlinks, hash-batch-abort, unreadable-fails-run,
 * drop-failed-file, never-remove, skip-dirty-rehash, stale-head-only, rewrite-one-symbol, guard-first-only,
 * guard-unknown-price-proceeds, approve-client-number, model-null-compares, rerank-sends-refused,
 * resident-sync-reload — each must fail this file.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile as writeText } from 'node:fs/promises';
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
import { embedRun } from './index/embed.ts';
import { hashPaths } from './index/enumerate.ts';
import { forgetHead } from './index/freshness.ts';
import { runIndexJob } from './index/jobs.ts';
import { folderSource } from './index/run.ts';
import { rewriteSystemsColumn, writeFile as writeIndexedFile } from './index/write.ts';
import { baseToken } from './index/header.ts';
import { knowledgeDb } from './repo.ts';
import type { RerankCandidate, RerankStage } from './rerank-stage.ts';
import { describeBases } from './search/bases.ts';
import { searchIndex } from './search/pipeline.ts';
import { aiVendorWithheld } from './search/readable.ts';
import { forgetResident, residentIndex, residentLoading } from './search/resident.ts';
import { vectorList } from './search/vector.ts';
import { FAILED_RETRY_MS } from './service.ts';

const git = promisify(execFile);
const GIT_ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false'];
/** Root reads every file whatever its mode: the unreadable cases need an ordinary user. */
const asRoot = process.getuid?.() === 0;

describe('the project index, safety (local mode)', () => {
  let t: TestServer;
  let root: string;
  let outside: string;
  let projectId = '';
  let dir = '';
  let baseId = '';

  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status);
    return response.json<T>();
  };
  const commit = async (message: string) => {
    await git('git', ['-C', dir, ...GIT_ID, 'add', '-A']);
    await git('git', ['-C', dir, ...GIT_ID, 'commit', '--quiet', '--no-verify', '-m', message]);
  };
  const put = async (rel: string, text: string) => {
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
  const drainAll = async () => {
    for (let round = 0; round < 50; round += 1) if ((await t.runJobs()) === 0) return;
  };
  const status = () => call<KnowledgeIndexStatus>('GET', `/v1/code/projects/${projectId}/knowledge-index`);
  const search = (query: string) =>
    call<KnowledgeIndexSearchResult>('POST', `/v1/code/projects/${projectId}/knowledge-index/search`, { query });
  const paths = async (query: string) => (await search(query)).hits.map((hit) => hit.path);
  const ftsCount = async (match: string): Promise<number> =>
    (
      await sql<{
        n: number;
      }>`select count(*) as n from knowledge_index_fts where knowledge_index_fts match ${match}`.execute(t.handle.db)
    ).rows[0]?.n ?? 0;
  const embedder = new TestEmbedder({ dimensions: 64 });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'code-index-safety-'));
    outside = await mkdtemp(path.join(tmpdir(), 'code-index-outside-'));
    await writeText(path.join(outside, 'secret.txt'), 'hostsecretzebra lives outside the project\n');
    await mkdir(path.join(outside, 'sub'), { recursive: true });
    await writeText(path.join(outside, 'sub', 'x.txt'), 'hostdirzebra lives outside too\n');
    t = await testServer({ PROJECTS_ROOT: root });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Safety', source: { kind: 'empty' } }))
      .id;
    dir = (await folderOfProject(t.built.services, projectId)) ?? '';
    await put('CLAUDE.md', '# Safety\n\nThe safety fixture.\n');
    await put('src/keep.ts', 'export function keepThing() {\n  return "kiwikeep";\n}\n');
    await put('src/gone.ts', 'export const goneThing = "dodogone";\n');
    await put('src/old-name.ts', 'export const renamedThing = "ibisrename";\n');
    await put('src/shared.ts', 'export const sharedThing = "sharedheron";\n');
    await put('src/tracked-locked.ts', 'export const trackedLocked = "trackedyak";\n');
    await symlink(path.join(outside, 'secret.txt'), path.join(dir, 'creds-link'));
    await commit('fixture');
    // an untracked link to an outside folder, and two files the app cannot read
    await symlink(outside, path.join(dir, 'outdir'));
    await put('locked.txt', 'lockedyak cannot be read\n');
    if (!asRoot) {
      await chmod(path.join(dir, 'locked.txt'), 0o000);
      await chmod(path.join(dir, 'src/tracked-locked.ts'), 0o000);
    }
    baseId = (await status()).knowledgeBaseId;
    await drainAll();
  }, 120_000);

  afterAll(async () => {
    await chmod(path.join(dir, 'locked.txt'), 0o644).catch(() => undefined);
    await chmod(path.join(dir, 'src/tracked-locked.ts'), 0o644).catch(() => undefined);
    await t.close();
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  it('A. links are listed under `symlink` and never followed', async () => {
    expect(await fileRow('creds-link')).toMatchObject({ state: 'skipped', skip_rule: 'symlink' });
    expect(await fileRow('outdir')).toMatchObject({ state: 'skipped', skip_rule: 'symlink' });
    const below = await knowledgeDb(t.handle.db)
      .selectFrom('knowledge_files')
      .select('path')
      .where('knowledge_base_id', '=', baseId)
      .where('path', 'like', 'outdir/%')
      .execute();
    expect(below).toHaveLength(0);
    expect(await paths('hostsecretzebra')).toHaveLength(0);
    expect(await paths('hostdirzebra')).toHaveLength(0);
    const now = await status();
    expect(now.skipped.symlink).toBe(2);
    expect(await paths('kiwikeep')).toEqual(['src/keep.ts']);
  });

  it.skipIf(asRoot)('B. an unreadable file is listed, never fails the run, and is indexed once readable', async () => {
    const now = await status();
    expect(now.status).toBe('idle');
    expect(await fileRow('locked.txt')).toMatchObject({ state: 'skipped', skip_rule: 'unreadable' });
    expect(await fileRow('src/tracked-locked.ts')).toMatchObject({ state: 'skipped', skip_rule: 'unreadable' });
    expect(now.skipped.unreadable).toBe(2);
    // git aborts a whole hash batch on one unreadable file: the batch is hashed again path by path
    const hashed = await hashPaths(dir, ['src/keep.ts', 'locked.txt']);
    expect(hashed.get('src/keep.ts')).toMatch(/^[0-9a-f]{40}$/);
    expect(hashed.get('locked.txt')).toBeNull();
    // readable again: indexed by the next run
    await chmod(path.join(dir, 'locked.txt'), 0o644);
    await chmod(path.join(dir, 'src/tracked-locked.ts'), 0o644);
    await runIndexJob(t.built.services, { baseId, mode: 'changed' });
    expect(await paths('lockedyak')).toEqual(['locked.txt']);
    expect(await paths('trackedyak')).toEqual(['src/tracked-locked.ts']);
    // a read that fails mid-run (the file vanished, a disk error): still listed, never dropped
    const real = folderSource(dir, t.config.PROJECT_FOLDER);
    await put('src/flaky.ts', 'export const flaky = "flakyotter";\n');
    const result = await runIndexJob(
      t.built.services,
      { baseId, mode: 'changed' },
      {
        source: {
          get kind() {
            return real.kind;
          },
          enumerate: () => real.enumerate(),
          read: (rel, max) => (rel === 'src/flaky.ts' ? Promise.reject(new Error('disk error')) : real.read(rel, max)),
        },
      },
    );
    expect(result.finished).toBe(true);
    const flaky = await fileRow('src/flaky.ts');
    expect(flaky).toMatchObject({ state: 'skipped', skip_rule: 'unreadable' });
    expect(flaky?.blob_sha.startsWith('failed:')).toBe(true);
    const enumerated = (await real.enumerate()).files.length;
    expect((await status()).files.total).toBe(enumerated);
    // a failed base is tried again at a search once FAILED_RETRY_MS passed (no restart needed)
    await knowledgeDb(t.handle.db)
      .updateTable('knowledge_index_state')
      .set({ status: 'failed', updated_at: new Date(Date.now() - FAILED_RETRY_MS - 1_000) })
      .where('knowledge_base_id', '=', baseId)
      .execute();
    expect((await status()).status).toBe('queued');
    await drainAll();
    expect((await status()).status).toBe('idle');
    // the failed file is tried again once it changes
    expect(await paths('flakyotter')).toHaveLength(0);
    await put('src/flaky.ts', 'export const flaky = "flakyotter, changed";\n');
    await runIndexJob(t.built.services, { baseId, mode: 'changed' });
    expect(await paths('flakyotter')).toEqual(['src/flaky.ts']);
  });

  it('C. deleted and renamed files leave the index; an uncommitted edit is stale, then found', async () => {
    await git('git', ['-C', dir, ...GIT_ID, 'rm', '--quiet', 'src/gone.ts']);
    await git('git', ['-C', dir, ...GIT_ID, 'mv', 'src/old-name.ts', 'src/new-name.ts']);
    await commit('delete and rename');
    forgetHead(baseId);
    expect((await status()).stale).toBe(true);
    await drainAll();
    forgetHead(baseId);
    expect((await status()).stale).toBe(false);
    // an edit not yet committed
    await put('src/keep.ts', 'export function keepThing() {\n  return "kiwiedited";\n}\n');
    forgetHead(baseId);
    expect((await status()).stale).toBe(true);
    await drainAll();
    expect(await paths('kiwiedited')).toEqual(['src/keep.ts']);
    expect(await paths('dodogone')).toHaveLength(0);
    expect(await paths('ibisrename')).toEqual(['src/new-name.ts']);
    expect(await fileRow('src/gone.ts')).toBeUndefined();
    expect(await fileRow('src/old-name.ts')).toBeUndefined();
    expect(await ftsCount(`systems : "${baseToken(baseId)}" AND "dodogone"`)).toBe(0);
    const trigram = await sql<{ n: number }>`select count(*) as n from knowledge_paths_trigram
      where knowledge_paths_trigram match ${'"src/gone.ts"'} or knowledge_paths_trigram match ${'"src/old-name.ts"'}`.execute(
      t.handle.db,
    );
    expect(Number(trigram.rows[0]?.n)).toBe(0);
    // a second edit of the already-dirty file (git status alone would not change)
    forgetHead(baseId);
    expect((await status()).stale).toBe(false);
    await put('src/keep.ts', 'export function keepThing() {\n  return "kiwieditedagain, longer";\n}\n');
    forgetHead(baseId);
    expect((await status()).stale).toBe(true);
    await drainAll();
    expect(await paths('kiwieditedagain')).toEqual(['src/keep.ts']);
  });

  it('D. a systems rewrite leaves each FTS row as a fresh write made it', async () => {
    const scratch = randomUUID();
    const db = knowledgeDb(t.handle.db);
    const now = new Date();
    await db
      .insertInto('knowledge_bases')
      .values({
        id: scratch,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'rewrite',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    const written = await writeIndexedFile(
      db,
      {
        baseId: scratch,
        orgId: LOCAL_ORG_ID,
        path: 'two.ts',
        sha: 'two',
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
            endLine: 2,
            text: 'function alphaOne() {}\nfunction betaTwo() {}',
            headingPath: null,
            symbol: 0,
            symbolNames: ['alphaOne', 'betaTwo'],
          },
        ],
        symbols: [
          {
            name: 'alphaOne',
            qualifiedName: 'alphaOne',
            kind: 'function',
            signature: null,
            doc: null,
            startLine: 1,
            endLine: 1,
            exported: false,
          },
          {
            name: 'betaTwo',
            qualifiedName: 'betaTwo',
            kind: 'function',
            signature: null,
            doc: null,
            startLine: 2,
            endLine: 2,
            exported: false,
          },
        ],
        edges: [],
        imports: [],
        fallback: false,
      },
      ['alpha'],
      now,
    );
    // Contentless rows cannot be read back: each column's words are matched instead. Every symbol the chunk defines
    // is in `symbols` (the old rewrite kept only the chunk's first), and the systems and base tokens are there.
    const matches = async (expression: string) => ftsCount(`systems : "${baseToken(scratch)}" AND ${expression}`);
    const columns = ['symbols : "alphaone"', 'symbols : "betatwo"', 'systems : "sys_alpha"', 'ident : "beta"'];
    for (const column of columns) expect(await matches(column), column).toBe(1);
    await rewriteSystemsColumn(db, scratch, written.fileId, 'two.ts', ['alpha']);
    for (const column of columns) expect(await matches(column), `after the rewrite: ${column}`).toBe(1);
    // a rewrite with other systems moves only the systems column
    await rewriteSystemsColumn(db, scratch, written.fileId, 'two.ts', ['gamma']);
    expect(await matches('systems : "sys_alpha"')).toBe(0);
    expect(await matches('systems : "sys_gamma" AND symbols : "betatwo"')).toBe(1);
  });

  it('E. the spend guard: every remainder, an unknown price, and an OK that is the server’s estimate', async () => {
    const db = knowledgeDb(t.handle.db);
    const sent: string[] = [];
    const counted: EmbedderPort = {
      model: embedder.model,
      dimensions: embedder.dimensions,
      embed: async (texts) => {
        sent.push(...texts);
        return embedder.embed(texts);
      },
    };
    const run = (price: number | null, unpricedTokens?: number) =>
      embedRun(t.built.services, {
        baseId,
        embedder: counted,
        embedderNote: null,
        usdPerMillionTokens: price,
        ...(unpricedTokens === undefined ? {} : { unpricedTokens }),
        maxMs: 60_000,
      });
    // a free embedder never waits: everything embedded
    expect(await run(0)).toMatchObject({ state: 'ran', remaining: 0 });
    // half the vectors gone: vectors exist, yet the remainder (at a high price) is over $5 and waits
    await sql`delete from knowledge_embeddings where rowid in (select rowid from knowledge_embeddings where rowid % 2 = 0)`.execute(
      t.handle.db,
    );
    sent.length = 0;
    const waiting = await run(1_000_000);
    expect(waiting.state).toBe('waiting-approval');
    expect(sent).toHaveLength(0);
    const shown = await status();
    expect(shown.vectors.state).toBe('waiting-approval');
    const estimate = shown.vectors.estimateUsd ?? 0;
    expect(estimate).toBeGreaterThan(5);
    // a number lower than the server's estimate is refused; a larger one approves the estimate, not the number
    const url = `/v1/code/projects/${projectId}/knowledge-index/approve-embedding`;
    await call('POST', url, { estimateUsd: estimate / 2 }, 409);
    await call('POST', url, { estimateUsd: 999_999 });
    const approved = await db
      .selectFrom('knowledge_index_state')
      .select(['embed_estimate_tokens', 'embed_approved_tokens', 'embed_approved_usd'])
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
    expect(approved.embed_approved_tokens).toBe(approved.embed_estimate_tokens);
    expect(approved.embed_approved_usd).toBe(estimate);
    expect(await run(1_000_000)).toMatchObject({ state: 'ran', remaining: 0 });
    expect(sent.length).toBeGreaterThan(0);
    // the OK covered that remainder only
    const after = await db
      .selectFrom('knowledge_index_state')
      .select(['embed_approved_tokens', 'embed_estimate_tokens'])
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
    expect(after).toEqual({ embed_approved_tokens: null, embed_estimate_tokens: null });
    // an unknown price waits above its token bound, and says so without a dollar figure
    await sql`delete from knowledge_embeddings`.execute(t.handle.db);
    sent.length = 0;
    expect(await run(null, 10)).toMatchObject({ state: 'waiting-approval', estimateUsd: null });
    expect(sent).toHaveLength(0);
    const unpriced = await status();
    expect(unpriced.vectors).toMatchObject({ state: 'waiting-approval', estimateUsd: null });
    expect(unpriced.vectors.note).toContain('unknown');
    // the day's spend cap (KNOWLEDGE_EMBED_DAILY_USD): reached, nothing is sent and the status says why
    sent.length = 0;
    const capped = await embedRun(t.built.services, {
      baseId,
      embedder: counted,
      embedderNote: null,
      usdPerMillionTokens: 0,
      dailyUsd: 0,
      maxMs: 60_000,
    });
    expect(capped).toMatchObject({ state: 'day-cap', embedded: 0 });
    expect(sent).toHaveLength(0);
    const reason = await db
      .selectFrom('knowledge_index_state')
      .select('vectors_off_reason')
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
    expect(reason.vectors_off_reason).toContain('KNOWLEDGE_EMBED_DAILY_USD');
    // vectors back for the cases below
    expect(await run(0)).toMatchObject({ state: 'ran', remaining: 0 });
  });

  it('F. only vectors of the query’s own model are compared', async () => {
    const db = knowledgeDb(t.handle.db);
    const [described] = await describeBases(db, LOCAL_ORG_ID, [baseId]);
    const base = { id: baseId, model: embedder.model, version: described?.version ?? 0 };
    const none = { kinds: null, globs: null, fileIds: null };
    const chunk = await db
      .selectFrom('knowledge_index_chunks')
      .select('index_text')
      .where('knowledge_base_id', '=', baseId)
      .where('embeddable', '=', 1)
      .executeTakeFirstOrThrow();
    const values = embedder.vector(chunk.index_text);
    expect((await vectorList(db, [base], { values, model: embedder.model }, none)).length).toBeGreaterThan(0);
    expect(await vectorList(db, [base], { values, model: null }, none)).toHaveLength(0);
    expect(await vectorList(db, [base], { values, model: 'another-model-768' }, none)).toHaveLength(0);
  });

  it('G. a base whose project refuses the reranker never has a candidate sent; the chat withholds it', async () => {
    const db = knowledgeDb(t.handle.db);
    // another project's index base, with a word in common
    const otherProject = (
      await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Other', source: { kind: 'empty' } })
    ).id;
    const otherBase = (await call<KnowledgeIndexStatus>('GET', `/v1/code/projects/${otherProject}/knowledge-index`))
      .knowledgeBaseId;
    await writeIndexedFile(
      db,
      {
        baseId: otherBase,
        orgId: LOCAL_ORG_ID,
        path: 'other.ts',
        sha: 'other',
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
            text: 'sharedheron in the other project',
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
      [],
      new Date(),
    );
    const seen: RerankCandidate[] = [];
    const stage: RerankStage = {
      id: 'fireworks:fixture-reranker',
      rerank: ({ candidates }) => {
        seen.push(...candidates);
        return Promise.resolve({
          ok: true,
          results: candidates.map((_, index) => ({ index, score: 1 - index * 0.01 })),
          cached: 0,
        });
      },
    };
    const bases = await describeBases(db, LOCAL_ORG_ID, [baseId, otherBase]);
    const result = await searchIndex(db, bases, {
      query: 'sharedheron',
      vector: null,
      rerankStage: stage,
      rerankRefusals: new Map([[otherBase, 'that project keeps its information from fireworks']]),
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((candidate) => candidate.text.includes('other project'))).toBe(false);
    expect(result.hits.map((hit) => hit.path)).toEqual(expect.arrayContaining(['src/shared.ts', 'other.ts']));
    expect(result.report.rerankNote).toContain('not sent to the reranker');
    // the chat: a project's own AI-vendor block withholds its base
    await sql`insert into governance_blocks (id, scope, org_id, project_id, kind, value, created_by, created_at)
      values (${randomUUID()}, 'project', null, ${otherProject}, 'ai-vendor', 'fireworks', null,
        ${new Date().toISOString()})`.execute(t.handle.db);
    const withheld = await aiVendorWithheld(t.handle.db, LOCAL_ORG_ID, [baseId, otherBase]);
    expect([...withheld.keys()]).toEqual([otherBase]);
  });

  it('H. a large resident index whose version moved answers at once while one reload runs', async () => {
    const db = knowledgeDb(t.handle.db);
    forgetResident(baseId);
    const first = await residentIndex(db, baseId, embedder.model, embedder.dimensions, 1);
    expect(first.ids.length).toBeGreaterThan(0);
    const stale = await residentIndex(db, baseId, embedder.model, embedder.dimensions, 2, {
      syncReloadMax: 0,
      reloadMinMs: 0,
    });
    expect(stale).toBe(first);
    const reloading = residentLoading(baseId, embedder.model, embedder.dimensions);
    expect(reloading).toBeDefined();
    const fresh = await reloading;
    expect(fresh?.version).toBe(2);
    expect(await residentIndex(db, baseId, embedder.model, embedder.dimensions, 2)).toBe(fresh);
  });

  it('I. deleting a base takes its words and trigrams with it (the delete triggers)', async () => {
    const db = knowledgeDb(t.handle.db);
    const gone = randomUUID();
    const now = new Date();
    await db
      .insertInto('knowledge_bases')
      .values({
        id: gone,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'gone',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    await writeIndexedFile(
      db,
      {
        baseId: gone,
        orgId: LOCAL_ORG_ID,
        path: 'cascade/tern.ts',
        sha: 'tern',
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
          { startLine: 1, endLine: 1, text: 'cascadetern', headingPath: null, symbol: 0, symbolNames: ['ternCascade'] },
        ],
        symbols: [
          {
            name: 'ternCascade',
            qualifiedName: 'ternCascade',
            kind: 'function',
            signature: null,
            doc: null,
            startLine: 1,
            endLine: 1,
            exported: true,
          },
        ],
        edges: [],
        imports: [],
        fallback: false,
      },
      [],
      now,
    );
    expect(await ftsCount('"cascadetern"')).toBe(1);
    await db.deleteFrom('knowledge_bases').where('id', '=', gone).execute();
    expect(await ftsCount('"cascadetern"')).toBe(0);
    const names = await sql<{ n: number }>`select count(*) as n from knowledge_names_trigram
      where knowledge_names_trigram match ${'"ternCascade"'}`.execute(t.handle.db);
    expect(Number(names.rows[0]?.n)).toBe(0);
    const pathsLeft = await sql<{ n: number }>`select count(*) as n from knowledge_paths_trigram
      where knowledge_paths_trigram match ${'"cascade/tern"'}`.execute(t.handle.db);
    expect(Number(pathsLeft.rows[0]?.n)).toBe(0);
  });
});
