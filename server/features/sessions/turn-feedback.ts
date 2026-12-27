/**
 * A reply's thumbs on the one chat (`setCodeMessageFeedback`; one chat, step 14c: every Chat-tab feature survives on
 * the one chat; migration 0031). The person rates a turn's reply up or down (a thumbs-down may say why), or clears it;
 * the transcript's pages carry the rating on the reply (`Message.feedback`), as the Chat tab's messages do.
 *
 * A reply is named by its id (the turn's) or its reply id (the run key its stream was opened under: what a reply that
 * has just finished is known by on the page). The person's words (`<turn>:in`) take none, nor a reply still running.
 */
import type {
  Message,
  MessageFeedback,
  SetMessageFeedbackRequest,
  SetMessageFeedbackResult,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { ownerOf, replyIdsOf, sessionFor } from './service.ts';
import { asOwner, type SessionOwner } from './store.ts';

/** The longest reason kept (the Chat tab's limit). */
const REASON_CHARS = 1000;

/** Rates (or, with `value: null`, unrates) the reply `messageId` of the session. */
export async function setTurnFeedback(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  messageId: string,
  body: SetMessageFeedbackRequest,
): Promise<SetMessageFeedbackResult> {
  await sessionFor(services, principal, sessionId);
  if (messageId.endsWith(':in')) throw validation('Only replies take feedback.');
  const owner = ownerOf(principal);
  const turnId = await turnOf(services, owner, sessionId, messageId);
  const reason = body.value === 'down' ? (body.reason?.trim() ?? '').slice(0, REASON_CHARS) || null : null;
  await asOwner(services, owner, async (db) => {
    if (body.value === null) {
      await db.deleteFrom('agent_turn_feedback').where('turn_id', '=', turnId).execute();
      return;
    }
    const value = body.value;
    const at = services.now();
    await db
      .insertInto('agent_turn_feedback')
      .values({ turn_id: turnId, session_id: sessionId, value, reason, updated_at: at })
      .onConflict((oc) => oc.column('turn_id').doUpdateSet({ value, reason, updated_at: at }))
      .execute();
  });
  return { messageId, value: body.value, reason };
}

/** The saved turn a reply's id or reply id names; 404 when there is none, 409 while it runs. */
async function turnOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  messageId: string,
): Promise<string> {
  const byId = async (id: string) =>
    asOwner(services, owner, (db) =>
      db
        .selectFrom('agent_turns')
        .select(['id', 'status'])
        .where('session_id', '=', sessionId)
        .where('id', '=', id)
        .executeTakeFirst(),
    );
  let row = await byId(messageId);
  if (row === undefined) {
    const replies = await replyIdsOf(services, owner, sessionId);
    const turnId = [...replies.entries()].find(([, runKey]) => runKey === messageId)?.[0];
    if (turnId !== undefined) row = await byId(turnId);
  }
  if (row === undefined) throw notFound('The message');
  if (row.status === 'running') throw conflict('The reply is still running.');
  return row.id;
}

/** Each of `turnIds`' ratings, by turn id (none: absent). */
export async function turnFeedback(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
  turnIds: readonly string[],
): Promise<ReadonlyMap<string, MessageFeedback>> {
  if (turnIds.length === 0) return new Map();
  const rows = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_turn_feedback')
      .select(['turn_id', 'value', 'reason'])
      .where('session_id', '=', sessionId)
      .where('turn_id', 'in', [...turnIds])
      .execute(),
  );
  return new Map(rows.map((row) => [row.turn_id, { value: row.value, reason: row.reason }]));
}

/** A turn's reply (its id is the turn's) with the person's rating, when it has one. */
export function withFeedback(message: Message, feedback: ReadonlyMap<string, MessageFeedback>): Message {
  if (message.role !== 'assistant') return message;
  const rating = feedback.get(message.id);
  return rating === undefined ? message : { ...message, feedback: rating };
}
