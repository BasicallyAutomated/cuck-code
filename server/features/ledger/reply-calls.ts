/**
 * Every AI call one reply ran through (src/api/contract/message-calls.ts), from the ledger: the calls tagged with
 * the reply's id (./reply-scope.ts) EXACTLY, then the session's untagged calls inside the turn's time window (rows
 * written before the tag existed, or a call made outside any reply's scope) marked `approximate`. A row tagged with
 * another reply is never this one's, and only the session's own rows (its subagents' and reviewer checks' included:
 * they carry its id) of the asking person are read.
 *
 * The caller (../sessions/message-calls.ts) has checked the session is the person's and works out the windows from
 * the session's turns.
 */
import { catalogueOf, type Catalogue } from '@cuckcode/model-routing';
import type { Kysely, Selectable } from 'kysely';
import type {
  LedgerHop,
  MessageCall,
  MessageCallHop,
  MessageCallOutcome,
  MessageCallRole,
  MessageCalls,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { ledgerDb, type LedgerTables } from './repo.ts';
import { replyTagOf } from './reply-scope.ts';

type Row = Selectable<LedgerTables['ai_ledger']>;

/** Where one reply's calls are looked for. */
export interface ReplyCallsWindow {
  readonly userId: string;
  readonly sessionId: string;
  /** The id the page asked with (the reply's message id), echoed back. */
  readonly messageId: string;
  /** The reply's run key: what its tagged rows name. */
  readonly replyId: string;
  /** Tagged rows are read from here (the previous reply's end) up to `to` (the next reply's start; null: now). */
  readonly from: Date;
  readonly to: Date | null;
  /** Untagged rows count only inside this window (the turn's own time, a little before it for the router call). */
  readonly approximateFrom: Date;
  readonly approximateTo: Date | null;
  readonly running: boolean;
}

/** At most this many rows are read for one reply (a reply with a large crew stays well under it). */
const MAX_ROWS = 1_000;

const json = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
};

/** The reviewer and check feature keys (@cuckcode/agent-runtime/checks › CHECK_FEATURE_KEYS and the quality checks). */
const REVIEWER_FEATURES = new Set(['reviewer', 'ladder-review', 'code-review']);
const CHECK_FEATURES = new Set(['verifier', 'mutation', 'plan-critic', 'research']);

/** What a row did for the reply, from its role, feature, context kind and the purpose its request named. */
export function callRoleOf(row: Pick<Row, 'role' | 'feature' | 'context_kind'>, purpose?: string): MessageCallRole {
  const feature = row.feature ?? '';
  if (feature.startsWith('engine.')) return 'engine';
  if (purpose === 'router') return 'router';
  if (purpose === 'decision' || feature === 'check-planner') return 'decision';
  if (
    purpose === 'reviewer' ||
    purpose === 'ladder-review' ||
    row.context_kind === 'reviewerCheck' ||
    REVIEWER_FEATURES.has(feature) ||
    row.role === 'reviewer'
  )
    return 'reviewer';
  if (feature === 'supervisor') return 'supervisor';
  if (purpose === 'compaction' || row.role === 'summariser') return 'summary';
  if (feature === 'memory' || row.role === 'extractor') return 'memory';
  if (feature.startsWith('knowledge.') || row.role === 'embedder') return 'knowledge';
  if (CHECK_FEATURES.has(feature)) return 'check';
  // An agent's tool-less Fast call is its ladder router (a row written before the purpose was kept).
  if (row.role === 'fast' && (feature === 'agent' || feature === 'chat')) return 'router';
  if (row.role === 'coder' || row.role === 'planner' || row.role === 'vision') return 'coder';
  return 'other';
}

const REFUSALS = new Set(['blocked', 'refused', 'named-account-refused']);

/** A model's name for the page: its catalogue name, else its id (an engine's bare id is tried under its vendor). */
export function modelNameOf(catalogue: Catalogue, modelId: string): string {
  return (
    catalogue.get(modelId)?.displayName ??
    catalogue.get(`anthropic/${modelId}`)?.displayName ??
    [...catalogue.values()].find((entry) => entry.vendorModel === modelId)?.displayName ??
    modelId
  );
}

/** Whether two model ids name the same model (a vendor's own id and the catalogue's count as one). */
export function sameModel(catalogue: Catalogue, a: string, b: string): boolean {
  if (a === b) return true;
  const vendorOf = (id: string): string => catalogue.get(id)?.vendorModel ?? id.slice(id.lastIndexOf('/') + 1);
  return vendorOf(a) === vendorOf(b);
}

function hopsOf(row: Row, catalogue: Catalogue): MessageCallHop[] {
  const stored = json(row.hops);
  if (!Array.isArray(stored)) return [];
  return (stored as readonly LedgerHop[]).map((hop) => ({
    modelId: hop.modelId,
    modelName: modelNameOf(catalogue, hop.modelId),
    trigger: hop.trigger,
    detail: hop.detail,
    at: hop.at,
  }));
}

const hopWords = (hop: MessageCallHop): string => `${hop.modelName}: ${hop.detail ?? hop.trigger ?? 'left'}`;

function callOf(row: Row, attribution: MessageCall['attribution'], catalogue: Catalogue): MessageCall {
  const tag = replyTagOf(row.context);
  const hops = hopsOf(row, catalogue);
  const left = hops.filter((hop) => hop.trigger !== null);
  let outcome: MessageCallOutcome;
  let reason: string | null;
  if (row.outcome === 'parked') {
    outcome = 'parked';
    reason = row.error_code ?? row.cost_gap ?? (left.length === 0 ? null : left.map(hopWords).join('; '));
  } else if (row.outcome === 'failed') {
    outcome = row.error_code !== null && REFUSALS.has(row.error_code) ? 'refused' : 'failed';
    reason = row.error_code ?? row.cost_gap;
  } else if (left.length > 0) {
    outcome = 'fellBack';
    reason = left.map(hopWords).join('; ');
  } else {
    outcome = 'ok';
    reason = null;
  }
  const feature = row.feature ?? '';
  return {
    id: row.id,
    at: new Date(row.created_at).toISOString(),
    role: callRoleOf(row, tag.purpose),
    subagentId: tag.kind === 'subagent' ? (tag.subagentId ?? null) : null,
    engine: feature.startsWith('engine.') ? feature.slice('engine.'.length) : null,
    modelId: row.model_id,
    modelName: row.model_id === null ? null : modelNameOf(catalogue, row.model_id),
    accountLabel: row.account_label,
    outcome,
    reason,
    hops,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
    costGap: row.cost_gap,
    latencyMs: row.latency_ms,
    attribution,
  };
}

const within = (at: Date, from: Date, to: Date | null): boolean =>
  at.getTime() >= from.getTime() && (to === null || at.getTime() <= to.getTime());

/** The reply's calls, oldest first, with the model that wrote it and the person's pick for it. */
export async function replyCalls(
  db: Kysely<CoreTables>,
  window: ReplyCallsWindow,
  catalogue: Catalogue = catalogueOf(),
): Promise<MessageCalls> {
  let query = ledgerDb(db)
    .selectFrom('ai_ledger')
    .selectAll()
    .where('user_id', '=', window.userId)
    .where('session_id', '=', window.sessionId)
    .where('created_at', '>=', window.from);
  if (window.to !== null) query = query.where('created_at', '<=', window.to);
  const rows = await query.orderBy('created_at', 'asc').orderBy('id', 'asc').limit(MAX_ROWS).execute();

  const calls: MessageCall[] = [];
  let asked: string | null | undefined;
  for (const row of rows) {
    const tag = replyTagOf(row.context);
    if (tag.replyId === window.replyId) {
      if (asked === undefined && tag.askedModelId !== undefined) asked = tag.askedModelId;
      calls.push(callOf(row, 'exact', catalogue));
    } else if (
      tag.replyId === undefined &&
      within(new Date(row.created_at), window.approximateFrom, window.approximateTo)
    ) {
      calls.push(callOf(row, 'approximate', catalogue));
    }
  }

  // The model that wrote the reply: the last answered call of the reply's own agent (or engine), not a subagent's;
  // one the reply's id names wins over one found by time.
  const writers = calls.filter(
    (call) =>
      call.subagentId === null &&
      (call.role === 'coder' || call.role === 'engine') &&
      (call.outcome === 'ok' || call.outcome === 'fellBack'),
  );
  const exactWriters = writers.filter((call) => call.attribution === 'exact');
  const generated = (exactWriters.length > 0 ? exactWriters : writers).at(-1)?.modelId ?? null;
  const askedModelId = asked ?? null;
  const picked = askedModelId !== null && askedModelId !== 'auto' ? askedModelId : null;
  const mismatch =
    picked !== null && generated !== null && !sameModel(catalogue, picked, generated)
      ? { reason: mismatchReason(calls, picked, catalogue) }
      : null;
  const priced = calls.filter((call) => call.costUsd !== null);
  return {
    messageId: window.messageId,
    calls,
    generatedModelId: generated,
    generatedModelName: generated === null ? null : modelNameOf(catalogue, generated),
    askedModelId,
    askedModelName: askedModelId === null || askedModelId === 'auto' ? null : modelNameOf(catalogue, askedModelId),
    mismatch,
    approximate: calls.some((call) => call.attribution === 'approximate'),
    running: window.running,
    costUsd:
      priced.length === 0 ? null : Math.round(priced.reduce((sum, call) => sum + (call.costUsd ?? 0), 0) * 1e8) / 1e8,
    unpricedCalls: calls.filter(
      (call) => call.costUsd === null && (call.outcome === 'ok' || call.outcome === 'fellBack'),
    ).length,
  };
}

/** Why the picked model did not write the reply: what a hop on it said, else what the writing calls fell back from. */
function mismatchReason(calls: readonly MessageCall[], picked: string, catalogue: Catalogue): string | null {
  for (const call of calls) {
    if (call.subagentId !== null) continue;
    const hop = call.hops.find((entry) => entry.trigger !== null && sameModel(catalogue, entry.modelId, picked));
    if (hop !== undefined) return hopWords(hop);
  }
  const parked = calls.find(
    (call) =>
      call.subagentId === null &&
      (call.role === 'coder' || call.role === 'engine') &&
      call.modelId !== null &&
      sameModel(catalogue, call.modelId, picked) &&
      call.outcome !== 'ok' &&
      call.outcome !== 'fellBack',
  );
  return parked === undefined ? null : `${parked.modelName ?? picked}: ${parked.reason ?? parked.outcome}`;
}
