/**
 * Chat's side of moderation (the moderation module's hooks): what moderators see of a reported message or
 * conversation, and removing a reported message for everyone.
 *  - `describeReportTarget`: read in the reporter's tenant transaction, so they can report only what they can see
 *    (anything else is `not_found`). A message brings the three messages before and after it in its timeline or
 *    thread, kept by the moderation module as they were.
 *  - `removeContent`: a message becomes a tombstone (as when its author deletes it) and its participants are told.
 *    System scope: the moderator need not take part in the conversation.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices, ReportTargetInfo, ReportTargetRef } from '../../core/module.ts';
import { dropAttachmentRefs } from '../uploads/repo.ts';
import { chatDb, conversationOr404, refreshConversation, type ChatDb } from './repo.ts';

const AROUND = 3;
const LABEL_MAX = 80;
const EXCERPT_MAX = 1000;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

async function authorsOf(
  db: ChatDb,
  services: AppServices,
  rows: readonly { author_kind: string; author_id: string }[],
) {
  const ids = [...new Set(rows.filter((row) => row.author_kind === 'user').map((row) => row.author_id))].filter(isUuid);
  const users =
    ids.length === 0
      ? []
      : await db.selectFrom('users').select(['id', 'display_name', 'avatar_url']).where('id', 'in', ids).execute();
  const byId = new Map(users.map((user) => [user.id, user]));
  return (row: { author_kind: string; author_id: string }) => {
    const user = byId.get(row.author_id);
    if (row.author_kind !== 'user') {
      return { id: row.author_id, displayName: services.config.ASSISTANT_NAME, avatarUrl: null };
    }
    return {
      id: row.author_id,
      displayName: user?.display_name ?? 'Former member',
      avatarUrl: user?.avatar_url ?? null,
    };
  };
}

export async function describeChatTarget(
  tenant: Kysely<CoreTables>,
  target: ReportTargetRef,
  services: AppServices,
): Promise<ReportTargetInfo | null> {
  const db = chatDb(tenant);
  if (target.kind === 'conversation') {
    const conversation = await conversationOr404(db, target.id);
    return { label: clip(conversation.title, LABEL_MAX), subjectId: conversation.owner_id, excerpt: '', context: [] };
  }
  if (target.kind !== 'message') return null;
  if (!isUuid(target.id)) throw notFound('The message');
  const message = await db
    .selectFrom('chat_messages')
    .select(['id', 'conversation_id', 'thread_id', 'author_kind', 'author_id', 'content', 'created_at', 'deleted_at'])
    .where('id', '=', target.id)
    .executeTakeFirst();
  if (message?.deleted_at !== null) throw notFound('The message');
  if (target.conversationId !== undefined && target.conversationId !== message.conversation_id) {
    throw notFound('The message');
  }
  const around = (side: 'before' | 'after') =>
    db
      .selectFrom('chat_messages')
      .select(['id', 'author_kind', 'author_id', 'content', 'created_at', 'deleted_at'])
      .where('conversation_id', '=', message.conversation_id)
      .where((eb) =>
        message.thread_id === null ? eb('thread_id', 'is', null) : eb('thread_id', '=', message.thread_id),
      )
      .where((eb) =>
        side === 'before'
          ? eb.or([
              eb('created_at', '<', message.created_at),
              eb.and([eb('created_at', '=', message.created_at), eb('id', '<', message.id)]),
            ])
          : eb.or([
              eb('created_at', '>', message.created_at),
              eb.and([eb('created_at', '=', message.created_at), eb('id', '>', message.id)]),
            ]),
      )
      .orderBy('created_at', side === 'before' ? 'desc' : 'asc')
      .orderBy('id', side === 'before' ? 'desc' : 'asc')
      .limit(AROUND)
      .execute();
  const rows = [...(await around('before')).reverse(), message, ...(await around('after'))];
  const author = await authorsOf(db, services, rows);
  return {
    label: clip(message.content.replace(/\s+/g, ' ').trim(), LABEL_MAX),
    subjectId: message.author_kind === 'user' ? message.author_id : null,
    excerpt: clip(message.content, EXCERPT_MAX),
    context: rows
      .filter((row) => row.deleted_at === null)
      .map((row) => ({
        id: row.id,
        author: author(row),
        text: clip(row.content, EXCERPT_MAX),
        createdAt: row.created_at.toISOString(),
        reported: row.id === message.id,
      })),
  };
}

export async function removeChatMessage(
  _tenant: Kysely<CoreTables>,
  target: ReportTargetRef,
  services: AppServices,
): Promise<boolean> {
  if (target.kind !== 'message') return false;
  if (!isUuid(target.id)) return true;
  // System scope: the moderator need not be a participant. It commits on its own, after the moderation records.
  const db = chatDb(services.db);
  const row = await db
    .selectFrom('chat_messages')
    .select(['id', 'org_id', 'conversation_id', 'deleted_at', 'on_path', 'position'])
    .where('id', '=', target.id)
    .executeTakeFirst();
  if (row?.deleted_at !== null) return true;
  await services.db.transaction().execute(async (core) => {
    const trx = chatDb(core);
    await trx
      .updateTable('chat_messages')
      .set({ deleted_at: services.now(), content: '', parts: null, reply_to_id: null })
      .where('id', '=', row.id)
      .execute();
    await trx.deleteFrom('chat_reactions').where('message_id', '=', row.id).execute();
    await dropAttachmentRefs(core, 'message', [row.id]);
    const people = await trx
      .selectFrom('chat_participants')
      .select('user_id')
      .where('conversation_id', '=', row.conversation_id)
      .execute();
    await services.hooks.publishRealtime(
      core,
      { users: people.map((person) => person.user_id), org: row.org_id },
      { type: 'message.deleted', conversationId: row.conversation_id, messageId: row.id },
    );
    const conversation = await trx
      .selectFrom('chat_conversations')
      .select('message_count')
      .where('id', '=', row.conversation_id)
      .executeTakeFirst();
    if (row.on_path && row.position === conversation?.message_count) {
      await refreshConversation(trx, row.conversation_id, null);
    }
  });
  return true;
}
