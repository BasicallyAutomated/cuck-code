/**
 * The markdown engine: everything markdown.worker does, environment-neutral, so the same code runs in the
 * worker (wired to RPC + the delta port by worker-main.ts) and in-process (unit tests, via the client's
 * in-process factory).
 *
 *  - renderMessages: finished messages, one `rendered` event per message as soon as it is ready; a
 *    worker-side LRU (hast-node budget) answers repeats without parsing; latest-wins per key (an item
 *    superseded by a newer request for the same key is skipped); the RPC watchdog is pinged between
 *    message segments and messages.
 *  - streams (DeltaPortMessage): text accumulates per doc; updates are coalesced to at most one patch
 *    per doc per FLUSH_DELAY_MS (setTimeout pacing; latest-wins: intermediate states are never parsed);
 *    a patch carries only newly promoted/re-emitted blocks, the tail and the raw text delta.
 *  - stream end: the authoritative content is compared with what was streamed; normally the stream's
 *    own builder is finalised, after a sequence gap (lost or reordered delta) the message is re-rendered
 *    from the content (resync). `stream.final.changed` lists only blocks whose (ordinal, hash) differ
 *    from what the main thread holds.
 *  - failures: the builder and the parser stack are bounded by design, but a throw from them (a parser
 *    bug, a stack overflow on input nobody anticipated) must not cost more than that one document: a
 *    stream whose update throws continues as plain text and still ends with its `stream.final`; a
 *    finished message whose render throws is answered as plain text.
 */
import { hashString } from '../../lib/hash.ts';
import { Lru } from '../../lib/lru.ts';
import { yieldToMain } from '../../lib/schedule.ts';
import {
  DocBuilder,
  idPrefixFor,
  renderDocument,
  renderPlainDocument,
  type BuiltBlock,
  type RenderedDocument,
  type UpdateResult,
} from './blocks.ts';
import type { RichTextDocJson } from '../../lib/rich-text.ts';
import { markdownToEditorDoc } from './editor-doc.ts';
import { NewlineNormalizer, normalizeNewlines } from './guard.ts';
import { listGrammars } from './highlight.ts';
import { htmlDocument, type HtmlDocumentOptions } from './html-document.ts';
import { createPipeline, type Pipeline } from './pipeline.ts';
import {
  PIPELINE_VERSION,
  type DeltaPortMessage,
  type HastBlock,
  type MarkdownReady,
  type MarkdownStats,
  type MarkdownStrings,
  type RenderItem,
  type RenderedMessageEvent,
  type StreamFinalEvent,
  type StreamPatchEvent,
} from './protocol.ts';

/** ~one frame: patches are coalesced to at most one per doc per this interval. */
export const FLUSH_DELAY_MS = 16;
/**
 * Worker-side render cache budget, in hast nodes (plain LRU). It is the second line only: the main thread's
 * RenderStore keeps every loaded message of the open and recently opened conversations (see
 * src/app/markdown/renderStore.ts) and asks the worker only on its own misses, so a message this
 * cache dropped is parsed again only when the main thread lost it too (its conversation was evicted).
 */
export const WORKER_CACHE_NODES = 200_000;

export interface EngineEvents {
  rendered(event: RenderedMessageEvent): void;
  patch(event: StreamPatchEvent): void;
  final(event: StreamFinalEvent): void;
}

export interface EngineOptions {
  readonly strings: MarkdownStrings;
  readonly events: EngineEvents;
  readonly flushDelayMs?: number;
  readonly cacheBudgetNodes?: number;
  /** Cooperative yield between units of work (default: yieldToMain). */
  readonly yieldControl?: () => Promise<void>;
  /** Content-free diagnostics (event names and counts only). */
  readonly log?: (event: string) => void;
}

export interface RenderContext {
  readonly signal?: AbortSignal;
  /** Liveness ping (resets the caller's RPC watchdog). */
  readonly progress?: () => void;
}

export interface MarkdownEngine {
  ready(): MarkdownReady;
  renderMessages(items: readonly RenderItem[], context?: RenderContext): Promise<{ readonly count: number }>;
  evict(keys: readonly string[]): void;
  stats(): MarkdownStats;
  /** A standalone HTML file of `markdown` (export; uncached). */
  renderHtml(markdown: string, document: HtmlDocumentOptions): string;
  acceptDelta(message: DeltaPortMessage): void;
  /** Publishes pending stream patches now instead of at the next coalescing tick. */
  flush(): void;
  /** Markdown → the rich-text editor's document (./editor-doc.ts); never cached (a document loads once). */
  toEditorDoc(markdown: string): RichTextDocJson;
  dispose(): void;
}

interface CachedRender {
  readonly contentHash: string;
  readonly blocks: readonly BuiltBlock[];
}

interface StreamDoc {
  readonly docId: string;
  builder: DocBuilder;
  normalizer: NewlineNormalizer;
  /** Raw accumulated text (compared with the authoritative content at the end). */
  raw: string;
  /** Raw text appended since the last patch. */
  pendingDelta: string;
  lastSeq: number | undefined;
  gap: boolean;
  rev: number;
  dirty: boolean;
  /** What the main thread holds: stable ordinal → hash, plus the last tail and section sent. */
  readonly sent: Map<number, string>;
  tail: HastBlock | null;
  section: HastBlock | null;
}

/** Strips worker-only fields before a block crosses postMessage. */
function wire(block: BuiltBlock): HastBlock {
  return { ordinal: block.ordinal, hash: block.hash, hast: block.hast, codeTexts: block.codeTexts };
}

/** Id prefix of an exported file's footnotes and headings (one document per file, so one fixed prefix). */
const EXPORT_ID_PREFIX = 'doc-';

export function createMarkdownEngine(options: EngineOptions): MarkdownEngine {
  const { events } = options;
  const flushDelayMs = options.flushDelayMs ?? FLUSH_DELAY_MS;
  const yieldControl = options.yieldControl ?? yieldToMain;
  const log = options.log ?? (() => undefined);
  const pipeline: Pipeline = createPipeline(options.strings);
  const cache = new Lru<string, CachedRender>({ maxCost: options.cacheBudgetNodes ?? WORKER_CACHE_NODES });
  /** Newest content hash requested per key, with the request that asked for it (latest-wins). */
  const latest = new Map<string, { readonly hash: string; readonly request: number }>();
  let requests = 0;
  const docs = new Map<string, StreamDoc>();
  const pingers = new Set<() => void>();
  const counters = { parses: 0, cacheHits: 0, streamPatches: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  /** Any progress is proof of life for every request waiting on this worker. */
  function pingAll(): void {
    for (const ping of pingers) ping();
  }

  function newDoc(docId: string): StreamDoc {
    return {
      docId,
      builder: new DocBuilder(pipeline, idPrefixFor(docId), { progress: pingAll }),
      normalizer: new NewlineNormalizer(),
      raw: '',
      pendingDelta: '',
      lastSeq: undefined,
      gap: false,
      rev: 0,
      dirty: false,
      sent: new Map(),
      tail: null,
      section: null,
    };
  }

  function schedule(): void {
    if (timer !== undefined || disposed) return;
    timer = setTimeout(() => {
      timer = undefined;
      flushAll();
    }, flushDelayMs);
  }

  /**
   * Updates a stream's builder; when that throws, the document continues as plain text: a fresh builder
   * in plain mode over everything received so far (its blocks replace what was shown, ordinal by ordinal;
   * the final's block count drops any left over).
   */
  function update(doc: StreamDoc, final: boolean): UpdateResult {
    try {
      return doc.builder.update({ final });
    } catch {
      log('stream.update failed');
      const builder = new DocBuilder(pipeline, idPrefixFor(doc.docId));
      builder.forcePlain();
      // A CR held back by the normalizer is not part of the builder's text until the stream ends.
      builder.append(normalizeNewlines(final || !doc.raw.endsWith('\r') ? doc.raw : doc.raw.slice(0, -1)));
      doc.builder = builder;
      return builder.update({ final });
    }
  }

  /** Renders a finished document; a render that throws (anything but an abort) falls back to plain text. */
  async function renderSafely(
    content: string,
    key: string,
    between: () => Promise<void>,
    signal?: AbortSignal,
  ): Promise<RenderedDocument> {
    try {
      return await renderDocument(pipeline, content, idPrefixFor(key), between, { progress: pingAll });
    } catch (error) {
      if (signal?.aborted === true) throw error;
      log('render failed');
      return renderPlainDocument(pipeline, content, idPrefixFor(key));
    }
  }

  function publish(doc: StreamDoc): void {
    doc.dirty = false;
    const { emitted, tail: built, section: builtSection } = update(doc, false);
    const tail = built ? wire(built) : null;
    const section = builtSection ? wire(builtSection) : null;
    const tailChanged = tail?.hash !== doc.tail?.hash || tail?.ordinal !== doc.tail?.ordinal;
    const sectionChanged = section?.hash !== doc.section?.hash || section?.ordinal !== doc.section?.ordinal;
    if (emitted.length === 0 && !tailChanged && !sectionChanged && doc.pendingDelta === '') return;
    for (const block of emitted) doc.sent.set(block.ordinal, block.hash);
    // A promoted block may now occupy the ordinal the previous tail held.
    doc.tail = tail;
    doc.section = section;
    doc.rev++;
    counters.streamPatches++;
    const textDelta = doc.pendingDelta;
    doc.pendingDelta = '';
    events.patch({
      docId: doc.docId,
      rev: doc.rev,
      promoted: emitted.map(wire),
      tail,
      textDelta,
      // Sent only when it changed: tail updates do not carry the section.
      ...(sectionChanged ? { section } : {}),
    });
    pingAll();
  }

  function flushAll(): void {
    clearTimeout(timer);
    timer = undefined;
    for (const doc of docs.values()) if (doc.dirty) publish(doc);
  }

  function append(doc: StreamDoc, delta: string): void {
    doc.raw += delta;
    doc.pendingDelta += delta;
    doc.builder.append(doc.normalizer.push(delta));
    doc.dirty = true;
    schedule();
  }

  async function end(doc: StreamDoc, message: Extract<DeltaPortMessage, { type: 'stream.end' }>): Promise<void> {
    // Deliver what the main thread has not seen yet (text delta, last tail) before the final event.
    if (doc.dirty || doc.pendingDelta !== '') publish(doc);
    const contentHash = hashString(message.content);
    let blocks: readonly BuiltBlock[];
    let nodeCount: number;
    if (!doc.gap && normalizeNewlines(doc.raw) === normalizeNewlines(message.content)) {
      doc.builder.append(doc.normalizer.end());
      update(doc, true);
      blocks = doc.builder.blocks();
      nodeCount = blocks.reduce((sum, block) => sum + block.nodeCount, 0);
    } else {
      // Resync: the streamed text is not the message (a lost delta, or the server rewrote it).
      log('stream.resync');
      counters.parses++;
      const rendered = await renderSafely(message.content, doc.docId, async () => {
        pingAll();
        await yieldControl();
      });
      blocks = rendered.blocks;
      nodeCount = rendered.nodeCount;
    }
    if (disposed) return;
    cache.set(doc.docId, { contentHash, blocks }, nodeCount);
    const changed = blocks.filter((block) => {
      if (doc.sent.get(block.ordinal) === block.hash) return false;
      if (doc.section?.ordinal === block.ordinal && doc.section.hash === block.hash) return false;
      return !(doc.tail?.ordinal === block.ordinal && doc.tail.hash === block.hash);
    });
    events.final({
      docId: doc.docId,
      status: message.status,
      contentHash,
      blockCount: blocks.length,
      changed: changed.map(wire),
    });
  }

  function acceptDelta(message: DeltaPortMessage): void {
    if (disposed) return;
    switch (message.type) {
      case 'stream.open': {
        const doc = newDoc(message.docId);
        docs.set(message.docId, doc);
        if (message.initialText !== '') append(doc, message.initialText);
        return;
      }
      case 'stream.append': {
        let doc = docs.get(message.docId);
        if (!doc) {
          log('stream.append without open');
          doc = newDoc(message.docId);
          docs.set(message.docId, doc);
        }
        if (doc.lastSeq !== undefined) {
          if (message.seq <= doc.lastSeq) {
            log('stream.append duplicate');
            return;
          }
          if (message.seq !== doc.lastSeq + 1) {
            log('stream.append gap');
            doc.gap = true;
          }
        }
        doc.lastSeq = message.seq;
        append(doc, message.delta);
        return;
      }
      case 'stream.end': {
        const doc = docs.get(message.docId) ?? newDoc(message.docId);
        docs.delete(message.docId);
        void end(doc, message).catch(() => {
          log('stream.end failed');
        });
        return;
      }
      default:
        return;
    }
  }

  async function renderMessages(
    items: readonly RenderItem[],
    context: RenderContext = {},
  ): Promise<{ readonly count: number }> {
    const ping = context.progress;
    if (ping) pingers.add(ping);
    const request = ++requests;
    const hashes = items.map((item) => hashString(item.content));
    items.forEach((item, index) => latest.set(item.key, { hash: hashes[index] ?? '', request }));
    try {
      let count = 0;
      for (const [index, item] of items.entries()) {
        context.signal?.throwIfAborted();
        const contentHash = hashes[index] ?? '';
        // Superseded by a newer request with different content: that request renders this key.
        if (latest.get(item.key)?.hash !== contentHash) continue;
        const cached = cache.get(item.key);
        let blocks: readonly BuiltBlock[];
        if (cached?.contentHash === contentHash) {
          counters.cacheHits++;
          blocks = cached.blocks;
        } else {
          counters.parses++;
          const rendered = await renderSafely(
            item.content,
            item.key,
            async () => {
              pingAll();
              context.signal?.throwIfAborted();
              await yieldControl();
            },
            context.signal,
          );
          blocks = rendered.blocks;
          cache.set(item.key, { contentHash, blocks }, rendered.nodeCount);
        }
        if (disposed) break;
        events.rendered({ key: item.key, contentHash, blocks: blocks.map(wire) });
        count++;
        pingAll();
        // Let stream deltas, coalesced patches and cancels run between messages.
        await yieldControl();
      }
      return { count };
    } finally {
      if (ping) pingers.delete(ping);
      for (const item of items) if (latest.get(item.key)?.request === request) latest.delete(item.key);
    }
  }

  return {
    ready: () => ({ pipelineVersion: PIPELINE_VERSION, grammars: listGrammars() }),
    renderMessages,
    evict(keys) {
      for (const key of keys) cache.delete(key);
    },
    stats: () => ({ ...counters }),
    renderHtml(markdown, document) {
      counters.parses++;
      const { hast } = pipeline.render(pipeline.parse(markdown), EXPORT_ID_PREFIX);
      return htmlDocument(hast, document);
    },
    acceptDelta,
    flush: flushAll,
    toEditorDoc: (markdown) => markdownToEditorDoc(pipeline, markdown),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      timer = undefined;
      docs.clear();
      cache.clear();
      pingers.clear();
    },
  };
}
