/**
 * The eval's project index (A5.40; DESIGN § 12.1–12.2): a scratch local-mode engine (the test harness's SQLite file,
 * jobs off) that indexes a checkout through the REAL index runs (`runIndexJob` over `folderSource`), tags its systems
 * (`runTagSystems` over `folderSources`), embeds it (`embedRun`) and answers through the real `searchIndex`. Each
 * configuration is that one index asked differently: words only, vectors only, fused, scoped, reranked, or reranked
 * by seeded noise (the control).
 *
 * The checkout must be clean and AT the gold set's commit (a clone made for the eval: the index reads the working
 * tree, as it does in the app); anything else is refused, never measured. Read-only on the checkout
 * (GIT_OPTIONAL_LOCKS=0); writes only the scratch database.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import {
  CODE_QUERY_INSTRUCTION,
  embeddingQueryText,
  TestReranker,
  type EmbedderPort,
  type RerankerPort,
} from '@cuckcode/memory';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../../core/auth/principal.ts';
import { knowledgeAI } from '../ai.ts';
import { embedRun } from '../index/embed.ts';
import { runIndexJob } from '../index/jobs.ts';
import { folderSource } from '../index/run.ts';
import { statusOf } from '../index/status.ts';
import { rerankStageFor, type RerankStage } from '../rerank-stage.ts';
import { RERANK_INSTRUCTION } from '../rerank/key.ts';
import { knowledgeDb, type KnowledgeDb } from '../repo.ts';
import { describeBases } from '../search/bases.ts';
import { searchIndex } from '../search/pipeline.ts';
import { folderSources, runTagSystems } from '../systems/jobs.ts';
import { ConfigUnavailable } from './harness.ts';
import { hitOf, type PipelineRequest, type PipelineSearch } from './pipeline-types.ts';
import type { VectorCache } from './vector-cache.ts';

/** What building the index took, for the report. */
export interface IndexBuild {
  readonly files: number;
  readonly skipped: Readonly<Record<string, number>>;
  readonly chunks: number;
  readonly embeddable: number;
  readonly symbols: number;
  readonly systems: number;
  readonly indexMs: number;
  readonly indexRuns: number;
  readonly longestWriteMs: number;
  readonly tagMs: number;
  readonly embedMs: number;
  readonly vectors: number;
  readonly embedder: string;
  readonly dbMb: number;
  readonly ftsMb: number | null;
  readonly vectorsMb: number;
  readonly rssMb: number;
}

/** One rerank call: how long it took, and how many of its candidates the score cache answered. */
export interface RerankCall {
  readonly ms: number;
  readonly candidates: number;
  readonly cached: number;
}

/** What the index's AI calls cost, from the scratch engine's own ledger (`knowledge.embed`, `knowledge.rerank`). */
export interface LedgerSpend {
  readonly feature: string;
  readonly calls: number;
  readonly inputTokens: number;
  readonly costUsd: number;
}

export interface EvalIndex {
  readonly build: IndexBuild;
  readonly search: PipelineSearch;
  /** Query-embedding times (ms), apart from the search's own. */
  readonly embedMs: number[];
  /** The rerank stage's calls (the app's governed stage in `app` mode, else the eval's own). */
  readonly rerankCalls: RerankCall[];
  /** The ledger's spend so far (empty outside `app` mode: the eval's own stand-ins are not ledgered). */
  spend(): Promise<LedgerSpend[]>;
  close(): Promise<void>;
}

/**
 * `app` mode: the embedder and the reranker are the ones the APP picks (./ai.ts › knowledgeAI, ./rerank-stage.ts ›
 * rerankStageFor) from `env`'s keys, in the app's one key order, governed and ledgered as in production; the
 * vectors go through `cache` so a repository is paid for once.
 */
export interface AppAI {
  readonly env: Readonly<Record<string, string>>;
  readonly cache: VectorCache | null;
}

const mb = (bytes: number) => Math.round((bytes / 1_048_576) * 10) / 10;

/** The checkout's HEAD equals `commit` and nothing tracked is changed, or why not. */
export function checkoutProblem(dir: string, commit: string): string | null {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })
      .toString()
      .trim();
  const head = git('rev-parse', 'HEAD');
  const want = git('rev-parse', `${commit}^{commit}`);
  if (head !== want) return `the checkout ${dir} is at ${head.slice(0, 9)}, not the gold set's ${commit}`;
  if (git('status', '--porcelain', '--untracked-files=no') !== '') return `the checkout ${dir} has tracked changes`;
  return null;
}

/** A rerank stage straight over a port (the eval's: the governed stage's cache, trail and ledger are proven in ../rerank), with a score memo shared across configurations. */
function stageOver(port: RerankerPort, memo: Map<string, number>, onCall: (call: RerankCall) => void): RerankStage {
  return {
    id: port.id,
    async rerank({ query, candidates, signal }) {
      const missing = candidates
        .map((candidate, index) => ({ candidate, index }))
        .filter(({ candidate }) => !memo.has(`${port.id}\u0000${query}\u0000${candidate.contentHash}`));
      if (missing.length > 0) {
        const started = performance.now();
        try {
          const answer = await port.rerank({
            query,
            documents: missing.map(({ candidate }) => candidate.text),
            instruction: RERANK_INSTRUCTION,
            signal,
          });
          for (const result of answer.results) {
            const entry = missing[result.index];
            if (entry !== undefined)
              memo.set(`${port.id}\u0000${query}\u0000${entry.candidate.contentHash}`, result.score);
          }
        } catch (error) {
          return { ok: false, note: `the reranker failed: ${error instanceof Error ? error.message : String(error)}` };
        } finally {
          onCall({
            ms: performance.now() - started,
            candidates: candidates.length,
            cached: candidates.length - missing.length,
          });
        }
      }
      const results = candidates
        .map((candidate, index) => ({
          index,
          score: memo.get(`${port.id}\u0000${query}\u0000${candidate.contentHash}`) ?? 0,
        }))
        .sort((a, b) => b.score - a.score);
      return { ok: true, results, cached: candidates.length - missing.length };
    },
  };
}

/** The app's stage, its calls timed (what the person waits for: the cache's answer included). */
function timedStage(stage: RerankStage, calls: RerankCall[]): RerankStage {
  return {
    id: stage.id,
    async rerank(request) {
      const started = performance.now();
      const outcome = await stage.rerank(request);
      calls.push({
        ms: performance.now() - started,
        candidates: request.candidates.length,
        cached: outcome.ok ? outcome.cached : 0,
      });
      return outcome;
    },
  };
}

async function sizes(t: TestServer): Promise<{ db: number; fts: number | null; vectors: number }> {
  const db = await sql<{
    n: number | bigint;
  }>`select page_count * page_size as n from pragma_page_count(), pragma_page_size()`
    .execute(t.handle.db)
    .then((r) => Number(r.rows[0]?.n ?? 0));
  const vectors = await sql<{
    n: number | bigint;
  }>`select coalesce(sum(length(vec) + length(bits)), 0) as n from knowledge_embeddings`
    .execute(t.handle.db)
    .then((r) => Number(r.rows[0]?.n ?? 0));
  // dbstat is compiled into node:sqlite on most builds; without it the FTS share is not reported.
  const fts = await sql<{
    n: number | bigint;
  }>`select sum(pgsize) as n from dbstat where name like 'knowledge_index_fts%'`
    .execute(t.handle.db)
    .then((r) => Number(r.rows[0]?.n ?? 0))
    .catch(() => null);
  return { db, fts, vectors };
}

/**
 * Indexes `dir` (at `commit`) whole, tags it, embeds it with `embedder` (null: words only, and the vector rows are
 * refused), and answers each configuration through `searchIndex`. `reranker`: the real (or stand-in) reranker for
 * the `+rerank` modes; null refuses those rows with a note.
 */
export async function buildEvalIndex(options: {
  readonly dir: string;
  readonly commit: string;
  readonly name: string;
  readonly embedder: EmbedderPort | null;
  readonly reranker: RerankerPort | null;
  readonly rerankerNote: string;
  /** The app's own embedder and reranker instead of `embedder` and `reranker` (see AppAI). */
  readonly app?: AppAI;
  readonly log?: (line: string) => void;
}): Promise<EvalIndex> {
  const log = options.log ?? (() => undefined);
  const problem = checkoutProblem(options.dir, options.commit);
  if (problem !== null) throw new ConfigUnavailable(problem);
  process.env['GIT_OPTIONAL_LOCKS'] = '0';
  // The eval asks hundreds of questions in minutes, each reranked twice or more: no daily cap may stop it midway.
  const t = await testServer(
    options.app === undefined ? {} : { ...options.app.env, KNOWLEDGE_RERANK_DAILY_USD: '100' },
  );
  const services = t.built.services;
  const scope = { orgId: LOCAL_ORG_ID, projectId: null, userId: LOCAL_USER_ID };
  let embedder = options.embedder;
  let appStage: RerankStage | null = null;
  let appNote = options.rerankerNote;
  if (options.app !== undefined) {
    const ai = await knowledgeAI(services, scope, { env: options.app.env });
    if (ai.embedder === null) throw new ConfigUnavailable(`the app picks no embedder: ${ai.embedderNote ?? ''}`);
    embedder = options.app.cache === null ? ai.embedder : options.app.cache.wrap(ai.embedder);
    appStage = await rerankStageFor(services, scope);
    appNote = `the app picks no reranker: ${ai.rerankerNote ?? ''}`;
    log(
      `app AI: embedder ${ai.embedder.model} (${String(ai.embedder.dimensions)} dims); reranker ${ai.rerankerNote ?? 'none'}`,
    );
  }
  const db: KnowledgeDb = knowledgeDb(t.handle.db);
  const baseId = randomUUID();
  const now = new Date();
  await db
    .insertInto('knowledge_bases')
    .values({
      id: baseId,
      org_id: LOCAL_ORG_ID,
      owner_id: LOCAL_USER_ID,
      name: options.name,
      description: '',
      created_at: now,
      updated_at: now,
    })
    .execute();
  await db
    .insertInto('knowledge_index_state')
    .values({
      knowledge_base_id: baseId,
      org_id: LOCAL_ORG_ID,
      project_id: null,
      root_kind: 'git',
      status: 'queued',
      index_version: 0,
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
      embed_model: null,
      embed_dims: null,
      vectors_off_reason: null,
      embed_estimate_usd: null,
      embed_approved_usd: null,
      embed_estimate_tokens: null,
      embed_approved_tokens: null,
      skipped_json: '{}',
      last_error: null,
      started_at: null,
      finished_at: null,
      updated_at: now,
    })
    .execute();

  // ── the whole checkout through the real index runs (no cap) ──
  const source = folderSource(options.dir);
  const indexStarted = performance.now();
  let runs = 0;
  let longestWriteMs = 0;
  let passStartedAt: string | undefined;
  for (;;) {
    runs += 1;
    const result = await runIndexJob(
      services,
      { baseId, mode: 'changed', ...(passStartedAt === undefined ? {} : { passStartedAt }) },
      { source },
    );
    passStartedAt ??= new Date().toISOString();
    longestWriteMs = Math.max(longestWriteMs, result.maxWriteMs);
    if (result.finished) break;
  }
  const indexMs = performance.now() - indexStarted;
  log(`indexed in ${String(Math.round(indexMs / 1000))} s over ${String(runs)} runs`);

  // ── systems: detection and tagging, with the checkout's files and history ──
  const tagStarted = performance.now();
  const tagged = await runTagSystems(services, baseId, { sources: folderSources(options.dir) });
  const tagMs = performance.now() - tagStarted;
  log(`tagged in ${String(Math.round(tagMs / 1000))} s (${tagged.ran ? 'ran' : tagged.reason})`);

  // ── vectors ──
  const embedStarted = performance.now();
  if (embedder !== null) {
    let stalled = 0;
    for (;;) {
      const result = await embedRun(services, {
        baseId,
        embedder,
        embedderNote: null,
        usdPerMillionTokens: 0,
        maxMs: 120_000,
      });
      if (result.state !== 'ran') throw new Error(`embedding stopped: ${JSON.stringify(result)}`);
      log(`embedded ${String(result.embedded)}, ${String(result.remaining)} left`);
      if (result.remaining === 0) break;
      // A failed batch is asked again by the next run; three runs that embed nothing stop the build (the vector rows
      // would otherwise measure a partial index).
      stalled = result.embedded === 0 ? stalled + 1 : 0;
      if (stalled >= 3) throw new Error('the embedder keeps failing: the vector rows would measure a partial index');
    }
  }
  const embedMs = performance.now() - embedStarted;

  const status = await statusOf(db, baseId, randomUUID(), { ai: null, stale: false, enabled: true });
  const counted = async (table: string) =>
    Number(
      (await sql<{ n: number | bigint }>`select count(*) as n from ${sql.table(table)}`.execute(t.handle.db)).rows[0]
        ?.n ?? 0,
    );
  const size = await sizes(t);
  const build: IndexBuild = {
    files: status.files.total,
    skipped: status.skipped,
    chunks: status.chunks.total,
    embeddable: status.chunks.embeddable,
    symbols: status.symbols.total,
    systems: await counted('knowledge_systems'),
    indexMs: Math.round(indexMs),
    indexRuns: runs,
    longestWriteMs: Math.round(longestWriteMs),
    tagMs: Math.round(tagMs),
    embedMs: Math.round(embedMs),
    vectors: await counted('knowledge_embeddings'),
    embedder: embedder === null ? 'none' : `${embedder.model} (${String(embedder.dimensions)} dims)`,
    dbMb: mb(size.db),
    ftsMb: size.fts === null ? null : mb(size.fts),
    vectorsMb: mb(size.vectors),
    rssMb: Math.round(process.memoryUsage().rss / 1_048_576),
  };

  const queryVectors = new Map<string, { values: number[]; model: string }>();
  const embedTimes: number[] = [];
  // A query is embedded by the app's embedder WITHOUT the cache: its time is a real call's.
  const queryEmbedder =
    options.app === undefined
      ? embedder
      : await knowledgeAI(services, scope, { env: options.app.env }).then((ai) => ai.embedder);
  const vectorOf = async (query: string) => {
    if (queryEmbedder === null) return null;
    const known = queryVectors.get(query);
    if (known !== undefined) return known;
    const started = performance.now();
    // in the embedder's query form, as a real search sends it (../ai.ts › embedQuery)
    const [values] = await queryEmbedder.embed([
      embeddingQueryText(queryEmbedder.model, query, CODE_QUERY_INSTRUCTION),
    ]);
    embedTimes.push(performance.now() - started);
    if (values === undefined) throw new Error('the embedder returned no vector for a query');
    const vector = { values: [...values], model: queryEmbedder.model };
    queryVectors.set(query, vector);
    return vector;
  };
  const memo = new Map<string, number>();
  const noise = new TestReranker({ mode: 'noise', seed: 20261123, id: 'test:noise' });
  const rerankCalls: RerankCall[] = [];
  const realStage =
    appStage !== null
      ? timedStage(appStage, rerankCalls)
      : options.reranker === null
        ? null
        : stageOver(options.reranker, memo, (call) => rerankCalls.push(call));
  const noiseStage = stageOver(noise, new Map(), () => undefined);
  const bases = await describeBases(db, LOCAL_ORG_ID, [baseId]);

  const search: PipelineSearch = async (request: PipelineRequest) => {
    const wantsVector = request.mode !== 'lexical';
    if (wantsVector && embedder === null) throw new ConfigUnavailable('no embedder here: the vector rows need one');
    if (request.mode === 'fused+rerank+lines')
      throw new ConfigUnavailable("needs a second index built with lane A's lines chunker: not run in this eval");
    const reranks = request.mode === 'fused+rerank' || request.mode === 'fused+noise';
    if (request.mode === 'fused+rerank' && realStage === null) throw new ConfigUnavailable(appNote);
    const vector = wantsVector ? await vectorOf(request.query) : null;
    const result = await searchIndex(db, bases, {
      query: request.query,
      limit: Math.min(12, request.limit),
      ...(request.systems === undefined ? {} : { systems: request.systems, match: request.match ?? 'any' }),
      vector,
      rerank: reranks,
      rerankStage: request.mode === 'fused+noise' ? noiseStage : reranks ? realStage : null,
      ...(request.mode === 'lexical' ? { weights: { symbol: 0, path: 0 } } : {}),
      ...(request.mode === 'vector' ? { weights: { lexical: 0, symbol: 0, path: 0 } } : {}),
    });
    const note = [
      reranks && !result.report.reranked ? `not reranked: ${result.report.rerankNote ?? ''}` : null,
      result.report.scope?.note ?? null,
    ].filter((part): part is string => part !== null && part !== '');
    return {
      hits: result.hits.map(hitOf),
      ms: result.report.ms.total,
      costUsd: 0,
      ...(note.length === 0 ? {} : { note: note.join('; ') }),
    };
  };
  return {
    build,
    search,
    embedMs: embedTimes,
    rerankCalls,
    async spend() {
      const rows = await sql<{
        feature: string;
        calls: number | bigint;
        tokens: number | bigint | null;
        usd: number | null;
      }>`
        select feature, count(*) as calls, sum(input_tokens) as tokens, sum(cast(cost_usd as real)) as usd
        from ai_ledger where feature like 'knowledge.%' group by feature order by feature`.execute(t.handle.db);
      return rows.rows.map((row) => ({
        feature: row.feature,
        calls: Number(row.calls),
        inputTokens: Number(row.tokens ?? 0),
        costUsd: row.usd ?? 0,
      }));
    },
    async close() {
      await t.close();
    },
  };
}
