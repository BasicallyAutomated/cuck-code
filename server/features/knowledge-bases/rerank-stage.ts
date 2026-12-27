/**
 * The rerank stage of the project index's search (./search/pipeline.ts; docs/architecture/knowledge-index.md ›
 * Rerank; docs/architecture/knowledge-rerank.md): the fused top candidates go to a reranker, which scores each
 * against the query.
 *
 * The provider and key come from ./ai.ts (the one key order); every call is governed, cached, capped, trailed and
 * ledgered by ./rerank/governed.ts. A stage NEVER throws to the search: a failure answers `{ ok: false, note }` and
 * the fused order stands. Its reads and writes go through `scope.db` when the caller gives one (a tenant route's
 * transaction), else the bare handle.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { AppServices } from '../../core/module.ts';
import { knowledgeWho, rerankerChoice, type KnowledgeAIOptions, type KnowledgeAIScope } from './ai.ts';
import { rerankCandidates } from './rerank/governed.ts';
import { sealingKey } from '../accounts/context.ts';

export { RERANK_DEADLINE_MS, RERANK_MAX_CANDIDATES } from './rerank/governed.ts';

/** One candidate: the text the reranker reads (the chunk's header and its display text) and its content hash. */
export interface RerankCandidate {
  /** sha256 of the chunk's index text. The score cache keys on the text as SENT (./rerank/key.ts). */
  readonly contentHash: string;
  readonly text: string;
}

export type RerankOutcome =
  /** Scores by candidate index, best first; every candidate scored. `cached`: how many came from the cache. */
  | {
      readonly ok: true;
      readonly results: readonly { readonly index: number; readonly score: number }[];
      readonly cached: number;
    }
  /** Not reranked; `note` says why in words (`reranking is off here: …`, `the reranker timed out`). */
  | { readonly ok: false; readonly note: string };

export interface RerankStage {
  /** The reranker's stable id (recorded with cached scores and ledger rows). */
  readonly id: string;
  rerank(request: {
    readonly query: string;
    readonly candidates: readonly RerankCandidate[];
    readonly signal: AbortSignal;
  }): Promise<RerankOutcome>;
}

/** The stage for this scope, or null (no reranker configured, or reranking is switched off). */
export async function rerankStageFor(
  services: AppServices,
  scope: KnowledgeAIScope,
  options: KnowledgeAIOptions = {},
): Promise<RerankStage | null> {
  if (!CAPABILITIES.knowledge.rerank) return null;
  const db = scope.db ?? services.db;
  const who = await knowledgeWho(db, scope);
  const { choice } = await rerankerChoice(services, db, who.actor, options, who.orgId);
  if (choice === null) return null;
  const actor = { orgId: who.orgId, userId: who.userId };
  const work = { projectId: scope.projectId, sessionId: scope.sessionId ?? null };
  return {
    id: choice.reranker.id,
    rerank: ({ query, candidates, signal }) =>
      rerankCandidates(
        {
          db,
          reranker: choice.reranker,
          actor,
          work,
          account: choice.account,
          keyFingerprint: choice.keyFingerprint,
          dailyUsd: services.config.KNOWLEDGE_RERANK_DAILY_USD,
          now: services.now,
          spendKey: sealingKey(services),
          warn: (detail, message) => {
            services.log.warn(detail, message);
          },
        },
        query,
        candidates,
        signal,
      ),
  };
}
