/**
 * The memory module: shared notes about a person, a project and the organization (src/api/contract/memory.ts;
 * engine: packages/memory). The routes run inside the request's tenant transaction, so row-level security fences the
 * organization and the engine's scope filter fences the person, both in SQL before any ranking. Background work
 * (embedding, extraction, consolidation, profiles) rides the core job queue as `memory.<kind>` jobs.
 *
 *   ./pg-store.ts   the tables, HNSW + full-text search, the visibility predicate in SQL
 *   ./engine.ts     engine wiring: store, visibility, embedder, jobs port
 *   ./routes.ts     the six endpoints
 *   ./jobs.ts       the job handlers
 *   ./learning/     what the server learns from (sessions, assistant chats, their failed calls and fixes), when, and the
 *                   billed, trailed extractor
 *   ./machine-reach.ts  the machines a person reaches (whose notes are theirs: machine-anchored memories)
 *
 * Removing it: delete this folder and its line in server/features/index.ts.
 */
import { sql } from 'kysely';
import { enqueue } from '../../core/jobs/queue.ts';
import { defineModule, type AppServices, type ServerModule } from '../../core/module.ts';
import type { MemoryServerOptions } from './engine.ts';
import { memoryJobs } from './jobs.ts';
import { queueMemoryReembed } from './reembed.ts';
import { LEARN_CHATS_JOB, setQuietMs } from './learning/queue.ts';
import { projectIdsFromMembership } from './project-membership.ts';
import { registerMemoryRoutes } from './routes.ts';

/**
 * A deleted coding project's notes go with it (`releaseProject`, ../code/projects-delete.ts): a note anchors to its
 * project by id, so no foreign key takes it, and a note about a project that is gone is one nobody can open. Its
 * revisions cascade; a note it superseded keeps standing (`superseded_by` is set null).
 */
export async function releaseProjectMemories(projectId: string, services: AppServices): Promise<null> {
  await sql`delete from memory_items where anchor_kind = 'project' and anchor_id = ${projectId}`.execute(services.db);
  return null;
}

/** How often the chats sweep (`memory.learnChats`) is asked for. */
const SWEEP_EVERY_MS = 60_000;

export function createMemoryModule(options: MemoryServerOptions = {}): ServerModule {
  return defineModule({
    id: 'memory',
    migrations: new URL('./migrations/', import.meta.url),
    routes: (routes, services) => {
      registerMemoryRoutes(routes, services, options);
    },
    jobs: (services) => memoryJobs(services, options),
    hooks: { releaseProject: releaseProjectMemories },
    http(app, services) {
      setQuietMs(services, options.quietMs);
      // The chats' passes (./learning/queue.ts): asked for every minute, one job across all processes.
      let sweep: NodeJS.Timeout | undefined;
      app.addHook('onReady', () => {
        // The notes follow the embedder: any made by another one (or none) are embedded again (./reembed.ts).
        queueMemoryReembed(services.db).catch((error: unknown) => {
          services.log.warn({ err: error }, 'memory: could not queue the notes’ re-embed');
        });
        sweep = setInterval(() => {
          enqueue(services.db, LEARN_CHATS_JOB, {}, { dedupeKey: LEARN_CHATS_JOB }).catch((error: unknown) => {
            services.log.warn({ err: error }, 'memory: could not schedule the chats sweep');
          });
        }, SWEEP_EVERY_MS);
        sweep.unref();
        return Promise.resolve();
      });
      app.addHook('preClose', () => {
        clearInterval(sweep);
        return Promise.resolve();
      });
    },
  });
}

export const memoryModule = createMemoryModule({ projectIdsFor: projectIdsFromMembership });
