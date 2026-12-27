/**
 * The project search `search_knowledge_bases` reads: lane A's ../service.ts › searchProject (the project's index base
 * and its linked bases, embedded and reranked: the same search as the panel and the eval). `projectSearch` is the
 * seam the tool's host takes, so a test can hand in its own.
 */
import type {
  KnowledgeIndexSearchRequest,
  KnowledgeIndexSearchResult,
} from '../../../../src/api/contract/knowledge-index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { searchProject } from '../service.ts';

export type SearchProject = (
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: KnowledgeIndexSearchRequest,
  options: { readonly sessionId?: string | null; readonly scopeNote?: string | null; readonly signal?: AbortSignal },
) => Promise<KnowledgeIndexSearchResult>;

/** The project search (null only when a host hands in a seam with none). */
export function projectSearch(): Promise<SearchProject | null> {
  return Promise.resolve(searchProject);
}
