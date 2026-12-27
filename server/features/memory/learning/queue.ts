/**
 * When the server learns (A1b.4's wiring): "background, never in the turn; after a conversation or session goes
 * quiet" (DESIGN.md § How memories are written).
 *
 *  - A coding session: the sessions' own `turnEnded` edge (../../sessions/wiring.ts) calls `queueSessionLearning`
 *    once a turn is done; it queues one `memory.extract` job a quiet window later, deduplicated per session, so a
 *    burst of turns is one pass.
 *  - An assistant chat: the chat has no reply-ended hook, so a sweep (`memory.learnChats`, asked for every minute,
 *    one job across all processes) queues a pass for every assistant chat that changed since its last pass and has
 *    been quiet for the window. A temporary chat and every messenger conversation are never even selected.
 *
 * `memory_learned_sources` (migration 0002) is how far each source has been learned from: the next pass reads only
 * what came after, and the sweep skips a chat that has not changed.
 */
import { sql, type Kysely } from 'kysely';
import type { AgentSession, Turn } from '@cuckcode/agent-runtime';
import type { MemoryJob } from '@cuckcode/memory';
import type { Principal } from '../../../core/auth/principal.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { enqueue } from '../../../core/jobs/queue.ts';
import type { AppServices } from '../../../core/module.ts';
import { moduleRuns } from '../../../core/running-modules.ts';
import { chatDb } from '../../chat/repo.ts';

export const EXTRACT_JOB = 'memory.extract';
export const LEARN_CHATS_JOB = 'memory.learnChats';

/** How long a conversation stays quiet before it is learned from, by default. */
export const DEFAULT_QUIET_MS = 10 * 60_000;

/** MEMORY_LEARN_QUIET_MS, else the default. */
export function quietMsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['MEMORY_LEARN_QUIET_MS'];
  const value = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_QUIET_MS;
}

/** The quiet window of this app (the memory module's option, else the environment's). */
const quietWindows = new WeakMap<AppServices, number>();
export function setQuietMs(services: AppServices, ms: number | undefined): void {
  if (ms === undefined) quietWindows.delete(services);
  else quietWindows.set(services, ms);
}
export const quietMsOf = (services: AppServices): number => quietWindows.get(services) ?? quietMsFromEnv();

/** A pass retries on a vendor that is down this many times, then waits for the next change. */
export const EXTRACT_ATTEMPTS = 3;

/** The most chats one sweep queues (the rest wait for the next minute). */
const SWEEP_LIMIT = 200;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type LearningTables = {
  memory_learned_sources: {
    org_id: string;
    source_kind: 'session' | 'conversation';
    source_id: string;
    learned_through: Date;
    outcome: string;
    updated_at: Date;
  };
};

export const learningDb = (db: Kysely<CoreTables>) => db.$extendTables<LearningTables>();

/** Queues the pass over `source` (deduplicated while one is waiting or running). */
export async function queueExtract(
  db: Kysely<CoreTables>,
  orgId: string,
  source: Extract<MemoryJob, { kind: 'extract' }>['source'],
  /** Null: as soon as a worker is free. */
  runAt: Date | null,
): Promise<void> {
  const job: MemoryJob = { kind: 'extract', source };
  await enqueue(
    db,
    EXTRACT_JOB,
    { orgId, job },
    {
      dedupeKey: `${orgId}:extract:${source.kind}:${source.id}`,
      ...(runAt === null ? {} : { runAt }),
      maxAttempts: EXTRACT_ATTEMPTS,
    },
  );
}

/**
 * A finished session turn asks for a pass (fire and forget: a failure is logged, the turn never waits on it). Called
 * from the sessions' `turnEnded` edge.
 */
export function queueSessionLearning(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  turn: Turn,
): void {
  const orgId = principal.org?.id;
  if (turn.status !== 'done' || orgId === undefined) return;
  const quiet = quietMsOf(services);
  const runAt = quiet === 0 ? null : new Date(services.now().getTime() + quiet);
  queueExtract(services.db, orgId, { kind: 'session', id: session.id, personId: principal.userId }, runAt).catch(
    (error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'memory: could not queue learning from a session');
    },
  );
}

/**
 * The chat sweep: every assistant chat (never temporary) with an owner, quiet for the window, changed since its last
 * pass. System scope on purpose: it spans organisations and reads only ids and times; the pass reads as the owner.
 */
export async function sweepChats(services: AppServices): Promise<number> {
  // An app without the chat module (a local build that leaves it out) has no chats to learn from.
  if (!moduleRuns(services, 'chat')) return 0;
  const quietSince = new Date(services.now().getTime() - quietMsOf(services));
  const rows = await chatDb(services.db)
    .$extendTables<LearningTables>()
    .selectFrom('chat_conversations as c')
    .leftJoin('memory_learned_sources as l', (join) =>
      join
        .onRef('l.org_id', '=', 'c.org_id')
        .on('l.source_kind', '=', 'conversation')
        .on('l.source_id', '=', sql<string>`cast(c.id as text)`),
    )
    .select(['c.id', 'c.org_id', 'c.owner_id'])
    .where('c.kind', '=', 'assistant')
    .where('c.temporary', '=', false)
    .where('c.use_memory', '=', true)
    .where('c.owner_id', 'is not', null)
    .where('c.message_count', '>', 0)
    .where('c.updated_at', '<=', quietSince)
    .where((eb) => eb.or([eb('l.learned_through', 'is', null), eb('l.learned_through', '<', eb.ref('c.updated_at'))]))
    .orderBy('c.updated_at')
    .limit(SWEEP_LIMIT)
    .execute();
  for (const row of rows) {
    if (row.owner_id === null) continue;
    await queueExtract(services.db, row.org_id, { kind: 'conversation', id: row.id, personId: row.owner_id }, null);
  }
  return rows.length;
}

/** How far `source` was learned from, or null (never). */
export async function learnedThrough(
  db: Kysely<CoreTables>,
  orgId: string,
  source: { readonly kind: string; readonly id: string },
): Promise<Date | null> {
  if (source.kind !== 'session' && source.kind !== 'conversation') return null;
  const row = await learningDb(db)
    .selectFrom('memory_learned_sources')
    .select('learned_through')
    .where('org_id', '=', orgId)
    .where('source_kind', '=', source.kind)
    .where('source_id', '=', source.id)
    .executeTakeFirst();
  return row?.learned_through ?? null;
}

/** Records a pass: the source is learned from through `through` (never moved backwards). */
export async function markLearned(
  db: Kysely<CoreTables>,
  orgId: string,
  source: { readonly kind: string; readonly id: string },
  through: Date,
  outcome: string,
  now: Date,
): Promise<void> {
  if (source.kind !== 'session' && source.kind !== 'conversation') return;
  await learningDb(db)
    .insertInto('memory_learned_sources')
    .values({
      org_id: orgId,
      source_kind: source.kind,
      source_id: source.id,
      learned_through: through,
      outcome,
      updated_at: now,
    })
    .onConflict((oc) =>
      oc.columns(['org_id', 'source_kind', 'source_id']).doUpdateSet((eb) => ({
        // SQLite's two-argument max() (ISO text orders like the instants it names).
        learned_through: sql<Date>`max(${eb.ref('memory_learned_sources.learned_through')}, ${eb.ref('excluded.learned_through')})`,
        outcome: eb.ref('excluded.outcome'),
        updated_at: eb.ref('excluded.updated_at'),
      })),
    )
    .execute();
}
