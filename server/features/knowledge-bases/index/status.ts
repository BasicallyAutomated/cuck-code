/**
 * A project index's status (`KnowledgeIndexStatus`, src/api/contract/knowledge-index.ts): every rule's skips, every
 * truncated file, the vectors' state and why, the reranker and the systems' counts.
 *
 * A request never counts a base's rows: the status is read from the state's counters, which `refreshCounters` writes
 * after a run that changed rows, a document change and a tagging, in bounded slices with a turn of the event loop
 * between them. The app's SQLite driver is synchronous, so a count on a request held the whole engine: on AutoHUB
 * (18,858 files, 99,468 chunks, 138,851 symbols, 921,491 edges) one `GET /v1/knowledge-bases/:id` froze it for 159 s
 * (2026-12-01), most of it the untagged-files count (a text id compared to a uuid id cannot use the index: every file
 * scanned every assignment), the rest whole-base counts of up to a second each. A base whose counters were never
 * written (`counted_at` null: written before migration 0008) queues one refresh and shows what the state holds.
 */
import { sql } from 'kysely';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { KnowledgeIndexStatus, KnowledgeSkipRule } from '../../../../src/api/contract/index.ts';
import { enqueue } from '../../../core/jobs/queue.ts';
import { yieldToEventLoop } from '../../../core/jobs/yield.ts';
import type { KnowledgeAI } from '../ai.ts';
import type { KnowledgeDb } from '../repo.ts';

/** The status lists at most this many truncated paths (each is also counted under `skipped.truncated`). */
const TRUNCATED_LISTED = 1_000;
/** A refresh reads at most this many files per statement … */
const FILE_SLICE = 2_000;
/** … this many index entries of symbols or edges (20,000 entries are a few milliseconds) … */
const ENTRY_SLICE = 20_000;
/** … and one of 256 content-hash prefixes of chunks (hex sha256: about 1/256 of the base's chunks each). */
const HASH_PREFIXES = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const EDGE_KINDS = [
  'imports',
  'calls',
  'references',
  'contains',
  'extends',
  'implements',
  'tests',
  'co-changes',
  'routes-to',
] as const;

/** The job that writes a base's counters when the status finds them never written (./jobs.ts runs it). */
export const COUNT_JOB = 'knowledge-bases.count';

export interface CountPayload {
  readonly baseId: string;
}

export interface StatusOptions {
  /** The embedder and reranker for this person and project; null: read the state's model (no reranker named). */
  readonly ai: Pick<KnowledgeAI, 'embedder' | 'embedderNote' | 'rerankerId' | 'rerankerNote'> | null;
  /** The checkout moved since the last run (./freshness.ts). */
  readonly stale: boolean;
  /** The capability switch (a test passes its own). */
  readonly enabled?: boolean;
}

function parsed<T>(json: string | undefined, fallback: T): T {
  if (json === undefined) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export async function statusOf(
  db: KnowledgeDb,
  baseId: string,
  projectId: string,
  options: StatusOptions,
): Promise<KnowledgeIndexStatus> {
  const enabled = options.enabled ?? CAPABILITIES.knowledge.codeIndex;
  const state = await db
    .selectFrom('knowledge_index_state')
    .selectAll()
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  if (state?.counted_at === null) {
    await enqueue(db, COUNT_JOB, { baseId } satisfies CountPayload, { dedupeKey: `count:${baseId}`, maxAttempts: 3 });
  }
  const total = state?.chunks_total ?? 0;
  const embeddable = state?.chunks_embeddable ?? 0;
  const model = options.ai?.embedder?.model ?? state?.embed_model ?? null;
  const dims = options.ai?.embedder?.dimensions ?? state?.embed_dims ?? null;
  const hasEmbedder = options.ai === null ? model !== null : options.ai.embedder !== null;
  // The counter holds the vectors of the state's embedder; another one configured has none yet (its first embedding
  // run moves the state to it and counts again).
  const embedded =
    state !== undefined && model !== null && model === state.embed_model && dims === state.embed_dims
      ? state.chunks_embedded
      : 0;
  // The systems are a base's catalogue (a few hundred at most, not its files): counted here, by status.
  const systems = await db
    .selectFrom('knowledge_systems')
    .select(['status'])
    .select((eb) => eb.fn.countAll<number | string>().as('n'))
    .where('knowledge_base_id', '=', baseId)
    .groupBy('status')
    .execute();
  const systemCount = (status: string) => Number(systems.find((row) => row.status === status)?.n ?? 0);

  // The spend guard (./embed.ts): an estimate is recorded only while vectors wait, and an OK covers its tokens.
  const estimate = state?.embed_estimate_usd ?? null;
  const estimateTokens = state?.embed_estimate_tokens ?? null;
  const waiting = estimateTokens !== null && (state?.embed_approved_tokens ?? 0) < estimateTokens;
  const vectorsState: KnowledgeIndexStatus['vectors']['state'] = waiting
    ? 'waiting-approval'
    : !hasEmbedder || embedded === 0
      ? embeddable === 0 && hasEmbedder
        ? 'on'
        : 'off'
      : embedded >= embeddable
        ? 'on'
        : 'partial';
  // A re-embed (./embed.ts): begun (`reembed_from_*`), or about to begin (an embedder other than the one the base's
  // vectors were made with is configured, and none of its vectors exist yet).
  const reembedFrom =
    state?.reembed_from_model ??
    (hasEmbedder &&
    state?.embed_model != null &&
    (state.embed_model !== model || state.embed_dims !== dims) &&
    state.chunks_embedded > 0
      ? state.embed_model
      : null);
  const reembedNote =
    reembedFrom === null || model === null
      ? null
      : `Re-embedding: ${String(embedded)} of ${String(embeddable)} chunks with ${model} (replacing ${reembedFrom}); search uses words and symbols until it is done`;
  const vectorsNote = waiting
    ? estimate === null
      ? `Vectors wait for your OK: about ${String(estimateTokens)} tokens to embed, and this embedder's price is unknown.`
      : `Vectors wait for your OK: about $${estimate.toFixed(2)} to embed ${String(embeddable - embedded)} chunks.`
    : !hasEmbedder
      ? (options.ai?.embedderNote ?? state?.vectors_off_reason ?? 'no embedder configured')
      : reembedNote !== null
        ? [reembedNote, state?.vectors_off_reason ?? null].filter((part) => part !== null).join('. ')
        : (state?.vectors_off_reason ??
          (embedded < embeddable ? `${String(embeddable - embedded)} chunks still to embed` : null));

  return {
    projectId,
    knowledgeBaseId: baseId,
    status: !enabled ? 'off' : (state?.status ?? 'queued'),
    offReason: !enabled ? 'the project index is switched off in this build' : null,
    headCommit: state?.head_commit ?? null,
    indexedAt: state?.finished_at?.toISOString() ?? null,
    stale: options.stale,
    files: {
      total: state?.files_total ?? 0,
      indexed: state?.files_indexed ?? 0,
      pending: state?.files_pending ?? 0,
      lexicalOnly: state?.files_lexical_only ?? 0,
      skipped: state?.files_skipped ?? 0,
    },
    skipped: parsed<Partial<Record<KnowledgeSkipRule, number>>>(state?.skipped_json, {}),
    truncatedPaths: parsed<string[]>(state?.truncated_json, []),
    chunks: { total, embeddable, embedded },
    vectors: { state: vectorsState, model, note: vectorsNote, estimateUsd: waiting ? estimate : null },
    symbols: {
      total: state?.symbols_total ?? 0,
      fallback: state?.files_fallback ?? 0,
      edges: state?.edges_total ?? 0,
    },
    systems: {
      confirmed: systemCount('confirmed'),
      suggested: systemCount('suggested'),
      untaggedFiles: state?.files_untagged ?? 0,
    },
    reranker: { id: options.ai?.rerankerId ?? null, note: options.ai?.rerankerNote ?? null },
    lastError: state?.last_error ?? null,
  };
}

/** A condition, or nothing (a slice's open end). */
const when = <T>(value: T | null, fragment: (value: T) => ReturnType<typeof sql>) =>
  value === null ? sql`` : fragment(value);

interface FileRow {
  path: string;
  state: string;
  policy: string;
  rule: string | null;
  truncated: number;
  analyzer: string | null;
  kind: string;
  untagged: number;
}

interface FileCounts {
  total: number;
  indexed: number;
  skipped: number;
  lexicalOnly: number;
  fallback: number;
  untagged: number;
  rules: Record<string, number>;
  truncated: string[];
}

/** The files' counters, FILE_SLICE files a statement in path order (the base's unique (base, path) index). */
async function countFiles(db: KnowledgeDb, baseId: string): Promise<FileCounts> {
  const out: FileCounts = {
    total: 0,
    indexed: 0,
    skipped: 0,
    lexicalOnly: 0,
    fallback: 0,
    untagged: 0,
    rules: {},
    truncated: [],
  };
  let after: string | null = null;
  for (;;) {
    // `cast(f.id as text)`: the assignment's `item_id` is text and the file's id a uuid (numeric affinity), so a bare
    // `a.item_id = f.id` compares with numeric affinity and cannot use the assignments' key: every file scanned every
    // file assignment of every base (the 159 s of 2026-12-01). Cast, it is one lookup per file.
    const { rows } =
      await sql<FileRow>`select f.path, f.state, f.embed_policy as policy, f.skip_rule as rule, f.truncated, f.analyzer, f.kind,
          case when f.state = 'indexed' and not exists (select 1 from knowledge_item_systems a
            where a.item_type = 'file' and a.item_id = cast(f.id as text) and a.role = 'home' and a.confidence > 0)
          then 1 else 0 end as untagged
        from knowledge_files f
        where f.knowledge_base_id = ${baseId} ${when<string>(after, (path) => sql`and f.path > ${path}`)}
        order by f.path limit ${FILE_SLICE}`.execute(db);
    for (const row of rows) {
      out.total += 1;
      if (row.state === 'skipped') out.skipped += 1;
      if (row.state === 'indexed') {
        out.indexed += 1;
        if (row.policy === 'lexical-only') out.lexicalOnly += 1;
        if (row.analyzer === 'lines' && (row.kind === 'code' || row.kind === 'test')) out.fallback += 1;
      }
      if (row.rule !== null) out.rules[row.rule] = (out.rules[row.rule] ?? 0) + 1;
      if (row.truncated === 1 && out.truncated.length < TRUNCATED_LISTED) out.truncated.push(row.path);
      out.untagged += row.untagged;
    }
    const last = rows.at(-1);
    if (last === undefined || rows.length < FILE_SLICE) return out;
    after = last.path;
    await yieldToEventLoop();
  }
}

/**
 * The chunks' counters (all, embeddable, embedded with `vectors`' embedder), one content-hash prefix a statement over
 * the (base, embeddable, hash) index: the first slice takes every hash below `01`, the last every hash from `ff`.
 */
async function countChunks(
  db: KnowledgeDb,
  baseId: string,
  vectors: { readonly model: string; readonly dims: number } | null,
): Promise<{ total: number; embeddable: number; embedded: number }> {
  const out = { total: 0, embeddable: 0, embedded: 0 };
  for (let i = 0; i < HASH_PREFIXES.length; i += 1) {
    const from = i === 0 ? null : (HASH_PREFIXES[i] ?? null);
    const below = HASH_PREFIXES[i + 1] ?? null;
    const embedded =
      vectors === null
        ? sql`0`
        : sql`sum(case when c.embeddable = 1 and exists (select 1 from knowledge_embeddings e
            where e.content_hash = c.content_hash and e.model = ${vectors.model} and e.dims = ${vectors.dims})
          then 1 else 0 end)`;
    const row = (
      await sql<{ total: number; embeddable: number | null; embedded: number | null }>`
        select count(*) as total, sum(c.embeddable) as embeddable, ${embedded} as embedded
        from knowledge_index_chunks c
        where c.knowledge_base_id = ${baseId} and c.embeddable in (0, 1)
          ${when(from, (hash) => sql`and c.content_hash >= ${hash}`)}
          ${when(below, (hash) => sql`and c.content_hash < ${hash}`)}`.execute(db)
    ).rows[0];
    out.total += row?.total ?? 0;
    out.embeddable += row?.embeddable ?? 0;
    out.embedded += row?.embedded ?? 0;
    await yieldToEventLoop();
  }
  return out;
}

/**
 * The rows of one index range counted ENTRY_SLICE entries a statement: `edge(after)` names the key ENTRY_SLICE
 * entries past `after` (null: fewer are left), `count(after, upTo)` counts the keys in (after, upTo].
 */
async function countSliced<K>(
  edge: (after: K | null) => Promise<K | null>,
  count: (after: K | null, upTo: K | null) => Promise<number>,
): Promise<number> {
  let total = 0;
  let after: K | null = null;
  for (;;) {
    const upTo = await edge(after);
    total += await count(after, upTo);
    if (upTo === null) return total;
    after = upTo;
    await yieldToEventLoop();
  }
}

/** The base's symbols, by name over the (base, name) index. */
function countSymbols(db: KnowledgeDb, baseId: string): Promise<number> {
  return countSliced<string>(
    async (after) =>
      (
        await sql<{ name: string }>`select name from knowledge_symbols
          where knowledge_base_id = ${baseId} ${when(after, (name) => sql`and name > ${name}`)}
          order by name limit 1 offset ${ENTRY_SLICE - 1}`.execute(db)
      ).rows[0]?.name ?? null,
    async (after, upTo) =>
      (
        await sql<{ n: number }>`select count(*) as n from knowledge_symbols
            where knowledge_base_id = ${baseId} ${when(after, (name) => sql`and name > ${name}`)}
              ${when(upTo, (name) => sql`and name <= ${name}`)}`.execute(db)
      ).rows[0]?.n ?? 0,
  );
}

/** The base's edges, kind by kind and by rowid over the (base, kind) index (each entry ends with its rowid). */
async function countEdges(db: KnowledgeDb, baseId: string): Promise<number> {
  let total = 0;
  for (const kind of EDGE_KINDS) {
    total += await countSliced<number>(
      async (after) =>
        (
          await sql<{ r: number }>`select rowid as r from knowledge_edges
            where knowledge_base_id = ${baseId} and kind = ${kind} ${when(after, (r) => sql`and rowid > ${r}`)}
            order by rowid limit 1 offset ${ENTRY_SLICE - 1}`.execute(db)
        ).rows[0]?.r ?? null,
      async (after, upTo) =>
        (
          await sql<{ n: number }>`select count(*) as n from knowledge_edges
              where knowledge_base_id = ${baseId} and kind = ${kind} ${when(after, (r) => sql`and rowid > ${r}`)}
                ${when(upTo, (r) => sql`and rowid <= ${r}`)}`.execute(db)
        ).rows[0]?.n ?? 0,
    );
  }
  return total;
}

/**
 * Writes the state's counters from the rows (after a run that changed rows, a document change, a tagging, and once
 * for a base never counted: `COUNT_JOB`). Every statement reads a bounded slice and the event loop gets a turn between
 * them, so a request waits at most one slice behind it, never the whole count.
 */
export async function refreshCounters(db: KnowledgeDb, baseId: string, at: Date): Promise<void> {
  const state = await db
    .selectFrom('knowledge_index_state')
    .select(['embed_model', 'embed_dims'])
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  if (state === undefined) return;
  const files = await countFiles(db, baseId);
  const vectors =
    state.embed_model === null || state.embed_dims === null
      ? null
      : { model: state.embed_model, dims: state.embed_dims };
  const chunks = await countChunks(db, baseId, vectors);
  const symbols = await countSymbols(db, baseId);
  const edges = await countEdges(db, baseId);
  await db
    .updateTable('knowledge_index_state')
    .set({
      files_total: files.total,
      files_indexed: files.indexed,
      files_skipped: files.skipped,
      files_lexical_only: files.lexicalOnly,
      files_fallback: files.fallback,
      files_untagged: files.untagged,
      truncated_json: JSON.stringify(files.truncated),
      chunks_total: chunks.total,
      chunks_embeddable: chunks.embeddable,
      chunks_embedded: chunks.embedded,
      symbols_total: symbols,
      edges_total: edges,
      skipped_json: JSON.stringify(files.rules),
      counted_at: at,
      updated_at: at,
    })
    .where('knowledge_base_id', '=', baseId)
    .execute();
}
