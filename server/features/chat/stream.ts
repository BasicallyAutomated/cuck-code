/**
 * Streaming a reply (sendMessage, regenerateMessage, editMessage): the checks and the writes that start it, in one
 * short transaction (the conversation row locked, so of two concurrent sends the first wins and the second is a
 * `reply_running`), then the reply runs as a turn of the chat's AGENT (./agent.ts: the same agent as a Code session, its
 * tools, modes and prompts, in the chat's Scratch project), paid through the AI accounts under the chat's feature
 * (./billing.ts), and its events are relayed as the contract's SSE (src/api/contract/stream.ts):
 *
 *   [message.accepted] → message.created → (message.delta | message.part)* → completed | stopped | error
 *
 * Tool calls, their results and the agent's cards (a command, a file edit, a permission prompt) are the reply's
 * parts, saved as they come. The turn runs in the sessions' live registry, never in the request: a client that goes
 * away stops nothing (a prompt is answered on its card or the Approvals page), and the reply is stored when the turn
 * ends, whatever ends it: the agent finishing, `cancelMessage` (this process's registry, or the `cancel_requested`
 * flag another instance set), or the server shutting down.
 *
 * Its start (the message, a first title) and its end (the reply's preview) publish `conversation.updated` to the
 * owner, so their other tabs and devices move the conversation in their lists (announceOwn).
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { ApiErrorBody, ApiErrorCode, Message, MessagePart, StreamEvent } from '../../../src/api/contract/index.ts';
import { HttpError, notFound, validation } from '../../core/errors.ts';
import type { EventStream, SignedInContext } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { ProviderError } from '../../core/llm/types.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { ParkedError } from '../accounts/billing.ts';
import { addAttachmentRef, attachmentsFor, attachmentView } from '../uploads/repo.ts';
import { cancelReply, reply } from '../sessions/service.ts';
import { trashSessionRows } from '../sessions/lifecycle.ts';
import { purgeSoon } from '../sessions/lifecycle-routes.ts';
import { attachedFiles, chatTurnWiring, earlierSection, ensureAgentSession, turnInput } from './agent.ts';
import { billableModel } from './billing.ts';
import { chatSections } from './context.ts';
import {
  ASSISTANT_ID,
  chatDb,
  conversationViews,
  messageViews,
  pathOf,
  refreshConversation,
  showBranch,
  summaryOf,
  type ChatDb,
  type ConversationRow,
  type MessageRow,
} from './repo.ts';

export const EXPIRE_JOB = 'chat.expireTemporary';

export const RECOVER_JOB = 'chat.recoverStreams';

/** How often a running stream looks for a cancel set by another server instance. */
const CANCEL_POLL_MS = 1000;
/** How often a running stream refreshes its heartbeat (`stream_seen_at`). */
const HEARTBEAT_MS = 5000;
/** A `streaming` reply whose heartbeat is older than this has no runner left: it is ended (recoverStaleStreams). */
export const STREAM_STALE_MS = 30_000;

/**
 * Ends the replies left `streaming` with no runner (their heartbeat stopped: the process crashed, was killed past
 * its shutdown grace, or failed before storing the reply): `stopped` when a cancel was asked, else `error` with
 * `stream_interrupted` (retryable), so the app shows a terminal state and the conversation takes messages again.
 * `conversationId` limits it to one conversation (a send finding one in its way); without it, every organisation's
 * (the startup sweep and the `chat.recoverStreams` job, on the system handle). Answers how many it ended.
 */
export async function recoverStaleStreams(db: ChatDb, services: AppServices, conversationId?: string): Promise<number> {
  const now = services.now();
  const error: ApiErrorBody = {
    code: 'stream_interrupted',
    message: 'The reply was interrupted (the server stopped while it streamed).',
    retryable: true,
    requestId: 'recovered',
  };
  let query = db
    .updateTable('chat_messages')
    .set({
      status: sql<Message['status']>`case when cancel_requested then 'stopped' else 'error' end`,
      error: sql<string | null>`case when cancel_requested then null else ${JSON.stringify(error)} end`,
      cancel_requested: false,
      stream_seen_at: null,
    })
    .where('status', '=', 'streaming')
    .where((eb) => eb(eb.fn.coalesce('stream_seen_at', 'created_at'), '<', new Date(now.getTime() - STREAM_STALE_MS)));
  if (conversationId !== undefined) query = query.where('conversation_id', '=', conversationId);
  const ended = await query.executeTakeFirst();
  const count = Number(ended.numUpdatedRows);
  if (count > 0) services.log.warn({ count, conversationId }, 'chat: ended replies left streaming by a lost runner');
  return count;
}

/** `reply_running` while a reply streams in the conversation (one whose runner was lost is ended first). */
export async function refuseWhileStreaming(db: ChatDb, services: AppServices, conversationId: string): Promise<void> {
  await recoverStaleStreams(db, services, conversationId);
  const streaming = await db
    .selectFrom('chat_messages')
    .select('id')
    .where('conversation_id', '=', conversationId)
    .where('status', '=', 'streaming')
    .executeTakeFirst();
  if (streaming !== undefined) throw new HttpError('reply_running', 'A reply is still streaming in this conversation.');
}
/** How long a stopped reply's turn is followed for its end (it stops at its next boundary) before it is stored. */
const STOP_GRACE_MS = 10_000;

/** The streams this process runs, by assistant message id: cancel aborts one, shutdown aborts all. */
export class StreamRegistry {
  readonly #running = new Map<string, AbortController>();

  add(messageId: string): AbortController {
    const controller = new AbortController();
    this.#running.set(messageId, controller);
    return controller;
  }

  remove(messageId: string): void {
    this.#running.delete(messageId);
  }

  cancel(messageId: string): boolean {
    const controller = this.#running.get(messageId);
    controller?.abort(new Error('cancelled'));
    return controller !== undefined;
  }

  abortAll(): void {
    for (const controller of this.#running.values()) controller.abort(new Error('shutting down'));
  }

  /** Resolves once no stream runs (each stores its reply first), or after `ms`. */
  async idle(ms: number): Promise<void> {
    const until = Date.now() + ms;
    while (this.#running.size > 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export type StreamRequest =
  | {
      readonly kind: 'send';
      readonly conversationId: string;
      readonly clientMessageId: string;
      readonly assistantClientMessageId: string;
      readonly content: string;
      readonly attachmentIds: readonly string[];
      readonly replyToId?: string;
      readonly modelId?: string;
    }
  | {
      readonly kind: 'regenerate';
      readonly conversationId: string;
      readonly messageId: string;
      readonly assistantClientMessageId: string;
      readonly modelId?: string;
    }
  | {
      readonly kind: 'edit';
      readonly conversationId: string;
      readonly messageId: string;
      readonly clientMessageId: string;
      readonly assistantClientMessageId: string;
      readonly content: string;
      readonly modelId?: string;
    };

interface Started {
  readonly conversation: ConversationRow;
  readonly accepted: MessageRow | null;
  readonly assistant: MessageRow;
  /** The shown branch up to the reply (the model's context). */
  readonly history: readonly MessageRow[];
}

const titleFrom = (content: string): string => {
  const line = content.trim().split('\n')[0]?.replace(/\s+/g, ' ') ?? '';
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line || 'New conversation';
};

/** The checks, then the user message (send, edit) and the empty reply, committed together. */
async function start(
  db: ChatDb,
  services: AppServices,
  ctx: SignedInContext,
  request: StreamRequest,
): Promise<Started> {
  const { principal } = ctx;
  const orgId = principal.org?.id;
  if (orgId === undefined || !isUuid(request.conversationId)) throw notFound('The conversation');
  const conversation = await db
    .selectFrom('chat_conversations')
    .selectAll()
    .where('id', '=', request.conversationId)
    // SQLite has one writer and no row locks: the transaction itself holds the row.
    .executeTakeFirst();
  if (conversation === undefined) throw notFound('The conversation');
  if (conversation.kind !== 'assistant') {
    throw validation('Replies stream in assistant conversations only (messenger conversations use their own sends).');
  }
  const target =
    request.kind === 'send'
      ? undefined
      : isUuid(request.messageId)
        ? await db
            .selectFrom('chat_messages')
            .selectAll()
            .where('id', '=', request.messageId)
            .where('conversation_id', '=', conversation.id)
            .executeTakeFirst()
        : undefined;
  if (request.kind !== 'send' && target === undefined) throw notFound('The message');
  if (request.kind !== 'regenerate' && request.content.trim() === '') throw validation('The message is empty.');
  if (request.kind === 'edit' && target?.role !== 'user') throw validation('Only your own messages can be edited.');
  if (request.kind === 'regenerate' && target?.role !== 'assistant') {
    throw validation('Only a reply can be regenerated.');
  }
  await refuseWhileStreaming(db, services, conversation.id);
  // A model the billing router knows (it is tried first), or one the picker lists as available.
  if (
    request.modelId !== undefined &&
    !billableModel(request.modelId) &&
    services.models.find(request.modelId)?.available !== true
  ) {
    throw validation(`The model '${request.modelId}' is not available.`);
  }

  const now = services.now();
  const path = await pathOf(db, conversation.id);
  let accepted: MessageRow | null = null;

  if (request.kind === 'send') {
    // No uploads module (local mode until L.7): a message can carry no attachment.
    if (request.attachmentIds.length > 0 && !moduleRuns(services, 'uploads')) throw notFound('The attachment');
    const attachments = await attachmentsFor(db, request.attachmentIds);
    for (const id of request.attachmentIds) if (!attachments.has(id)) throw notFound('The attachment');
    const parts: MessagePart[] | null =
      request.attachmentIds.length === 0
        ? null
        : [
            { type: 'text', text: request.content },
            ...request.attachmentIds.flatMap((id): MessagePart[] => {
              const row = attachments.get(id);
              return row === undefined
                ? []
                : [{ type: 'attachment', attachment: attachmentView(services.config, row, now) }];
            }),
          ];
    const parent = path.at(-1) ?? null;
    accepted = await insertMessage(db, {
      orgId,
      conversationId: conversation.id,
      parentId: parent?.id ?? null,
      position: (parent?.position ?? 0) + 1,
      clientMessageId: request.clientMessageId,
      role: 'user',
      authorId: principal.userId,
      content: request.content,
      parts,
      status: 'complete',
      replyToId: request.replyToId !== undefined && isUuid(request.replyToId) ? request.replyToId : null,
      createdAt: now,
    });
    if (parent !== null)
      await db.updateTable('chat_messages').set({ active_child_id: accepted.id }).where('id', '=', parent.id).execute();
    for (const id of request.attachmentIds) {
      await addAttachmentRef(db, { attachmentId: id, orgId, ownerKind: 'message', ownerId: accepted.id });
    }
  } else if (request.kind === 'edit' && target !== undefined) {
    // The edited copy keeps the original's files; its text is the edit.
    const original =
      (typeof target.parts === 'string' ? (JSON.parse(target.parts) as MessagePart[]) : target.parts) ?? [];
    const files = original.filter((part) => part.type === 'attachment');
    accepted = await insertMessage(db, {
      orgId,
      conversationId: conversation.id,
      parentId: target.parent_id,
      position: target.position,
      clientMessageId: request.clientMessageId,
      role: 'user',
      authorId: principal.userId,
      content: request.content,
      parts: files.length === 0 ? null : [{ type: 'text', text: request.content }, ...files],
      status: 'complete',
      replyToId: target.reply_to_id,
      editedAt: now,
      createdAt: now,
      onPath: false,
    });
    await showBranch(db, accepted);
    for (const part of files) {
      await addAttachmentRef(db, {
        attachmentId: part.attachment.id,
        orgId,
        ownerKind: 'message',
        ownerId: accepted.id,
      });
    }
  }

  const parent = request.kind === 'regenerate' ? (target?.parent_id ?? null) : (accepted?.id ?? null);
  const position = request.kind === 'regenerate' ? (target?.position ?? 1) : (accepted?.position ?? 0) + 1;
  const assistant = await insertMessage(db, {
    orgId,
    conversationId: conversation.id,
    parentId: parent,
    position,
    clientMessageId: request.assistantClientMessageId,
    role: 'assistant',
    authorId: ASSISTANT_ID,
    content: '',
    parts: null,
    status: 'streaming',
    model: request.modelId ?? services.models.defaultModelId,
    replacesMessageId: request.kind === 'regenerate' ? (target?.id ?? null) : null,
    createdAt: new Date(now.getTime() + 1),
    onPath: false,
  });
  await showBranch(db, assistant);

  const untitled = conversation.untitled && request.kind === 'send' && (accepted?.position ?? 0) === 1;
  if (untitled) {
    await db
      .updateTable('chat_conversations')
      .set({ title: titleFrom(request.content), untitled: false })
      .where('id', '=', conversation.id)
      .execute();
  }
  await refreshConversation(db, conversation.id, now);
  await announceOwn(db, services, principal.userId, conversation.id);
  if (conversation.temporary) {
    const due = now.getTime() + services.config.CHAT_TEMPORARY_TTL * 1000 + 60_000;
    const minute = Math.ceil(due / 60_000) * 60_000;
    // In the start's transaction (an outbox: no temporary chat, no expiry run).
    await enqueue(db, EXPIRE_JOB, {}, { runAt: new Date(minute), dedupeKey: `${EXPIRE_JOB}:${String(minute)}` });
  }
  const history = (await pathOf(db, conversation.id)).filter((row) => row.position < position);
  return { conversation, accepted, assistant, history };
}

export interface NewMessage {
  readonly orgId: string;
  readonly conversationId: string;
  readonly parentId: string | null;
  readonly position: number;
  readonly clientMessageId: string | null;
  readonly role: 'user' | 'assistant';
  readonly authorId: string;
  readonly content: string;
  readonly parts: readonly MessagePart[] | null;
  readonly status: Message['status'];
  readonly createdAt: Date;
  readonly model?: string | null;
  readonly replacesMessageId?: string | null;
  readonly replyToId?: string | null;
  readonly editedAt?: Date | null;
  readonly onPath?: boolean;
  /** A thread reply's root (messenger conversations). */
  readonly threadId?: string | null;
}

/** Inserts a message (no RETURNING: the row-level policy reads the conversation's participants). */
/** `conversation.updated` to the conversation's owner (a temporary chat is never listed: nothing). */
async function announceOwn(db: ChatDb, services: AppServices, userId: string, conversationId: string): Promise<void> {
  const row = await db.selectFrom('chat_conversations').selectAll().where('id', '=', conversationId).executeTakeFirst();
  if (row === undefined || row.temporary) return;
  const [view] = await conversationViews(db, [row], {
    config: services.config,
    userId,
    hooks: services.hooks,
    models: services.models,
  });
  if (view === undefined) return;
  await services.hooks.publishRealtime(
    db,
    { users: [userId], org: row.org_id },
    { type: 'conversation.updated', conversation: summaryOf(view) },
  );
}

export async function insertMessage(db: ChatDb, message: NewMessage): Promise<MessageRow> {
  const row: MessageRow = {
    id: randomUUID(),
    org_id: message.orgId,
    conversation_id: message.conversationId,
    parent_id: message.parentId,
    active_child_id: null,
    on_path: message.onPath ?? true,
    position: message.position,
    client_message_id: message.clientMessageId,
    role: message.role,
    author_kind: message.role === 'assistant' ? 'assistant' : 'user',
    author_id: message.authorId,
    content: message.content,
    parts: message.parts,
    status: message.status,
    error: null,
    model: message.model ?? null,
    replaces_message_id: message.replacesMessageId ?? null,
    reply_to_id: message.replyToId ?? null,
    edited_at: message.editedAt ?? null,
    input_tokens: null,
    output_tokens: null,
    cancel_requested: false,
    created_at: message.createdAt,
    stream_seen_at: message.status === 'streaming' ? message.createdAt : null,
    thread_id: message.threadId ?? null,
    deleted_at: null,
  };
  await db
    .insertInto('chat_messages')
    .values({ ...row, parts: row.parts === null ? null : JSON.stringify(row.parts) })
    .execute();
  return row;
}

function errorBody(error: unknown, requestId: string, started: boolean): ApiErrorBody {
  // No account can pay (the pool is empty, used up, or names nobody usable): the router's own words, as a session's
  // turn ends with them. Retryable only when an account comes back by itself (a limit with a reset).
  // A refusal before the turn started (the mode above the ceiling, the session answering elsewhere): its own words.
  if (error instanceof HttpError) {
    return { code: error.code, message: error.message, retryable: error.retryable, requestId };
  }
  if (error instanceof ParkedError) {
    return { code: 'unavailable', message: error.message, retryable: error.until !== null, requestId };
  }
  if (error instanceof ProviderError) {
    const code: ApiErrorCode = started
      ? 'stream_interrupted'
      : error.failure === 'rate_limited'
        ? 'rate_limited'
        : error.failure === 'timeout'
          ? 'timeout'
          : error.failure === 'unavailable'
            ? 'unavailable'
            : 'server';
    return { code, message: 'The model could not answer.', retryable: code !== 'server', requestId };
  }
  return { code: 'server', message: 'The reply failed.', retryable: false, requestId };
}

/** Runs one stream from the request to its terminal event. */
export async function runStream(
  services: AppServices,
  registry: StreamRegistry,
  ctx: SignedInContext,
  request: StreamRequest,
  open: () => EventStream,
): Promise<void> {
  const started = await ctx.tenant((trx) => start(chatDb(trx), services, ctx, request));
  const { assistant } = started;
  const view = async (row: MessageRow): Promise<Message> => {
    const [message] = await ctx.tenant((trx) =>
      messageViews(chatDb(trx), [row], { config: services.config, userId: ctx.principal.userId, now: services.now() }),
    );
    if (message === undefined) throw new Error('chat: a message vanished');
    return message;
  };

  // From here on the reply row is `streaming`: whatever happens (even a throw before the model is asked), it ends
  // in finish(). Only a dead process skips that, and its stopped heartbeat lets recoverStaleStreams end the row.
  const cancel = registry.add(assistant.id);
  let stream: EventStream | null = null;
  const send = (event: StreamEvent) => {
    stream?.send(event);
  };
  let polls = 0;
  const poll = setInterval(() => {
    polls += 1;
    const beat = polls % Math.round(HEARTBEAT_MS / CANCEL_POLL_MS) === 0;
    void ctx
      .tenant(async (trx) => {
        const db = chatDb(trx);
        if (beat) {
          await db
            .updateTable('chat_messages')
            .set({ stream_seen_at: services.now() })
            .where('id', '=', assistant.id)
            .where('status', '=', 'streaming')
            .execute();
        }
        return db
          .selectFrom('chat_messages')
          .select('cancel_requested')
          .where('id', '=', assistant.id)
          .executeTakeFirst();
      })
      .then((row) => {
        if (row?.cancel_requested === true) cancel.abort(new Error('cancelled'));
      })
      .catch(() => undefined);
  }, CANCEL_POLL_MS);
  poll.unref();

  let content = '';
  let parts: MessagePart[] = [];
  let model = assistant.model;
  let failure: ApiErrorBody | null = null;
  let ended: 'complete' | 'stopped' | null = null;
  let received = false;
  let seq = 0;
  // The parts so far, written to the row as they come (a page opened mid-turn draws the cards, a pending prompt
  // with them), one write at a time.
  let saving: Promise<unknown> = Promise.resolve();
  const saveParts = (): void => {
    const snapshot = { content, parts: JSON.stringify(parts) };
    saving = saving
      .then(() =>
        ctx.tenant((trx) =>
          chatDb(trx)
            .updateTable('chat_messages')
            .set(snapshot)
            .where('id', '=', assistant.id)
            .where('status', '=', 'streaming')
            .execute(),
        ),
      )
      .catch(() => undefined);
  };
  // The turn runs in the sessions' live registry, not in this request: a client that goes away stops nothing (a
  // prompt can be answered on the Approvals page meanwhile), and the reply is stored when the turn ends. Stop
  // (cancelMessage, shutdown) stops the turn at its next boundary; it is followed a moment longer to store its end.
  const follow = new AbortController();
  let sessionId: string | null = null;
  // The payer's typed refusal of this turn, once the turn is wired (./agent.ts › `ChatTurn.parked`).
  const payer: { parked: () => ParkedError | null } = { parked: () => null };
  const stop = (): void => {
    if (sessionId !== null) cancelReply(services, sessionId, assistant.id);
    setTimeout(() => {
      follow.abort(new Error('stopped'));
    }, STOP_GRACE_MS).unref();
  };
  if (cancel.signal.aborted) stop();
  else cancel.signal.addEventListener('abort', stop, { once: true });

  try {
    stream = open();
    if (started.accepted !== null) send({ type: 'message.accepted', message: await view(started.accepted) });
    send({ type: 'message.created', message: await view(assistant) });
    const principal = ctx.principal;
    // The latest user message on the branch is the one this reply answers: the turn's input.
    const asked = [...started.history].reverse().find((row) => row.role === 'user');
    const context = await chatSections(services, ctx, started.conversation, asked?.content ?? '', cancel.signal);
    sessionId = await ensureAgentSession(services, principal, started.conversation);
    if (cancel.signal.aborted) throw new Error('cancelled');
    const earlier = await earlierSection(services, principal, sessionId, started.history);
    const sections = earlier === null ? context.sections : [...context.sections, earlier];
    const turn = await chatTurnWiring(services, principal, sessionId, started.history, {
      sections: () => Promise.resolve(sections),
      memory: context.memory,
    });
    payer.parked = turn.parked;
    // The person's words; their files go to the turn as it runs: into the chat's folder for this app's agent
    // (`turnInput`), or outside the project for a turn on Claude Code (../sessions/claude-turn.ts).
    const input = asked?.content ?? '';
    const files = asked === undefined ? [] : attachedFiles(services, asked);
    const agentSession = sessionId;
    const wiring =
      asked === undefined || files.length === 0
        ? turn.wiring
        : {
            ...turn.wiring,
            attachments: { files, agentInput: () => turnInput(services, principal, agentSession, asked) },
          };
    const choice = request.modelId === undefined ? {} : { modelId: request.modelId };
    // The one turn engine (../sessions/service.ts): the Code session's runtime, tools, modes and prompts.
    const events = reply(services, principal, sessionId, assistant.id, input, follow.signal, 0, choice, [], wiring);
    for await (const event of events) {
      switch (event.type) {
        case 'message.delta':
          received = true;
          content += event.delta;
          send({ type: 'message.delta', messageId: assistant.id, seq, delta: event.delta });
          seq += 1;
          break;
        case 'message.part': {
          received = true;
          const next = [...parts];
          next[event.index] = event.part;
          parts = next;
          send({ type: 'message.part', messageId: assistant.id, index: event.index, part: event.part });
          saveParts();
          break;
        }
        case 'message.completed':
        case 'message.stopped':
          content = event.message.content === '' ? content : event.message.content;
          parts = [...(event.message.parts ?? parts)];
          model = event.message.model ?? model;
          ended = event.type === 'message.completed' ? 'complete' : 'stopped';
          break;
        case 'message.error': {
          // No account could pay: the payer's typed refusal, as a plain reply gave it (retryable when one comes back).
          const parked = payer.parked();
          failure =
            parked === null
              ? { ...event.error, requestId: ctx.request.id }
              : errorBody(parked, ctx.request.id, received);
          break;
        }
        default:
          break; // its head (`message.created`): this reply already sent its own
      }
    }
  } catch (error) {
    if (!cancel.signal.aborted) {
      failure = errorBody(error, ctx.request.id, received);
      services.log.warn({ err: error, messageId: assistant.id }, 'chat: the agent turn failed');
    }
  } finally {
    clearInterval(poll);
    cancel.signal.removeEventListener('abort', stop);
  }
  await saving;

  try {
    await finish();
  } finally {
    registry.remove(assistant.id);
  }

  async function finish(): Promise<void> {
    // A turn that ended without saying how (followed past Stop's grace, the server shutting down) was stopped.
    const status: Message['status'] = failure !== null ? 'error' : ended === 'complete' ? 'complete' : 'stopped';
    const finished: MessageRow = {
      ...assistant,
      content,
      parts: parts.length === 0 ? null : parts,
      status,
      error: failure,
      model,
      cancel_requested: false,
      stream_seen_at: null,
    };
    await ctx.tenant(async (trx) => {
      const db = chatDb(trx);
      await db
        .updateTable('chat_messages')
        .set({
          content,
          parts: finished.parts === null ? null : JSON.stringify(finished.parts),
          status,
          error: failure === null ? null : JSON.stringify(failure),
          model,
          cancel_requested: false,
          stream_seen_at: null,
        })
        .where('id', '=', assistant.id)
        .execute();
      if (model !== null) {
        await db
          .updateTable('chat_conversations')
          .set({ last_model: model })
          .where('id', '=', started.conversation.id)
          .execute();
      }
      // What counts against the organisation's plan: a reply that was produced (its tokens are on the ledger, under
      // the chat's feature, call by call).
      const orgId = started.conversation.org_id;
      if (failure === null) await services.hooks.meterUsage(trx, { orgId, meter: 'messages', amount: 1 });
      await refreshConversation(db, started.conversation.id, services.now());
      await announceOwn(db, services, ctx.principal.userId, started.conversation.id);
    });
    const message = await view(finished);
    if (failure !== null) send({ type: 'message.error', messageId: assistant.id, error: failure });
    else if (status === 'stopped') send({ type: 'message.stopped', message });
    else send({ type: 'message.completed', message });
  }
}

/** Deletes temporary conversations idle for CHAT_TEMPORARY_TTL (system scope: every organisation's). */
export async function expireTemporary(services: AppServices): Promise<void> {
  const db = chatDb(services.db);
  const cutoff = new Date(services.now().getTime() - services.config.CHAT_TEMPORARY_TTL * 1000);
  const doomed = await db
    .selectFrom('chat_conversations')
    .select(['id', 'agent_session_id'])
    .where('temporary', '=', true)
    .where('updated_at', '<', cutoff)
    .execute();
  if (doomed.length === 0) return;
  const ids = doomed.map((row) => row.id);
  const messages = await db.selectFrom('chat_messages').select('id').where('conversation_id', 'in', ids).execute();
  // Attachments live in the uploads module (local mode: once it joins, L.7).
  if (messages.length > 0 && moduleRuns(services, 'uploads')) {
    await db
      .deleteFrom('attachment_refs')
      .where('owner_kind', '=', 'message')
      .where(
        'owner_id',
        'in',
        messages.map((row) => row.id),
      )
      .execute();
  }
  await db.deleteFrom('chat_conversations').where('id', 'in', ids).execute();
  // Their sessions go with them, purged at once: a temporary chat is never kept in the Trash (../sessions/purge.ts).
  const sessions = doomed.flatMap((row) => (row.agent_session_id === null ? [] : [row.agent_session_id]));
  if (sessions.length > 0 && moduleRuns(services, 'sessions')) {
    const now = services.now();
    for (const sessionId of sessions) await trashSessionRows(services.db, sessionId, now, now);
    await purgeSoon(services);
  }
}
