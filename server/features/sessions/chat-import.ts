/**
 * The Chat tab's conversations brought into sessions (one chat, step 14e; re-typed from 70efbef2c/4c015535c). Run by
 * hand (`server/scripts/chat-import.ts`, a dry run first; never on a timer): the Chat tab goes on sessions in step 15,
 * and until then the old Chat-tab path keeps working beside an imported session (../chat/agent.ts names imported turns
 * by their ids). Each assistant conversation of the chat store (`chat_conversations` / `chat_messages`) joins a session:
 *
 *  1. the agent session its replies already ran in (`agent_session_id`, still its owner's), else a new projectless chat
 *     of its owner (a chat from before the agent, or one whose session is gone);
 *  2. its settings: the title, the pin, the approval mode (a new session's), its assistant, knowledge bases and memory
 *     switch (./turn-context.ts);
 *  3. its turns (./chat-import-plan.ts): a reply that ran as a turn is that turn; every other reply, and words nothing
 *     answered, become turns made from the chat's words; edits and regenerates are versions (‹ 1/2 ›, ./versions.ts),
 *     the branch on show is the conversation; the person's thumbs go with the reply (./turn-feedback.ts);
 *  4. its attachments: each file the person attached is also the turn's (`attachment_refs` owner `turn`);
 *  5. a conversation that named no session (or a gone one) names its new session.
 *
 * SAFE: the dry run (`dryRun`) reads only and reports what each conversation would become. Nothing of the chat store is
 * deleted or rewritten but `agent_session_id` where it named no live session. Idempotent: a made turn's id is the chat
 * message's and is written once, a turn's place is set again to the same values, and a conversation is imported again
 * only when it changed since (`agent_session_imports.source_updated_at`). Temporary chats are left (they expire).
 * A reply's documents and apps (the canvas's cards) and its sources (`citation` parts) are kept on its turn
 * (./turn-parts.ts); the parts a turn cannot show (legacy `source` parts, generated images) are counted in the report,
 * not carried.
 */
import type { Kysely } from 'kysely';
import { principalFor } from '../../core/auth/person.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { yieldToEventLoop } from '../../core/jobs/yield.ts';
import type { AppServices } from '../../core/module.ts';
import { planChatImport, type ChatImportMessage } from './chat-import-plan.ts';
import { placeTurn } from './chat-import-turns.ts';
import { chatsContainerOf } from './projectless-runtime.ts';
import { runStartsOf } from './run-starts.ts';
import { startSession } from './service.ts';
import { ROOT_TURN, sessionsDb } from './store.ts';
import { knowledgeBaseIdsOf } from './turn-context.ts';
import { TURN_OWNER } from './turn-attachments.ts';
import { keptParts, setTurnParts } from './turn-parts.ts';

/** Turns written per transaction. */
const TURNS_PER_WRITE = 100;
/** Reply parts the Chat tab draws that a turn does not hold (its documents, apps and sources it keeps: ./turn-parts.ts). */
const UNCARRIED = new Set(['source', 'image', 'generated_image']);

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type ImportTables = {
  chat_conversations: {
    id: string;
    org_id: string;
    owner_id: string | null;
    kind: string;
    title: string;
    untitled: number | boolean;
    temporary: number | boolean;
    assistant_id: string | null;
    knowledge_base_ids: string | readonly string[];
    use_memory: number | boolean;
    agent_session_id: string | null;
    agent_mode: string;
    created_at: Date | string;
    updated_at: Date | string;
  };
  chat_participants: { conversation_id: string; user_id: string; pinned: number | boolean };
  chat_feedback: { message_id: string; user_id: string; value: 'up' | 'down'; reason: string | null };
  chat_messages: {
    id: string;
    conversation_id: string;
    parent_id: string | null;
    active_child_id: string | null;
    on_path: number | boolean;
    role: 'user' | 'assistant';
    content: string;
    parts: string | readonly unknown[] | null;
    status: ChatImportMessage['status'];
    model: string | null;
    created_at: Date | string;
  };
  attachment_refs: { attachment_id: string; org_id: string; owner_kind: string; owner_id: string };
  agent_session_imports: {
    source_kind: 'chat';
    source_id: string;
    session_id: string;
    source_updated_at: Date | string;
    imported_at: Date;
  };
  agent_turn_events: { run_key: string; session_id: string; event: string };
};

type Conversation = ImportTables['chat_conversations'];
type Db = Kysely<ImportTables>;

const dbOf = (db: Kysely<CoreTables>): Db => (db as unknown as Kysely<unknown>).$extendTables<ImportTables>();
const timeOf = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

/** What one conversation became (or, in a dry run, would become). */
export interface ChatImportConversation {
  readonly conversationId: string;
  readonly title: string;
  /** `existing`: joins the session its replies ran in; `new`: a new projectless chat; `unchanged`: imported already. */
  readonly session: 'existing' | 'new' | 'unchanged' | 'skipped';
  readonly sessionId: string | null;
  readonly turnsMade: number;
  readonly turnsPlaced: number;
  /** Turns kept as other versions (off the branch on show). */
  readonly versionsOff: number;
  readonly attachments: number;
  readonly ratings: number;
  /** Reply parts a turn cannot show (counted, not carried). */
  readonly uncarriedParts: number;
  readonly note?: string;
}

export interface ChatImportReport {
  readonly dryRun: boolean;
  readonly conversations: readonly ChatImportConversation[];
}

/** Brings every changed assistant conversation into its session (see the header). System scope: every person's. */
export async function importChats(
  services: AppServices,
  options: { readonly dryRun: boolean },
): Promise<ChatImportReport> {
  const db = dbOf(services.db);
  const rows = await db
    .selectFrom('chat_conversations')
    .selectAll()
    .where('kind', '=', 'assistant')
    .orderBy('id')
    .execute();
  const conversations: ChatImportConversation[] = [];
  for (const conversation of rows) {
    try {
      conversations.push(await importConversation(services, db, conversation, options.dryRun));
    } catch (error) {
      services.log.warn({ err: error, conversationId: conversation.id }, 'sessions: a Chat-tab chat was not imported');
      conversations.push({ ...empty(conversation, 'skipped', null), note: String(error) });
    }
    await yieldToEventLoop();
  }
  return { dryRun: options.dryRun, conversations };
}

const empty = (
  conversation: Conversation,
  session: ChatImportConversation['session'],
  sessionId: string | null,
): ChatImportConversation => ({
  conversationId: conversation.id,
  title: conversation.title,
  session,
  sessionId,
  turnsMade: 0,
  turnsPlaced: 0,
  versionsOff: 0,
  attachments: 0,
  ratings: 0,
  uncarriedParts: 0,
});

const listOf = (parts: ImportTables['chat_messages']['parts']): readonly { readonly type?: unknown }[] => {
  try {
    const list: unknown = typeof parts === 'string' ? JSON.parse(parts) : parts;
    return Array.isArray(list) ? (list as { readonly type?: unknown }[]) : [];
  } catch {
    return [];
  }
};

/** The chat's messages as the plan reads them, with the owner's ratings. */
async function messagesOf(db: Db, conversation: Conversation, userId: string) {
  const rows = await db
    .selectFrom('chat_messages')
    .selectAll()
    .where('conversation_id', '=', conversation.id)
    .execute();
  if (rows.length === 0) return { messages: [], uncarried: 0, kept: new Map<string, ReturnType<typeof keptParts>>() };
  const ratings = await db
    .selectFrom('chat_feedback')
    .select(['message_id', 'value', 'reason'])
    .where('user_id', '=', userId)
    .where(
      'message_id',
      'in',
      rows.map((row) => row.id),
    )
    .execute()
    .then((found) => new Map(found.map((one) => [one.message_id, { value: one.value, reason: one.reason }])));
  let uncarried = 0;
  const kept = new Map<string, ReturnType<typeof keptParts>>();
  const messages = rows.map((row): ChatImportMessage => {
    const parts = listOf(row.parts);
    uncarried += parts.filter((part) => typeof part.type === 'string' && UNCARRIED.has(part.type)).length;
    const carried = keptParts(parts);
    if (carried.length > 0) kept.set(row.id, carried);
    return {
      id: row.id,
      parentId: row.parent_id,
      activeChildId: row.active_child_id,
      onPath: Boolean(row.on_path),
      role: row.role,
      content: row.content,
      status: row.status,
      model: row.model,
      thinking: parts
        .flatMap((part) => (part.type === 'thinking' && 'text' in part ? [String(part.text)] : []))
        .join('\n\n'),
      feedback: ratings.get(row.id) ?? null,
      createdAt: timeOf(row.created_at).getTime(),
    };
  });
  return { messages, uncarried, kept };
}

/** The session the conversation's replies ran in, when it is still its owner's. */
async function linkedSession(
  db: Kysely<CoreTables>,
  conversation: Conversation,
  userId: string,
): Promise<string | null> {
  if (conversation.agent_session_id === null) return null;
  const found = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select('id')
    .where('id', '=', conversation.agent_session_id)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return found?.id ?? null;
}

/** Each reply's turn by the reply's id (the session's run keys). */
async function ranAsOf(db: Db, sessionId: string | null): Promise<ReadonlyMap<string, string>> {
  if (sessionId === null) return new Map();
  return new Map((await runStartsOf(db, sessionId)).map((start) => [start.runKey, start.turnId]));
}

async function importConversation(
  services: AppServices,
  db: Db,
  conversation: Conversation,
  dryRun: boolean,
): Promise<ChatImportConversation> {
  const userId = conversation.owner_id;
  if (Boolean(conversation.temporary) || userId === null)
    return { ...empty(conversation, 'skipped', null), note: userId === null ? 'no owner' : 'temporary chat' };
  const done = await db
    .selectFrom('agent_session_imports')
    .select(['source_updated_at', 'session_id'])
    .where('source_kind', '=', 'chat')
    .where('source_id', '=', conversation.id)
    .executeTakeFirst();
  if (done !== undefined && timeOf(done.source_updated_at) >= timeOf(conversation.updated_at))
    return empty(conversation, 'unchanged', done.session_id);
  const linked = await linkedSession(services.db, conversation, userId);
  const { messages, uncarried, kept } = await messagesOf(db, conversation, userId);
  const plan = planChatImport(messages, await ranAsOf(db, linked), ROOT_TURN);
  const attachments =
    messages.length === 0
      ? []
      : await db
          .selectFrom('attachment_refs')
          .select(['attachment_id', 'owner_id'])
          .where('owner_kind', '=', 'message')
          .where(
            'owner_id',
            'in',
            messages.map((message) => message.id),
          )
          .execute();
  const report: ChatImportConversation = {
    ...empty(conversation, linked === null ? 'new' : 'existing', linked),
    turnsMade: plan.filter((turn) => !turn.existing).length,
    turnsPlaced: plan.length,
    versionsOff: plan.filter((turn) => !turn.onPath).length,
    attachments: attachments.length,
    ratings: plan.filter((turn) => turn.reply?.feedback !== null && turn.reply?.feedback !== undefined).length,
    uncarriedParts: uncarried,
  };
  if (dryRun || messages.length === 0) return report;

  const sessionId = linked ?? (await newSession(services, conversation, userId));
  if (sessionId === null) return { ...report, session: 'skipped', note: 'the owner has no principal' };
  const now = services.now();
  for (let at = 0; at < plan.length; at += TURNS_PER_WRITE) {
    const slice = plan.slice(at, at + TURNS_PER_WRITE);
    await transaction(services.db, async (trx) => {
      for (const turn of slice) await placeTurn(trx, sessionId, userId, turn, now);
    });
    await yieldToEventLoop();
  }
  await transaction(services.db, async (trx) => {
    const tdb = dbOf(trx);
    // The chat's files are its turns' too (the chat's own references stay).
    const turnOf = new Map(plan.map((turn) => [turn.asked.id, turn.id]));
    for (const ref of attachments) {
      const turnId = turnOf.get(ref.owner_id);
      if (turnId === undefined) continue;
      await tdb
        .insertInto('attachment_refs')
        .values({
          attachment_id: ref.attachment_id,
          org_id: conversation.org_id,
          owner_kind: TURN_OWNER,
          owner_id: turnId,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
    // A reply's documents and apps are its turn's (./turn-parts.ts).
    for (const turn of plan) {
      const parts = turn.reply === null ? undefined : kept.get(turn.reply.id);
      if (parts !== undefined) await setTurnParts(trx, sessionId, turn.id, parts);
    }
    // Its assistant, knowledge bases and memory switch are the session's (./turn-context.ts).
    await sessionsDb(trx)
      .updateTable('agent_sessions')
      .set({
        assistant_id: conversation.assistant_id,
        knowledge_base_ids: JSON.stringify(knowledgeBaseIdsOf(conversation.knowledge_base_ids)),
        use_memory: Boolean(conversation.use_memory),
      })
      .where('id', '=', sessionId)
      .execute();
    if (linked === null)
      await tdb
        .updateTable('chat_conversations')
        .set({ agent_session_id: sessionId })
        .where('id', '=', conversation.id)
        .execute();
    await tdb
      .insertInto('agent_session_imports')
      .values({
        source_kind: 'chat',
        source_id: conversation.id,
        session_id: sessionId,
        source_updated_at: timeOf(conversation.updated_at),
        imported_at: now,
      })
      .onConflict((oc) =>
        oc.columns(['source_kind', 'source_id']).doUpdateSet({
          session_id: sessionId,
          source_updated_at: timeOf(conversation.updated_at),
          imported_at: now,
        }),
      )
      .execute();
  });
  return { ...report, sessionId };
}

/** A new projectless chat of the owner for a conversation with no live session: its title, mode, times and pin. */
async function newSession(services: AppServices, conversation: Conversation, userId: string): Promise<string | null> {
  const principal = await principalFor(services.db, userId, services.now(), { orgId: conversation.org_id });
  if (principal === null) return null;
  const container = await chatsContainerOf(services, principal);
  const title = conversation.untitled ? {} : { title: conversation.title };
  const mode = (['plan', 'ask', 'acceptEdits', 'auto', 'bypass'] as const).find(
    (one) => one === conversation.agent_mode,
  );
  const started = await startSession(services, principal, container, { ...title, mode: mode ?? 'ask' }).catch(() =>
    startSession(services, principal, container, { ...title, mode: 'ask' }),
  );
  const pinned = await dbOf(services.db)
    .selectFrom('chat_participants')
    .select('pinned')
    .where('conversation_id', '=', conversation.id)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  await sessionsDb(services.db)
    .updateTable('agent_sessions')
    .set({
      created_at: timeOf(conversation.created_at),
      updated_at: timeOf(conversation.updated_at),
      pinned_at: pinned?.pinned ? timeOf(conversation.updated_at) : null,
    })
    .where('id', '=', started.id)
    .execute();
  return started.id;
}
