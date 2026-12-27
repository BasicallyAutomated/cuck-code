/**
 * Memory's notes follow the embedder (docs/architecture/knowledge-index.md › Re-embedding): a note's vector is only
 * ever compared with a query of the embedder that made it (./local-store.ts), so after the embedder changes (the
 * Embedder job in Lab › Models, or the environment's at a start) each note whose vector another embedder made, or that
 * has none, is embedded again by a `memory.embed` job. Until then it is found by its words.
 *
 * `memory.reembed {orgId?, after?}`: queued at every start (every organisation holding notes) and when the Embedder
 * job is saved; a run queues REEMBED_PAGE notes' jobs and its own next page (keyed by the last id, so it never stalls
 * on a note its job has not reached yet).
 */
import { sql, type Kysely } from 'kysely';
import { enqueue, type JobHandler } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { knowledgeAI } from '../knowledge-bases/ai.ts';

export const MEMORY_REEMBED_JOB = 'memory.reembed';
const REEMBED_PAGE = 500;

interface ReembedPayload {
  readonly orgId?: string;
  readonly after?: string;
}

/** Queues the re-embed of `orgId`'s notes (every organisation's when none is named). */
export async function queueMemoryReembed<T>(db: Kysely<T>, orgId?: string): Promise<void> {
  await enqueue(db, MEMORY_REEMBED_JOB, orgId === undefined ? {} : { orgId }, {
    dedupeKey: `memory-reembed:${orgId ?? 'all'}`,
    maxAttempts: 3,
  });
}

/** One page of the re-embed: the notes of `orgId` after `after` whose vector is not the embedder's. */
export async function reembedPage(
  services: AppServices,
  orgId: string,
  after: string | null,
): Promise<{ readonly queued: number; readonly last: string | null }> {
  const { embedder } = await knowledgeAI(services, { orgId, projectId: null, userId: null }, { only: 'embedder' });
  if (embedder === null) return { queued: 0, last: null };
  const rows = await sql<{ id: string }>`
    select id from memory_items
     where org_id = ${orgId} and status in ('review', 'published')
       and (embedding_model is null or embedding_model <> ${embedder.model})
       ${after === null ? sql`` : sql`and id > ${after}`}
     order by id limit ${REEMBED_PAGE}`.execute(services.db);
  for (const row of rows.rows)
    await enqueue(
      services.db,
      'memory.embed',
      { orgId, job: { kind: 'embed', memoryId: row.id } },
      { dedupeKey: `${orgId}:embed:${row.id}` },
    );
  return { queued: rows.rows.length, last: rows.rows.length === REEMBED_PAGE ? (rows.rows.at(-1)?.id ?? null) : null };
}

export function reembedJob(services: AppServices): JobHandler {
  return async (raw, context) => {
    const payload = (raw ?? {}) as ReembedPayload;
    const orgs =
      payload.orgId === undefined
        ? (await sql<{ org_id: string }>`select distinct org_id from memory_items`.execute(services.db)).rows.map(
            (row) => row.org_id,
          )
        : [payload.orgId];
    for (const orgId of orgs) {
      const { queued, last } = await reembedPage(
        services,
        orgId,
        payload.orgId === undefined ? null : (payload.after ?? null),
      );
      if (queued > 0) context.log.info({ orgId, queued }, 'memory: notes queued to embed again');
      if (last !== null)
        await enqueue(
          services.db,
          MEMORY_REEMBED_JOB,
          { orgId, after: last },
          { dedupeKey: `memory-reembed:${orgId}:after:${last}`, maxAttempts: 3 },
        );
    }
  };
}
