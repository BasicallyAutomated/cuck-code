/**
 * The repair for chats a Claude account switch duplicated (2026-12-01): the transcript reader (./claude-transcripts.ts)
 * found the switched chat's conversation copied under the new account (./claude-account-carry.ts) before the switch
 * recorded it there, matched no chat, and made it a new session (`origin: terminal`); the chat's later turns on that
 * account were read into it. Both are fixed (the carry records first; the reader looks a conversation up across
 * accounts); this folds what the old order already made.
 *
 * Runs once at start (./module.ts), idempotent: a Claude Code conversation that is more than one session's, where a
 * later one was adopted from its transcript (`origin: terminal`) after the first existed, is folded into the first.
 * The turns the duplicate read in after it was made move to the first (their start times keep their order), but not
 * one the first already has finished (the same words, its relay's own); those before it are the first's history read
 * again, already in the first. The conversation's files and resume ids become the first's, and the duplicate is
 * closed (as a person closes a chat: kept, taking no more replies). A few turns per write.
 */
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { markSeenThrough } from './claude-handoff.ts';
import { sessionsDb, type SessionOwner } from './store.ts';

const TURNS_PER_WRITE = 20;
/** How long before a duplicate's turn the first's own turn of the same words may have started. */
const SAME_TURN_MS = 10 * 60_000;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type RepairTables = {
  engine_claude_transcripts: {
    path: string;
    engine_session_id: string;
    session_id: string | null;
    origin: 'app' | 'terminal' | 'unmatched' | 'registered';
  };
  engine_claude_sessions: { session_id: string; account_id: string; engine_session_id: string; updated_at: Date };
};
const rdb = (db: Kysely<CoreTables>) => sessionsDb(db).$extendTables<RepairTables>();

const json = (value: unknown): Record<string, unknown> =>
  (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>;
const ms = (value: Date | string): number => new Date(value).getTime();
/** What the person asked, without the context this app put before it (./claude-turn.ts). */
const asked = (input: unknown): string =>
  (typeof input === 'string' ? input : '').replace(/^<turn-context[\s\S]*<\/turn-context>\s*/, '').trim();

/** Folds every duplicated chat (see the header). Answers how many duplicates were folded. */
export async function foldAdoptedDuplicates(services: AppServices): Promise<number> {
  const db = rdb(services.db);
  const shared = await db
    .selectFrom('engine_claude_transcripts')
    .select('engine_session_id')
    .where('session_id', 'is not', null)
    .groupBy('engine_session_id')
    .having(sql<number>`count(distinct session_id)`, '>', 1)
    .execute();
  let folded = 0;
  for (const { engine_session_id: conversation } of shared) {
    const rows = await db
      .selectFrom('engine_claude_transcripts as t')
      .innerJoin('agent_sessions as s', 's.id', 't.session_id')
      .select([
        's.id as sessionId',
        't.origin',
        's.user_id as userId',
        's.org_id as orgId',
        's.created_at as createdAt',
      ])
      .where('t.engine_session_id', '=', conversation)
      .execute();
    const first = rows.reduce<(typeof rows)[number] | undefined>(
      (best, row) => (best === undefined || ms(row.createdAt) < ms(best.createdAt) ? row : best),
      undefined,
    );
    if (first === undefined) continue;
    const duplicates = new Map<string, Date>();
    for (const row of rows)
      if (
        row.origin === 'terminal' &&
        row.sessionId !== first.sessionId &&
        row.userId === first.userId &&
        ms(row.createdAt) > ms(first.createdAt)
      )
        duplicates.set(row.sessionId, row.createdAt);
    const owner = { userId: first.userId, orgId: first.orgId };
    for (const [duplicate, madeAt] of duplicates) {
      await fold(services, owner, conversation, duplicate, madeAt, first.sessionId);
      folded += 1;
    }
  }
  return folded;
}

async function fold(
  services: AppServices,
  owner: SessionOwner,
  conversation: string,
  duplicate: string,
  madeAt: Date,
  into: string,
): Promise<void> {
  const db = rdb(services.db);
  // The first's own finished turns from just before the duplicate was made: a duplicate's turn of the same words is
  // one of them read again.
  const own = await db
    .selectFrom('agent_turns')
    .select(['turn', 'started_at'])
    .where('session_id', '=', into)
    .where('status', '=', 'done')
    .where('started_at', '>=', new Date(ms(madeAt) - SAME_TURN_MS))
    .execute();
  const ownAsked = own.map((row) => ({ at: ms(row.started_at), words: asked(json(row.turn)['input']) }));
  const kept = new Set<string>();
  const moved = new Set<string>();
  for (;;) {
    const limit = TURNS_PER_WRITE + kept.size;
    const batch = await db
      .selectFrom('agent_turns')
      .select(['id', 'turn', 'started_at'])
      .where('session_id', '=', duplicate)
      .where('started_at', '>=', madeAt)
      .orderBy('started_at')
      .orderBy('id')
      .limit(limit)
      .execute();
    const moving = batch.filter((row) => {
      if (kept.has(row.id)) return false;
      const words = asked(json(row.turn)['input']);
      const at = ms(row.started_at);
      const again = ownAsked.some((o) => o.words === words && o.at <= at && at - o.at <= SAME_TURN_MS);
      if (again) kept.add(row.id);
      return !again;
    });
    if (moving.length > 0)
      await transaction(services.db, async (trx) => {
        for (const row of moving)
          await rdb(trx)
            .updateTable('agent_turns')
            .set({ session_id: into, turn: JSON.stringify({ ...json(row.turn), sessionId: into }) })
            .where('id', '=', row.id)
            .where('session_id', '=', duplicate)
            .execute();
      });
    for (const row of moving) moved.add(row.id);
    // A full window may have more after it (every row in it is now moved or known as the first's own).
    if (batch.length < limit) break;
  }
  // Claude Code ran what moved (it is in its conversation): a moved newest turn is never handed to it again as unseen.
  const newest = await db
    .selectFrom('agent_turns')
    .select('id')
    .where('session_id', '=', into)
    .where('status', '<>', 'running')
    .where('rewound_at', 'is', null)
    .orderBy('started_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (newest !== undefined && moved.has(newest.id)) await markSeenThrough(services, owner, into, newest.id);
  await transaction(services.db, async (trx) => {
    const tx = rdb(trx);
    await tx
      .updateTable('engine_claude_transcripts')
      .set({ session_id: into, origin: 'app' })
      .where('session_id', '=', duplicate)
      .where('engine_session_id', '=', conversation)
      .execute();
    const ids = await tx
      .selectFrom('engine_claude_sessions')
      .selectAll()
      .where('session_id', '=', duplicate)
      .where('engine_session_id', '=', conversation)
      .execute();
    for (const id of ids)
      await tx
        .insertInto('engine_claude_sessions')
        .values({ ...id, session_id: into })
        .onConflict((conflict) => conflict.columns(['session_id', 'account_id']).doNothing())
        .execute();
    await tx
      .deleteFrom('engine_claude_sessions')
      .where('session_id', '=', duplicate)
      .where('engine_session_id', '=', conversation)
      .execute();
    await tx
      .updateTable('agent_sessions')
      .set({ status: 'closed', updated_at: services.now() })
      .where('id', '=', duplicate)
      .execute();
  });
  services.log.info({ duplicate, into }, 'sessions: a chat duplicated by a Claude account switch was folded back');
}
