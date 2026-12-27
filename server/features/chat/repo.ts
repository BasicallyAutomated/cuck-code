/**
 * The chat module's tables (./migrations), the contract views of a conversation and a message, and the message
 * tree's queries: the shown branch (`on_path`), a message's versions (its siblings), switching branches.
 */
import { sql, type Generated, type Kysely, type Selectable } from 'kysely';
import { withoutCitationMarkers } from '@cuckcode/memory';
import type {
  ApiErrorBody,
  Conversation,
  ConversationKind,
  ConversationSummary,
  Message,
  MessagePart,
  Participant,
  PermissionMode,
  ReactionSummary,
  ThreadSummary,
} from '../../../src/api/contract/index.ts';
import type { ServerConfig } from '../../core/config.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { ComposedHooks } from '../../core/module.ts';
import type { ModelGateway } from '../../core/llm/gateway.ts';
import { notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { IdentityTables } from '../../core/db/identity.ts';
import { signedUrl, type UploadsTables } from '../uploads/repo.ts';

/** The assistant's participant id (one assistant per conversation, today). */
export const ASSISTANT_ID = 'assistant';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type ChatTables = {
  chat_conversations: {
    id: string;
    org_id: string;
    owner_id: string | null;
    kind: ConversationKind;
    title: string;
    untitled: boolean;
    temporary: boolean;
    assistant_id: string | null;
    space_id: string | null;
    preview: string;
    message_count: number;
    input_tokens: string | number;
    output_tokens: string | number;
    context_tokens: string | number;
    last_model: string | null;
    /** False: this chat neither reads nor adds memories (./context.ts). */
    use_memory: Generated<boolean>;
    /** The knowledge bases this chat searches (../knowledge-bases). */
    knowledge_base_ids: Generated<readonly string[]>;
    /** The agent session the replies run in (./agent.ts, migrations/0005); null until the first reply. */
    agent_session_id: Generated<string | null>;
    /** The approval mode the agent works in (migrations/0005): Ask first by default. */
    agent_mode: Generated<PermissionMode>;
    created_at: Date;
    updated_at: Date;
  };
  chat_participants: {
    conversation_id: string;
    org_id: string;
    user_id: string;
    role: 'owner' | 'admin' | 'member';
    pinned: boolean;
    last_read_message_id: string | null;
    /** migrations/0003: the newest message that reached one of their devices. */
    last_delivered_message_id: Generated<string | null>;
  };
  chat_messages: {
    id: string;
    org_id: string;
    conversation_id: string;
    parent_id: string | null;
    active_child_id: string | null;
    on_path: boolean;
    position: number;
    client_message_id: string | null;
    role: 'user' | 'assistant';
    author_kind: 'user' | 'assistant' | 'system';
    author_id: string;
    content: string;
    parts: string | readonly MessagePart[] | null;
    status: Message['status'];
    error: string | ApiErrorBody | null;
    model: string | null;
    replaces_message_id: string | null;
    reply_to_id: string | null;
    edited_at: Date | null;
    input_tokens: number | null;
    output_tokens: number | null;
    cancel_requested: boolean;
    created_at: Date;
    /** A streaming reply's heartbeat (migrations/0002); null otherwise. */
    stream_seen_at: Date | null;
    /** A thread reply's root (migrations/0003); null on the timeline. */
    thread_id: string | null;
    /** A deleted message's tombstone time (migrations/0003). */
    deleted_at: Date | null;
  };
  chat_feedback: {
    message_id: string;
    org_id: string;
    user_id: string;
    value: 'up' | 'down';
    reason: string | null;
  };
  chat_reactions: {
    message_id: string;
    org_id: string;
    conversation_id: string;
    user_id: string;
    emoji: string;
    created_at: Date;
  };
};

export type ChatDb = Kysely<CoreTables & IdentityTables & UploadsTables & ChatTables>;

export const chatDb = (db: Kysely<CoreTables>): ChatDb =>
  db.$extendTables<IdentityTables & UploadsTables & ChatTables>();

export type ConversationRow = Selectable<ChatTables['chat_conversations']>;
export type MessageRow = ChatTables['chat_messages'];

const json = <T>(value: string | T | null): T | null =>
  value === null ? null : typeof value === 'string' ? (JSON.parse(value) as T) : value;

/** A conversation the caller takes part in (row-level security), or `not_found`; `lock`: FOR UPDATE. */
export async function conversationOr404(db: ChatDb, conversationId: string, _lock = false): Promise<ConversationRow> {
  if (!isUuid(conversationId)) throw notFound('The conversation');
  const row = await db
    .selectFrom('chat_conversations')
    .selectAll()
    .where('id', '=', conversationId)
    // SQLite has one writer and no row locks: the transaction itself holds the row.
    .executeTakeFirst();
  if (row === undefined) throw notFound('The conversation');
  return row;
}

export async function messageOr404(db: ChatDb, conversationId: string, messageId: string): Promise<MessageRow> {
  if (!isUuid(messageId)) throw notFound('The message');
  const row = await db
    .selectFrom('chat_messages')
    .selectAll()
    .where('id', '=', messageId)
    .where('conversation_id', '=', conversationId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The message');
  return row;
}

// ── conversations ───────────────────────────────────────────────────────────────────────────────────────

export interface ConversationContext {
  readonly config: ServerConfig;
  readonly userId: string;
  /** Who is online (participants' presence); without it everyone but the assistant is `offline`. */
  readonly hooks?: Pick<ComposedHooks, 'onlineUsers'>;
  /** The model catalog: an assistant chat's context meter reads its model's own window (else the default model's). */
  readonly models?: Pick<ModelGateway, 'find' | 'defaultModelId'>;
}

/** When neither the chat's model nor the default model says its window (an unknown, unpinned model). */
export const FALLBACK_CONTEXT_WINDOW = 128_000;

/** The context window of the model a chat last used, else of the default model, else the fallback. */
export function contextWindowFor(
  models: Pick<ModelGateway, 'find' | 'defaultModelId'> | undefined,
  lastModel: string | null,
): number {
  const own = lastModel === null ? undefined : models?.find(lastModel)?.contextWindow;
  return (
    own ??
    (models === undefined ? undefined : models.find(models.defaultModelId)?.contextWindow) ??
    FALLBACK_CONTEXT_WINDOW
  );
}

/** The participants of `ids`, by conversation: the people (users), then the assistant in assistant chats. */
async function participantsOf(
  db: ChatDb,
  rows: readonly ConversationRow[],
  config: ServerConfig,
  hooks: Pick<ComposedHooks, 'onlineUsers'> | undefined,
) {
  const ids = rows.map((row) => row.id);
  const people =
    ids.length === 0
      ? []
      : await db
          .selectFrom('chat_participants as p')
          .leftJoin('users as u', 'u.id', 'p.user_id')
          .select(['p.conversation_id', 'p.user_id', 'p.role', 'u.display_name', 'u.avatar_url'])
          .where('p.conversation_id', 'in', ids)
          .orderBy('p.conversation_id')
          .orderBy('p.role')
          .orderBy('p.user_id')
          .execute();
  const online =
    // Inside a transaction (SQLite's ONE connection) the presence read on the system handle would wait forever: the
    // one person's own presence is all it could answer, so it is left out there.
    hooks === undefined || db.isTransaction
      ? new Set<string>()
      : await hooks.onlineUsers([...new Set(people.map((p) => p.user_id))]);
  const byConversation = new Map<string, Participant[]>();
  for (const person of people) {
    const list = byConversation.get(person.conversation_id) ?? [];
    list.push({
      id: person.user_id,
      kind: 'user',
      displayName: person.display_name ?? 'Former member',
      avatarUrl: person.avatar_url,
      presence: online.has(person.user_id) ? 'online' : 'offline',
      role: person.role,
    });
    byConversation.set(person.conversation_id, list);
  }
  for (const row of rows) {
    if (row.kind !== 'assistant') continue;
    const list = byConversation.get(row.id) ?? [];
    list.push({
      id: ASSISTANT_ID,
      kind: 'assistant',
      displayName: config.ASSISTANT_NAME,
      avatarUrl: null,
      presence: 'online',
      role: 'member',
    });
    byConversation.set(row.id, list);
  }
  return byConversation;
}

/** The caller's own state in each conversation (pinned, last read) and its unread counts. */
async function memberStateOf(db: ChatDb, rows: readonly ConversationRow[], userId: string) {
  const ids = rows.filter((row) => row.kind !== 'assistant').map((row) => row.id);
  const all = rows.map((row) => row.id);
  const states =
    all.length === 0
      ? []
      : await db
          .selectFrom('chat_participants as p')
          .leftJoin('chat_messages as r', 'r.id', 'p.last_read_message_id')
          .select((eb) => [
            'p.conversation_id',
            'p.pinned',
            'p.last_read_message_id',
            eb
              .selectFrom('chat_messages as m')
              .select((inner) => inner.fn.countAll<string>().as('n'))
              .whereRef('m.conversation_id', '=', 'p.conversation_id')
              .where('m.on_path', '=', true)
              .where('m.author_id', '!=', userId)
              .where((inner) =>
                inner.or([inner('r.position', 'is', null), inner('m.position', '>', inner.ref('r.position'))]),
              )
              .as('unread'),
          ])
          .where('p.conversation_id', 'in', all)
          .where('p.user_id', '=', userId)
          .execute();
  return new Map(
    states.map((state) => [
      state.conversation_id,
      {
        pinned: state.pinned,
        lastReadMessageId: state.last_read_message_id,
        unread: ids.includes(state.conversation_id) ? Number(state.unread ?? 0) : 0,
      },
    ]),
  );
}

/** A stored preview as a person reads it: no memory citation markers, whitespace collapsed. */
export function readablePreview(stored: string): string {
  return stored.includes('[m:') ? withoutCitationMarkers(stored).replace(/\s+/g, ' ').trim() : stored;
}

export async function conversationViews(
  db: ChatDb,
  rows: readonly ConversationRow[],
  context: ConversationContext,
): Promise<Conversation[]> {
  const participants = await participantsOf(db, rows, context.config, context.hooks);
  const states = await memberStateOf(db, rows, context.userId);
  const imported = await importedSessions(db, rows);
  return rows.map((row) => {
    const state = states.get(row.id);
    const assistant = row.kind === 'assistant';
    const summary: ConversationSummary = {
      id: row.id,
      kind: row.kind,
      title: row.title,
      // Cleaned when READ too: a preview stored before the write-side strip kept its `[m:ID]` markers until the
      // conversation changed again (the Search palette showed them, 2026-11-19).
      preview: readablePreview(row.preview),
      updatedAt: row.updated_at.toISOString(),
      messageCount: row.message_count,
      participants: participants.get(row.id) ?? [],
      unreadCount: assistant ? 0 : (state?.unread ?? 0),
      pinned: state?.pinned ?? false,
      lastReadMessageId: state?.lastReadMessageId ?? null,
      ...sessionView(row, imported.get(row.id)),
    };
    return {
      ...summary,
      createdAt: row.created_at.toISOString(),
      ...(row.temporary ? { temporary: true } : {}),
      ...(row.assistant_id === null ? {} : { assistantId: row.assistant_id }),
      ...(row.space_id === null ? {} : { spaceId: row.space_id }),
      ...(assistant
        ? {
            usage: {
              contextTokens: Number(row.context_tokens),
              contextWindow: contextWindowFor(context.models, row.last_model),
              inputTokens: Number(row.input_tokens),
              outputTokens: Number(row.output_tokens),
              costMicros: null,
              currency: 'USD',
            },
          }
        : {}),
    };
  });
}

/** A conversation's session (`ConversationSummary.session`): the one it was brought into, else its replies' one. */
function sessionView(row: ConversationRow, importedTo: string | undefined): Pick<ConversationSummary, 'session'> {
  if (row.kind !== 'assistant') return {};
  if (importedTo !== undefined) return { session: { id: importedTo, imported: true } };
  return row.agent_session_id === null ? {} : { session: { id: row.agent_session_id, imported: false } };
}

/**
 * The sessions `rows` were brought into (../sessions/chat-import.ts, `agent_session_imports`), by conversation. That
 * table is the sessions module's: a build without it has none, and none were brought in.
 */
async function importedSessions(db: ChatDb, rows: readonly ConversationRow[]): Promise<Map<string, string>> {
  const ids = rows.filter((row) => row.kind === 'assistant').map((row) => row.id);
  if (ids.length === 0) return new Map();
  try {
    const found = await db
      .$extendTables<{ agent_session_imports: { source_kind: string; source_id: string; session_id: string } }>()
      .selectFrom('agent_session_imports')
      .select(['source_id', 'session_id'])
      .where('source_kind', '=', 'chat')
      .where('source_id', 'in', ids)
      .execute();
    return new Map(found.map((one) => [one.source_id, one.session_id]));
  } catch {
    return new Map(); // no such table: the sessions module does not run here
  }
}

/** A summary is the conversation without its detail fields. */
export function summaryOf(conversation: Conversation): ConversationSummary {
  const { createdAt: _c, temporary: _t, assistantId: _a, spaceId: _s, usage: _u, ...summary } = conversation;
  return summary;
}

// ── messages ────────────────────────────────────────────────────────────────────────────────────────────

/** Attachment parts carry a fresh signed link (the stored one may have expired). */
function freshParts(parts: readonly MessagePart[] | null, config: ServerConfig, now: Date): MessagePart[] | null {
  if (parts === null) return null;
  return parts.map((part) =>
    part.type === 'attachment' && part.attachment.url !== null
      ? { ...part, attachment: { ...part.attachment, url: signedUrl(config, part.attachment.id, now) } }
      : part,
  );
}

export interface MessageViewContext {
  readonly config: ServerConfig;
  readonly userId: string;
  readonly now: Date;
}

/** A deleted message keeps its place: no text, parts, reactions or quote. */
function tombstoneView(row: MessageRow): Message {
  return {
    id: row.id,
    ...(row.client_message_id === null ? {} : { clientMessageId: row.client_message_id }),
    conversationId: row.conversation_id,
    role: row.role,
    content: '',
    status: row.status,
    position: row.position,
    createdAt: row.created_at.toISOString(),
    author: { kind: row.author_kind, id: row.author_id },
    ...(row.parent_id === null ? {} : { parentId: row.parent_id }),
    ...(row.thread_id === null ? {} : { threadId: row.thread_id }),
    deletedAt: (row.deleted_at ?? row.created_at).toISOString(),
  };
}

/** The threads hanging off `rows` (timeline messages with replies): how many, and when the last came. */
async function threadSummaries(db: ChatDb, rows: readonly MessageRow[]): Promise<Map<string, ThreadSummary>> {
  const roots = rows.filter((row) => row.thread_id === null).map((row) => row.id);
  if (roots.length === 0) return new Map();
  const counted = await db
    .selectFrom('chat_messages')
    .select((eb) => ['thread_id', eb.fn.countAll<string>().as('n'), eb.fn.max('created_at').as('last')])
    .where('thread_id', 'in', roots)
    .groupBy('thread_id')
    .execute();
  return new Map(
    counted.flatMap((row) =>
      row.thread_id === null
        ? []
        : [[row.thread_id, { replyCount: Number(row.n), lastReplyAt: row.last.toISOString() }]],
    ),
  );
}

/** Each message's reactions, most used first (ties: the first used first). */
export async function reactionSummaries(
  db: ChatDb,
  rows: readonly Pick<MessageRow, 'id'>[],
  userId: string,
): Promise<Map<string, ReactionSummary[]>> {
  if (rows.length === 0) return new Map();
  const grouped = await db
    .selectFrom('chat_reactions')
    .select((eb) => [
      'message_id',
      'emoji',
      eb.fn.countAll<string>().as('n'),
      eb.fn.min('created_at').as('first'),
      // Portable: the old hosted database has bool_or, SQLite does not.
      sql<number | string>`sum(case when user_id = ${userId} then 1 else 0 end)`.as('mine'),
    ])
    .where(
      'message_id',
      'in',
      rows.map((row) => row.id),
    )
    .groupBy(['message_id', 'emoji'])
    .execute();
  const byMessage = new Map<string, (ReactionSummary & { first: number })[]>();
  for (const row of grouped) {
    const list = byMessage.get(row.message_id) ?? [];
    // An aggregate has no declared type on SQLite: `min(created_at)` comes back as its ISO text there.
    const first = row.first instanceof Date ? row.first : new Date(String(row.first));
    list.push({ emoji: row.emoji, count: Number(row.n), reactedByMe: Number(row.mine) > 0, first: first.getTime() });
    byMessage.set(row.message_id, list);
  }
  return new Map(
    [...byMessage].map(([id, list]) => [
      id,
      list
        .sort((a, b) => b.count - a.count || a.first - b.first)
        .map(({ emoji, count, reactedByMe }) => ({ emoji, count, reactedByMe })),
    ]),
  );
}

/** The contract views of `rows`, with their versions (siblings) and the caller's feedback. */
export async function messageViews(
  db: ChatDb,
  rows: readonly MessageRow[],
  context: MessageViewContext,
): Promise<Message[]> {
  if (rows.length === 0) return [];
  const conversationId = rows[0]?.conversation_id ?? '';
  const parents = [...new Set(rows.map((row) => row.parent_id))];
  const nonNull = parents.filter((parent): parent is string => parent !== null);
  const siblings = await db
    .selectFrom('chat_messages')
    .select(['id', 'parent_id'])
    .where('conversation_id', '=', conversationId)
    // Versions are the timeline's (a thread's replies are never versions of anything).
    .where('thread_id', 'is', null)
    .where((eb) =>
      eb.or([
        ...(nonNull.length === 0 ? [] : [eb('parent_id', 'in', nonNull)]),
        ...(parents.includes(null) ? [eb('parent_id', 'is', null)] : []),
      ]),
    )
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const byParent = new Map<string | null, string[]>();
  for (const sibling of siblings) {
    const list = byParent.get(sibling.parent_id) ?? [];
    list.push(sibling.id);
    byParent.set(sibling.parent_id, list);
  }
  const feedback = await db
    .selectFrom('chat_feedback')
    .select(['message_id', 'value', 'reason'])
    .where(
      'message_id',
      'in',
      rows.map((row) => row.id),
    )
    .where('user_id', '=', context.userId)
    .execute();
  const ratings = new Map(feedback.map((row) => [row.message_id, row]));
  const threads = await threadSummaries(db, rows);
  const reactions = await reactionSummaries(db, rows, context.userId);
  return rows.map((row) => {
    if (row.deleted_at !== null) return tombstoneView(row);
    const versions = row.thread_id === null ? (byParent.get(row.parent_id) ?? [row.id]) : [row.id];
    const parts = freshParts(json<readonly MessagePart[]>(row.parts), context.config, context.now);
    const error = json<ApiErrorBody>(row.error);
    const rating = ratings.get(row.id);
    const thread = threads.get(row.id);
    const reacted = reactions.get(row.id);
    return {
      id: row.id,
      ...(row.client_message_id === null ? {} : { clientMessageId: row.client_message_id }),
      conversationId: row.conversation_id,
      role: row.role,
      content: row.content,
      status: row.status,
      position: row.position,
      createdAt: row.created_at.toISOString(),
      ...(row.replaces_message_id === null ? {} : { replacesMessageId: row.replaces_message_id }),
      ...(error === null ? {} : { error }),
      author: { kind: row.author_kind, id: row.author_id },
      ...(parts === null || parts.length === 0 ? {} : { parts }),
      ...(row.edited_at === null ? {} : { editedAt: row.edited_at.toISOString() }),
      ...(row.parent_id === null ? {} : { parentId: row.parent_id }),
      ...(versions.length > 1 ? { versions: { ids: versions, index: versions.indexOf(row.id) } } : {}),
      ...(row.reply_to_id === null ? {} : { replyToId: row.reply_to_id }),
      ...(row.thread_id === null ? {} : { threadId: row.thread_id }),
      ...(thread === undefined ? {} : { thread }),
      ...(reacted === undefined ? {} : { reactions: reacted }),
      ...(row.model === null ? {} : { model: row.model }),
      ...(rating === undefined ? {} : { feedback: { value: rating.value, reason: rating.reason } }),
      ...(row.input_tokens === null || row.output_tokens === null
        ? {}
        : { usage: { inputTokens: row.input_tokens, outputTokens: row.output_tokens, costMicros: null } }),
    };
  });
}

/** The shown branch, oldest first. */
export async function pathOf(db: ChatDb, conversationId: string): Promise<MessageRow[]> {
  return db
    .selectFrom('chat_messages')
    .selectAll()
    .where('conversation_id', '=', conversationId)
    .where('on_path', '=', true)
    .orderBy('position')
    .execute();
}

/**
 * Shows the branch through `messageId`: it replaces whatever was shown from its position on, then each message's
 * remembered reply (`active_child_id`) is followed down. Its parent remembers it as the chosen reply.
 */
export async function showBranch(
  db: ChatDb,
  message: Pick<MessageRow, 'id' | 'conversation_id' | 'parent_id' | 'position'>,
) {
  await db
    .updateTable('chat_messages')
    .set({ on_path: false })
    .where('conversation_id', '=', message.conversation_id)
    .where('position', '>=', message.position)
    .where('on_path', '=', true)
    .execute();
  if (message.parent_id !== null) {
    await db
      .updateTable('chat_messages')
      .set({ active_child_id: message.id })
      .where('id', '=', message.parent_id)
      .execute();
  }
  await sql`
    with recursive branch (id) as (
      select ${message.id}
      union all
      select m.active_child_id from chat_messages m join branch b on m.id = b.id where m.active_child_id is not null
    )
    update chat_messages set on_path = true where id in (select id from branch)
  `.execute(db);
}

/** Recounts a conversation's shown messages and its preview (the last shown message's first line). */
export async function refreshConversation(db: ChatDb, conversationId: string, now: Date | null): Promise<void> {
  const last = await db
    .selectFrom('chat_messages')
    .select(['content', 'position'])
    .where('conversation_id', '=', conversationId)
    .where('on_path', '=', true)
    .orderBy('position', 'desc')
    .limit(1)
    .executeTakeFirst();
  await db
    .updateTable('chat_conversations')
    .set({
      message_count: last?.position ?? 0,
      preview: withoutCitationMarkers(last?.content ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140),
      ...(now === null ? {} : { updated_at: now }),
    })
    .where('id', '=', conversationId)
    .execute();
}
