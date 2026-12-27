/**
 * The attention inbox (A2b.7; DESIGN § Harness ideas 12) and batched questions (A2b.12, § Harness ideas 8): one list
 * of what waits on the person, across approvals, sessions, runs and the agent's questions.
 *
 *   getAttention             the person's items and the badge; files what is new first (idempotent)
 *   getAttentionBadge        the badge alone: two counts, never a sync (it is polled; a sync read every turn and held
 *                            the one SQLite connection for half a second). It starts a background sync for the
 *                            person, at most every BADGE_SYNC_MS, so the next poll counts what is new.
 *   markAttentionRead        some items, or every open one; read items stay open until resolved or dismissed
 *   dismissAttention         one item leaves the open list
 *   getAttentionBatch        one batch of questions as it stands
 *   answerAttentionQuestion  one question of a batch; an answer that overturns its assumption makes ONE follow-up task
 *   job `attention.sweep`    files what sessions wait on for every person with recent sessions, so the push does not
 *                            wait for someone to open the inbox (a tick every 5 minutes; the item's dedupe key is
 *                            the claim)
 *
 * Approvals are read through server/features/approvals' service, never its tables. The agent's `ask_later` tool
 * reaches the batch through `questionSink` (./questions.ts).
 */
import {
  answerAttentionQuestionRequestSchema,
  attentionBadgeSchema,
  attentionInboxSchema,
  listAttentionQuerySchema,
  markAttentionReadRequestSchema,
} from '../../../src/api/worker/http/attention-inbox.ts';
import { questionBatchPartSchema } from '../../../src/api/worker/http/attention.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { orphanedProjectIds, removeProjectRows, removedAnswer, type ProjectTable } from '../code/project-rows.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { attentionDb } from './repo.ts';
import { answerBatchQuestion } from './questions.ts';
import { badgeOf, dismissItem, listItems, markRead } from './service.ts';
import { syncInbox, syncSessions } from './sync.ts';
import type { SessionTables } from '../sessions/store.ts';

export const SWEEP_JOB = 'attention.sweep';
const TICK_MS = 5 * 60_000;

/** The people (and the organisation of their latest session) whose sessions changed in the last three days. */
async function recentPeople(services: AppServices): Promise<readonly { userId: string; orgId: string | null }[]> {
  const since = new Date(services.now().getTime() - 3 * 86_400_000);
  const rows = await services.db
    .$extendTables<SessionTables>()
    .selectFrom('agent_sessions')
    .select(['user_id', 'org_id'])
    .distinct()
    .where('updated_at', '>=', since)
    .execute();
  return rows.map((row) => ({ userId: row.user_id, orgId: row.org_id }));
}

/**
 * Files the sessions' items for everyone with recent sessions (what the job does). Outside one transaction: each
 * statement commits alone, so the sync's yields let other requests use the connection between its batches.
 */
export async function sweepSessions(services: AppServices): Promise<number> {
  let filed = 0;
  for (const owner of await recentPeople(services)) {
    filed += (await syncSessions(services.db, services, owner)).filed;
  }
  return filed;
}

/** The least time between two background syncs a badge read starts for one person. */
export const BADGE_SYNC_MS = 15_000;
const badgeSyncs = new Map<string, { at: number; running: boolean }>();

/** Starts a sync for the person behind a badge read, unless one ran in the last BADGE_SYNC_MS or one is running. */
function syncBehindBadge(services: AppServices, principal: Principal): void {
  const key = `${principal.userId}:${principal.org?.id ?? ''}`;
  const now = services.now().getTime();
  const last = badgeSyncs.get(key);
  if (last !== undefined && (last.running || now - last.at < BADGE_SYNC_MS)) return;
  const entry = { at: now, running: true };
  badgeSyncs.set(key, entry);
  setImmediate(() => {
    syncInbox(services.db, services, principal)
      .catch((error: unknown) => {
        services.log.warn({ err: error }, 'attention: the badge sync failed');
      })
      .finally(() => {
        entry.running = false;
      });
  });
}

/** Its tables that name a project: let go of when the project is deleted, and swept at boot for orphans. */
const ATTENTION_PROJECT_TABLES: readonly ProjectTable[] = [
  ['question_follow_ups', 'project_id'],
  ['attention_batches', 'project_id'],
  ['attention_items', 'project_id'],
];

export const attentionModule = defineModule({
  id: 'attention',
  migrations: new URL('./migrations/', import.meta.url),
  hooks: {
    releaseProject: async (projectId, services) =>
      removedAnswer('attention', await removeProjectRows(services.db, ATTENTION_PROJECT_TABLES, [projectId])),
  },
  afterMigrate: async (services) => {
    const orphans = await orphanedProjectIds(services.db, ATTENTION_PROJECT_TABLES);
    if (orphans.length === 0) return;
    const removed = await removeProjectRows(services.db, ATTENTION_PROJECT_TABLES, orphans);
    services.log.info({ module: 'attention', projects: orphans.length, removed }, 'removed rows of deleted projects');
  },
  routes(routes, services) {
    routes.add(
      'getAttention',
      { query: listAttentionQuerySchema, response: attentionInboxSchema },
      async ({ query, ctx }) => {
        // On the bare handle, as the badge's sync: each item commits on its own, and the sync's yields between
        // batches (./sync.ts) are never inside a write transaction holding SQLite's writer.
        await syncInbox(services.db, services, signedIn(ctx));
        const db = attentionDb(ctx.db);
        return {
          items: await listItems(db, {
            state: query.state ?? 'open',
            ...(query.kind === undefined ? {} : { kind: query.kind }),
          }),
          badge: await badgeOf(db),
        };
      },
    );
    routes.add('getAttentionBadge', { response: attentionBadgeSchema }, async ({ ctx }) => {
      const badge = await badgeOf(attentionDb(ctx.db));
      syncBehindBadge(services, signedIn(ctx));
      return badge;
    });
    routes.add(
      'markAttentionRead',
      { body: markAttentionReadRequestSchema, response: attentionBadgeSchema },
      ({ body, ctx }) => markRead(attentionDb(ctx.db), services, body),
    );
    routes.add('dismissAttention', { response: attentionBadgeSchema }, ({ path, ctx }) =>
      dismissItem(attentionDb(ctx.db), services, path.itemId),
    );
    routes.add('getAttentionBatch', { response: questionBatchPartSchema }, async ({ path, ctx }) => {
      const row = await attentionDb(ctx.db)
        .selectFrom('attention_batches')
        .select('part')
        .where('id', '=', path.batchId)
        .executeTakeFirst();
      if (row === undefined) throw notFound('That batch');
      return row.part;
    });
    routes.add(
      'answerAttentionQuestion',
      { body: answerAttentionQuestionRequestSchema, response: questionBatchPartSchema },
      ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        return answerBatchQuestion(
          ctx.db,
          services,
          { userId: principal.userId, orgId: principal.org?.id ?? null },
          path.batchId,
          path.questionId,
          body,
        );
      },
    );
  },
  jobs: (services) => ({
    [SWEEP_JOB]: async () => {
      const filed = await sweepSessions(services);
      if (filed > 0) services.log.info({ filed }, 'attention: items filed by the sweep');
    },
  }),
  http(app, services) {
    let tick: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        const slot = Math.floor(services.now().getTime() / TICK_MS);
        enqueue(services.db, SWEEP_JOB, {}, { dedupeKey: `attention:${String(slot)}`, maxAttempts: 2 }).catch(
          (error: unknown) => {
            services.log.warn({ err: error }, 'attention: could not schedule the sweep');
          },
        );
      }, TICK_MS);
      tick.unref();
      return Promise.resolve();
    });
    app.addHook('preClose', () => {
      clearInterval(tick);
      return Promise.resolve();
    });
  },
});
