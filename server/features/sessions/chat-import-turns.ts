/**
 * One planned turn of a Chat-tab conversation written into its session (one chat, step 14e; ./chat-import.ts): a turn
 * made from the chat's words when no turn ran it, its place among the versions (`parent_turn_id`, `rewound_at`,
 * `left_by`; ./versions.ts) as the chat has its branches now, and its reply's rating (./turn-feedback.ts). Idempotent:
 * a made turn keeps the chat message's id and is written once; only the import's own marks are moved again.
 */
import type { Step, Turn, TurnStatus } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { IMPORT_LEFT_BY, type PlannedTurn } from './chat-import-plan.ts';
import { sessionsDb } from './store.ts';

/** A turn made from the chat's words (one model step with the reply's text and reasoning). */
export function turnFromChat(sessionId: string, turn: PlannedTurn): Turn {
  const { asked, reply } = turn;
  const status: TurnStatus =
    reply === null
      ? 'stopped'
      : reply.status === 'complete'
        ? 'done'
        : reply.status === 'error'
          ? 'failed'
          : reply.status === 'stopped'
            ? 'stopped'
            : 'interrupted';
  const steps: readonly Step[] =
    reply === null
      ? []
      : [
          {
            kind: 'model',
            index: 0,
            text: reply.content,
            toolCalls: [],
            stopReason: reply.status === 'complete' ? 'end_turn' : reply.status === 'error' ? 'error' : 'cancelled',
            modelId: reply.model,
            tier: null,
            ...(reply.thinking === '' ? {} : { thinking: reply.thinking }),
          },
        ];
  return {
    id: turn.id,
    sessionId,
    status,
    input: asked.content,
    steps,
    // A regenerated reply's versions follow the same words: they keep the order the chat made them in.
    startedAt: reply?.createdAt ?? asked.createdAt,
    endedAt: reply?.createdAt ?? asked.createdAt,
    error: reply?.status === 'error' ? 'The reply failed in the Chat tab.' : null,
  };
}

/** Writes or places one planned turn, and carries its reply's rating. */
export async function placeTurn(
  trx: Kysely<CoreTables>,
  sessionId: string,
  userId: string,
  turn: PlannedTurn,
  now: Date,
): Promise<void> {
  const db = sessionsDb(trx);
  if (!turn.existing) {
    const built = turnFromChat(sessionId, turn);
    await db
      .insertInto('agent_turns')
      .values({
        id: built.id,
        session_id: sessionId,
        user_id: userId,
        status: built.status,
        turn: JSON.stringify(built),
        started_at: new Date(built.startedAt),
        updated_at: now,
        parent_turn_id: turn.parentTurnId,
        rewound_at: turn.onPath ? null : now,
        left_by: turn.leftBy,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
  }
  // Its place among the versions, whoever made it; the branch on show and the old branches as the chat has them now
  // (a turn the person or a rewind took out in the session itself is left as it is).
  await db
    .updateTable('agent_turns')
    .set({ parent_turn_id: turn.parentTurnId })
    .where('id', '=', turn.id)
    .where('session_id', '=', sessionId)
    .execute();
  if (turn.onPath)
    await db
      .updateTable('agent_turns')
      .set({ rewound_at: null, left_by: null })
      .where('id', '=', turn.id)
      .where('session_id', '=', sessionId)
      .where('left_by', 'like', `${IMPORT_LEFT_BY}%`)
      .execute();
  else
    await db
      .updateTable('agent_turns')
      .set({ rewound_at: now, left_by: turn.leftBy })
      .where('id', '=', turn.id)
      .where('session_id', '=', sessionId)
      .where((eb) => eb.or([eb('rewound_at', 'is', null), eb('left_by', 'like', `${IMPORT_LEFT_BY}%`)]))
      .execute();
  const rating = turn.reply?.feedback ?? null;
  if (rating !== null)
    await db
      .insertInto('agent_turn_feedback')
      .values({ turn_id: turn.id, session_id: sessionId, value: rating.value, reason: rating.reason, updated_at: now })
      .onConflict((oc) => oc.column('turn_id').doNothing())
      .execute();
}
