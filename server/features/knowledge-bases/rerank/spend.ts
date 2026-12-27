/**
 * What knowledge's AI calls cost, and the caps that bound it (A5.40; DESIGN § 10.4, § 10.5):
 *
 *   knowledgeLedgerRow(db, call)       one ai_ledger row per embed or rerank call (feature `knowledge.embed` or
 *                                      `knowledge.rerank`), priced from the catalogue's priced-only entries; tokens
 *                                      the vendor did not report are estimated at chars/4 and the row names that gap
 *   daySpendUsd(db, orgId, feature, now)   this UTC day's priced spend of one feature for one organisation
 *   embedDayCapNote(…)                 whether embedding stops for today: the organisation's `knowledge.embed`
 *                                      spend reached KNOWLEDGE_EMBED_DAILY_USD (words and symbols never wait)
 *
 * A row needs a person (`ai_ledger.user_id` is required): background work names the base's owner (../ai.ts); a call
 * made for nobody is reported to the caller's `onError`, never silently dropped.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { costOf, servicePrice } from '@cuckcode/model-routing';
import type { CoreTables } from '../../../core/db/database.ts';
import { isUuid } from '../../../core/ids.ts';
import { insertLedgerRow } from '../../ledger/repo.ts';
import { checkSpend, spentWords } from '../../spend-limits/check.ts';
import type { SpendApp } from '../../spend-limits/totals.ts';

export type KnowledgeFeature = 'knowledge.embed' | 'knowledge.rerank';

export interface KnowledgeCall {
  readonly feature: KnowledgeFeature;
  readonly orgId: string;
  readonly userId: string | null;
  readonly projectId: string | null;
  /** The vendor (governance's name) and its model name as sent (`accounts/fireworks/models/qwen3-reranker-8b`). */
  readonly vendor: string;
  readonly model: string;
  readonly accountId: string | null;
  readonly accountLabel: string | null;
  readonly outcome: 'ok' | 'failed';
  /** What the vendor counted, or null (then `chars` are estimated at four to a token). */
  readonly inputTokens: number | null;
  readonly chars: number;
  /** From the request leaving to its answer (or failure); absent when not measured. */
  readonly latencyMs?: number;
  readonly at: Date;
}

export interface PricedCall {
  readonly modelId: string;
  readonly inputTokens: number;
  readonly costUsd: number | null;
  readonly costGap: string | null;
}

/**
 * The rate an UNPRICED model's calls count at against the daily caps (never written as a cost: the ledger row keeps
 * `cost_usd` null and names the gap). Above every rerank and embedding price we know (Fireworks $0.20/M, Voyage
 * rerank-2.5 $0.05/M, OpenAI text-embedding-3-small $0.02/M), so a cap never lets an unpriced vendor run free.
 */
export const UNPRICED_CAP_USD_PER_MILLION = 1;

/** The catalogue id a ledger row and the AI policy name (`fireworks/qwen3-reranker-8b`). */
export function catalogueIdOf(vendor: string, model: string): string {
  const entry = servicePrice(model);
  const short = model.includes('/') ? (model.split('/').at(-1) ?? model) : model;
  return entry?.id ?? `${vendor}/${short}`;
}

/** A vendor that is the person's own server: `local`, `localhost`, a loopback, private or CGNAT IPv4 address. */
export function ownServer(vendor: string): boolean {
  if (vendor === 'local' || vendor === 'localhost') return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(vendor);
  if (m === null) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** The model's price in US dollars per million input tokens, or null when none is known. */
export function usdPerMillionInput(model: string): number | null {
  const entry = servicePrice(model);
  return entry === null ? null : costOf(entry, { inputTokens: 1_000_000, outputTokens: 0 });
}

/** The catalogue id a ledger row names (`fireworks/qwen3-reranker-8b`), the tokens and the price. */
export function priceCall(
  call: Pick<KnowledgeCall, 'vendor' | 'model' | 'inputTokens' | 'chars' | 'outcome'>,
): PricedCall {
  // A call to the person's own server (a LAN or loopback host, e.g. buildbox's gateway) costs nothing, even when the model
  // goes by a vendor's name there (the local Qwen3 Embedding 8B answers to Fireworks' id so its vectors stay valid).
  if (ownServer(call.vendor)) {
    const short = call.model.includes('/') ? (call.model.split('/').at(-1) ?? call.model) : call.model;
    const own = call.outcome === 'failed' ? 0 : (call.inputTokens ?? Math.ceil(call.chars / 4));
    return {
      modelId: `openai/${short}`,
      inputTokens: own,
      costUsd: call.outcome === 'failed' ? null : 0,
      costGap: null,
    };
  }
  const entry = servicePrice(call.model);
  const modelId = catalogueIdOf(call.vendor, call.model);
  if (call.outcome === 'failed')
    return {
      modelId,
      inputTokens: 0,
      costUsd: null,
      costGap: 'the call failed: what was billed, if anything, is not known',
    };
  const estimated = call.inputTokens === null;
  const inputTokens = call.inputTokens ?? Math.ceil(call.chars / 4);
  if (entry === null) return { modelId, inputTokens, costUsd: null, costGap: `no price is known for ${modelId}` };
  const costUsd = costOf(entry, { inputTokens, outputTokens: 0 });
  return {
    modelId,
    inputTokens,
    costUsd,
    costGap: estimated ? 'tokens estimated at four characters each (the vendor reported none)' : null,
  };
}

/**
 * Writes the call's ledger row (never throws: a ledger write that fails is logged by the caller's `onError`). A call
 * with no person to name (`userId` null or not a person's id) cannot be ledgered: `onError` hears why, so it is never
 * silent. Background work names the base's owner (../ai.ts › ledgerUserOf), so this is a last resort.
 */
export async function knowledgeLedgerRow(
  db: Kysely<CoreTables>,
  call: KnowledgeCall,
  onError: (error: unknown) => void = () => undefined,
): Promise<PricedCall | null> {
  const priced = priceCall(call);
  if (call.userId === null || !isUuid(call.userId) || !isUuid(call.orgId)) {
    onError(new Error(`a ${call.feature} call names no person or organisation: it was not ledgered`));
    return priced;
  }
  try {
    await insertLedgerRow(db, {
      id: randomUUID(),
      orgId: call.orgId,
      userId: call.userId,
      projectId: call.projectId,
      role: 'embedder',
      feature: call.feature,
      outcome: call.outcome,
      accountId: call.accountId,
      accountLabel: call.accountLabel,
      modelId: priced.modelId,
      tier: 'fast',
      reason: null,
      hops: [],
      inputTokens: priced.inputTokens,
      outputTokens: 0,
      costUsd: priced.costUsd,
      costGap: priced.costGap,
      latencyMs: call.latencyMs ?? null,
      errorCode: call.outcome === 'failed' ? 'failed' : null,
      at: call.at,
    });
  } catch (error) {
    onError(error);
    return null;
  }
  return priced;
}

/**
 * This UTC day's spend of `feature` for the organisation: priced rows at their cost, and an UNPRICED answered row
 * (a vendor or model with no price) at UNPRICED_CAP_USD_PER_MILLION of its tokens, so the cap bounds every vendor.
 * Failed calls count nothing (a failed batch was not billed: each batch is its own row).
 */
export async function daySpendUsd(
  db: Kysely<CoreTables>,
  orgId: string,
  feature: KnowledgeFeature,
  now: Date,
): Promise<number> {
  if (!isUuid(orgId)) return 0;
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const result = await sql<{ priced: string | number | null; unpriced: string | number | null }>`
    select cast(sum(cost_usd) as text) as priced,
           cast(sum(case when cost_usd is null and outcome = 'ok' then input_tokens else 0 end) as text) as unpriced
      from ai_ledger
     where org_id = ${orgId} and feature = ${feature} and created_at >= ${from}`.execute(db);
  const row = result.rows[0];
  return Number(row?.priced ?? 0) + (Number(row?.unpriced ?? 0) * UNPRICED_CAP_USD_PER_MILLION) / 1_000_000;
}

/**
 * Whether embedding stops for today (../index/embed.ts asks before every batch): this UTC day's `knowledge.embed`
 * spend of the organisation reached `dailyUsd` (KNOWLEDGE_EMBED_DAILY_USD). The note in words, or null to go on.
 * Words and symbols never wait; the first embedding of a large project waits for a person's OK on its own
 * (../index/embed.ts › mustWait, over KNOWLEDGE_EMBED_APPROVE_OVER_USD).
 */
export async function embedDayCapNote(
  db: Kysely<CoreTables>,
  orgId: string,
  dailyUsd: number,
  now: Date,
  limits?: { readonly app: SpendApp; readonly projectId: string | null },
): Promise<string | null> {
  const spent = await daySpendUsd(db, orgId, 'knowledge.embed', now);
  if (spent >= dailyUsd)
    return `today's embedding spend reached $${dailyUsd.toFixed(2)} (KNOWLEDGE_EMBED_DAILY_USD): new vectors wait until midnight UTC, and search uses words for what has none`;
  return limits === undefined
    ? null
    : knowledgeLimitNote(limits.app, { orgId, userId: null, projectId: limits.projectId, feature: 'knowledge.embed' });
}

/**
 * Whether a spend limit (server/features/spend-limits) holds knowledge's calls now: a reached limit that stops or
 * downgrades the app, the project or Knowledge indexing pauses embedding until its window resets (the queue is kept:
 * the chunks without vectors are embedded on a later run) and reranking (results keep their search order). The note
 * in words, or null to go on. A limit that only warns lets the calls through.
 */
export async function knowledgeLimitNote(
  app: SpendApp,
  call: {
    readonly orgId: string;
    readonly userId: string | null;
    readonly projectId: string | null;
    readonly feature: KnowledgeFeature;
  },
): Promise<string | null> {
  if (!isUuid(call.orgId)) return null;
  const decision = await checkSpend(app, {
    orgId: call.orgId,
    userId: call.userId,
    projectId: call.projectId,
    role: 'embedder',
    featureKey: call.feature,
  });
  if (decision.kind === 'allow' || decision.kind === 'warn') return null;
  const waits = call.feature === 'knowledge.embed' ? 'new vectors wait' : 'reranking waits';
  return `the ${decision.park.scopeLabel} spend limit is reached (${spentWords(decision.park)}): ${waits} until it resets at ${decision.park.resetsAt}`;
}
