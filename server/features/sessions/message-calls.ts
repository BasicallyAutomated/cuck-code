/**
 * `getCodeMessageCalls` (and the Chat tab's `getMessageCalls`, ../chat/routes.ts): every AI call one reply of a
 * session ran through, for the info line under it. The reply is named by its message id (the saved turn's id) or by
 * its reply id (the run key the stream answers under: a running reply's, a chat's assistant message id); the ledger
 * read is ../ledger/reply-calls.ts, inside windows worked out here from the session's turns:
 *
 *  - tagged rows (written inside the reply's scope, ./reply-ledger.ts) from the previous reply's end to the next one's
 *    start: exact whenever they were written in that span (the router call comes before the turn's own start);
 *  - untagged rows (older ones) only inside the turn's own time, from a minute before its start (its router call) to
 *    a few seconds after its end (an engine's cost reported as it closes): approximate.
 */
import type { Turn } from '@cuckcode/agent-runtime';
import { sql } from 'kysely';
import type { MessageCalls } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { replyCalls, type ReplyCallsWindow } from '../ledger/reply-calls.ts';
import { liveTurnsOf } from './live.ts';
import { ownerOf, replyIdsOf, sessionFor } from './service.ts';
import { asOwner } from './store.ts';

/** How far before its turn's start a reply's untagged router call may be. */
export const ROUTER_LEAD_MS = 60_000;
/** How long after its turn's end an untagged row (an engine's reported cost) may still be the reply's. */
export const END_SLACK_MS = 10_000;

interface SavedTurn {
  readonly id: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly status: Turn['status'];
}

/**
 * The session's turns' times, read out of each saved turn by SQLite (`json_extract`): a reply's info line is read for
 * every reply on screen, and parsing a long session's every turn whole for each one took ~75 ms a reply (2026-11-29:
 * 1,716 turns, 14.8 MB).
 */
async function turnsOf(services: AppServices, principal: Principal, sessionId: string): Promise<SavedTurn[]> {
  const rows = await asOwner(services, ownerOf(principal), (db) =>
    db
      .selectFrom('agent_turns')
      .select([
        'id',
        'status',
        sql`json_extract(turn, '$.startedAt')`.as('startedAt'),
        sql`json_extract(turn, '$.endedAt')`.as('endedAt'),
      ])
      .where('session_id', '=', sessionId)
      .where('rewound_at', 'is', null)
      .orderBy('started_at', 'asc')
      .orderBy('id', 'asc')
      .execute(),
  );
  return rows.flatMap((row) =>
    typeof row.startedAt === 'number'
      ? [
          {
            id: row.id,
            startedAt: row.startedAt,
            endedAt: typeof row.endedAt === 'number' ? row.endedAt : null,
            status: row.status,
          },
        ]
      : [],
  );
}

/** What a reply's calls are looked for with: the session's turns' times and each turn's reply id. */
interface SessionIndex {
  readonly turns: readonly SavedTurn[];
  readonly replies: ReadonlyMap<string, string>;
}

/**
 * How long one read of a session's index answers the lookups that come with it: a page of history asks for every
 * finished reply's calls at once (up to 20), and each read scans the session's turns and its every saved start
 * (2026-12-21: ~350 ms in a long session, on the server's one database, 20 times over before the chat could show).
 */
export const SHARE_INDEX_MS = 2_000;
const sharedIndexes = new WeakMap<
  AppServices,
  Map<string, { readonly at: number; readonly index: Promise<SessionIndex> }>
>();

async function readIndex(services: AppServices, principal: Principal, sessionId: string): Promise<SessionIndex> {
  const turns = await turnsOf(services, principal, sessionId);
  const replies = await replyIdsOf(services, ownerOf(principal), sessionId);
  return { turns, replies };
}

/** The session's index, shared by the lookups within SHARE_INDEX_MS of the read (`fresh`: read it again now). */
function indexOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  fresh: boolean,
): Promise<SessionIndex> {
  let byKey = sharedIndexes.get(services);
  if (byKey === undefined) {
    byKey = new Map();
    sharedIndexes.set(services, byKey);
  }
  const key = `${ownerOf(principal).userId}:${sessionId}`;
  const now = Date.now();
  for (const [stale, entry] of byKey) if (now - entry.at > SHARE_INDEX_MS) byKey.delete(stale);
  const known = byKey.get(key);
  if (!fresh && known !== undefined) return known.index;
  const index = readIndex(services, principal, sessionId);
  byKey.set(key, { at: now, index });
  index.catch(() => {
    if (byKey.get(key)?.index === index) byKey.delete(key);
  });
  return index;
}

/** The windows a reply's calls are looked for in; exported for the proof. */
export function windowOf(
  turns: readonly SavedTurn[],
  index: number,
  sessionCreatedAt: number,
  now: number,
): Pick<ReplyCallsWindow, 'from' | 'to' | 'approximateFrom' | 'approximateTo'> {
  const turn = turns[index];
  const previous = index > 0 ? turns[index - 1] : undefined;
  const next = turns[index + 1];
  // The first reply's calls start at the session's start (a minute's slack: the clocks of two writers may differ).
  const from =
    previous === undefined
      ? Math.min(sessionCreatedAt, (turn?.startedAt ?? now) - ROUTER_LEAD_MS)
      : (previous.endedAt ?? previous.startedAt);
  const to = next?.startedAt ?? null;
  if (turn === undefined)
    return {
      from: new Date(from),
      to: to === null ? null : new Date(to),
      approximateFrom: new Date(now),
      approximateTo: new Date(now),
    };
  const approximateFrom = Math.max(from, turn.startedAt - ROUTER_LEAD_MS);
  const end = turn.endedAt === null ? null : turn.endedAt + END_SLACK_MS;
  const approximateTo = end === null ? to : to === null ? end : Math.min(end, to);
  return {
    from: new Date(from),
    to: to === null ? null : new Date(to),
    approximateFrom: new Date(approximateFrom),
    approximateTo: approximateTo === null ? null : new Date(approximateTo),
  };
}

export async function messageCallsOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  messageId: string,
): Promise<MessageCalls> {
  const session = await sessionFor(services, principal, sessionId);
  const owner = ownerOf(principal);
  let { turns, replies } = await indexOf(services, principal, sessionId, false);
  const known = (): boolean => turns.some((turn) => turn.id === messageId) || [...replies.values()].includes(messageId);
  // A reply the shared read does not know yet (one that just started) is looked for in a fresh one.
  if (!known()) ({ turns, replies } = await indexOf(services, principal, sessionId, true));
  // The message id is the saved turn's own, or the reply id it streamed under (a running reply, a chat's message).
  let index = turns.findIndex((turn) => turn.id === messageId);
  let replyId = index >= 0 ? (replies.get(messageId) ?? messageId) : messageId;
  if (index < 0) {
    const turnId = [...replies.entries()].find(([, runKey]) => runKey === messageId)?.[0];
    if (turnId !== undefined) index = turns.findIndex((turn) => turn.id === turnId);
    replyId = messageId;
  }
  const running = liveTurnsOf(services).running(sessionId) === replyId || turns[index]?.status === 'running';
  const now = services.now().getTime();
  // A reply with no saved turn yet (its router is still choosing, or it never started): its tagged rows since the
  // last saved turn, and nothing by time.
  const window =
    index >= 0 ? windowOf(turns, index, session.createdAt, now) : windowOf(turns, turns.length, session.createdAt, now);
  return asOwner(services, owner, (db) =>
    replyCalls(db, {
      userId: owner.userId,
      sessionId,
      messageId,
      replyId,
      running,
      ...window,
    }),
  );
}
