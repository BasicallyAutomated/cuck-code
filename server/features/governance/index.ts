/**
 * The governance API other features use (A4b.1, A4b.4; docs/architecture/governance.md § For other features). Keep
 * it small: a feature that sends information somewhere asks ONE of these before it does, then writes the trail.
 *
 *   loadBlocks(db, { orgId, projectId })        the blocks that apply to a piece of work (its org's and project's)
 *   blockRefusal(blocks, destination)           the refusal's sentence for a destination, or null
 *   vendorRefusal(db, scope, vendor)            the same for one AI vendor, AI policy included (A2d.3's `blocked`)
 *   recordTrail(db, entries)                    one trail row per send (never throws)
 *   listBlocks / saveBlocks                     a scope's own list, and replacing it (after the caller's right check)
 *   modelGovernance / claudeCodeGate / mcpGate / gitRemoteGate / trailedExtractor   the surfaces' own gates
 *   governedEmbedder / governedReranker         the project index's embedder and reranker (surface `knowledge`)
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { blockRefusal } from './rules.ts';
import { governancePresent, loadBlocks, loadPolicy, type WorkScope } from './store.ts';

export { blockFor, blockRefusal, hostMatches, policyRefusal, proxyBlocks } from './rules.ts';
export type { AppliedBlock, BlockDestination } from './rules.ts';
export { listBlocks, loadBlocks, loadPolicy, recordTrail, governancePresent, saveBlocks } from './store.ts';
export type { TrailEntry, WorkScope } from './store.ts';
export { modelGovernance } from './model-gate.ts';
export type { ModelGovernance } from './model-gate.ts';
export {
  claudeCodeGate,
  gitRemoteGate,
  governedEmbedder,
  governedReranker,
  knowledgeRefusalFor,
  mcpGate,
  trailedExtractor,
} from './gates.ts';
export type { KnowledgeDestination, KnowledgeWork } from './gates.ts';
export { governedWebToolSets, governedWebAccessDeps } from './web.ts';
export { resolveSearchProvider } from './web-search-setting.ts';
export { setHubSearchPort } from './hub-search.ts';
export type { HubSearchPort } from './hub-search.ts';

/**
 * Why work in `scope` may not reach AI vendor `vendor` (`anthropic`, `fireworks`…): a block on it, or the
 * organisation's AI policy; null when it may. The predicate an import's analysis takes as `blocked` (A2d.3).
 */
export async function vendorRefusal(db: Kysely<CoreTables>, scope: WorkScope, vendor: string): Promise<string | null> {
  if (!(await governancePresent(db))) return null;
  const blocked = blockRefusal(await loadBlocks(db, scope), { kind: 'ai-vendor', vendor });
  if (blocked !== null) return blocked;
  const { policy } = await loadPolicy(db, scope.orgId);
  return policy.allowedVendors !== null && !(policy.allowedVendors as readonly string[]).includes(vendor)
    ? `${vendor} is not allowed by this organisation's AI policy.`
    : null;
}
