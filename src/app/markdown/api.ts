/**
 * Seam between the markdown pipeline (slice S3) and the chat UI (slice S4).
 *
 * Invariants (tested):
 *  - Parse once: a (key, contentHash, PIPELINE_VERSION, catalogHash) is parsed and converted at most once
 *    while it stays in the RenderCache; scrolling, re-renders, theme/zoom changes and remounts never re-parse.
 *  - MessageRow subscribes ONLY to `RenderStore.subscribe(key)`. Raw stream text (MessageStore) never
 *    drives row renders.
 *  - A RenderedMessage's `blocks` array is replaced immutably; blocks that did not change keep their
 *    object identity (so memo'd Block components bail out and only the tail re-renders while streaming).
 *  - Block React keys are `${ordinal}` (positional), so promotion of the tail reconciles in place. A stable
 *    code chunk's key also names its conversion: a highlighted chunk replaces the plain one as ONE new
 *    subtree (see MarkdownBlocks.tsx).
 */
import type { ReactElement } from 'react';
import type { RichTextDocJson } from '../../lib/rich-text.ts';
import type { HtmlDocumentOptions } from '../../workers/markdown/protocol.ts';

export type { HtmlDocumentOptions } from '../../workers/markdown/protocol.ts';

/** Row key = message.clientMessageId ?? message.id. Also the render-document key (docId). */
export type RowKey = string;

export interface RenderedBlock {
  readonly ordinal: number;
  /** Converted React tree (hast is dropped after conversion). */
  readonly element: ReactElement;
  /** False only for the streaming tail. */
  readonly stable: boolean;
  /** Raw code strings in this block, for synchronous copy-to-clipboard. */
  readonly codeTexts: readonly string[];
  /**
   * Converted hast nodes (≈ the DOM nodes the block renders): the per-row element budget's unit. Optional
   * (added after the contract froze); a block without it counts as 1.
   */
  readonly cost?: number;
}

export type RenderStatus =
  /** Not yet converted: rows are never mounted in this state inside the timeline (parse-before-insert). */
  | 'pending'
  /** Fully converted markdown. */
  | 'ready'
  /** Circuit breaker / deadline fallback: render `plainText` (swapped to markdown only when off-screen). */
  | 'plain';

export interface RenderedMessage {
  readonly key: RowKey;
  readonly status: RenderStatus;
  /** Increments on every change; lets subscribers detect updates cheaply. */
  readonly rev: number;
  readonly blocks: readonly RenderedBlock[];
  readonly plainText: string;
  readonly streaming: boolean;
}

export interface RenderStore {
  get(key: RowKey): RenderedMessage | undefined;
  /** Per-key subscription (useSyncExternalStore). Never notifies other keys' listeners. */
  subscribe(key: RowKey, listener: () => void): () => void;
  /** Fires after a streaming doc publishes a patch (timeline re-pin hook). Not for rows. */
  onStreamPublish(listener: (key: RowKey) => void): () => void;
}

export interface RenderRequestItem {
  readonly key: RowKey;
  readonly content: string;
  /** Owning conversation (for eviction when its query is removed). */
  readonly conversationId: string;
}

export interface RenderBatchOptions {
  readonly signal?: AbortSignal;
  /** After this, unfinished items resolve as `plain` (and are upgraded later when off-screen). */
  readonly deadlineMs?: number;
}

export interface MarkdownClient {
  /** Resolves after the worker handshake (or immediately in-process). Rejects → plain-text mode. */
  readonly ready: Promise<void>;
  readonly store: RenderStore;
  /**
   * Parse + convert finished messages (history pages, completed messages). Resolves when every item is
   * converted (in ≤ 4 ms main-thread slices) or the deadline passed. Cache hits resolve immediately.
   */
  renderMessages(items: readonly RenderRequestItem[], options?: RenderBatchOptions): Promise<void>;
  /** Prepare a streaming document (assistant placeholder). Deltas arrive worker→worker. */
  openStream(key: RowKey, conversationId: string): void;
  /**
   * End a stream that will not end on its own (stopped, failed, or its worker restarted). With `content`
   * it renders like `renderMessages` (a cache hit when the stream's final already arrived); without, what
   * has arrived becomes the finished message. `renderMessages` for a streaming key ends it the same way.
   * Optional (added after the contract froze): call it as `client.closeStream?.(…)`.
   */
  closeStream?(key: RowKey, content?: string): void;
  /**
   * Hands the client a new delta port whose other end reaches the stream producer: api.worker respawned
   * and the port it held died with it. markdown.worker listens on it from then on (or, in plain-text
   * mode, the main thread does). Optional (added after the contract froze; absent in-process).
   */
  attachDeltaPort?(port: MessagePort): void;
  /** Plain-text mirror of a streaming/finished doc (copy, fallback). */
  textOf(key: RowKey): string;
  /** Drop every cached render for a conversation (called when its query is garbage-collected). */
  evictConversation(conversationId: string): void;
  /**
   * A standalone HTML file of `markdown`, rendered by the same sanitizing pipeline (a document's HTML export,
   * capability `export.documents`). Rejects in plain-text mode (the worker never started or its circuit opened).
   * Optional (added after the contract froze): call it as `client.renderHtml?.(…)`.
   */
  renderHtml?(markdown: string, document: HtmlDocumentOptions): Promise<string>;
  /** Dev/e2e counters: total worker parse requests and main-thread conversions per key. */
  stats(): { readonly parseRequests: number; readonly conversions: Readonly<Record<RowKey, number>> };
  /**
   * Markdown → the rich-text editor's document, parsed in the worker (src/workers/markdown/editor-doc.ts). Rejects
   * in plain-text mode (the worker is gone): the editor then offers the markdown source instead. Optional (added
   * after the contract froze): call it as `client.toEditorDoc?.(…)`.
   */
  toEditorDoc?(markdown: string): Promise<RichTextDocJson>;
  dispose(): void;
}
