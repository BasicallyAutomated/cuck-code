/** The chat endpoints (src/api/contract/chat.ts): conversations, messages and their branches, models, streams. */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import * as z from 'zod';
import {
  conversationListFilterSchema,
  conversationPageSchema,
  conversationSchema,
  createConversationRequestSchema,
  deleteConversationResultSchema,
  editMessageRequestSchema,
  listModelsResultSchema,
  messagePageSchema,
  regenerateMessageRequestSchema,
  selectMessageVersionResultSchema,
  sendMessageRequestSchema,
  setMessageFeedbackRequestSchema,
  setMessageFeedbackResultSchema,
  stopMessageResultSchema,
  updateConversationRequestSchema,
} from '../../../src/api/worker/http/chat.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { pageQueryShape } from '../../../src/api/worker/schemas.ts';
import { keysetPage } from '../../core/db/paging.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { signedIn, type HandlerContext, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { dropAttachmentRefs } from '../uploads/repo.ts';
import {
  chatDb,
  conversationOr404,
  conversationViews,
  messageOr404,
  messageViews,
  pathOf,
  refreshConversation,
  showBranch,
  summaryOf,
  type ChatDb,
} from './repo.ts';
import { announceConversation, announceCreated, markDelivered } from './messenger.ts';
import { mergePicker, pooledModels } from './picker.ts';
import { recoverStaleStreams, refuseWhileStreaming, runStream, type StreamRegistry } from './stream.ts';
import { removeChatFolders, removeEngineFiles } from '../sessions/engine-files.ts';
import { trashSessionRows } from '../sessions/lifecycle.ts';
import { messageCallsOf } from '../sessions/message-calls.ts';
import { ownerOf } from '../sessions/service.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { messageCallsSchema } from '../../../src/api/worker/http/message-calls.ts';
import type { MessageCalls } from '../../../src/api/contract/index.ts';

/** A chat with no agent session yet (its first reply never started): no calls. */
const NO_CALLS: MessageCalls = {
  messageId: '',
  calls: [],
  generatedModelId: null,
  generatedModelName: null,
  askedModelId: null,
  askedModelName: null,
  mismatch: null,
  approximate: false,
  running: false,
  costUsd: null,
  unpricedCalls: 0,
};

const listConversationsQuery = z.object({ ...conversationListFilterSchema.unwrap().shape, ...pageQueryShape });
const listMessagesQuery = z.object(pageQueryShape);

/** Search words as a prefix query (`budg rev` finds "budget review"); null when nothing searchable is left. */
function prefixQuery(q: string): string | null {
  const words = q
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((word) => word !== '');
  return words.length === 0 ? null : words.map((word) => `${word}:*`).join(' & ');
}

/** SQLite's stand-in for the prefix tsquery: each word starts a word of the message (case-insensitive). */
function contentHasPrefixes(q: string) {
  const words = q
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((word) => word !== '');
  return sql<boolean>`(${sql.join(
    words.map((word) => sql`(' ' || lower(m.content)) like ${`% ${word}%`}`),
    sql` and `,
  )})`;
}

export function chatRoutes(routes: Routes, services: AppServices, registry: StreamRegistry): void {
  const { config } = services;
  const viewOne = async (db: ChatDb, ctx: HandlerContext, conversationId: string) => {
    const row = await conversationOr404(db, conversationId);
    const [view] = await conversationViews(db, [row], {
      config,
      userId: signedIn(ctx).userId,
      hooks: services.hooks,
      models: services.models,
    });
    if (view === undefined) throw notFound('The conversation');
    return view;
  };

  routes.add(
    'listConversations',
    { query: listConversationsQuery, response: conversationPageSchema },
    async ({ query, ctx }) => {
      const userId = signedIn(ctx).userId;
      const db = chatDb(ctx.db);
      const search = query.q?.trim() ?? '';
      const tsquery = search === '' ? null : prefixQuery(search);
      const like = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      // Direct conversations with someone the user blocked leave their list (the blocked person is not told).
      const blocked = [...(await services.hooks.blockedBy(userId))];
      return keysetPage(
        query,
        [
          { ref: 'c.updated_at', kind: 'timestamp' },
          { ref: 'c.id', kind: 'uuid' },
        ],
        (slice) =>
          db
            .selectFrom('chat_conversations as c')
            .selectAll('c')
            .where('c.temporary', '=', false)
            .$if(blocked.length > 0, (qb) =>
              qb.where((eb) =>
                eb.not(
                  eb.exists(
                    eb
                      .selectFrom('chat_participants as bp')
                      .select('bp.user_id')
                      .whereRef('bp.conversation_id', '=', 'c.id')
                      .where('c.kind', '=', 'direct')
                      .where('bp.user_id', 'in', blocked),
                  ),
                ),
              ),
            )
            .$if(query.kind === 'messenger', (qb) => qb.where('c.kind', '!=', 'assistant'))
            .$if(query.kind !== undefined && query.kind !== 'messenger', (qb) =>
              qb.where('c.kind', '=', query.kind as 'assistant'),
            )
            .$if(search !== '', (qb) =>
              qb.where((eb) =>
                eb.or([
                  sql<boolean>`c.title like ${like} escape '\\'`,
                  ...(tsquery === null
                    ? []
                    : [
                        eb.exists(
                          eb
                            .selectFrom('chat_messages as m')
                            .select('m.id')
                            .whereRef('m.conversation_id', '=', 'c.id')
                            // Every word is a prefix of one in the content (no full-text index on SQLite).
                            .where(contentHasPrefixes(search)),
                        ),
                      ]),
                ]),
              ),
            )
            .where(slice.where)
            .orderBy(slice.order)
            .limit(slice.limit)
            .execute(),
        (row) => [row.updated_at, row.id],
        async (row) => {
          const [view] = await conversationViews(db, [row], {
            config,
            userId,
            hooks: services.hooks,
            models: services.models,
          });
          if (view === undefined) throw notFound('The conversation');
          return summaryOf(view);
        },
      );
    },
  );

  routes.add('getConversation', { response: conversationSchema }, async ({ path, ctx }) =>
    viewOne(chatDb(ctx.db), ctx, path.conversationId),
  );

  routes.add(
    'createConversation',
    { body: createConversationRequestSchema, response: conversationSchema },
    async ({ body, ctx }) => {
      const principal = signedIn(ctx);
      const orgId = principal.org?.id;
      if (orgId === undefined) throw validation('Pick an organisation first.');
      const db = chatDb(ctx.db);
      const kind = body.kind ?? 'assistant';
      const title = body.title?.trim() ?? '';
      if (title.length > 200) throw validation('Titles can be up to 200 characters.');
      // The other people: members of this organisation (the users this request can see).
      const wanted = [...new Set(body.participantIds ?? [])].filter((id) => id !== principal.userId && isUuid(id));
      const others =
        kind === 'assistant' || wanted.length === 0
          ? []
          : await db
              .selectFrom('users')
              .select(['id', 'display_name'])
              .where('id', 'in', wanted)
              .orderBy('display_name')
              .execute();
      if (kind === 'direct') {
        const other = others[0];
        if (other === undefined) throw validation('A direct conversation needs one other member.');
        // Opened, not duplicated: the existing conversation with that person is the answer.
        const existing = await db
          .selectFrom('chat_conversations as c')
          .select('c.id')
          .where('c.kind', '=', 'direct')
          .where((eb) =>
            eb.exists(
              eb
                .selectFrom('chat_participants as p')
                .select('p.user_id')
                .whereRef('p.conversation_id', '=', 'c.id')
                .where('p.user_id', '=', other.id),
            ),
          )
          .executeTakeFirst();
        if (existing !== undefined) return viewOne(db, ctx, existing.id);
      }
      const id = randomUUID();
      const now = services.now();
      const derived =
        kind === 'assistant' ? 'New conversation' : others.map((person) => person.display_name).join(', ');
      await db
        .insertInto('chat_conversations')
        .values({
          id,
          org_id: orgId,
          owner_id: principal.userId,
          kind,
          title: title || derived || 'New conversation',
          untitled: title === '' && kind === 'assistant',
          temporary: kind === 'assistant' && body.temporary === true,
          assistant_id: kind === 'assistant' ? (body.assistantId ?? null) : null,
          space_id: kind === 'assistant' ? (body.spaceId ?? null) : null,
          preview: '',
          message_count: 0,
          input_tokens: 0,
          output_tokens: 0,
          context_tokens: 0,
          last_model: null,
          created_at: now,
          updated_at: now,
        })
        .execute();
      await db
        .insertInto('chat_participants')
        .values({
          conversation_id: id,
          org_id: orgId,
          user_id: principal.userId,
          role: 'owner',
          pinned: false,
          last_read_message_id: null,
        })
        .execute();
      for (const other of kind === 'direct' ? others.slice(0, 1) : others) {
        await db
          .insertInto('chat_participants')
          .values({
            conversation_id: id,
            org_id: orgId,
            user_id: other.id,
            role: 'member',
            pinned: false,
            last_read_message_id: null,
          })
          .execute();
      }
      await announceCreated({ db, services, userId: principal.userId }, id);
      await services.hooks.emitEvent(db, {
        orgId,
        type: 'conversation.created',
        // The people in it: the creator and whoever they added.
        audience: [principal.userId, ...(kind === 'direct' ? others.slice(0, 1) : others).map((other) => other.id)],
        data: { conversation: { id, title: title || derived || 'New conversation' }, createdBy: principal.userId },
      });
      return viewOne(db, ctx, id);
    },
  );

  routes.add(
    'listMessages',
    { query: listMessagesQuery, response: messagePageSchema },
    async ({ path, query, ctx }) => {
      const db = chatDb(ctx.db);
      const conversation = await conversationOr404(db, path.conversationId);
      const userId = signedIn(ctx).userId;
      const now = services.now();
      const page = await keysetPage(
        query,
        [{ ref: 'position', kind: 'int' }],
        (slice) =>
          db
            .selectFrom('chat_messages')
            .selectAll()
            .where('conversation_id', '=', conversation.id)
            .where('on_path', '=', true)
            .where(slice.where)
            .orderBy(slice.order)
            .limit(slice.limit)
            .execute(),
        (row) => [row.position],
        (row) => row,
      );
      // The newest message of the page reached one of the reader's devices (a delivery receipt for the others).
      const newest = page.data.at(-1);
      if (newest !== undefined) await markDelivered({ db, services, userId }, conversation, newest);
      return { ...page, data: await messageViews(db, page.data, { config, userId, now }) };
    },
  );

  routes.add('listModels', { response: listModelsResultSchema }, async ({ ctx }) => {
    // The vendors' lists, read at start (a stale one is asked again in the background): the first answer after a
    // boot waits for them, briefly, so the picker opens on every model the keys can use.
    await services.models.ready?.();
    const gateway = {
      models: services.models.models.map((model) => ({
        id: model.id,
        name: model.name,
        description: model.description,
        tags: model.tags,
        available: model.available,
        ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
      })),
      defaultModelId: services.models.defaultModelId,
    };
    // Then what the person's own AI accounts can pay for (./picker.ts).
    return mergePicker(gateway, await pooledModels(ctx, services), services.config.LLM_MODELS);
  });

  routes.add(
    'updateConversation',
    { body: updateConversationRequestSchema, response: conversationSchema },
    async ({ path, body, ctx }) => {
      const userId = signedIn(ctx).userId;
      const db = chatDb(ctx.db);
      const row = await conversationOr404(db, path.conversationId);
      const title = body.title?.trim();
      if (title === '') throw validation('The title is empty.');
      if (title !== undefined && title.length > 200) throw validation('Titles can be up to 200 characters.');
      if (title !== undefined) {
        await db.updateTable('chat_conversations').set({ title, untitled: false }).where('id', '=', row.id).execute();
      }
      if (body.pinned !== undefined) {
        await db
          .updateTable('chat_participants')
          .set({ pinned: body.pinned })
          .where('conversation_id', '=', row.id)
          .where('user_id', '=', userId)
          .execute();
      }
      // A new title reaches everyone in it; a pin is the person's own.
      if (title !== undefined || body.pinned !== undefined) {
        await announceConversation({ db, services, userId }, row.id, title === undefined ? userId : undefined);
      }
      return viewOne(db, ctx, row.id);
    },
  );

  routes.add('deleteConversation', { response: deleteConversationResultSchema }, async ({ path, ctx }) => {
    const userId = signedIn(ctx).userId;
    const db = chatDb(ctx.db);
    const row = await conversationOr404(db, path.conversationId);
    if (row.kind !== 'assistant' && row.owner_id !== userId)
      throw forbidden('Only its creator deletes a conversation.');
    const streaming = await db
      .selectFrom('chat_messages')
      .select('id')
      .where('conversation_id', '=', row.id)
      .where('status', '=', 'streaming')
      .execute();
    for (const message of streaming) registry.cancel(message.id);
    const messages = await db.selectFrom('chat_messages').select('id').where('conversation_id', '=', row.id).execute();
    // Attachments live in the uploads module (local mode: once it joins, L.7).
    if (moduleRuns(services, 'uploads')) {
      await dropAttachmentRefs(
        db,
        'message',
        messages.map((message) => message.id),
      );
    }
    await db.deleteFrom('chat_conversations').where('id', '=', row.id).execute();
    // Its session goes to the Trash with it (../sessions/lifecycle.ts): never left open to show up again under Code ›
    // Chats, restorable there for 30 days, then purged. Its Claude Code turns' attachments go now.
    if (row.agent_session_id !== null) {
      if (moduleRuns(services, 'sessions')) await trashSessionRows(ctx.db, row.agent_session_id, services.now());
      await removeEngineFiles(services, [row.agent_session_id]);
      // A projectless chat's own Claude Code folder (./sessions/engine-files.ts) goes too.
      await removeChatFolders(services, [row.agent_session_id]);
    }
    return { id: row.id };
  });

  routes.add(
    'setMessageFeedback',
    { body: setMessageFeedbackRequestSchema, response: setMessageFeedbackResultSchema },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const db = chatDb(ctx.db);
      await conversationOr404(db, path.conversationId);
      const message = await messageOr404(db, path.conversationId, path.messageId);
      if (message.role !== 'assistant') throw validation('Only replies take feedback.');
      const reason = body.value === 'down' ? (body.reason?.trim() ?? '').slice(0, 1000) || null : null;
      if (body.value === null) {
        await db
          .deleteFrom('chat_feedback')
          .where('message_id', '=', message.id)
          .where('user_id', '=', principal.userId)
          .execute();
      } else {
        await db
          .insertInto('chat_feedback')
          .values({
            message_id: message.id,
            org_id: message.org_id,
            user_id: principal.userId,
            value: body.value,
            reason,
          })
          .onConflict((oc) => oc.columns(['message_id', 'user_id']).doUpdateSet({ value: body.value ?? 'up', reason }))
          .execute();
      }
      return { messageId: message.id, value: body.value, reason };
    },
  );

  routes.add('selectMessageVersion', { response: selectMessageVersionResultSchema }, async ({ path, ctx }) => {
    const userId = signedIn(ctx).userId;
    const db = chatDb(ctx.db);
    const conversation = await conversationOr404(db, path.conversationId);
    const message = await messageOr404(db, conversation.id, path.messageId);
    await refuseWhileStreaming(db, services, conversation.id);
    await showBranch(db, message);
    const now = services.now();
    await refreshConversation(db, conversation.id, now);
    const path_ = await pathOf(db, conversation.id);
    const shown = path_.filter((row) => row.position >= message.position);
    return {
      messages: await messageViews(db, shown, { config, userId, now }),
      messageCount: path_.length,
    };
  });

  // A reply's AI calls (its info line): those of the chat's agent session's turn this message is the reply of.
  routes.add('getMessageCalls', { db: 'system', response: messageCallsSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    if (!isUuid(path.messageId)) throw notFound('The message');
    const conversation = await withTenant(services.db, ownerOf(principal), (trx) =>
      conversationOr404(chatDb(trx), path.conversationId),
    );
    // A chat's assistant message id IS its turn's reply id (../sessions/service.ts › `reply`).
    if (conversation.agent_session_id === null) return { ...NO_CALLS, messageId: path.messageId };
    return messageCallsOf(services, principal, conversation.agent_session_id, path.messageId);
  });

  routes.add('cancelMessage', { response: null }, async ({ path, ctx }) => {
    const db = chatDb(ctx.db);
    const conversation = await conversationOr404(db, path.conversationId);
    const message = await messageOr404(db, conversation.id, path.messageId);
    // Already finished: nothing to stop (the client takes `conflict` as "it ended on its own").
    if (message.status !== 'streaming') throw conflict('This reply is not streaming.');
    await stopReply(db, conversation.id, message.id);
    return null;
  });

  // The same stop by the reply's id, for a page that does not follow its stream (opened mid-reply, or it dropped).
  routes.add('stopMessage', { response: stopMessageResultSchema }, async ({ path, ctx }) => {
    const db = chatDb(ctx.db);
    const conversation = await conversationOr404(db, path.conversationId);
    const message = await messageOr404(db, conversation.id, path.messageId);
    // Already finished: nothing to stop, and nothing wrong (it ended on its own).
    if (message.status !== 'streaming') return { messageId: message.id, stopped: false };
    await stopReply(db, conversation.id, message.id);
    return { messageId: message.id, stopped: true };
  });

  /** Flags the reply (its runner stops the turn at its next boundary), and ends it now if no runner is left. */
  async function stopReply(db: ChatDb, conversationId: string, messageId: string): Promise<void> {
    await db.updateTable('chat_messages').set({ cancel_requested: true }).where('id', '=', messageId).execute();
    registry.cancel(messageId);
    // No runner left to see the flag (its process died): stored as stopped now.
    await recoverStaleStreams(db, services, conversationId);
  }

  routes.stream('sendMessage', { body: sendMessageRequestSchema }, async ({ path, body, ctx, open }) => {
    await runStream(
      services,
      registry,
      ctx,
      {
        kind: 'send',
        conversationId: path.conversationId,
        clientMessageId: body.clientMessageId,
        assistantClientMessageId: body.assistantClientMessageId,
        content: body.content,
        attachmentIds: body.attachmentIds ?? [],
        ...(body.replyToId === undefined ? {} : { replyToId: body.replyToId }),
        ...(body.modelId === undefined ? {} : { modelId: body.modelId }),
      },
      open,
    );
  });

  routes.stream('regenerateMessage', { body: regenerateMessageRequestSchema }, async ({ path, body, ctx, open }) => {
    await runStream(
      services,
      registry,
      ctx,
      {
        kind: 'regenerate',
        conversationId: path.conversationId,
        messageId: path.messageId,
        assistantClientMessageId: body.assistantClientMessageId,
        ...(body.modelId === undefined ? {} : { modelId: body.modelId }),
      },
      open,
    );
  });

  routes.stream('editMessage', { body: editMessageRequestSchema }, async ({ path, body, ctx, open }) => {
    await runStream(
      services,
      registry,
      ctx,
      {
        kind: 'edit',
        conversationId: path.conversationId,
        messageId: path.messageId,
        clientMessageId: body.clientMessageId,
        assistantClientMessageId: body.assistantClientMessageId,
        content: body.content,
        ...(body.modelId === undefined ? {} : { modelId: body.modelId }),
      },
      open,
    );
  });
}
