/**
 * Outbox — the user's messenger posts on their way to the server (optimistic, ordered, retried).
 *
 *  - A post shows at once: its row (keyed by a fresh client id, UUIDv7, which the server echoes) goes in through its
 *    target — the timeline (parsed before insert, like every row) or a thread — with the status `sending`.
 *  - Posts leave one at a time per conversation, in the order they were written (`postMessage` is idempotent on the
 *    client id, so a retry after a lost answer never doubles a message). A voice message uploads its recording first.
 *  - While the connection is known to be lost (`online()` false) nothing is tried: the posts wait, still `sending`,
 *    and go when `resume()` is called (the connection is back, or the browser is online again).
 *  - A retryable failure (network, timeout, unavailable, …) is tried again after a backoff (1 s, 2 s, 4 s), at most
 *    MAX_ATTEMPTS times; then — or at once for a failure that will not change (forbidden, validation) — the post is
 *    `failed` and waits for the user's Retry. A failed post does not hold back the ones after it.
 *  - On success the server's message replaces the optimistic one in the same slot (no remount) and the entry goes.
 *
 * State is per entry (`sending` | `failed`), readable per conversation with keyed subscriptions, so a status change
 * re-renders only the conversation that shows it. In memory: the chat runtime outlives route changes, not reloads.
 */
import type { ApiClient } from '../../../api/index.ts';
import type { ApiErrorBody, Attachment, Id, Message, MessagePart } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { uuidv7 } from '../../../lib/uuid.ts';

export type OutboxState = 'sending' | 'failed';

/** Where a post's row lives: the conversation's timeline, or a thread. */
export interface OutboxTarget {
  /** Shows the optimistic message (resolves once it is on screen: the timeline parses first). */
  insert(message: Message): Promise<void>;
  /** Puts the server's message (same client id) or a changed optimistic one into the row. */
  update(message: Message): void;
  /** The row's place in the set (a failed post has none). */
  setUnsent?(clientMessageId: string, unsent: boolean): void;
}

export interface OutboxPost {
  readonly content: string;
  readonly replyToId?: Id;
  readonly threadId?: Id;
  /** Files already uploaded (the composer's attachments). */
  readonly attachments?: readonly Attachment[];
  /** A recording to upload first (a voice message). */
  readonly recording?: { readonly blob: Blob; readonly mimeType: string; readonly durationMs: number };
}

export interface OutboxDeps {
  readonly api: Pick<ApiClient, 'postMessage' | 'upload'>;
  /** The signed-in user's person id (authors the optimistic message). */
  readonly me: () => Id | null;
  /** False while the connection is known to be lost. */
  readonly online: () => boolean;
  /** A voice message's recording under its optimistic attachment id (`local-…`), playable before the upload. */
  readonly onRecording?: (attachmentId: Id, recording: Blob) => void;
  /** A posted voice message's recording, now under its server attachment id (to play it without a download). */
  readonly onUploaded?: (attachment: Attachment, recording: Blob) => void;
  /** The server stored a post. */
  readonly onSent?: (message: Message) => void;
  readonly now?: () => number;
  readonly newId?: () => string;
  readonly schedule?: (callback: () => void, ms: number) => void;
}

interface Entry {
  readonly clientMessageId: string;
  readonly conversationId: Id;
  readonly post: OutboxPost;
  readonly target: OutboxTarget;
  readonly optimistic: Message;
  /** The uploaded recording, once (a retry does not upload again). */
  uploaded: Attachment | null;
  state: OutboxState;
  attempts: number;
  /** A request (or a scheduled retry) is pending. */
  busy: boolean;
  error: ApiErrorBody | null;
}

/** Tries per post before it is `failed` (retryable failures only). */
export const MAX_ATTEMPTS = 4;
/** Backoff after the n-th failed attempt: BASE · 2^(n-1). */
export const RETRY_BASE_MS = 1_000;

const NONE: ReadonlyMap<string, OutboxState> = new Map();

/** An upload that was cancelled under the post (the user's own stop elsewhere): not worth retrying. */
/** Developer-facing details of failures detected here (never shown: the UI maps the code). */
const DETAIL = { uploadCancelled: 'upload-cancelled' } as const;

const CANCELLED: ApiErrorBody = { code: 'cancelled', message: DETAIL.uploadCancelled, retryable: false, requestId: '' };

/** The recording's upload failed: the post fails with the upload's error. */
class UploadFailure extends Error {
  readonly body: ApiErrorBody;

  constructor(body: ApiErrorBody) {
    super(body.message);
    this.body = body;
  }
}

type Listener = () => void;

const errorBodyOf = (error: unknown): ApiErrorBody =>
  typeof error === 'object' && error !== null && 'body' in error
    ? (error as { readonly body: ApiErrorBody }).body
    : { code: 'unknown', message: '', retryable: false, requestId: '' };

export class Outbox {
  readonly #deps: OutboxDeps;
  /** Entries in the order they were written. */
  readonly #entries = new Map<string, Entry>();
  /** Conversation → client id → state (replaced on change: a snapshot). */
  readonly #states = new Map<Id, ReadonlyMap<string, OutboxState>>();
  readonly #listeners = new Map<Id, Set<Listener>>();
  /** Conversations with a request in flight (one at a time each). */
  readonly #inflight = new Set<Id>();

  constructor(deps: OutboxDeps) {
    this.#deps = deps;
  }

  /** Each pending post's state in a conversation, by client id (the same map until one changes). */
  states(conversationId: Id): ReadonlyMap<string, OutboxState> {
    return this.#states.get(conversationId) ?? NONE;
  }

  subscribe(conversationId: Id, listener: Listener): () => void {
    let set = this.#listeners.get(conversationId);
    if (!set) {
      set = new Set();
      this.#listeners.set(conversationId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** The error of a failed post (its Retry explains it). */
  errorOf(clientMessageId: string): ApiErrorBody | null {
    return this.#entries.get(clientMessageId)?.error ?? null;
  }

  /**
   * Writes a post: its optimistic message at `position` goes in through `target`, then it is sent when its turn
   * comes. Returns its client id (the row key). Blank text without files or a recording is refused (null).
   */
  post(conversationId: Id, post: OutboxPost, target: OutboxTarget, position: number): string | null {
    const files = post.attachments ?? [];
    if (post.content.trim() === '' && files.length === 0 && post.recording === undefined) return null;
    const clientMessageId = (this.#deps.newId ?? uuidv7)();
    const createdAt = new Date((this.#deps.now ?? Date.now)()).toISOString();
    const recording: Attachment[] =
      post.recording === undefined
        ? []
        : [
            {
              id: `local-${clientMessageId}`,
              name: t('chat.messenger.voice.fileName'),
              mimeType: post.recording.mimeType,
              sizeBytes: post.recording.blob.size,
              url: null,
              durationMs: post.recording.durationMs,
              createdAt,
            },
          ];
    const attachments = [...files, ...recording];
    for (const local of recording) if (post.recording) this.#deps.onRecording?.(local.id, post.recording.blob);
    const parts: MessagePart[] | undefined =
      attachments.length === 0
        ? undefined
        : [
            ...(post.content === '' ? [] : [{ type: 'text', text: post.content } as const]),
            ...attachments.map((attachment): MessagePart => ({ type: 'attachment', attachment })),
          ];
    const me = this.#deps.me();
    const optimistic: Message = {
      id: clientMessageId,
      clientMessageId,
      conversationId,
      role: 'user',
      ...(me === null ? {} : { author: { kind: 'user', id: me } }),
      content: post.content,
      status: 'complete',
      position,
      createdAt,
      ...(parts === undefined ? {} : { parts }),
      ...(post.replyToId === undefined ? {} : { replyToId: post.replyToId }),
      ...(post.threadId === undefined ? {} : { threadId: post.threadId }),
    };
    const entry: Entry = {
      clientMessageId,
      conversationId,
      post,
      target,
      optimistic,
      uploaded: null,
      state: 'sending',
      attempts: 0,
      busy: false,
      error: null,
    };
    this.#entries.set(clientMessageId, entry);
    this.#publish(conversationId);
    // On screen first (parsed), then on its way: the answer can never arrive before the row exists.
    void target
      .insert(optimistic)
      .catch(() => undefined)
      .then(() => {
        this.#pump(conversationId);
      });
    return clientMessageId;
  }

  /** The user's Retry on a failed post. False when there is nothing to retry. */
  retry(clientMessageId: string): boolean {
    const entry = this.#entries.get(clientMessageId);
    if (entry?.state !== 'failed') return false;
    entry.state = 'sending';
    entry.attempts = 0;
    entry.error = null;
    entry.target.setUnsent?.(clientMessageId, false);
    this.#publish(entry.conversationId);
    this.#pump(entry.conversationId);
    return true;
  }

  /** The connection is back: everything waiting goes now (backoffs are cut short). */
  resume(): void {
    for (const conversationId of new Set([...this.#entries.values()].map((entry) => entry.conversationId))) {
      this.#pump(conversationId, true);
    }
  }

  /** Posts still waiting or failed in a conversation, oldest first (tests, the conversation's unload). */
  pending(conversationId: Id): readonly string[] {
    return [...this.#entries.values()]
      .filter((entry) => entry.conversationId === conversationId)
      .map((entry) => entry.clientMessageId);
  }

  // ── internals ───────────────────────────────────────────────────────────────────────────────────

  /** Sends the conversation's next post, if none is in flight and the connection allows. */
  #pump(conversationId: Id, now = false): void {
    if (this.#inflight.has(conversationId) || !this.#deps.online()) return;
    const next = [...this.#entries.values()].find(
      (entry) => entry.conversationId === conversationId && entry.state === 'sending' && (!entry.busy || now),
    );
    if (!next) return;
    next.busy = true;
    this.#inflight.add(conversationId);
    void this.#send(next).finally(() => {
      this.#inflight.delete(conversationId);
      this.#pump(conversationId);
    });
  }

  async #send(entry: Entry): Promise<void> {
    const { api } = this.#deps;
    entry.attempts += 1;
    try {
      const attachmentIds = (entry.post.attachments ?? []).map((attachment) => attachment.id);
      const { recording } = entry.post;
      if (recording !== undefined && entry.uploaded === null) {
        const handle = api.upload(recording.blob, {
          name: t('chat.messenger.voice.fileName'),
          mimeType: recording.mimeType,
          conversationId: entry.conversationId,
        });
        const outcome = await handle.done;
        if (outcome.kind !== 'completed') throw new UploadFailure(outcome.kind === 'error' ? outcome.error : CANCELLED);
        entry.uploaded = { ...outcome.attachment, durationMs: recording.durationMs };
        this.#deps.onUploaded?.(entry.uploaded, recording.blob);
      }
      if (entry.uploaded !== null) attachmentIds.push(entry.uploaded.id);
      const stored = await api.postMessage(entry.conversationId, {
        clientMessageId: entry.clientMessageId,
        content: entry.post.content,
        ...(entry.post.replyToId === undefined ? {} : { replyToId: entry.post.replyToId }),
        ...(entry.post.threadId === undefined ? {} : { threadId: entry.post.threadId }),
        ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
      });
      this.#entries.delete(entry.clientMessageId);
      entry.target.update(withLocalDuration(stored, entry.uploaded));
      this.#publish(entry.conversationId);
      this.#deps.onSent?.(stored);
    } catch (error) {
      const body = errorBodyOf(error);
      entry.error = body;
      if (body.retryable && entry.attempts < MAX_ATTEMPTS) {
        // Waits: on a timer, or for `resume()` (offline). Still `sending` for the user.
        const delay = RETRY_BASE_MS * 2 ** (entry.attempts - 1);
        (this.#deps.schedule ?? defaultSchedule)(() => {
          entry.busy = false;
          this.#pump(entry.conversationId);
        }, delay);
        return;
      }
      entry.busy = false;
      entry.state = 'failed';
      entry.target.setUnsent?.(entry.clientMessageId, true);
      this.#publish(entry.conversationId);
    }
  }

  #publish(conversationId: Id): void {
    const states = new Map<string, OutboxState>();
    for (const entry of this.#entries.values()) {
      if (entry.conversationId === conversationId) states.set(entry.clientMessageId, entry.state);
    }
    this.#states.set(conversationId, states);
    for (const listener of [...(this.#listeners.get(conversationId) ?? [])]) listener();
  }
}

function defaultSchedule(callback: () => void, ms: number): void {
  setTimeout(callback, ms);
}

/** The server may not know a recording's length: the one measured while recording goes with it. */
function withLocalDuration(message: Message, uploaded: Attachment | null): Message {
  const durationMs = uploaded?.durationMs;
  if (uploaded === null || durationMs === undefined || message.parts === undefined) return message;
  const parts = message.parts.map((part): MessagePart =>
    part.type === 'attachment' && part.attachment.id === uploaded.id && part.attachment.durationMs === undefined
      ? { ...part, attachment: { ...part.attachment, durationMs } }
      : part,
  );
  return { ...message, parts };
}
