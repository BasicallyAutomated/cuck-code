/**
 * Messenger conversations (direct, group, channel; src/api/contract/messaging.ts): posting to the timeline or a
 * thread, editing and deleting one's own messages, reactions, read and delivery receipts, participants, contacts,
 * and the realtime events that carry each change to the participants (src/api/contract/realtime.ts):
 *
 *   postMessage           message.created (+ message.updated: a thread's root) + conversation.updated; a
 *                         `mention` notification to each participant it @mentions (mentionedIn)
 *   updateMessage         message.updated (+ conversation.updated when it is the last message)
 *   deleteMessage         message.deleted (+ conversation.updated when it is the last message)
 *   setReaction           reaction
 *   markConversationRead  read (to the others) + conversation.updated (to the reader)
 *   listMessages          delivered (to the others), when the reader's device got newer messages (./routes.ts)
 *   createConversation    conversation.created (to the others; ./routes.ts)
 *   updateConversation    conversation.updated (a new title to everyone; pinning to the person only)
 *
 * Events are written in the request's transaction (core/events.ts), so one exists only if its change commits, and
 * the realtime hub numbers them in commit order. What differs per person (unread counts, `reactedByMe`) is sent as one
 * event per group of people who see the same thing, so nobody gets someone else's state.
 *
 * Assistant conversations stream instead (./stream.ts). Not served here: `fetchAudio` (a binary answer; the
 * attachment part's signed link serves the same bytes).
 */
import { sql } from 'kysely';
import * as z from 'zod';
import type {
  ConversationSummary,
  CursorPage,
  Message,
  MessagePart,
  Participant,
  Person,
  RealtimeEvent,
} from '../../../src/api/contract/index.ts';
import { messagePageSchema, messageSchema } from '../../../src/api/worker/http/chat.ts';
import {
  contactPageSchema,
  deleteMessageResultSchema,
  markConversationReadRequestSchema,
  messageReactionsSchema,
  participantPageSchema,
  postMessageRequestSchema,
  readMarkersSchema,
  readStateSchema,
  setReactionRequestSchema,
  updateMessageRequestSchema,
} from '../../../src/api/worker/http/messaging.ts';
import { exactPartial, pageQueryShape } from '../../../src/api/worker/schemas.ts';
import { keysetPage } from '../../core/db/paging.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { presenceOf } from '../../core/presence.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { addAttachmentRef, attachmentsFor, attachmentView, dropAttachmentRefs } from '../uploads/repo.ts';
import {
  ASSISTANT_ID,
  chatDb,
  conversationOr404,
  conversationViews,
  messageOr404,
  messageViews,
  reactionSummaries,
  refreshConversation,
  summaryOf,
  type ChatDb,
  type ConversationRow,
  type MessageRow,
} from './repo.ts';
import { insertMessage } from './stream.ts';

const pageQuery = z.object(pageQueryShape);
const contactsQuery = z.object({ ...pageQueryShape, ...exactPartial({ q: z.string() }) });

/** One emoji: a single grapheme that is a pictograph, a flag or a keycap. */
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const parsedParts = (parts: MessageRow['parts']): MessagePart[] | null =>
  typeof parts === 'string' ? (JSON.parse(parts) as MessagePart[]) : parts === null ? null : [...parts];

/** A direct, group or channel conversation the caller takes part in. */
async function messengerConversation(db: ChatDb, conversationId: string, lock = false): Promise<ConversationRow> {
  const row = await conversationOr404(db, conversationId, lock);
  if (row.kind === 'assistant') {
    throw validation('Assistant conversations stream their replies (sendMessage); posts are for messenger ones.');
  }
  return row;
}

/**
 * The handle a person is mentioned by, as the composer writes it: their first name, lowercase, without accents
 * ("Mateo García" → "@mateo"; the client's rule, src/features/chat/messenger/reducers.ts › handleOf).
 */
export function mentionHandle(displayName: string): string {
  const first = displayName.trim().split(/\s+/u)[0] ?? '';
  return first
    .normalize('NFD')
    .replace(/[^\p{Letter}\p{Number}_-]/gu, '')
    .toLocaleLowerCase();
}

/** The handles a message @mentions (an `@` at the start or after a non-word character). */
export function mentionsIn(content: string): ReadonlySet<string> {
  const handles = new Set<string>();
  for (const match of content.matchAll(/(?:^|[^\p{Letter}\p{Number}_@])@([\p{Letter}\p{Mark}\p{Number}_-]+)/gu)) {
    handles.add(mentionHandle(match[1] ?? ''));
  }
  return handles;
}

const MENTION_EXCERPT = 140;

/**
 * A `mention` notification to each participant the new message @mentions (not its author). The notifications hook
 * drops one from a person the recipient blocked or muted, or in a conversation they muted (moderation).
 */
async function notifyMentions(
  db: ChatDb,
  services: AppServices,
  conversation: ConversationRow,
  message: MessageRow,
  author: { userId: string; displayName: string },
): Promise<void> {
  const handles = mentionsIn(message.content);
  if (handles.size === 0) return;
  const people = await db
    .selectFrom('chat_participants as p')
    .innerJoin('users as u', 'u.id', 'p.user_id')
    .select(['u.id', 'u.display_name'])
    .where('p.conversation_id', '=', conversation.id)
    .where('p.user_id', '<>', author.userId)
    .execute();
  const plain = message.content.replace(/\s+/gu, ' ').trim();
  const body = plain.length > MENTION_EXCERPT ? `${plain.slice(0, MENTION_EXCERPT - 1)}…` : plain;
  const where = conversation.kind === 'direct' || conversation.title === '' ? '' : ` in ${conversation.title}`;
  for (const person of people) {
    if (!handles.has(mentionHandle(person.display_name))) continue;
    await services.hooks.notify(db, {
      userId: person.id,
      orgId: conversation.org_id,
      kind: 'mention',
      title: `${author.displayName} mentioned you${where}`,
      body,
      actorId: author.userId,
      conversationId: conversation.id,
      messageId: message.id,
    });
  }
}

async function participantIds(db: ChatDb, conversationId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('chat_participants')
    .select('user_id')
    .where('conversation_id', '=', conversationId)
    .execute();
  return rows.map((row) => row.user_id);
}

/** A message the caller wrote, not deleted (`deleted`: a deleted one answers too). */
async function ownMessage(db: ChatDb, conversationId: string, messageId: string, userId: string, deleted = false) {
  const row = await messageOr404(db, conversationId, messageId);
  if (row.deleted_at !== null && !deleted) throw notFound('The message');
  if (row.author_kind !== 'user' || row.author_id !== userId) throw forbidden('Only your own messages can change.');
  return row;
}

/** Each participant's own state in a conversation: pinned, read marker, unread count. */
async function memberStates(db: ChatDb, conversationId: string, onlyUserId?: string) {
  const rows = await db
    .selectFrom('chat_participants as p')
    .leftJoin('chat_messages as r', 'r.id', 'p.last_read_message_id')
    .select((eb) => [
      'p.user_id',
      'p.pinned',
      'p.last_read_message_id',
      eb
        .selectFrom('chat_messages as m')
        .select((inner) => inner.fn.countAll<string>().as('n'))
        .whereRef('m.conversation_id', '=', 'p.conversation_id')
        .where('m.on_path', '=', true)
        .where(sql<boolean>`m.author_id <> cast(p.user_id as text)`)
        .where((inner) =>
          inner.or([inner('r.position', 'is', null), inner('m.position', '>', inner.ref('r.position'))]),
        )
        .as('unread'),
    ])
    .where('p.conversation_id', '=', conversationId)
    .$if(onlyUserId !== undefined, (qb) => qb.where('p.user_id', '=', onlyUserId ?? ''))
    .execute();
  return rows.map((row) => ({
    userId: row.user_id,
    pinned: row.pinned,
    lastReadMessageId: row.last_read_message_id,
    unreadCount: Number(row.unread ?? 0),
  }));
}

/** People grouped by a key: one event per group of people who would get the same one. */
function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()];
}

export interface Announcer {
  readonly db: ChatDb;
  readonly services: AppServices;
  /** Who is acting (their tenant transaction reads what the event needs). */
  readonly userId: string;
}

/** `conversation.updated` with each person's own unread count, pin and read marker (`onlyUserId`: to them alone). */
export async function announceConversation(
  { db, services, userId }: Announcer,
  conversationId: string,
  onlyUserId?: string,
): Promise<void> {
  const row = await conversationOr404(db, conversationId);
  if (row.kind === 'assistant') return;
  const [view] = await conversationViews(db, [row], {
    config: services.config,
    userId,
    hooks: services.hooks,
    models: services.models,
  });
  if (view === undefined) return;
  const base = summaryOf(view);
  const states = await memberStates(db, conversationId, onlyUserId);
  for (const group of groupBy(
    states,
    (s) => `${String(s.unreadCount)}|${String(s.pinned)}|${s.lastReadMessageId ?? ''}`,
  )) {
    const [first] = group;
    if (first === undefined) continue;
    const conversation: ConversationSummary = {
      ...base,
      unreadCount: first.unreadCount,
      pinned: first.pinned,
      lastReadMessageId: first.lastReadMessageId,
    };
    await services.hooks.publishRealtime(
      db,
      { users: group.map((s) => s.userId), org: row.org_id },
      { type: 'conversation.updated', conversation },
    );
  }
}

/** `conversation.created` to the people added to it (as each of them sees it: nothing read, nothing pinned). */
export async function announceCreated({ db, services, userId }: Announcer, conversationId: string): Promise<void> {
  const row = await conversationOr404(db, conversationId);
  if (row.kind === 'assistant') return;
  const others = (await participantIds(db, row.id)).filter((id) => id !== userId);
  if (others.length === 0) return;
  const [view] = await conversationViews(db, [row], {
    config: services.config,
    userId,
    hooks: services.hooks,
    models: services.models,
  });
  if (view === undefined) return;
  const conversation: ConversationSummary = {
    ...summaryOf(view),
    unreadCount: row.message_count,
    pinned: false,
    lastReadMessageId: null,
  };
  await services.hooks.publishRealtime(
    db,
    { users: others, org: row.org_id },
    { type: 'conversation.created', conversation, createdBy: userId },
  );
}

/**
 * A message event, built from the message as each group of participants sees it (`reactedByMe` differs between
 * those who reacted and those who did not).
 */
async function announceMessage(
  { db, services }: Announcer,
  conversation: ConversationRow,
  row: MessageRow,
  build: (message: Message) => RealtimeEvent,
): Promise<void> {
  const people = await participantIds(db, conversation.id);
  const reacted = await db
    .selectFrom('chat_reactions')
    .select(['user_id', 'emoji'])
    .where('message_id', '=', row.id)
    .orderBy('emoji')
    .execute();
  const keyOf = (userId: string) =>
    reacted
      .filter((reaction) => reaction.user_id === userId)
      .map((reaction) => reaction.emoji)
      .join(' ');
  const now = services.now();
  for (const group of groupBy(people, keyOf)) {
    const [viewer] = group;
    if (viewer === undefined) continue;
    const [message] = await messageViews(db, [row], { config: services.config, userId: viewer, now });
    if (message === undefined) continue;
    await services.hooks.publishRealtime(db, { users: group, org: conversation.org_id }, build(message));
  }
}

/** Moves the caller's delivery marker up to `message` (never back) and tells the others. */
export async function markDelivered(
  announcer: Announcer,
  conversation: ConversationRow,
  message: Pick<MessageRow, 'id' | 'position'>,
): Promise<void> {
  const { db, services, userId } = announcer;
  if (conversation.kind === 'assistant') return;
  const mine = await db
    .selectFrom('chat_participants as p')
    .leftJoin('chat_messages as d', 'd.id', 'p.last_delivered_message_id')
    .select('d.position')
    .where('p.conversation_id', '=', conversation.id)
    .where('p.user_id', '=', userId)
    .executeTakeFirst();
  if (mine === undefined || (mine.position ?? 0) >= message.position) return;
  await db
    .updateTable('chat_participants')
    .set({ last_delivered_message_id: message.id })
    .where('conversation_id', '=', conversation.id)
    .where('user_id', '=', userId)
    .execute();
  await services.hooks.publishRealtime(
    db,
    { users: await participantIds(db, conversation.id), org: conversation.org_id, except: userId },
    { type: 'delivered', conversationId: conversation.id, personId: userId, messageId: message.id },
  );
}

/** The page with each person's live presence (the assistant keeps its own). */
async function withPresence<T extends Person>(services: AppServices, page: CursorPage<T>): Promise<CursorPage<T>> {
  const presence = await presenceOf(
    services,
    page.data.filter((person) => person.kind === 'user').map((person) => person.id),
  );
  return {
    ...page,
    data: page.data.map((person) => (person.kind === 'user' ? { ...person, presence: presence(person.id) } : person)),
  };
}

export function messengerRoutes(routes: Routes, services: AppServices): void {
  const { config } = services;
  const announcer = (db: ChatDb, userId: string): Announcer => ({ db, services, userId });

  routes.add(
    'listParticipants',
    { query: pageQuery, response: participantPageSchema },
    async ({ path, query, ctx }) => {
      const db = chatDb(ctx.db);
      const conversation = await conversationOr404(db, path.conversationId);
      // The people, then (in an assistant conversation) the assistant, one ordered collection.
      const everyone = sql<{
        id: string;
        kind: 'user' | 'assistant';
        display_name: string;
        sort_name: string;
        avatar_url: string | null;
        role: Participant['role'];
      }>`(
        select cast(p.user_id as text) as id, 'user' as kind, coalesce(u.display_name, 'Former member') as display_name,
               lower(coalesce(u.display_name, 'Former member')) as sort_name, u.avatar_url, p.role
          from chat_participants p left join users u on u.id = p.user_id
         where p.conversation_id = ${conversation.id}
        union all
        select ${ASSISTANT_ID}, 'assistant', ${config.ASSISTANT_NAME}, lower(${config.ASSISTANT_NAME}), null, 'member'
         where ${conversation.kind === 'assistant'}
      )`;
      const page = await keysetPage(
        query,
        [
          { ref: 'x.sort_name', kind: 'text' },
          { ref: 'x.id', kind: 'text' },
        ],
        (slice) =>
          db
            .selectFrom(everyone.as('x'))
            .selectAll()
            .where(slice.where)
            .orderBy(slice.order)
            .limit(slice.limit)
            .execute(),
        (row) => [row.sort_name, row.id],
        (row): Participant => ({
          id: row.id,
          kind: row.kind,
          displayName: row.display_name,
          avatarUrl: row.avatar_url,
          presence: row.kind === 'assistant' ? 'online' : 'offline',
          role: row.role,
        }),
      );
      return withPresence(services, page);
    },
  );

  routes.add(
    'postMessage',
    { body: postMessageRequestSchema, response: messageSchema },
    async ({ path, body, ctx }) => {
      const { userId, displayName } = signedIn(ctx);
      const db = chatDb(ctx.db);
      // Locked: of two posts at once, one follows the other.
      const conversation = await messengerConversation(db, path.conversationId, true);
      const now = services.now();
      // A retried post (same client id) answers the message it made.
      const again = await db
        .selectFrom('chat_messages')
        .selectAll()
        .where('conversation_id', '=', conversation.id)
        .where('client_message_id', '=', body.clientMessageId)
        .where('author_id', '=', userId)
        .executeTakeFirst();
      if (again !== undefined) {
        const [message] = await messageViews(db, [again], { config, userId, now });
        if (message !== undefined) return message;
      }
      const attachmentIds = [...new Set(body.attachmentIds ?? [])];
      const attachments = await attachmentsFor(db, attachmentIds);
      for (const id of attachmentIds) if (!attachments.has(id)) throw notFound('The attachment');
      if (body.content.trim() === '' && attachmentIds.length === 0) throw validation('The message is empty.');
      if (body.replyToId !== undefined) await messageOr404(db, conversation.id, body.replyToId);
      const parts: MessagePart[] | null =
        attachmentIds.length === 0
          ? null
          : [
              ...(body.content === '' ? [] : [{ type: 'text', text: body.content } as const]),
              ...attachmentIds.flatMap((id): MessagePart[] => {
                const row = attachments.get(id);
                return row === undefined ? [] : [{ type: 'attachment', attachment: attachmentView(config, row, now) }];
              }),
            ];
      const fields = {
        orgId: conversation.org_id,
        conversationId: conversation.id,
        clientMessageId: body.clientMessageId,
        role: 'user',
        authorId: userId,
        content: body.content,
        parts,
        status: 'complete',
        replyToId: body.replyToId ?? null,
        createdAt: now,
      } as const;

      let stored: MessageRow;
      let root: MessageRow | null = null;
      if (body.threadId !== undefined) {
        root = await messageOr404(db, conversation.id, body.threadId);
        if (root.thread_id !== null || !root.on_path || root.deleted_at !== null) {
          throw validation('A thread hangs off a message of the conversation itself.');
        }
        const last = await db
          .selectFrom('chat_messages')
          .select(['id', 'position'])
          .where('thread_id', '=', root.id)
          .orderBy('position', 'desc')
          .limit(1)
          .executeTakeFirst();
        stored = await insertMessage(db, {
          ...fields,
          parentId: last?.id ?? null,
          position: (last?.position ?? 0) + 1,
          threadId: root.id,
          onPath: false,
        });
      } else {
        const last = await db
          .selectFrom('chat_messages')
          .select(['id', 'position'])
          .where('conversation_id', '=', conversation.id)
          .where('on_path', '=', true)
          .orderBy('position', 'desc')
          .limit(1)
          .executeTakeFirst();
        stored = await insertMessage(db, {
          ...fields,
          parentId: last?.id ?? null,
          position: (last?.position ?? 0) + 1,
        });
        if (last !== undefined) {
          await db.updateTable('chat_messages').set({ active_child_id: stored.id }).where('id', '=', last.id).execute();
        }
        await refreshConversation(db, conversation.id, now);
        // Writing is reading: the author has seen everything up to their own message.
        await db
          .updateTable('chat_participants')
          .set({ last_read_message_id: stored.id, last_delivered_message_id: stored.id })
          .where('conversation_id', '=', conversation.id)
          .where('user_id', '=', userId)
          .execute();
      }
      for (const id of attachmentIds) {
        await addAttachmentRef(db, {
          attachmentId: id,
          orgId: conversation.org_id,
          ownerKind: 'message',
          ownerId: stored.id,
        });
      }

      const who = announcer(db, userId);
      await announceMessage(who, conversation, stored, (message) => ({ type: 'message.created', message }));
      if (root === null) await announceConversation(who, conversation.id);
      else await announceMessage(who, conversation, root, (message) => ({ type: 'message.updated', message }));
      await notifyMentions(db, services, conversation, stored, { userId, displayName });
      await services.hooks.emitEvent(db, {
        orgId: conversation.org_id,
        type: 'message.created',
        // Webhooks of the people in the conversation only.
        audience: await participantIds(db, conversation.id),
        data: {
          conversationId: conversation.id,
          messageId: stored.id,
          role: 'user',
          authorId: userId,
          text: body.content,
        },
      });
      const [message] = await messageViews(db, [stored], { config, userId, now });
      if (message === undefined) throw notFound('The message');
      return message;
    },
  );

  routes.add(
    'updateMessage',
    { body: updateMessageRequestSchema, response: messageSchema },
    async ({ path, body, ctx }) => {
      const userId = signedIn(ctx).userId;
      const db = chatDb(ctx.db);
      const conversation = await messengerConversation(db, path.conversationId);
      const row = await ownMessage(db, conversation.id, path.messageId, userId);
      const content = body.content;
      if (content.trim() === '') throw validation('The message is empty.');
      const now = services.now();
      const original = parsedParts(row.parts);
      const parts =
        original === null
          ? null
          : [{ type: 'text', text: content } as const, ...original.filter((part) => part.type !== 'text')];
      await db
        .updateTable('chat_messages')
        .set({ content, parts: parts === null ? null : JSON.stringify(parts), edited_at: now })
        .where('id', '=', row.id)
        .execute();
      const edited: MessageRow = { ...row, content, parts, edited_at: now };
      const who = announcer(db, userId);
      await announceMessage(who, conversation, edited, (message) => ({ type: 'message.updated', message }));
      await services.hooks.emitEvent(db, {
        orgId: conversation.org_id,
        type: 'message.updated',
        audience: await participantIds(db, conversation.id),
        data: { conversationId: conversation.id, messageId: row.id, text: content },
      });
      if (row.on_path && row.position === conversation.message_count) {
        await refreshConversation(db, conversation.id, null);
        await announceConversation(who, conversation.id);
      }
      const [message] = await messageViews(db, [edited], { config, userId, now });
      if (message === undefined) throw notFound('The message');
      return message;
    },
  );

  routes.add('deleteMessage', { response: deleteMessageResultSchema }, async ({ path, ctx }) => {
    const userId = signedIn(ctx).userId;
    const db = chatDb(ctx.db);
    const conversation = await messengerConversation(db, path.conversationId);
    const row = await ownMessage(db, conversation.id, path.messageId, userId, true);
    const answer = (at: Date) => ({ conversationId: conversation.id, messageId: row.id, deletedAt: at.toISOString() });
    // Deleting again answers the first deletion.
    if (row.deleted_at !== null) return answer(row.deleted_at);
    const now = services.now();
    await db
      .updateTable('chat_messages')
      .set({ deleted_at: now, content: '', parts: null, reply_to_id: null })
      .where('id', '=', row.id)
      .execute();
    await db.deleteFrom('chat_reactions').where('message_id', '=', row.id).execute();
    await dropAttachmentRefs(db, 'message', [row.id]);
    await services.hooks.publishRealtime(
      db,
      { users: await participantIds(db, conversation.id), org: conversation.org_id },
      { type: 'message.deleted', conversationId: conversation.id, messageId: row.id },
    );
    await services.hooks.emitEvent(db, {
      orgId: conversation.org_id,
      type: 'message.deleted',
      audience: await participantIds(db, conversation.id),
      data: { conversationId: conversation.id, messageId: row.id },
    });
    if (row.on_path && row.position === conversation.message_count) {
      await refreshConversation(db, conversation.id, null);
      await announceConversation(announcer(db, userId), conversation.id);
    }
    return answer(now);
  });

  routes.add(
    'setReaction',
    { body: setReactionRequestSchema, response: messageReactionsSchema },
    async ({ path, body, ctx }) => {
      const userId = signedIn(ctx).userId;
      const db = chatDb(ctx.db);
      const conversation = await messengerConversation(db, path.conversationId);
      const row = await messageOr404(db, conversation.id, path.messageId);
      if (row.deleted_at !== null) throw notFound('The message');
      const emoji = body.emoji.trim();
      if ([...graphemes.segment(emoji)].length !== 1 || emoji.length > 32 || !EMOJI.test(emoji)) {
        throw validation('A reaction is one emoji.');
      }
      if (body.reacted) {
        await db
          .insertInto('chat_reactions')
          .values({
            message_id: row.id,
            org_id: conversation.org_id,
            conversation_id: conversation.id,
            user_id: userId,
            emoji,
            created_at: services.now(),
          })
          .onConflict((oc) => oc.doNothing())
          .execute();
      } else {
        await db
          .deleteFrom('chat_reactions')
          .where('message_id', '=', row.id)
          .where('user_id', '=', userId)
          .where('emoji', '=', emoji)
          .execute();
      }
      await announceMessage(announcer(db, userId), conversation, row, (message) => ({
        type: 'reaction',
        conversationId: conversation.id,
        messageId: row.id,
        reactions: message.reactions ?? [],
      }));
      return { messageId: row.id, reactions: (await reactionSummaries(db, [row], userId)).get(row.id) ?? [] };
    },
  );

  routes.add('listThreadReplies', { query: pageQuery, response: messagePageSchema }, async ({ path, query, ctx }) => {
    const userId = signedIn(ctx).userId;
    const db = chatDb(ctx.db);
    const conversation = await conversationOr404(db, path.conversationId);
    const root = await messageOr404(db, conversation.id, path.messageId);
    const page = await keysetPage(
      query,
      [{ ref: 'position', kind: 'int' }],
      (slice) =>
        db
          .selectFrom('chat_messages')
          .selectAll()
          .where('thread_id', '=', root.id)
          .where(slice.where)
          .orderBy(slice.order)
          .limit(slice.limit)
          .execute(),
      (row) => [row.position],
      (row) => row,
    );
    return { ...page, data: await messageViews(db, page.data, { config, userId, now: services.now() }) };
  });

  routes.add(
    'markConversationRead',
    { body: markConversationReadRequestSchema, response: readStateSchema },
    async ({ path, body, ctx }) => {
      const userId = signedIn(ctx).userId;
      const db = chatDb(ctx.db);
      const conversation = await conversationOr404(db, path.conversationId);
      const message = await messageOr404(db, conversation.id, body.messageId);
      if (!message.on_path) throw validation('Read markers follow the conversation itself, not its threads.');
      const mine = await db
        .selectFrom('chat_participants as p')
        .leftJoin('chat_messages as r', 'r.id', 'p.last_read_message_id')
        .leftJoin('chat_messages as d', 'd.id', 'p.last_delivered_message_id')
        .select(['r.position as read', 'd.position as delivered'])
        .where('p.conversation_id', '=', conversation.id)
        .where('p.user_id', '=', userId)
        .executeTakeFirst();
      if (mine === undefined) throw notFound('The conversation');
      // Markers never move back; delivery is never behind reading.
      if (message.position > (mine.read ?? 0)) {
        await db
          .updateTable('chat_participants')
          .set({
            last_read_message_id: message.id,
            ...(message.position > (mine.delivered ?? 0) ? { last_delivered_message_id: message.id } : {}),
          })
          .where('conversation_id', '=', conversation.id)
          .where('user_id', '=', userId)
          .execute();
        if (conversation.kind !== 'assistant') {
          await services.hooks.publishRealtime(
            db,
            { users: await participantIds(db, conversation.id), org: conversation.org_id, except: userId },
            { type: 'read', conversationId: conversation.id, personId: userId, messageId: message.id },
          );
          await announceConversation(announcer(db, userId), conversation.id, userId);
        }
      }
      const [state] = await memberStates(db, conversation.id, userId);
      return {
        conversationId: conversation.id,
        lastReadMessageId: state?.lastReadMessageId ?? null,
        unreadCount: conversation.kind === 'assistant' ? 0 : (state?.unreadCount ?? 0),
      };
    },
  );

  routes.add('listReadMarkers', { response: readMarkersSchema }, async ({ path, ctx }) => {
    const userId = signedIn(ctx).userId;
    const db = chatDb(ctx.db);
    const conversation = await conversationOr404(db, path.conversationId);
    const rows = await db
      .selectFrom('chat_participants as p')
      .leftJoin('chat_messages as r', 'r.id', 'p.last_read_message_id')
      .leftJoin('chat_messages as d', 'd.id', 'p.last_delivered_message_id')
      .select([
        'p.user_id',
        'p.last_read_message_id',
        'p.last_delivered_message_id',
        'r.position as read',
        'd.position as delivered',
      ])
      .where('p.conversation_id', '=', conversation.id)
      .where('p.user_id', '!=', userId)
      .orderBy('p.user_id')
      .execute();
    return {
      conversationId: conversation.id,
      markers: rows.map((row) => ({
        personId: row.user_id,
        readMessageId: row.last_read_message_id,
        deliveredMessageId:
          (row.delivered ?? 0) >= (row.read ?? 0)
            ? (row.last_delivered_message_id ?? row.last_read_message_id)
            : row.last_read_message_id,
      })),
    };
  });

  // The app has one person (L.11: the members' table went with the archived orgs module): nobody else to message.
  routes.add('listContacts', { query: contactsQuery, response: contactPageSchema }, () =>
    Promise.resolve({ data: [], prevCursor: null, nextCursor: null }),
  );
}
