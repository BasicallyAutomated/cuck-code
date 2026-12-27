/**
 * The project index for a person (docs/architecture/knowledge-index.md): a project's status, its search, a re-index
 * and the spend guard's approval, each for a project the person can see (else `not_found`), and the search a chat or
 * a tool runs over a set of bases. The search embeds the query with the embedder ./ai.ts picks, reranks through
 * ./rerank-stage.ts when there is a stage and the switch is on, and reports a moved checkout as `stale` (queueing a
 * changed-files run).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type {
  ApproveKnowledgeEmbeddingRequest,
  KnowledgeIndexSearchRequest,
  KnowledgeIndexSearchResult,
  KnowledgeIndexStatus,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, HttpError, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { visibleProjects } from '../code/projects-service.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { embedQuery, knowledgeAI, type KnowledgeAIScope } from './ai.ts';
import { ensureProjectBase } from './index/base.ts';
import { checkoutOf } from './index/freshness.ts';
import { queueEmbed, queueIndex } from './index/jobs.ts';
import { statusOf } from './index/status.ts';
import { rerankStageFor } from './rerank-stage.ts';
import { basesLinkedTo, knowledgeDb } from './repo.ts';
import { describeBases } from './search/bases.ts';
import { searchIndex } from './search/pipeline.ts';
import { hiddenIndexBases, vendorRefusalsByBase } from './search/readable.ts';

interface VisibleProject {
  readonly id: string;
  readonly name: string;
  readonly orgId: string | null;
  readonly ownerId: string | null;
}

/** The project when the person can see it, else `not_found`. */
export async function visibleProject(
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<VisibleProject> {
  if (!isUuid(projectId)) throw notFound('The project');
  const row = await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
    visibleProjects(projectsDb(db), principal).where('p.id', '=', projectId).executeTakeFirst(),
  );
  if (row === undefined) throw notFound('The project');
  return { id: row.id, name: row.name, orgId: row.org_id, ownerId: row.owner_id ?? row.created_by };
}

function requireIndex(): void {
  if (!CAPABILITIES.knowledge.codeIndex) {
    throw new HttpError('unavailable', 'The project index is switched off in this build.');
  }
}

/** The project's base, made and its first run queued when it has none. */
async function baseFor(services: AppServices, project: VisibleProject): Promise<string> {
  const before = await knowledgeDb(services.db)
    .selectFrom('knowledge_index_state')
    .select(['knowledge_base_id', 'status', 'finished_at'])
    .where('project_id', '=', project.id)
    .executeTakeFirst();
  const baseId = before?.knowledge_base_id ?? (await ensureProjectBase(services, project));
  if (before === undefined) await queueIndex(services, baseId, 'changed');
  return baseId;
}

/** A failed base is tried again at a search once its last attempt is this old (a restart is not needed). */
export const FAILED_RETRY_MS = 10 * 60_000;

/**
 * Whether the checkout moved since the last finished run (HEAD, or the uncommitted state: an edit not yet committed
 * counts); a moved one queues a changed-files run. A failed base is queued again once FAILED_RETRY_MS passed.
 */
async function staleness(services: AppServices, baseId: string, projectId: string): Promise<boolean> {
  const state = await knowledgeDb(services.db)
    .selectFrom('knowledge_index_state')
    .select(['head_commit', 'dirty_hash', 'finished_at', 'status', 'root_kind', 'updated_at'])
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  if (state === undefined) return false;
  if (state.status === 'failed' && services.now().getTime() - state.updated_at.getTime() >= FAILED_RETRY_MS) {
    await queueIndex(services, baseId, 'changed');
  }
  if (state.finished_at === null) return false;
  const dir = await folderOfProject(services, projectId);
  if (dir === null) return false;
  const checkout = await checkoutOf(
    baseId,
    dir,
    state.root_kind === 'folder' ? 'folder' : 'git',
    services.config.PROJECT_FOLDER,
  );
  const stale = checkout.head !== state.head_commit || checkout.dirty !== (state.dirty_hash ?? '');
  if (stale && state.status === 'idle') await queueIndex(services, baseId, 'changed');
  return stale;
}

/** Whether a search sends its candidates to the reranker (the `knowledge.rerank` switch and the request's own). */
export function wantsRerank(request: Pick<KnowledgeIndexSearchRequest, 'rerank'>): boolean {
  return CAPABILITIES.knowledge.rerank && request.rerank !== false;
}

/** The system names a search scopes to (none while `knowledge.systems` is off). */
export function scopedSystems(request: Pick<KnowledgeIndexSearchRequest, 'systems'>): readonly string[] | undefined {
  return CAPABILITIES.knowledge.systems ? request.systems : undefined;
}

const scopeOf = (principal: Principal, project: VisibleProject, sessionId?: string | null): KnowledgeAIScope => ({
  orgId: principal.org?.id ?? project.orgId ?? '',
  projectId: project.id,
  userId: principal.userId,
  sessionId: sessionId ?? null,
});

export async function projectIndexStatus(
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<KnowledgeIndexStatus> {
  requireIndex();
  const project = await visibleProject(services, principal, projectId);
  const baseId = await baseFor(services, project);
  const ai = await knowledgeAI(services, scopeOf(principal, project));
  return statusOf(knowledgeDb(services.db), baseId, project.id, {
    ai,
    stale: await staleness(services, baseId, project.id),
  });
}

export async function reindexProject(
  services: AppServices,
  principal: Principal,
  projectId: string,
  mode: 'changed' | 'full',
): Promise<KnowledgeIndexStatus> {
  requireIndex();
  const project = await visibleProject(services, principal, projectId);
  const baseId = await baseFor(services, project);
  await queueIndex(services, baseId, mode);
  return projectIndexStatus(services, principal, projectId);
}

export async function approveEmbedding(
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: ApproveKnowledgeEmbeddingRequest,
): Promise<KnowledgeIndexStatus> {
  requireIndex();
  const project = await visibleProject(services, principal, projectId);
  const baseId = await baseFor(services, project);
  const db = knowledgeDb(services.db);
  const state = await db
    .selectFrom('knowledge_index_state')
    .select(['embed_estimate_usd', 'embed_estimate_tokens'])
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  // The OK is for the SERVER's estimate, never the number sent: a client cannot approve more than it was shown.
  const tokens = state?.embed_estimate_tokens ?? null;
  if (tokens === null) throw conflict('No embedding is waiting for an OK; look at the status again.');
  const usd = state?.embed_estimate_usd ?? null;
  if (usd !== null && body.estimateUsd + 0.005 < usd) {
    throw conflict(`The estimate is now $${usd.toFixed(2)}; look at the status again before approving it.`);
  }
  await db
    .updateTable('knowledge_index_state')
    .set({ embed_approved_usd: usd, embed_approved_tokens: tokens, updated_at: services.now() })
    .where('knowledge_base_id', '=', baseId)
    .execute();
  await queueEmbed(services, baseId);
  return projectIndexStatus(services, principal, projectId);
}

/** One search over `baseIds` (this organisation's only), for `scope`'s person and project. */
export async function searchKnowledge(
  services: AppServices,
  scope: KnowledgeAIScope,
  baseIds: readonly string[],
  request: KnowledgeIndexSearchRequest,
  options: {
    readonly stale?: ReadonlySet<string>;
    readonly scopeNote?: string | null;
    readonly signal?: AbortSignal;
  } = {},
): Promise<KnowledgeIndexSearchResult> {
  const db = knowledgeDb(services.db);
  const bases = await describeBases(db, scope.orgId, baseIds, options.stale ?? new Set());
  const ai = await knowledgeAI(services, scope);
  const vector = await embedQuery(ai.embedder, request.query, options.signal);
  const stage = wantsRerank(request) ? await rerankStageFor(services, scope) : null;
  // The stage checked the search's own project; a linked base of ANOTHER project answers to that project's blocks.
  const vendor = stage === null ? null : (stage.id.split(':')[0] ?? stage.id);
  const others = bases.filter((base) => base.projectId !== null && base.projectId !== scope.projectId);
  const rerankRefusals =
    vendor === null || others.length === 0
      ? new Map<string, string>()
      : await vendorRefusalsByBase(
          scope.db ?? services.db,
          scope.orgId,
          others.map((base) => base.id),
          vendor,
        );
  const systems = scopedSystems(request);
  return searchIndex(db, bases, {
    query: request.query,
    ...(request.limit === undefined ? {} : { limit: request.limit }),
    ...(systems === undefined ? {} : { systems }),
    ...(request.match === undefined ? {} : { match: request.match }),
    ...(request.kinds === undefined ? {} : { kinds: request.kinds }),
    ...(request.paths === undefined ? {} : { paths: request.paths }),
    ...(request.rerank === undefined ? {} : { rerank: request.rerank }),
    ...(request.minConfidence === undefined ? {} : { minConfidence: request.minConfidence }),
    vector: vector === null ? null : { values: vector, model: ai.embedder?.model ?? null },
    vectorNote:
      ai.embedder === null
        ? ai.embedderNote
        : 'the query could not be embedded (the embedder failed, is paused, or took too long)',
    rerankStage: stage,
    rerankRefusals,
    rerankNote: !CAPABILITIES.knowledge.rerank ? 'reranking is switched off in this build' : ai.rerankerNote,
    scopeNote: options.scopeNote ?? null,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

/** A project's search: its index base and the bases linked to it, for a person who can see it. */
export async function searchProject(
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: KnowledgeIndexSearchRequest,
  options: {
    readonly sessionId?: string | null;
    readonly scopeNote?: string | null;
    readonly signal?: AbortSignal;
  } = {},
): Promise<KnowledgeIndexSearchResult> {
  requireIndex();
  const project = await visibleProject(services, principal, projectId);
  const orgId = principal.org?.id ?? project.orgId;
  if (orgId === null) throw notFound('The project');
  const baseId = await baseFor(services, project);
  const linked = await basesLinkedTo(knowledgeDb(services.db), orgId, project.id);
  // a linked base holding another project's index answers to that project: hidden when the person cannot see it
  const hidden = await withTenant(services.db, { userId: principal.userId, orgId }, (db) =>
    hiddenIndexBases(
      db,
      principal,
      orgId,
      linked.map((base) => base.id),
    ),
  );
  const stale = (await staleness(services, baseId, project.id)) ? new Set([baseId]) : new Set<string>();
  return searchKnowledge(
    services,
    { orgId, projectId: project.id, userId: principal.userId, sessionId: options.sessionId ?? null },
    [baseId, ...linked.filter((base) => !hidden.has(base.id)).map((base) => base.id)],
    request,
    { stale, ...options },
  );
}

export { ensureUploadsState } from './index/documents.ts';
