/**
 * One governed rerank (A5.40; DESIGN § 10.2): what lane A's search pipeline asks after fusing its candidate lists.
 *
 *   1. at most RERANK_MAX_CANDIDATES (150) candidates: more is refused in words, never cut silently;
 *   2. governance FIRST (the work's vendor blocks: the project's and the organisation's; the AI policy's vendors,
 *      models and tier; the monthly ceiling): a refusal is a `blocked` trail row, no request and no cached score;
 *   3. the cache: passages this query already scored in this organisation are not sent again (./cache.ts);
 *   4. the pauses (./cooldown.ts): a key whose account the vendor refused, or a reranker failing again and again,
 *      is not asked;
 *   5. the daily cap: past KNOWLEDGE_RERANK_DAILY_USD for the organisation, nothing more is sent today;
 *   6. the calls: one batch per `maxDocsPerCall` documents, all at once, under ONE deadline (RERANK_DEADLINE_MS) for
 *      the whole stage; each batch has its own trail row and its own ledger row, so a batch that answered is paid
 *      for (and cached) even when another did not;
 *   7. cached and new scores merged, best first.
 *
 * It NEVER throws: a refusal, a timeout, an HTTP error or a malformed answer is `{ ok: false, note }` the tool shows,
 * and the caller keeps its fused order. Its reads and writes go through `deps.db`: the caller's handle (a tenant
 * route's transaction when called inside one: the bare handle would wait on it forever on SQLite's one connection).
 */
import { rerankDeadlineMs } from './tuning.ts';
import type { Kysely } from 'kysely';
import { RerankError, type RerankerPort, type RerankResponse } from '@cuckcode/memory';
import type { CoreTables } from '../../../core/db/database.ts';
import { HttpError } from '../../../core/errors.ts';
import { governedReranker, knowledgeRefusalFor, type GateActor, type KnowledgeWork } from '../../governance/gates.ts';
import type { RerankCandidate, RerankOutcome } from '../rerank-stage.ts';
import { cachedScores, storeScores } from './cache.ts';
import {
  ACCOUNT_REFUSALS,
  accountNote,
  accountRefusal,
  noteAccountRefusal,
  noteTransient,
  transientPaused,
} from './cooldown.ts';
import { RERANK_INSTRUCTION, rerankKey, sha256 } from './key.ts';
import { catalogueIdOf, daySpendUsd, knowledgeLedgerRow, knowledgeLimitNote } from './spend.ts';

/** The most candidates one search may send (DESIGN § 5.4: R from 10 to 150, default 50). */
export const RERANK_MAX_CANDIDATES = 150;
/** The whole stage's deadline: past it the search keeps its fused order (a degraded vendor never stalls search). */
export const RERANK_DEADLINE_MS = 2_500;

export interface RerankDeps {
  /** The caller's handle (a route's transaction, or the bare handle outside one). */
  readonly db: Kysely<CoreTables>;
  /** The vendor's adapter, ungoverned: this function governs it. */
  readonly reranker: RerankerPort;
  readonly actor: GateActor;
  readonly work: KnowledgeWork;
  readonly account: { readonly accountId: string | null; readonly accountLabel: string | null };
  /** The key's fingerprint (./cooldown.ts › keyFingerprint): what the pauses are keyed by. */
  readonly keyFingerprint: string;
  readonly dailyUsd: number;
  readonly now: () => Date;
  /** The app's identity for its spend limits (its sealing key); absent: no spend limit is checked (a proof's deps). */
  readonly spendKey?: object;
  readonly instruction?: string;
  readonly deadlineMs?: number;
  readonly warn?: (detail: Record<string, unknown>, message: string) => void;
}

const NOTES: Readonly<Record<RerankError['kind'], string>> = {
  timeout: 'the reranker did not answer in time',
  http: 'the reranker answered with an error',
  parse: 'the reranker answered something unusable',
  count: 'the reranker did not score every passage',
  aborted: 'the search was cancelled',
};

const SEARCH_ORDER = 'results are in search order';

const transientFailure = (error: unknown): boolean =>
  error instanceof RerankError &&
  (error.kind === 'timeout' ||
    (error.kind === 'http' && (error.status === null || error.status === 429 || error.status >= 500)));

interface Batch {
  readonly hashes: readonly string[];
  readonly documents: readonly string[];
}

export async function rerankCandidates(
  deps: RerankDeps,
  query: string,
  candidates: readonly RerankCandidate[],
  signal?: AbortSignal,
): Promise<RerankOutcome> {
  const orgId = deps.actor.orgId;
  const no = (note: string): RerankOutcome => ({ ok: false, note });
  try {
    if (candidates.length === 0) return { ok: true, results: [], cached: 0 };
    if (candidates.length > RERANK_MAX_CANDIDATES)
      return no(
        `asked to rerank ${String(candidates.length)} passages, more than the ${String(RERANK_MAX_CANDIDATES)} a search may send: ${SEARCH_ORDER}`,
      );
    if (orgId === null) return no(`reranking needs an organisation to govern and pay for it: ${SEARCH_ORDER}`);
    const reranker = deps.reranker;
    const destination = { vendor: reranker.vendor, modelId: catalogueIdOf(reranker.vendor, reranker.model) };
    // Governance before the cache: a vendor blocked now serves no score it gave before either.
    const refused = await knowledgeRefusalFor(
      deps.db,
      deps.actor,
      destination,
      deps.work,
      deps.now,
      `rerank ${reranker.model}`,
    );
    if (refused !== null) return no(`reranking is off here: ${refused}`);

    const now = deps.now();
    const instruction = deps.instruction ?? RERANK_INSTRUCTION;
    // Per organisation (the key folds the org in) and per passage AS SENT (a chunk whose header changed is new).
    const key = rerankKey(reranker.id, query, instruction, orgId);
    const hashOf = candidates.map((candidate) => sha256(candidate.text));
    const known = await cachedScores(deps.db, key, hashOf, now);
    const missing = new Map<string, string>();
    candidates.forEach((candidate, i) => {
      const hash = hashOf[i] as string;
      if (!known.has(hash)) missing.set(hash, candidate.text);
    });

    if (missing.size > 0) {
      const pausedAccount = accountRefusal(deps.keyFingerprint, now.getTime());
      if (pausedAccount !== null) return no(`${accountNote(pausedAccount.status)}: ${SEARCH_ORDER}`);
      const transientKey = `${reranker.id}:${deps.keyFingerprint}`;
      if (transientPaused(transientKey, now.getTime()))
        return no(`the reranker failed several times in a row and is paused for a minute: ${SEARCH_ORDER}`);
      if ((await daySpendUsd(deps.db, orgId, 'knowledge.rerank', now)) >= deps.dailyUsd)
        return no(`today's reranking spend reached $${deps.dailyUsd.toFixed(2)}: ${SEARCH_ORDER} until tomorrow (UTC)`);
      if (deps.spendKey !== undefined) {
        const limited = await knowledgeLimitNote(
          { db: deps.db, key: deps.spendKey, now: deps.now },
          { orgId, userId: deps.actor.userId, projectId: deps.work.projectId, feature: 'knowledge.rerank' },
        );
        if (limited !== null) return no(`${limited}: ${SEARCH_ORDER}`);
      }

      const deadline = AbortSignal.timeout(deps.deadlineMs ?? rerankDeadlineMs(RERANK_DEADLINE_MS));
      const callSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
      const governed = governedReranker(reranker, deps.db, deps.actor, destination, deps.now, deps.work);
      const hashes = [...missing.keys()];
      const batches: Batch[] = [];
      for (let start = 0; start < hashes.length; start += reranker.maxDocsPerCall) {
        const slice = hashes.slice(start, start + reranker.maxDocsPerCall);
        batches.push({ hashes: slice, documents: slice.map((hash) => missing.get(hash) as string) });
      }
      const ledger = (outcome: 'ok' | 'failed', inputTokens: number | null, documents: readonly string[]) =>
        knowledgeLedgerRow(
          deps.db,
          {
            feature: 'knowledge.rerank',
            orgId,
            userId: deps.actor.userId,
            projectId: deps.work.projectId,
            vendor: reranker.vendor,
            model: reranker.model,
            accountId: deps.account.accountId,
            accountLabel: deps.account.accountLabel,
            outcome,
            inputTokens,
            chars:
              documents.reduce((n, d) => n + Math.min(d.length, reranker.maxDocChars), 0) +
              query.length * documents.length,
            at: deps.now(),
          },
          (error) => deps.warn?.({ err: error }, 'knowledge rerank: the ledger row was not written'),
        );
      // Every batch at once, each its own trail and ledger row.
      const settled = await Promise.allSettled(
        batches.map(async (batch): Promise<{ readonly answer: RerankResponse; readonly batch: Batch }> => {
          try {
            const answer = await governed.rerank({
              query,
              documents: batch.documents,
              instruction,
              signal: callSignal,
            });
            if (answer.results.length !== batch.documents.length)
              throw new RerankError('count', 'the reranker did not score every passage');
            await ledger('ok', answer.usage?.inputTokens ?? null, batch.documents);
            return { answer, batch };
          } catch (error) {
            if (!(error instanceof HttpError)) await ledger('failed', null, batch.documents);
            throw error;
          }
        }),
      );
      const fresh = new Map<string, number>();
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue;
        for (const scored of result.value.answer.results) {
          const hash = result.value.batch.hashes[scored.index];
          if (hash !== undefined) fresh.set(hash, scored.score);
        }
      }
      // What answered is paid for: cached even when another batch failed (a cache that cannot be written costs
      // reuse, never the answer).
      await storeScores(deps.db, key, fresh, now).catch((error: unknown) => {
        deps.warn?.({ err: error }, 'knowledge rerank: the scores were not cached');
      });
      const failure = settled.find((result) => result.status === 'rejected');
      if (failure !== undefined) {
        const error: unknown = failure.reason;
        const at = deps.now().getTime();
        if (error instanceof HttpError && error.code === 'forbidden')
          return no(`reranking is off here: ${error.message}`);
        if (error instanceof RerankError && error.status !== null && ACCOUNT_REFUSALS.has(error.status)) {
          noteAccountRefusal(deps.keyFingerprint, error.status, at);
          deps.warn?.(
            { status: error.status, reranker: reranker.id },
            'knowledge rerank: the vendor refused the account',
          );
          return no(`${accountNote(error.status)}: ${SEARCH_ORDER}`);
        }
        const timedOut = deadline.aborted && signal?.aborted !== true;
        if ((timedOut || transientFailure(error)) && noteTransient(transientKey, false, at))
          deps.warn?.({ reranker: reranker.id }, 'knowledge rerank: paused after repeated failures');
        deps.warn?.({ err: error, reranker: reranker.id }, 'knowledge rerank failed: results keep their search order');
        const note = timedOut ? NOTES.timeout : error instanceof RerankError ? NOTES[error.kind] : 'reranking failed';
        return no(`${note}: ${SEARCH_ORDER}`);
      }
      noteTransient(transientKey, true, deps.now().getTime());
      for (const [hash, score] of fresh) known.set(hash, score);
    }
    const results = candidates
      .map((_candidate, index) => ({ index, score: known.get(hashOf[index] as string) ?? Number.NEGATIVE_INFINITY }))
      .sort((a, b) => b.score - a.score || a.index - b.index);
    return { ok: true, results, cached: candidates.filter((_c, i) => !missing.has(hashOf[i] as string)).length };
  } catch (error) {
    const note = error instanceof RerankError ? NOTES[error.kind] : 'reranking failed';
    deps.warn?.({ err: error, reranker: deps.reranker.id }, 'knowledge rerank failed: results keep their search order');
    return no(`${note}: ${SEARCH_ORDER}`);
  }
}
