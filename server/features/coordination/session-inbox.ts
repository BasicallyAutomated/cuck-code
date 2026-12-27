/**
 * A session's waiting messages from the person's other sessions (2026-11-30: an agent may; ./migrations/0003_session_messages.sql).
 *
 * `send_message` to one of the person's own sessions (../sessions/session-messages.ts) keeps the message here, so it
 * survives a restart and waits for a session that is not running. It is handed over at the receiving session's next
 * step boundary on this app (the lanes' wiring, ../lanes/session-tools.ts): the next step of the reply that runs now,
 * or the opening of its next turn when it is idle or stopped. Nothing here starts a turn. At hand-over it goes to the
 * model in the peer envelope (`renderForModel`: untrusted, information only) and into the chat as a `peer_message`
 * part, and is marked delivered, once.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { PeerMessagePart } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { InboxItem } from './types.ts';

/** The most messages that may wait for one session (more is refused: the receiver is not reading). */
export const MAX_WAITING = 20;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type SessionInboxTables = {
  coordination_session_messages: {
    id: string;
    user_id: string;
    to_session_id: string;
    from_session_id: string;
    from_name: string;
    from_title: string;
    from_project_id: string | null;
    from_project_name: string | null;
    text: string;
    sent_at: Date;
    delivered_at: Date | null;
  };
};

const inboxDb = (db: Kysely<CoreTables>): Kysely<CoreTables & SessionInboxTables> =>
  db.$extendTables<SessionInboxTables>();

/** Who sent a message: the sending session as its records say (never the model's words). */
export interface MessageSender {
  readonly sessionId: string;
  readonly name: string;
  readonly title: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
}

export interface WaitingMessage {
  readonly id: string;
  readonly from: MessageSender;
  readonly text: string;
  readonly sentAt: number;
}

/** How many messages wait for `sessionId`. */
export async function waitingCount(db: Kysely<CoreTables>, sessionId: string): Promise<number> {
  const row = await inboxDb(db)
    .selectFrom('coordination_session_messages')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('to_session_id', '=', sessionId)
    .where('delivered_at', 'is', null)
    .executeTakeFirst();
  return row?.n ?? 0;
}

/** Keeps a message for `toSessionId` (both sessions are `userId`'s: the caller checked). */
export async function keepMessage(
  db: Kysely<CoreTables>,
  message: {
    readonly userId: string;
    readonly toSessionId: string;
    readonly from: MessageSender;
    readonly text: string;
    readonly at: Date;
  },
): Promise<string> {
  const id = randomUUID();
  await inboxDb(db)
    .insertInto('coordination_session_messages')
    .values({
      id,
      user_id: message.userId,
      to_session_id: message.toSessionId,
      from_session_id: message.from.sessionId,
      from_name: message.from.name.slice(0, 200),
      from_title: message.from.title.slice(0, 500),
      from_project_id: message.from.projectId,
      from_project_name: message.from.projectName?.slice(0, 500) ?? null,
      text: message.text,
      sent_at: message.at,
      delivered_at: null,
    })
    .execute();
  return id;
}

/** The messages waiting for `sessionId`, oldest first, marked delivered (handed over once). */
export async function takeMessages(
  db: Kysely<CoreTables>,
  sessionId: string,
  at: Date,
): Promise<readonly WaitingMessage[]> {
  const rows = await inboxDb(db)
    .selectFrom('coordination_session_messages')
    .selectAll()
    .where('to_session_id', '=', sessionId)
    .where('delivered_at', 'is', null)
    .orderBy('sent_at')
    .limit(MAX_WAITING)
    .execute();
  if (rows.length === 0) return [];
  await inboxDb(db)
    .updateTable('coordination_session_messages')
    .set({ delivered_at: at })
    .where(
      'id',
      'in',
      rows.map((row) => row.id),
    )
    .execute();
  return rows.map((row) => ({
    id: row.id,
    from: {
      sessionId: row.from_session_id,
      name: row.from_name,
      title: row.from_title,
      projectId: row.from_project_id,
      projectName: row.from_project_name,
    },
    text: row.text,
    sentAt: row.sent_at.getTime(),
  }));
}

/** A waiting message as the directory's inbox item (rendered by `renderForModel` in the peer envelope). */
export const inboxItemOf = (message: WaitingMessage): InboxItem => ({
  kind: 'peer',
  id: message.id,
  from: { sessionId: message.from.sessionId, name: message.from.name, personId: '' },
  text: message.text,
  at: message.sentAt,
  chat: message.from.title,
  project: message.from.projectName,
});

/**
 * A delivered message as the receiving chat shows it: `queued` when it opened the reply (it waited while the chat was
 * idle or stopped), `live` when it arrived between two of the reply's steps.
 */
export const peerMessagePart = (message: WaitingMessage, atOpening: boolean): PeerMessagePart => ({
  type: 'peer_message',
  id: message.id,
  fromName: message.from.name,
  fromSessionId: message.from.sessionId,
  fromTitle: message.from.title,
  fromProjectId: message.from.projectId,
  fromProjectName: message.from.projectName,
  text: message.text,
  sentAt: new Date(message.sentAt).toISOString(),
  delivery: atOpening ? 'queued' : 'live',
});
