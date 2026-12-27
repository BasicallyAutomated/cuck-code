/**
 * The chat module: conversations and their messages (a tree: regenerate and edit add versions), replies streamed
 * and paid through the AI accounts (the app default pool, its fallbacks, the ledger), cancel, feedback, search, and
 * temporary chats that expire; and messenger conversations (direct, group, channel): posts, threads, reactions, receipts, with their
 * realtime events. Contract: src/api/contract/chat.ts, conversations.ts, messages.ts, stream.ts, messaging.ts.
 *
 *   ./repo.ts       tables, the contract views, the branch queries
 *   ./stream.ts     send / regenerate / edit: the checks, the writes, the model's events as SSE
 *   ./billing.ts    who pays for a reply: `billedStream`, as a session's turn
 *   ./routes.ts     the conversation and assistant endpoints
 *   ./messenger.ts  the messenger endpoints (src/api/contract/messaging.ts) and the realtime events of both
 *   ./seed.ts       demo conversations
 */
import { isUuid } from '../../core/ids.ts';
import { localRoutes } from '../../core/http/local-routes.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { defineModule } from '../../core/module.ts';
import { chatDb } from './repo.ts';
import { messengerRoutes } from './messenger.ts';
import { describeChatTarget, removeChatMessage } from './report-targets.ts';
import { contextRoutes } from './context.ts';
import { chatRoutes } from './routes.ts';
import { EXPIRE_JOB, expireTemporary, RECOVER_JOB, recoverStaleStreams, StreamRegistry } from './stream.ts';

/** How often the sweep of orphaned replies (`chat.recoverStreams`) is asked for. */
const RECOVER_EVERY_MS = 60_000;

/** One registry per app (tests build several apps in one process). */
const registries = new WeakMap<AppServices, StreamRegistry>();
const registryOf = (services: AppServices): StreamRegistry => {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = new StreamRegistry();
    registries.set(services, registry);
  }
  return registry;
};

export const chatModule = defineModule({
  id: 'chat',
  migrations: new URL('./migrations/', import.meta.url),
  routes: (routes, services) => {
    // Local mode: on the system handle (the hooks read on it: server/core/http/local-routes.ts).
    const scoped = localRoutes(routes, services);
    chatRoutes(scoped, services, registryOf(services));
    messengerRoutes(scoped, services);
    contextRoutes(scoped, services);
  },
  jobs: (services) => ({
    [EXPIRE_JOB]: () => expireTemporary(services),
    // System scope, on purpose: replies orphaned in every organisation.
    [RECOVER_JOB]: async () => {
      await recoverStaleStreams(chatDb(services.db), services);
    },
  }),
  hooks: {
    // Moderation: what a reported message or conversation was, and removing a message for everyone.
    describeReportTarget: describeChatTarget,
    removeContent: removeChatMessage,
    // Who is in `conversation:<id>` (realtime addresses `typing` with it). `db` is the asker's tenant transaction:
    // row-level security answers [] for a conversation they do not take part in.
    async resolveAudience(db, resource) {
      const prefix = 'conversation:';
      if (!resource.startsWith(prefix)) return null;
      const id = resource.slice(prefix.length);
      if (!isUuid(id)) return [];
      const rows = await chatDb(db)
        .selectFrom('chat_participants')
        .select('user_id')
        .where('conversation_id', '=', id)
        .execute();
      return rows.map((row) => row.user_id);
    },
  },
  http(app, services) {
    // Replies a dead process left `streaming` (its heartbeat stopped): ended at start, then swept every minute (one
    // job across all processes), so no conversation stays wedged behind one.
    let sweep: NodeJS.Timeout | undefined;
    app.addHook('onReady', async () => {
      await recoverStaleStreams(chatDb(services.db), services).catch((error: unknown) => {
        services.log.warn({ err: error }, 'chat: the startup sweep of orphaned replies failed');
      });
      sweep = setInterval(() => {
        enqueue(services.db, RECOVER_JOB, {}, { dedupeKey: RECOVER_JOB }).catch((error: unknown) => {
          services.log.warn({ err: error }, 'chat: could not schedule the sweep of orphaned replies');
        });
      }, RECOVER_EVERY_MS);
      sweep.unref();
    });
    // Shutdown: running replies stop (and are stored as stopped) before the server closes.
    app.addHook('preClose', async () => {
      clearInterval(sweep);
      const registry = registryOf(services);
      registry.abortAll();
      await registry.idle(5000);
    });
  },
});
