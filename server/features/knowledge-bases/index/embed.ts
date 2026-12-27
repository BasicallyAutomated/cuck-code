/**
 * One run of the `knowledge-bases.embed` job (docs/architecture/knowledge-index.md › Jobs): vectors for the base's
 * embeddable chunks whose content hash has none for the embedder's `(model, dims)`. Vectors are keyed by content, so
 * an unchanged chunk is never sent again and a moved file reuses its vectors. EMBED_BATCH texts a request, at most
 * EMBED_IN_FLIGHT requests at once, at most EMBED_RUN_MS a run; the job queues the next run when more remain.
 *
 * The spend guard, before EVERY run: the vectors still to make are estimated (tokens ≈ characters / 4; dollars when
 * the embedder's price is known). What a person's OK does not already cover — the whole remainder, or what grew past
 * the approved tokens — waits when it is above KNOWLEDGE_EMBED_APPROVE_OVER_USD (config, $5), or, with an unknown
 * price, above KNOWLEDGE_EMBED_UNPRICED_TOKENS (`embed_estimate_*` set, no request leaves). An OK is the server's own
 * estimate at the time, covers that remainder only (cleared once nothing is left), and is void once the model
 * changes. A price of 0 (a free, local embedder) never waits. Words and symbols never wait.
 *
 * The day cap, before every request round: once the organisation's `knowledge.embed` spend for the UTC day reached
 * KNOWLEDGE_EMBED_DAILY_USD (config), the run stops (`day-cap`) and the job comes back after midnight UTC.
 *
 * A change of embedder (its id: vendor + model, and its dimensions) is a RE-EMBED (`noteEmbedder`): the base's chunks
 * have no vector of the new one, so the next runs make them (an index pass queues the first: at every start, every
 * project gets one). Until the last is made, `reembed_from_*` names the old embedder and search compares that base by
 * words and symbols only (search/bases.ts): a similarity query only ever reads one embedder's vectors, and a
 * half-made set is never ranked as a whole one. The status says `Re-embedding: N of M chunks`.
 */
import { sql } from 'kysely';
import type { EmbedderPort } from '@cuckcode/memory';
import { yieldToEventLoop } from '../../../core/jobs/yield.ts';
import type { AppServices } from '../../../core/module.ts';
import { knowledgeDb, type KnowledgeDb } from '../repo.ts';
import { embedDayCapNote } from '../rerank/spend.ts';
import { sealingKey } from '../../accounts/context.ts';
import { encodeVector } from '../search/vectors.ts';

export const EMBED_BATCH = 64;
export const EMBED_IN_FLIGHT = 2;
export const EMBED_RUN_MS = 25_000;
/**
 * With an embedder whose price is unknown, more tokens than this (beyond what an OK covers) wait: $5 at $1 per million,
 * above any embedding price on sale today.
 */
export const KNOWLEDGE_EMBED_UNPRICED_TOKENS = 5_000_000;
/** Tokens are estimated at characters / 4 (the price page's unit is tokens). */
const CHARS_PER_TOKEN = 4;

export interface EmbedRunOptions {
  readonly baseId: string;
  readonly embedder: EmbedderPort | null;
  /** Texts per request (default EMBED_BATCH; 16 against a local server: memory/engine.ts › embedLimits). */
  readonly batchSize?: number;
  /** Why there is no embedder, recorded in the state for the status. */
  readonly embedderNote: string | null;
  readonly usdPerMillionTokens: number | null;
  /** KNOWLEDGE_EMBED_UNPRICED_TOKENS, overridden (the proofs: a fixture is far smaller than 5M tokens). */
  readonly unpricedTokens?: number;
  /** Above this estimate (dollars, beyond an OK) vectors wait (default: config KNOWLEDGE_EMBED_APPROVE_OVER_USD). */
  readonly approveOverUsd?: number;
  /** The organisation's embedding spend per UTC day (default: config KNOWLEDGE_EMBED_DAILY_USD). */
  readonly dailyUsd?: number;
  readonly maxMs?: number;
  readonly signal?: AbortSignal;
}

export type EmbedRunResult =
  | { readonly state: 'off'; readonly note: string }
  | { readonly state: 'waiting-approval'; readonly estimateUsd: number | null; readonly estimateTokens: number }
  /** The day's spend cap is reached: nothing more is sent until midnight UTC. */
  | { readonly state: 'day-cap'; readonly note: string; readonly embedded: number; readonly remaining: number }
  | { readonly state: 'ran'; readonly embedded: number; readonly remaining: number; readonly failed: boolean };

/** The base's embeddable chunks with no vector for (model, dims): count, total characters. */
export async function missingVectors(
  db: KnowledgeDb,
  baseId: string,
  model: string,
  dims: number,
): Promise<{ readonly hashes: number; readonly chars: number }> {
  const row = await sql<{ hashes: number; chars: number | null }>`
    select count(*) as hashes, sum(chars) as chars from (
      select c.content_hash, max(length(c.index_text)) as chars
      from knowledge_index_chunks c
      where c.knowledge_base_id = ${baseId} and c.embeddable = 1
        and not exists (select 1 from knowledge_embeddings e
          where e.content_hash = c.content_hash and e.model = ${model} and e.dims = ${dims})
      group by c.content_hash
    )`.execute(db);
  return { hashes: row.rows[0]?.hashes ?? 0, chars: row.rows[0]?.chars ?? 0 };
}

/** How many of the base's embeddable chunks have a vector for (model, dims). */
export async function embeddedCount(db: KnowledgeDb, baseId: string, model: string, dims: number): Promise<number> {
  const row = await sql<{ n: number }>`
    select count(*) as n from knowledge_index_chunks c
    where c.knowledge_base_id = ${baseId} and c.embeddable = 1
      and exists (select 1 from knowledge_embeddings e
        where e.content_hash = c.content_hash and e.model = ${model} and e.dims = ${dims})`.execute(db);
  return row.rows[0]?.n ?? 0;
}

/**
 * Records that `baseId`'s vectors are now made with (model, dims). A change from an embedder whose vectors the base
 * has starts a re-embed (`reembed_from_*` = that one, kept through further changes until the re-embed ends); a change
 * back to the embedder being replaced ends it. Called before vectors of the new embedder are written.
 */
export async function noteEmbedder(
  db: KnowledgeDb,
  baseId: string,
  model: string,
  dims: number,
  at: Date,
): Promise<{ readonly reembedding: boolean }> {
  const state = await db
    .selectFrom('knowledge_index_state')
    .select(['embed_model', 'embed_dims', 'reembed_from_model', 'reembed_from_dims'])
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  if (state === undefined) return { reembedding: false };
  if (state.embed_model === model && state.embed_dims === dims)
    return { reembedding: state.reembed_from_model !== null };
  let from: { model: string; dims: number } | null =
    state.reembed_from_model !== null && state.reembed_from_dims !== null
      ? { model: state.reembed_from_model, dims: state.reembed_from_dims }
      : null;
  if (from === null && state.embed_model !== null && state.embed_dims !== null) {
    const had = await embeddedCount(db, baseId, state.embed_model, state.embed_dims);
    if (had > 0) from = { model: state.embed_model, dims: state.embed_dims };
  }
  if (from !== null && from.model === model && from.dims === dims) from = null;
  await db
    .updateTable('knowledge_index_state')
    .set({
      embed_model: model,
      embed_dims: dims,
      reembed_from_model: from?.model ?? null,
      reembed_from_dims: from?.dims ?? null,
      updated_at: at,
    })
    .where('knowledge_base_id', '=', baseId)
    .execute();
  return { reembedding: from !== null };
}

export function estimateUsd(chars: number, usdPerMillionTokens: number): number {
  return Math.round(((chars / CHARS_PER_TOKEN) * usdPerMillionTokens) / 10_000) / 100;
}

export const tokensOf = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);

/**
 * Whether `tokens` (not covered by an OK) must wait: above `approveOverUsd` dollars at a known price, above
 * `unpricedTokens` at an unknown one; never at a price of 0.
 */
export function mustWait(
  tokens: number,
  usdPerMillionTokens: number | null,
  approveOverUsd: number,
  unpricedTokens = KNOWLEDGE_EMBED_UNPRICED_TOKENS,
): boolean {
  if (tokens <= 0) return false;
  if (usdPerMillionTokens === null) return tokens > unpricedTokens;
  return (tokens * usdPerMillionTokens) / 1_000_000 > approveOverUsd;
}

export async function embedRun(services: AppServices, options: EmbedRunOptions): Promise<EmbedRunResult> {
  const db = knowledgeDb(services.db);
  const now = () => services.now();
  const state = await db
    .selectFrom('knowledge_index_state')
    .selectAll()
    .where('knowledge_base_id', '=', options.baseId)
    .executeTakeFirst();
  if (state === undefined) return { state: 'off', note: 'no index for this base' };
  const embedder = options.embedder;
  if (embedder === null) {
    const note = options.embedderNote ?? 'no embedder configured';
    await db
      .updateTable('knowledge_index_state')
      .set({ vectors_off_reason: note, updated_at: now() })
      .where('knowledge_base_id', '=', options.baseId)
      .execute();
    return { state: 'off', note };
  }
  const model = embedder.model;
  const dims = embedder.dimensions;
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? EMBED_BATCH));
  const missing = await missingVectors(db, options.baseId, model, dims);
  // An OK was given for one model's vectors: another model's are a new estimate.
  const modelChanged = state.embed_model !== null && (state.embed_model !== model || state.embed_dims !== dims);
  // another embedder's vectors: a re-embed begins (searched by words until it ends)
  await noteEmbedder(db, options.baseId, model, dims, now());
  const approvedTokens = modelChanged ? 0 : (state.embed_approved_tokens ?? 0);
  const missingTokens = tokensOf(missing.chars);
  const price = options.usdPerMillionTokens;
  const approveOverUsd = options.approveOverUsd ?? services.config.KNOWLEDGE_EMBED_APPROVE_OVER_USD;
  if (missing.hashes > 0 && mustWait(missingTokens - approvedTokens, price, approveOverUsd, options.unpricedTokens)) {
    const estimate = price === null ? null : estimateUsd(missing.chars, price);
    await db
      .updateTable('knowledge_index_state')
      .set({
        embed_estimate_usd: estimate,
        embed_estimate_tokens: missingTokens,
        ...(modelChanged ? { embed_approved_usd: null, embed_approved_tokens: null } : {}),
        embed_model: model,
        embed_dims: dims,
        updated_at: now(),
      })
      .where('knowledge_base_id', '=', options.baseId)
      .execute();
    return { state: 'waiting-approval', estimateUsd: estimate, estimateTokens: missingTokens };
  }
  await db
    .updateTable('knowledge_index_state')
    .set({
      embed_model: model,
      embed_dims: dims,
      vectors_off_reason: null,
      embed_estimate_usd: null,
      embed_estimate_tokens: null,
      ...(modelChanged ? { embed_approved_usd: null, embed_approved_tokens: null } : {}),
      updated_at: now(),
    })
    .where('knowledge_base_id', '=', options.baseId)
    .execute();

  const maxMs = options.maxMs ?? EMBED_RUN_MS;
  const dailyUsd = options.dailyUsd ?? services.config.KNOWLEDGE_EMBED_DAILY_USD;
  const started = Date.now();
  let embedded = 0;
  let failed = false;
  let capped: string | null = null;
  const take = async (): Promise<{ content_hash: string; text: string }[]> => {
    const rows = await sql<{ content_hash: string; text: string }>`
      select c.content_hash, max(c.index_text) as text from knowledge_index_chunks c
      where c.knowledge_base_id = ${options.baseId} and c.embeddable = 1
        and not exists (select 1 from knowledge_embeddings e
          where e.content_hash = c.content_hash and e.model = ${model} and e.dims = ${dims})
      group by c.content_hash limit ${batchSize * EMBED_IN_FLIGHT}`.execute(db);
    return rows.rows;
  };
  while (Date.now() - started < maxMs && options.signal?.aborted !== true) {
    capped = await embedDayCapNote(services.db, state.org_id, dailyUsd, now(), {
      app: { db: services.db, key: sealingKey(services), now },
      projectId: state.project_id,
    });
    if (capped !== null) break;
    const rows = await take();
    if (rows.length === 0) break;
    const batches: (typeof rows)[] = [];
    for (let i = 0; i < rows.length; i += batchSize) batches.push(rows.slice(i, i + batchSize));
    const results = await Promise.all(
      batches.map(async (batch) => {
        try {
          const vectors = await embedder.embed(
            batch.map((row) => row.text),
            options.signal,
          );
          return vectors.length === batch.length ? { batch, vectors } : null;
        } catch (error) {
          services.log.warn({ err: error, baseId: options.baseId }, 'knowledge index: an embedding batch failed');
          return null;
        }
      }),
    );
    const ok = results.filter((result) => result !== null);
    if (ok.length < results.length) failed = true;
    if (ok.length === 0) break;
    await services.db.transaction().execute(async (tx) => {
      const tdb = knowledgeDb(tx);
      for (const { batch, vectors } of ok) {
        for (const [index, row] of batch.entries()) {
          const vector = vectors[index];
          if (vector?.length !== dims) continue;
          const { vec, bits } = encodeVector(vector);
          await tdb
            .insertInto('knowledge_embeddings')
            .values({ content_hash: row.content_hash, model, dims, vec, bits, created_at: now() })
            .onConflict((conflict) => conflict.columns(['content_hash', 'model', 'dims']).doNothing())
            .execute();
          embedded += 1;
        }
      }
    });
    if (failed) break;
  }
  const after = await embeddedCount(db, options.baseId, model, dims);
  const left = await missingVectors(db, options.baseId, model, dims);
  await db
    .updateTable('knowledge_index_state')
    .set((eb) => ({
      chunks_embedded: after,
      index_version: embedded > 0 ? eb('index_version', '+', 1) : eb.ref('index_version'),
      vectors_off_reason:
        capped ??
        (failed ? 'the embedder failed; vectors are retried on the next run (later after each failure)' : null),
      // an OK covers one remainder: once nothing is left, the next large one asks again; a re-embed is over
      ...(left.hashes === 0
        ? { embed_approved_usd: null, embed_approved_tokens: null, reembed_from_model: null, reembed_from_dims: null }
        : {}),
      updated_at: now(),
    }))
    .where('knowledge_base_id', '=', options.baseId)
    .execute();
  if (capped !== null) return { state: 'day-cap', note: capped, embedded, remaining: left.hashes };
  return { state: 'ran', embedded, remaining: left.hashes, failed };
}

/** Vectors deleted per statement by the sweep (each a short transaction on the one connection). */
const SWEEP_BATCH = 2_000;

/**
 * Deletes the vectors no chunk names any more (a file edited many times leaves one per old version; vectors are
 * shared by content across bases, so only an unreferenced one goes). Batches of SWEEP_BATCH; returns how many.
 */
export async function sweepEmbeddings(services: AppServices): Promise<number> {
  let swept = 0;
  for (;;) {
    if (swept > 0) await yieldToEventLoop();
    const result = await sql`
      delete from knowledge_embeddings where rowid in (
        select e.rowid from knowledge_embeddings e
        where not exists (select 1 from knowledge_index_chunks c where c.content_hash = e.content_hash)
        limit ${SWEEP_BATCH})`.execute(services.db);
    const n = Number(result.numAffectedRows ?? 0n);
    swept += n;
    if (n < SWEEP_BATCH) return swept;
  }
}
