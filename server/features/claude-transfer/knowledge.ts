/**
 * The transfer's "knowledge" part: the project's index (docs/architecture/knowledge-index.md). It used to walk the
 * repo inside the transfer request and keep at most 2,000 files of at most 256 KB; now the project gets its index
 * base (the "`<name> (code)`" base an earlier transfer made is reused) and a run is QUEUED, which indexes every
 * tracked file in the background, the docs first. The answer counts what the index holds at that moment.
 *
 * `claude_transfer_knowledge_files` (the old per-file hashes) is no longer written; the re-index job removes the old
 * per-file documents once the project index finished its first pass (../knowledge-bases/index/documents.ts).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { AppServices } from '../../core/module.ts';
import { ensureProjectBase } from '../knowledge-bases/index/base.ts';
import { queueIndex } from '../knowledge-bases/index/jobs.ts';
import { knowledgeDb } from '../knowledge-bases/repo.ts';
import { claudeTransferDb } from './repo.ts';

export interface IndexedKnowledge {
  readonly knowledgeBaseId: string | null;
  /** Files the index holds now (0 on a first transfer: the run is queued). */
  readonly documents: number;
  /** Chunks the index holds now. */
  readonly passages: number;
  readonly embedded: boolean;
  /** Whether a run was queued (false: the project index is switched off in this build). */
  readonly queued: boolean;
}

export async function indexProjectKnowledge(
  services: AppServices,
  ids: {
    readonly orgId: string;
    readonly userId: string;
    readonly projectId: string;
    readonly projectName: string;
  },
): Promise<IndexedKnowledge> {
  if (!CAPABILITIES.knowledge.codeIndex) {
    return { knowledgeBaseId: null, documents: 0, passages: 0, embedded: false, queued: false };
  }
  const baseId = await ensureProjectBase(
    services,
    { id: ids.projectId, name: ids.projectName, orgId: ids.orgId, ownerId: ids.userId },
    { name: `${ids.projectName} (code)` },
  );
  const tdb = claudeTransferDb(services.db);
  const recorded = await tdb
    .selectFrom('claude_transfer_knowledge')
    .select('knowledge_base_id')
    .where('project_id', '=', ids.projectId)
    .executeTakeFirst();
  if (recorded?.knowledge_base_id !== baseId) {
    await tdb.deleteFrom('claude_transfer_knowledge').where('project_id', '=', ids.projectId).execute();
    await tdb
      .insertInto('claude_transfer_knowledge')
      .values({ project_id: ids.projectId, knowledge_base_id: baseId })
      .execute();
  }
  await queueIndex(services, baseId, 'changed');
  const state = await knowledgeDb(services.db)
    .selectFrom('knowledge_index_state')
    .select(['files_indexed', 'chunks_total', 'chunks_embedded'])
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  return {
    knowledgeBaseId: baseId,
    documents: state?.files_indexed ?? 0,
    passages: state?.chunks_total ?? 0,
    embedded: (state?.chunks_embedded ?? 0) > 0,
    queued: true,
  };
}
