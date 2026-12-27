/**
 * markdown.worker protocol (environment-neutral; imported by the worker, the main-thread client, and
 * api.worker which feeds stream deltas over a dedicated MessageChannel port).
 *
 * Data flow while streaming (no per-token main-thread hop):
 *   api.worker ──(DeltaPortMessage over MessageChannel)──▶ markdown.worker ──(stream.patch ≤ 1/16ms)──▶ main
 * The worker owns the accumulated text; patches carry ONLY newly-promoted stable blocks + the current
 * tail block + the text delta since the last patch. Each stable block's hast crosses postMessage once.
 */
import type { Root } from 'hast';
import type { RpcSchema } from '../rpc/protocol.ts';
import type { MessageStatus } from '../../api/contract/index.ts';
import type { RichTextDocJson } from '../../lib/rich-text.ts';
import type { HtmlDocumentOptions } from './html-document.ts';

export type { HtmlDocumentOptions } from './html-document.ts';

/** Bumped whenever pipeline output for the same input may change (part of every cache key). */
export const PIPELINE_VERSION = '4';

/**
 * The render document of one stretch of a reply's words, its `text` part at `partIndex` (`docId`: the reply's own):
 * a coding reply streams each stretch into a document of its own, so the page draws it where it was said, between
 * the reply's reasoning, calls and cards (src/api/contract/stream.ts).
 */
export const textDocKey = (docId: string, partIndex: number): string => `${docId}#text${String(partIndex)}`;

/** The reply a render document is of: a stretch's document (`textDocKey`) is its reply's, any other its own. */
export const replyDocOf = (docId: string): string => docId.replace(/#text\d+$/, '');

/** One top-level block of rendered markdown. Ordinal = position within its message (stable key). */
export interface HastBlock {
  readonly ordinal: number;
  /** Content hash of the block's markdown source (cache identity; never the React key). */
  readonly hash: string;
  /** Sanitized, position-stripped hast with `syn-*` classes. */
  readonly hast: Root;
  /** Raw source of each code block in this block, in document order (for copy-to-clipboard). */
  readonly codeTexts: readonly string[];
}

/** UI strings the pipeline injects (from the copy catalog; sent in the handshake). */
export interface MarkdownStrings {
  readonly footnoteLabel: string;
  /** Template with `{n}` placeholder, e.g. "Back to reference {n}". */
  readonly footnoteBackLabel: string;
}

export interface MarkdownInit {
  readonly strings: MarkdownStrings;
  /** Hash of the copy catalog strings above (part of the render cache key). */
  readonly catalogHash: string;
  /** Lets markdown.worker receive deltas directly from api.worker (transferred in `hello`). */
  readonly deltaPort?: MessagePort;
}

export interface MarkdownReady {
  readonly pipelineVersion: string;
  readonly grammars: readonly string[];
  /**
   * Globals the worker verifiably sealed at init (src/workers/harden.ts; hardening diagnostics, tests
   * assert it). Absent in-process, where there is no worker scope to seal.
   */
  readonly sealedGlobals?: readonly string[];
}

/** A finished, non-streaming message (history pages, completed messages). */
export interface RenderItem {
  /** Render-document key = the message's row key (clientMessageId ?? id). */
  readonly key: string;
  readonly content: string;
}

export interface RenderedMessageEvent {
  readonly key: string;
  readonly contentHash: string;
  readonly blocks: readonly HastBlock[];
}

export interface StreamPatchEvent {
  readonly docId: string;
  /** Monotonic per doc; the main thread drops out-of-order patches. */
  readonly rev: number;
  /** Blocks that became stable since the previous patch (each sent exactly once). */
  readonly promoted: readonly HastBlock[];
  /** The current unstable tail, or null when the text ends on a block boundary. */
  readonly tail: HastBlock | null;
  /**
   * The footnote section so far, a block of its own after the tail (ordinal: the tail's + 1, or the next
   * stable ordinal without a tail), so tail updates never carry it. Absent: unchanged since the last
   * patch (same hash and ordinal); null: none.
   */
  readonly section?: HastBlock | null;
  /** Raw text appended since the previous patch (feeds the plain-text mirror for copy/fallback). */
  readonly textDelta: string;
}

export interface StreamFinalEvent {
  readonly docId: string;
  readonly status: MessageStatus;
  readonly contentHash: string;
  readonly blockCount: number;
  /** Only blocks whose (ordinal, hash) differ from what was streamed — normally empty. */
  readonly changed: readonly HastBlock[];
}

export interface MarkdownSchema extends RpcSchema {
  readonly init: MarkdownInit;
  readonly ready: MarkdownReady;
  readonly methods: {
    /** Render finished messages; each result is pushed as a `rendered` event as soon as it is ready. */
    readonly renderMessages: {
      readonly params: { readonly items: readonly RenderItem[] };
      readonly result: { readonly count: number };
    };
    /** Drop worker-side caches for these keys. */
    readonly evict: { readonly params: { readonly keys: readonly string[] }; readonly result: null };
    /**
     * Hands over the api.worker delta port AFTER the handshake (the port is transferred with the call).
     * Additive alternative to `MarkdownInit.deltaPort`: a port transferred with `hello` is lost if that
     * worker never becomes ready, whereas a port kept until `ready` lets the client fall back to
     * plain-text streaming on the main thread when the worker never starts (degraded mode).
     */
    readonly attachDeltaPort: { readonly params: { readonly port: MessagePort }; readonly result: null };
    /** Dev/e2e counters (parse requests, cache hits). */
    readonly stats: { readonly params: null; readonly result: MarkdownStats };
    /**
     * Markdown → the rich-text editor's document (./editor-doc.ts). Added after the contract froze (additive): the
     * rich-text editor loads markdown through it, so the parse stays off the UI thread.
     */
    readonly toEditorDoc: { readonly params: { readonly markdown: string }; readonly result: RichTextDocJson };
    /**
     * A standalone HTML file of one markdown text (a document's HTML export): the same parse and sanitizing
     * render as a message, serialized (./html-document.ts). Nothing is cached. Added after the contract froze.
     */
    readonly renderHtml: {
      readonly params: { readonly markdown: string; readonly document: HtmlDocumentOptions };
      readonly result: { readonly html: string };
    };
  };
  readonly events: {
    readonly rendered: RenderedMessageEvent;
    readonly 'stream.patch': StreamPatchEvent;
    readonly 'stream.final': StreamFinalEvent;
  };
}

export interface MarkdownStats {
  readonly parses: number;
  readonly cacheHits: number;
  readonly streamPatches: number;
}

/**
 * api.worker → markdown.worker messages over the dedicated MessageChannel (and the in-process
 * equivalent used by unit tests). `seq` gaps trigger a resync request.
 */
export type DeltaPortMessage =
  | { readonly type: 'stream.open'; readonly docId: string; readonly initialText: string }
  | { readonly type: 'stream.append'; readonly docId: string; readonly seq: number; readonly delta: string }
  | {
      readonly type: 'stream.end';
      readonly docId: string;
      readonly status: MessageStatus;
      /** Authoritative final content (the final parse is keyed on its hash). */
      readonly content: string;
    };
