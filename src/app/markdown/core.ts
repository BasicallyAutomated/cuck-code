/**
 * MarkdownClient core, shared by the worker-backed client and the in-process one (they differ only in
 * the backend that parses).
 *
 * Finished messages (renderMessages):
 *  - cache first: an entry whose cache id — hash(key, contentHash, PIPELINE_VERSION, catalogHash) —
 *    matches is a hit and sends nothing to the worker (its plain-text mirror is still brought up to date:
 *    a stream's mirror is its deltas, which can differ from the final content after a resync); an
 *    identical request already in flight is joined; a request with different content for the same key
 *    supersedes the older one;
 *  - each message's hast arrives as its own `rendered` event and is converted on the main thread in
 *    ≤ 4 ms slices (createSlicer); the slice budget carries across messages, so conversions queued back
 *    to back still yield every 4 ms; blocks whose hash did not change keep their previous objects;
 *  - deadline: unfinished items become plain-text entries and are upgraded to markdown later, but only
 *    while no row shows them (off-screen), so a visible row never reflows;
 *  - watchdog: each call gets 250 ms + 1 ms/KB of its largest in-flight message, reset by the worker's
 *    progress pings; when a batch fails (timeout, crash) its items are retried one at a time, so only
 *    the message that wedged the worker ends up plain (and is not retried again this session);
 *  - circuit breaker (backend `degrade`): plain text for everything, for the rest of the session.
 *
 * Streams: deltas never pass through here — markdown.worker receives them from api.worker and sends
 * patches (newly stable blocks + the tail + the text delta). The core converts only those blocks, keeps
 * every other block's object, and publishes to the store (row listeners, then stream listeners). In
 * plain mode with the delta port on the main thread, the deltas are read here and shown as text.
 * Highlight upgrades: when a fence closes, the worker re-sends every chunk of it highlighted (a patch or
 * the final can carry dozens). A chunk that replaces a shown code chunk with the same text (same lines,
 * same height) — the plain tail chunk the closing patch promotes included — keeps the plain one on screen; the highlighted one is converted later, one ≤ 4 ms slice per
 * rendered frame, each slice published once (its row re-render lands in that frame, never in a merged
 * long one). An upgrade applies only while the plain chunk it replaces is still the one shown (any later
 * patch, final, takeover or eviction makes it stale).
 *
 * A stream always ends, whatever goes wrong on the way:
 *  - normally with its `stream.final`;
 *  - through `renderMessages` for its key (the completed message): it first waits briefly for the
 *    stream's own final (normally a cache hit then), and takes the key over if none comes — no final can
 *    come when the delta port died with a worker, api.worker restarted mid-stream, or the worker failed
 *    to end it. Late patches and finals of a stream taken over are ignored;
 *  - through `closeStream` (stopped / failed streams that will not be completed).
 * A final can overtake the `message.created` that makes the caller open the stream (they come from
 * different workers): an `openStream` right after its key's final keeps the finished render.
 *
 * A worker crash loses the delta port it held. With `requestDeltaPort` the backend hands a fresh one to
 * the next worker (whose producer re-opens every active stream in full) and live streams continue; without
 * it, live streams keep what they had shown and later streams show nothing until completed (see index.ts).
 * A producer crash is the mirror image: `attachDeltaPort` takes the new port its replacement writes to
 * (the streams it was serving died with it and end through closeStream / renderMessages).
 */
import { hashParts, hashString } from '../../lib/hash.ts';
import type { RichTextDocJson } from '../../lib/rich-text.ts';
import { afterNextFrame, createSlicer } from '../../lib/schedule.ts';
import { registerDevApi } from '../../dev/probes.ts';
import {
  PIPELINE_VERSION,
  type DeltaPortMessage,
  type HastBlock,
  type MarkdownStats,
  type RenderItem,
  type RenderedMessageEvent,
  type StreamFinalEvent,
  type StreamPatchEvent,
} from '../../workers/markdown/protocol.ts';
import { isRpcError } from '../../workers/rpc/client.ts';
import type {
  HtmlDocumentOptions,
  MarkdownClient,
  RenderBatchOptions,
  RenderedBlock,
  RenderRequestItem,
  RowKey,
} from './api.ts';
import { asStable, convertBlock, groupOf } from './convert.ts';
import { MarkdownRenderStore, type EntryMeta, type MessageSnapshot } from './renderStore.ts';

/** Main-thread conversion slice. */
export const SLICE_BUDGET_MS = 4;
/** Watchdog budget per message: base + 1 ms per KB. */
export const WATCHDOG_BASE_MS = 250;
/** While a stream is open and silent this long, the worker is probed (a wedged one trips its watchdog). */
export const PROBE_INTERVAL_MS = 2_500;
export const PROBE_BUDGET_MS = 2_000;
/** Plain-mode stream text is published at most once per frame. */
export const PLAIN_PUBLISH_MS = 16;
/** How long renderMessages waits for a live stream's own final before taking its key over. */
export const STREAM_FINAL_GRACE_MS = 1_000;
/** An openStream this soon after its key's final belongs to the stream that just finished. */
export const FINAL_RACE_MS = 1_000;
/**
 * A highlight-upgrade slice skips a frame that handled stream work this recently (a patch, a final, a
 * history result): that work's publish and row render plus the upgrade's would make the frame long.
 */
export const UPGRADE_QUIET_MS = 34;
/** The longest an upgrade slice waits for a quiet frame (a reply that streams on after its fence). */
export const UPGRADE_MAX_WAIT_MS = 500;

export interface CoreHooks {
  rendered(event: RenderedMessageEvent): void;
  patch(event: StreamPatchEvent): void;
  final(event: StreamFinalEvent): void;
  /**
   * Circuit open / worker never started: plain text for the session. `listening`: the backend reads the
   * delta port on the main thread (streams keep showing text); may be called again once that changes.
   */
  degrade(listening: boolean): void;
  /** The delta port went down with a crashed worker and none replaces it: no more patches this session. */
  orphanStreams(): void;
  /**
   * A fresh delta port reached a new worker generation: its producer re-opens every active stream in
   * full there, so the next patch of each live stream restarts it.
   */
  reconnected(): void;
  /** Delta read on the main thread (plain mode only). */
  plainDelta(message: DeltaPortMessage): void;
}

export interface MarkdownBackend {
  readonly ready: Promise<void>;
  /** Renders; one `rendered` event per message arrives before this settles. Rejects with an RpcError. */
  render(items: readonly RenderItem[], options: { readonly budgetMs: number }): Promise<void>;
  evict(keys: readonly string[]): void;
  /** Worker counters, or null when the worker is unavailable. */
  stats(): Promise<MarkdownStats | null>;
  /** A standalone HTML file of one text (optional; see MarkdownClient.renderHtml). */
  renderHtml?(markdown: string, document: HtmlDocumentOptions): Promise<string>;
  /** Liveness round trip (optional; worker backends only). */
  probe?(): void;
  /** A new delta port from a respawned producer (optional; worker backends only). */
  attachDeltaPort?(port: MessagePort): void;
  /** Markdown → the rich-text editor's document (MarkdownClient.toEditorDoc); absent: unsupported. */
  toEditorDoc?(markdown: string): Promise<RichTextDocJson>;
  dispose(): void;
}

export interface CoreOptions {
  readonly catalogHash: string;
  /** Render-cache budget in hast nodes (default RENDER_CACHE_NODES). */
  readonly cacheBudgetNodes?: number;
  /** Diagnostics (event names only; never content). */
  readonly log?: (event: string) => void;
  /** Register the `markdownStats` dev API (dev/e2e builds). Default true. */
  readonly devApi?: boolean;
}

interface Pending {
  readonly key: RowKey;
  readonly conversationId: string;
  readonly content: string;
  readonly contentHash: string;
  readonly cacheId: string;
  readonly done: Promise<void>;
  readonly resolve: () => void;
  state: 'waiting' | 'converting' | 'settled';
  /** A plain fallback is showing (deadline); the markdown must wait until the row is off-screen. */
  fellBack: boolean;
}

interface TailState {
  readonly block: RenderedBlock;
  readonly hash: string;
  readonly cost: number;
}

interface LiveStream {
  readonly key: RowKey;
  conversationId: string;
  /** Indexed by ordinal. Written through setLiveBlock / restartLive only (they keep `stable` current). */
  blocks: (RenderedBlock | undefined)[];
  hashes: (string | undefined)[];
  costs: number[];
  /**
   * What a publish needs of the stable blocks, rebuilt only when one of them changed (a promotion, an
   * upgrade, a restart) — a patch that only moves the tail copies nothing per block and sums nothing.
   */
  stable: StableSnapshot | null;
  tail: TailState | null;
  /** The streaming footnote section (after the tail; see StreamPatchEvent.section). */
  section: TailState | null;
  rev: number;
  text: string;
  lastSeq: number | undefined;
  /** No delta can reach this stream any more: it ends through renderMessages / closeStream. */
  deaf: boolean;
  /** The next patch comes from a new worker generation that re-opened the stream in full. */
  restart: boolean;
}

const plainCost = (text: string): number => 1 + Math.ceil(text.length / 64);

/** The stable blocks of a live stream as the store holds them (see LiveStream.stable). */
interface StableSnapshot {
  readonly blocks: readonly RenderedBlock[];
  readonly hashes: readonly string[];
  readonly costs: readonly number[];
  readonly cost: number;
}

/** A highlighted fence chunk waiting to replace the plain chunk (hash `from`) shown at its ordinal. */
interface Upgrade {
  readonly from: string;
  readonly block: HastBlock;
}

/** Whether `block` only re-renders `current` highlighted: both code chunks with the same text. */
function isHighlightUpgrade(current: RenderedBlock | undefined, block: HastBlock): boolean {
  return (
    current !== undefined &&
    current.stable &&
    groupOf(current)?.kind === 'code' &&
    block.hast.data?.markdownGroup?.kind === 'code' &&
    current.codeTexts.length === 1 &&
    block.codeTexts.length === 1 &&
    current.codeTexts[0] === block.codeTexts[0]
  );
}

function newPending(item: RenderRequestItem, contentHash: string, cacheId: string): Pending {
  let resolve!: () => void;
  const done = new Promise<void>((settle) => {
    resolve = settle;
  });
  return {
    key: item.key,
    conversationId: item.conversationId,
    content: item.content,
    contentHash,
    cacheId,
    done,
    resolve,
    state: 'waiting',
    fellBack: false,
  };
}

function newLive(key: RowKey, conversationId: string): LiveStream {
  return {
    key,
    conversationId,
    blocks: [],
    hashes: [],
    costs: [],
    stable: null,
    tail: null,
    section: null,
    rev: 0,
    text: '',
    lastSeq: undefined,
    deaf: false,
    restart: false,
  };
}

export interface ClientCore extends MarkdownClient {
  readonly store: MarkdownRenderStore;
  closeStream(key: RowKey, content?: string): void;
}

export function createClientCore(options: CoreOptions, connect: (hooks: CoreHooks) => MarkdownBackend): ClientCore {
  const log = options.log ?? (() => undefined);
  const store = new MarkdownRenderStore(
    options.cacheBudgetNodes === undefined ? {} : { maxCost: options.cacheBudgetNodes },
  );
  const slicer = createSlicer(SLICE_BUDGET_MS);
  /** Highlight upgrades: their slices publish to the screen, so one slice per rendered frame. */
  const frameSlicer = createSlicer(SLICE_BUDGET_MS, { yield: () => afterNextFrame() });
  const conversions = new Map<RowKey, number>();
  const inflight = new Map<RowKey, Pending>();
  /** Cache ids of messages that failed alone: shown as plain text, never sent again this session. */
  const poisoned = new Set<string>();
  const streams = new Map<RowKey, LiveStream>();
  const plainDirty = new Set<LiveStream>();
  /** Keys whose stream was taken over (renderMessages / closeStream): its late patches and final are stale. */
  const superseded = new Set<RowKey>();
  /** When each key's stream.final arrived (the openStream-after-final race, see the module comment). */
  const recentFinals = new Map<RowKey, number>();
  /** renderMessages calls waiting for a live stream's final (or its takeover). */
  const streamEndWaiters = new Map<RowKey, Set<() => void>>();
  let parseRequests = 0;
  let mode: 'markdown' | 'plain' = 'markdown';
  /** Plain mode only: the delta port is read here, so streams still receive their text. */
  let plainListening = false;
  /** The worker that held the delta port crashed and none replaced it: no patches until reconnected. */
  let deltaLost = false;
  let conversionQueue: Promise<void> = Promise.resolve();
  /** Pending highlight upgrades by key, then ordinal (see the module comment). */
  const upgrades = new Map<RowKey, Map<number, Upgrade>>();
  let upgrading = false;
  let retryQueue: Promise<void> = Promise.resolve();
  let plainTimer: ReturnType<typeof setTimeout> | undefined;
  let probeTimer: ReturnType<typeof setInterval> | undefined;
  let lastWorkerSignal = performance.now();
  /** When stream or render work last reached the main thread (see UPGRADE_QUIET_MS). */
  let lastStreamWork = Number.NEGATIVE_INFINITY;
  let disposed = false;
  /** Read after awaits: TypeScript would keep the narrowing from before the await otherwise. */
  const isDisposed = (): boolean => disposed;
  /** Set right after the hooks exist (hooks the backend calls during `connect` must not need it). */
  const backendRef: { current?: MarkdownBackend } = {};

  const cacheIdOf = (key: RowKey, contentHash: string): string =>
    hashParts([key, contentHash, PIPELINE_VERSION, options.catalogHash]);

  function counted(key: RowKey): void {
    conversions.set(key, (conversions.get(key) ?? 0) + 1);
  }

  // ── finished messages ──────────────────────────────────────────────────────────────────────────

  function settle(pending: Pending): void {
    if (inflight.get(pending.key) === pending) inflight.delete(pending.key);
    if (pending.state === 'settled') return;
    pending.state = 'settled';
    pending.resolve();
  }

  function storePlain(pending: Pending, deferred: boolean): void {
    const snapshot: MessageSnapshot = { status: 'plain', blocks: [], plainText: pending.content, streaming: false };
    store.set(pending.key, snapshot, {
      conversationId: pending.conversationId,
      cacheId: pending.cacheId,
      cost: plainCost(pending.content),
      streaming: false,
      deferred,
    });
  }

  function poison(pending: Pending): void {
    log('markdown.render.poisoned');
    poisoned.add(pending.cacheId);
    storePlain(pending, false);
    settle(pending);
  }

  /** Largest message the worker may be busy with: its budget must cover that one. */
  function budgetFor(pendings: readonly Pending[]): number {
    let chars = 0;
    for (const pending of pendings) chars = Math.max(chars, pending.content.length);
    for (const pending of inflight.values()) chars = Math.max(chars, pending.content.length);
    return WATCHDOG_BASE_MS + Math.ceil(chars / 1024);
  }

  function send(pendings: readonly Pending[], retry: boolean): Promise<void> {
    parseRequests += pendings.length;
    const items = pendings.map((pending) => ({ key: pending.key, content: pending.content }));
    const backend = backendRef.current;
    if (!backend) return Promise.resolve();
    return backend.render(items, { budgetMs: budgetFor(pendings) }).then(
      () => {
        // Every item that was rendered has been announced by now; the rest were superseded worker-side.
        for (const pending of pendings) if (pending.state === 'waiting') settle(pending);
      },
      (error: unknown) => {
        failed(
          pendings.filter((pending) => pending.state === 'waiting' && inflight.get(pending.key) === pending),
          error,
          retry,
        );
      },
    );
  }

  function failed(pendings: readonly Pending[], error: unknown, retry: boolean): void {
    if (pendings.length === 0) return;
    if (disposed || isRpcError(error, 'disposed') || isRpcError(error, 'cancelled')) {
      pendings.forEach(settle);
      return;
    }
    if (isRpcError(error, 'degraded')) {
      degrade(false);
      for (const pending of pendings) {
        storePlain(pending, false);
        settle(pending);
      }
      return;
    }
    // Timeout, crash, handler error: find the culprit by sending the items one at a time.
    if (retry || pendings.length === 1) {
      pendings.forEach(poison);
      return;
    }
    log('markdown.render.isolate');
    for (const pending of pendings) {
      retryQueue = retryQueue.then(async () => {
        if (pending.state !== 'waiting' || inflight.get(pending.key) !== pending || mode === 'plain') return;
        await send([pending], true);
      });
    }
  }

  async function convertPending(pending: Pending, event: RenderedMessageEvent): Promise<void> {
    if (disposed || inflight.get(pending.key) !== pending) {
      settle(pending);
      return;
    }
    const previous = store.entry(pending.key);
    const blocks: RenderedBlock[] = [];
    const hashes: string[] = [];
    const costs: number[] = [];
    for (const block of event.blocks) {
      // Checked before every block, the first one included: the budget carries over from whatever ran
      // before in this task (conversions queued back to back), and only a real yield starts a new slice.
      if (slicer.shouldYield()) {
        await slicer.yield();
        if (isDisposed() || inflight.get(pending.key) !== pending) {
          settle(pending);
          return;
        }
      }
      const reusable = previous?.message.blocks[block.ordinal];
      if (
        previous?.meta.hashes?.[block.ordinal] === block.hash &&
        reusable?.ordinal === block.ordinal &&
        reusable.stable
      ) {
        blocks.push(reusable);
        costs.push(previous.meta.costs?.[block.ordinal] ?? 1);
      } else {
        const converted = convertBlock(block, true);
        blocks.push(converted.block);
        costs.push(converted.cost);
      }
      hashes.push(block.hash);
    }
    if (isDisposed() || inflight.get(pending.key) !== pending) {
      settle(pending);
      return;
    }
    inflight.delete(pending.key);
    const snapshot: MessageSnapshot = { status: 'ready', blocks, plainText: pending.content, streaming: false };
    const meta: EntryMeta = {
      conversationId: pending.conversationId,
      cacheId: pending.cacheId,
      hashes,
      costs,
      cost: costs.reduce((sum, cost) => sum + cost, 0),
      streaming: false,
    };
    if (pending.fellBack) store.upgrade(pending.key, snapshot, meta);
    else store.set(pending.key, snapshot, meta);
    counted(pending.key);
    settle(pending);
  }

  function rendered(event: RenderedMessageEvent): void {
    lastWorkerSignal = performance.now();
    lastStreamWork = lastWorkerSignal;
    const pending = inflight.get(event.key);
    if (pending?.contentHash !== event.contentHash || pending.state !== 'waiting') return;
    pending.state = 'converting';
    conversionQueue = conversionQueue
      .then(() => convertPending(pending, event))
      .catch(() => {
        // A block the converter rejects: show the message as text rather than nothing.
        log('markdown.convert.failed');
        if (inflight.get(pending.key) === pending) poison(pending);
      });
  }

  /**
   * A cache hit: nothing to parse, but the entry is brought up to date with the request — the plain-text
   * mirror (copy, textOf) of a finished stream is its deltas, which can differ from the final content
   * (resync after a lost delta, server-side rewrite), and the stream may not have known its conversation.
   */
  function refreshHit(item: RenderRequestItem): void {
    const entry = store.entry(item.key);
    if (!entry) return;
    if (entry.message.plainText !== item.content) {
      const { status, blocks, streaming } = entry.message;
      store.set(
        item.key,
        { status, blocks, plainText: item.content, streaming },
        { ...entry.meta, conversationId: item.conversationId },
      );
    } else if (entry.meta.conversationId !== item.conversationId) {
      store.retag(item.key, item.conversationId);
    }
  }

  /** Starts (or joins) the work for finished messages whose keys no live stream owns; returns the waits. */
  function prepare(items: readonly RenderRequestItem[]): Pending[] {
    const waits: Pending[] = [];
    const toSend: Pending[] = [];
    for (const item of items) {
      const contentHash = hashString(item.content);
      const cacheId = cacheIdOf(item.key, contentHash);
      const current = inflight.get(item.key);
      if (current?.cacheId === cacheId) {
        waits.push(current);
        continue;
      }
      const entry = store.entry(item.key);
      if (
        entry?.meta.cacheId === cacheId &&
        (entry.message.status === 'ready' || entry.meta.deferred === true || mode === 'plain' || poisoned.has(cacheId))
      ) {
        refreshHit(item);
        continue;
      }
      if (current) settle(current);
      const pending = newPending(item, contentHash, cacheId);
      if (mode === 'plain' || poisoned.has(cacheId)) {
        storePlain(pending, false);
        continue;
      }
      inflight.set(item.key, pending);
      toSend.push(pending);
      waits.push(pending);
    }
    if (toSend.length > 0) void send(toSend, false);
    return waits;
  }

  /**
   * Resolves when `tasks` are done or the deadline passes (pendings still unsettled then — `waits`, and
   * whatever `deferred` holds by that time — fall back to plain text); rejects on abort.
   */
  function waitFor(
    waits: readonly Pending[],
    deferred: readonly Pending[],
    tasks: readonly Promise<void>[],
    batch: RenderBatchOptions,
  ): Promise<void> {
    const { signal, deadlineMs } = batch;
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      function onAbort(): void {
        cleanup();
        // The work itself continues: its result is cached for when the rows come back.
        reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      if (deadlineMs !== undefined) {
        timer = setTimeout(
          () => {
            cleanup();
            for (const pending of [...waits, ...deferred]) {
              if (pending.state === 'settled' || pending.fellBack) continue;
              // A stream taken over keeps showing what it streamed until its render arrives (no reflow
              // to plain text in the row the user is most likely reading).
              if (store.entry(pending.key)?.meta.streaming === true) continue;
              pending.fellBack = true;
              storePlain(pending, true);
            }
            resolve();
          },
          Math.max(0, deadlineMs),
        );
      }
      void Promise.all(tasks).then(() => {
        cleanup();
        resolve();
      });
    });
  }

  /** Whether a live stream's final (or plain-mode end) can still arrive. */
  function canEnd(live: LiveStream): boolean {
    if (live.deaf) return false;
    return mode === 'markdown' ? !deltaLost : plainListening;
  }

  /** Resolves once none of `keys` has a live stream, or after STREAM_FINAL_GRACE_MS. */
  function streamsEnded(keys: readonly RowKey[]): Promise<void> {
    const open = new Set(keys.filter((key) => streams.has(key)));
    if (open.size === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const listeners = new Map<RowKey, () => void>();
      const finish = (): void => {
        clearTimeout(timer);
        for (const [key, listener] of listeners) streamEndWaiters.get(key)?.delete(listener);
        resolve();
      };
      const timer = setTimeout(finish, STREAM_FINAL_GRACE_MS);
      for (const key of open) {
        const listener = (): void => {
          open.delete(key);
          if (open.size === 0) finish();
        };
        listeners.set(key, listener);
        let set = streamEndWaiters.get(key);
        if (!set) {
          set = new Set();
          streamEndWaiters.set(key, set);
        }
        set.add(listener);
      }
    });
  }

  function streamEnded(key: RowKey): void {
    const set = streamEndWaiters.get(key);
    if (!set) return;
    streamEndWaiters.delete(key);
    for (const listener of [...set]) listener();
  }

  /** The key's stream will not end on its own (or not in time): whoever takes over renders it. */
  function takeOver(live: LiveStream): void {
    log('markdown.stream.takeover');
    streams.delete(live.key);
    plainDirty.delete(live);
    superseded.add(live.key);
    streamEnded(live.key);
    syncProbe();
  }

  async function renderMessages(items: readonly RenderRequestItem[], batch: RenderBatchOptions = {}): Promise<void> {
    batch.signal?.throwIfAborted();
    if (disposed) return;
    const now: RenderRequestItem[] = [];
    const later: RenderRequestItem[] = [];
    for (const item of items) {
      // The completed message is here: the race marker of its stream has served its purpose.
      recentFinals.delete(item.key);
      const live = streams.get(item.key);
      if (live && canEnd(live)) {
        later.push(item);
      } else {
        if (live) takeOver(live);
        now.push(item);
      }
    }
    const waits = prepare(now);
    const tasks = waits.map((pending) => pending.done);
    const deferred: Pending[] = [];
    if (later.length > 0) {
      // Normally the stream's own final arrives within a frame or two, and the request is a cache hit.
      tasks.push(
        streamsEnded(later.map((item) => item.key)).then(async () => {
          if (isDisposed()) return;
          for (const item of later) {
            const live = streams.get(item.key);
            if (live) takeOver(live);
          }
          deferred.push(...prepare(later));
          await Promise.all(deferred.map((pending) => pending.done));
        }),
      );
    }
    if (tasks.length > 0) await waitFor(waits, deferred, tasks, batch);
  }

  // ── streams ────────────────────────────────────────────────────────────────────────────────────

  /** Sets the stable block at `ordinal` (a promotion, an upgrade, the last tail at the end). */
  function setLiveBlock(live: LiveStream, ordinal: number, block: RenderedBlock, hash: string, cost: number): void {
    live.blocks[ordinal] = block;
    live.hashes[ordinal] = hash;
    live.costs[ordinal] = cost;
    live.stable = null;
  }

  /** The stable part of a live stream, rebuilt only after it changed (O(blocks) then, O(1) otherwise). */
  function stableOf(live: LiveStream): StableSnapshot {
    if (live.stable) return live.stable;
    const blocks: RenderedBlock[] = [];
    // Hashes of the stable blocks: a takeover's render reuses the blocks that did not change.
    const hashes: string[] = [];
    const costs: number[] = [];
    let cost = 0;
    for (let ordinal = 0; ordinal < live.blocks.length; ordinal++) {
      const block = live.blocks[ordinal];
      const blockCost = live.costs[ordinal] ?? 0;
      if (block) blocks.push(block);
      hashes.push(block?.stable === true ? (live.hashes[ordinal] ?? '') : '');
      costs.push(blockCost);
      cost += blockCost;
    }
    live.stable = { blocks, hashes, costs, cost };
    return live.stable;
  }

  function liveBlocks(live: LiveStream): RenderedBlock[] {
    const blocks = [...stableOf(live).blocks];
    if (live.tail && live.tail.block.ordinal >= live.blocks.length) blocks.push(live.tail.block);
    const section = live.section?.block;
    if (section && section.ordinal > (blocks[blocks.length - 1]?.ordinal ?? -1)) blocks.push(section);
    return blocks;
  }

  function publishLive(live: LiveStream): void {
    const plain = mode === 'plain';
    const stable = stableOf(live);
    const snapshot: MessageSnapshot = {
      status: plain ? 'plain' : 'ready',
      blocks: plain ? [] : liveBlocks(live),
      plainText: live.text,
      streaming: true,
    };
    store.set(
      live.key,
      snapshot,
      {
        conversationId: live.conversationId,
        // Shared until the stable blocks change (the store never mutates meta).
        hashes: stable.hashes,
        costs: stable.costs,
        cost: liveCost(live),
        streaming: true,
      },
      true,
    );
  }

  function liveCost(live: LiveStream): number {
    return stableOf(live).cost + (live.tail?.cost ?? 0) + (live.section?.cost ?? 0) + plainCost(live.text);
  }

  /**
   * First patch of a stream re-opened in full by a new worker generation: its blocks start over at
   * ordinal 0 (objects whose hash did not change are kept, so unchanged blocks do not re-render).
   */
  function restartLive(live: LiveStream, event: StreamPatchEvent): void {
    live.restart = false;
    const previous = { blocks: live.blocks, hashes: live.hashes, costs: live.costs };
    live.blocks = [];
    live.hashes = [];
    live.costs = [];
    live.stable = null;
    live.tail = null;
    live.section = null;
    for (const block of event.promoted) {
      const kept = previous.hashes[block.ordinal] === block.hash ? previous.blocks[block.ordinal] : undefined;
      if (kept) setLiveBlock(live, block.ordinal, kept, block.hash, previous.costs[block.ordinal] ?? 1);
    }
  }

  /**
   * The patch that closes a fence promotes its last chunk highlighted, where the plain tail chunk with the
   * same lines is on screen: that tail becomes the stable block for now and the highlighted chunk an upgrade,
   * like every other chunk of the fence (so the closing patch converts and commits none of them itself).
   */
  function keepTailForUpgrade(live: LiveStream, block: HastBlock): boolean {
    const tail = live.tail;
    if (tail?.block.ordinal !== block.ordinal || live.blocks[block.ordinal] !== undefined) return false;
    const plain = asStable(tail.block);
    if (!isHighlightUpgrade(plain, block)) return false;
    setLiveBlock(live, block.ordinal, plain, tail.hash, tail.cost);
    return deferUpgrade(live.key, plain, tail.hash, block);
  }

  function patch(event: StreamPatchEvent): void {
    lastWorkerSignal = performance.now();
    lastStreamWork = lastWorkerSignal;
    if (disposed || mode === 'plain' || superseded.has(event.docId)) return;
    let live = streams.get(event.docId);
    if (!live) {
      live = newLive(event.docId, store.entry(event.docId)?.meta.conversationId ?? '');
      streams.set(event.docId, live);
    }
    if (event.rev <= live.rev) return;
    live.rev = event.rev;
    let textBase = live.text;
    if (live.restart) {
      // A full re-open repeats the text already shown; a producer that only resumed does not.
      textBase = event.textDelta.startsWith(live.text) ? '' : live.text;
      restartLive(live, event);
    }
    for (const block of event.promoted) {
      if (live.hashes[block.ordinal] === block.hash && live.blocks[block.ordinal]) continue;
      if (keepTailForUpgrade(live, block)) continue;
      if (deferUpgrade(live.key, live.blocks[block.ordinal], live.hashes[block.ordinal], block)) continue;
      const converted = convertBlock(block, true);
      setLiveBlock(live, block.ordinal, converted.block, block.hash, converted.cost);
    }
    const tail = event.tail;
    if (tail === null) {
      live.tail = null;
    } else if (live.tail?.block.ordinal !== tail.ordinal || live.tail.hash !== tail.hash) {
      const converted = convertBlock(tail, false);
      live.tail = { block: converted.block, hash: tail.hash, cost: converted.cost };
    }
    const section = event.section;
    if (section === null) {
      live.section = null;
    } else if (section !== undefined) {
      if (live.section?.hash === section.hash) {
        // Moved behind a promoted block only: same element, new position.
        if (live.section.block.ordinal !== section.ordinal) {
          live.section = { ...live.section, block: { ...live.section.block, ordinal: section.ordinal } };
        }
      } else {
        const converted = convertBlock(section, false);
        live.section = { block: converted.block, hash: section.hash, cost: converted.cost };
      }
    }
    live.text = textBase + event.textDelta;
    counted(live.key);
    publishLive(live);
  }

  function final(event: StreamFinalEvent): void {
    lastWorkerSignal = performance.now();
    lastStreamWork = lastWorkerSignal;
    if (disposed || mode === 'plain') return;
    if (superseded.has(event.docId)) {
      // Taken over (renderMessages / closeStream): that render is already on its way.
      log('markdown.stream.final.stale');
      return;
    }
    const live = streams.get(event.docId) ?? newLive(event.docId, store.entry(event.docId)?.meta.conversationId ?? '');
    streams.delete(event.docId);
    // The last tail is part of the message unless the final render changed it.
    for (const last of [live.tail, live.section]) {
      if (!last) continue;
      setLiveBlock(live, last.block.ordinal, asStable(last.block), last.hash, last.cost);
    }
    live.tail = null;
    live.section = null;
    for (const block of event.changed) {
      if (deferUpgrade(live.key, live.blocks[block.ordinal], live.hashes[block.ordinal], block)) continue;
      const converted = convertBlock(block, true);
      setLiveBlock(live, block.ordinal, converted.block, block.hash, converted.cost);
    }
    live.blocks.length = Math.min(live.blocks.length, event.blockCount);
    live.hashes.length = live.blocks.length;
    live.costs.length = live.blocks.length;
    live.stable = null;
    const blocks = liveBlocks(live).map(asStable);
    const hashes = live.hashes.map((hash) => hash ?? '');
    const costs = [...live.costs];
    store.set(
      live.key,
      { status: 'ready', blocks, plainText: live.text, streaming: false },
      {
        conversationId: live.conversationId,
        cacheId: cacheIdOf(live.key, event.contentHash),
        hashes,
        costs,
        cost: costs.reduce((sum, cost) => sum + cost, 0),
        streaming: false,
      },
      true,
    );
    counted(live.key);
    noteFinal(live.key);
    streamEnded(live.key);
    syncProbe();
  }

  // ── highlight upgrades ─────────────────────────────────────────────────────────────────────────

  /**
   * Queues `block` instead of converting it now when it only highlights the plain code chunk shown at its
   * ordinal (see the module comment). Any other block at that ordinal cancels a queued upgrade.
   */
  function deferUpgrade(
    key: RowKey,
    current: RenderedBlock | undefined,
    currentHash: string | undefined,
    block: HastBlock,
  ): boolean {
    const queued = upgrades.get(key);
    if (currentHash === undefined || !isHighlightUpgrade(current, block)) {
      queued?.delete(block.ordinal);
      return false;
    }
    if (queued) queued.set(block.ordinal, { from: currentHash, block });
    else upgrades.set(key, new Map([[block.ordinal, { from: currentHash, block }]]));
    if (!upgrading) void runUpgrades();
    return true;
  }

  /** Working copy of a finished entry's blocks while upgrades apply to it (published once per slice). */
  interface FinishedEdit {
    readonly blocks: RenderedBlock[];
    readonly hashes: string[];
    readonly costs: number[];
  }

  /** Converts one queued upgrade into its stream or finished entry, if it is still current. */
  function applyUpgrade(
    key: RowKey,
    ordinal: number,
    upgrade: Upgrade,
    liveDirty: Set<LiveStream>,
    finished: Map<RowKey, FinishedEdit>,
  ): void {
    const live = streams.get(key);
    if (live) {
      if (superseded.has(key) || live.hashes[ordinal] !== upgrade.from || !live.blocks[ordinal]) return;
      const converted = convertBlock(upgrade.block, true);
      setLiveBlock(live, ordinal, converted.block, upgrade.block.hash, converted.cost);
      liveDirty.add(live);
      return;
    }
    let edit = finished.get(key);
    if (!edit) {
      const entry = store.entry(key);
      if (!entry || entry.meta.streaming || entry.message.status !== 'ready' || !entry.meta.hashes) return;
      edit = {
        blocks: [...entry.message.blocks],
        hashes: [...entry.meta.hashes],
        costs: [...(entry.meta.costs ?? [])],
      };
      finished.set(key, edit);
    }
    if (edit.hashes[ordinal] !== upgrade.from || edit.blocks[ordinal]?.ordinal !== ordinal) return;
    const converted = convertBlock(upgrade.block, true);
    edit.blocks[ordinal] = converted.block;
    edit.hashes[ordinal] = upgrade.block.hash;
    edit.costs[ordinal] = converted.cost;
  }

  function publishUpgrades(liveDirty: Set<LiveStream>, finished: Map<RowKey, FinishedEdit>): void {
    for (const live of liveDirty) if (streams.get(live.key) === live) publishLive(live);
    liveDirty.clear();
    for (const [key, edit] of finished) {
      const entry = store.entry(key);
      if (!entry) continue;
      store.set(
        key,
        { ...entry.message, blocks: edit.blocks },
        {
          ...entry.meta,
          hashes: edit.hashes,
          costs: edit.costs,
          cost: edit.costs.reduce((sum, cost) => sum + cost, 0),
        },
      );
    }
    finished.clear();
  }

  /** Takes the oldest queued upgrade (by key, then ordinal), or undefined when none is left. */
  function nextUpgrade(): { readonly key: RowKey; readonly ordinal: number; readonly upgrade: Upgrade } | undefined {
    for (const [key, queued] of upgrades) {
      const first = queued.entries().next();
      if (first.done === true) {
        upgrades.delete(key);
        continue;
      }
      const [ordinal, upgrade] = first.value;
      queued.delete(ordinal);
      if (queued.size === 0) upgrades.delete(key);
      return { key, ordinal, upgrade };
    }
    return undefined;
  }

  /**
   * Applies queued upgrades oldest first: one slice per frame, ≤ SLICE_BUDGET_MS of conversion, then ONE
   * publish. Each publish re-renders the row (React commits it in the same task), so the next slice waits
   * until that frame has rendered (`afterNextFrame`): slices resumed through `scheduler.yield()` would run
   * ahead of rendering and merge, publishes and all, into one long animation frame. A slice also skips a
   * frame that just handled stream work (UPGRADE_QUIET_MS), for up to UPGRADE_MAX_WAIT_MS.
   */
  async function runUpgrades(): Promise<void> {
    upgrading = true;
    const liveDirty = new Set<LiveStream>();
    const finished = new Map<RowKey, FinishedEdit>();
    let waitingSince = performance.now();
    try {
      while (upgrades.size > 0) {
        // Never in the task of the patch or final that queued them (which converted its own blocks already).
        await frameSlicer.yield();
        if (isDisposed() || mode === 'plain') {
          upgrades.clear();
          return;
        }
        const now = performance.now();
        if (now - lastStreamWork < UPGRADE_QUIET_MS && now - waitingSince < UPGRADE_MAX_WAIT_MS) continue;
        waitingSince = now;
        // At least one upgrade per slice, so a chunk longer than the budget still makes progress.
        do {
          const next = nextUpgrade();
          if (!next) break;
          try {
            applyUpgrade(next.key, next.ordinal, next.upgrade, liveDirty, finished);
          } catch {
            // The plain chunk stays: same text, just not highlighted.
            log('markdown.upgrade.failed');
          }
        } while (!frameSlicer.shouldYield());
        publishUpgrades(liveDirty, finished);
      }
    } finally {
      upgrading = false;
    }
  }

  /** Remembers that `key`'s stream just ended (and forgets ends too old to race an openStream). */
  function noteFinal(key: RowKey): void {
    const now = performance.now();
    for (const [other, at] of recentFinals) if (now - at >= FINAL_RACE_MS) recentFinals.delete(other);
    recentFinals.set(key, now);
  }

  /** A stream that no delta can reach: shown as awaiting its text, which arrives with renderMessages. */
  function deafStream(key: RowKey, conversationId: string): void {
    const live = newLive(key, conversationId);
    live.deaf = true;
    streams.set(key, live);
    publishLive(live);
  }

  function openStream(key: RowKey, conversationId: string): void {
    if (disposed) return;
    const finishedAt = recentFinals.get(key);
    recentFinals.delete(key);
    if (finishedAt !== undefined && performance.now() - finishedAt < FINAL_RACE_MS) {
      // Its final overtook the event that made the caller open it: keep the finished render.
      store.retag(key, conversationId);
      return;
    }
    superseded.delete(key);
    const current = inflight.get(key);
    if (current) settle(current);
    if (mode === 'markdown' ? deltaLost : !plainListening) {
      deafStream(key, conversationId);
      syncProbe();
      return;
    }
    let live = streams.get(key);
    // A stream that opens over a render already shown (a re-attached reply's open stretch: its words so far were
    // rendered from the page, and the producer re-opens it with them) keeps that render until its first patch, so the
    // words never blank for a frame.
    const shown = live === undefined && mode === 'markdown' ? store.entry(key) : undefined;
    if (live) live.conversationId = conversationId;
    else {
      live = newLive(key, conversationId);
      streams.set(key, live);
    }
    lastWorkerSignal = performance.now();
    if (shown === undefined || shown.meta.streaming || shown.message.blocks.length === 0) publishLive(live);
    syncProbe();
  }

  function closeStream(key: RowKey, content?: string): void {
    if (disposed) return;
    const live = streams.get(key);
    const conversationId = live?.conversationId ?? store.entry(key)?.meta.conversationId ?? '';
    if (content !== undefined) {
      // The completed (or partial) message: rendered like any finished one (a hit if the final came).
      void renderMessages([{ key, content, conversationId }]).catch(() => undefined);
      return;
    }
    if (!live) return;
    // No content: what has arrived is the message.
    takeOver(live);
    const plain = mode === 'plain';
    store.set(
      key,
      {
        status: plain ? 'plain' : 'ready',
        blocks: plain ? [] : liveBlocks(live).map(asStable),
        plainText: live.text,
        streaming: false,
      },
      { conversationId, cost: liveCost(live), streaming: false },
      true,
    );
  }

  // ── plain mode ─────────────────────────────────────────────────────────────────────────────────

  function flushPlain(): void {
    clearTimeout(plainTimer);
    plainTimer = undefined;
    for (const live of plainDirty) if (streams.get(live.key) === live) publishLive(live);
    plainDirty.clear();
  }

  function plainDelta(message: DeltaPortMessage): void {
    if (disposed || mode !== 'plain' || superseded.has(message.docId)) return;
    switch (message.type) {
      case 'stream.open': {
        const conversationId =
          streams.get(message.docId)?.conversationId ?? store.entry(message.docId)?.meta.conversationId ?? '';
        const live = newLive(message.docId, conversationId);
        live.text = message.initialText;
        streams.set(message.docId, live);
        publishLive(live);
        return;
      }
      case 'stream.append': {
        let live = streams.get(message.docId);
        if (!live) {
          live = newLive(message.docId, store.entry(message.docId)?.meta.conversationId ?? '');
          streams.set(message.docId, live);
        }
        if (live.lastSeq !== undefined && message.seq <= live.lastSeq) return;
        live.lastSeq = message.seq;
        live.text += message.delta;
        plainDirty.add(live);
        plainTimer ??= setTimeout(flushPlain, PLAIN_PUBLISH_MS);
        return;
      }
      case 'stream.end': {
        const live = streams.get(message.docId);
        streams.delete(message.docId);
        if (live) plainDirty.delete(live);
        const conversationId = live?.conversationId ?? store.entry(message.docId)?.meta.conversationId ?? '';
        store.set(
          message.docId,
          { status: 'plain', blocks: [], plainText: message.content, streaming: false },
          {
            conversationId,
            cacheId: cacheIdOf(message.docId, hashString(message.content)),
            cost: plainCost(message.content),
            streaming: false,
          },
          true,
        );
        noteFinal(message.docId);
        streamEnded(message.docId);
        return;
      }
      default:
        return;
    }
  }

  /**
   * Streams that will never receive another delta keep what they show (no reflow mid-stream) and end
   * through renderMessages / closeStream.
   */
  function deafenStreams(): void {
    for (const live of streams.values()) live.deaf = true;
    plainDirty.clear();
    // renderMessages calls waiting for these streams need not wait out the grace period.
    for (const key of [...streams.keys()]) streamEnded(key);
  }

  function degrade(listening: boolean): void {
    if (disposed) return;
    if (listening) plainListening = true;
    if (mode === 'plain') return;
    log('markdown.degraded');
    mode = 'plain';
    for (const pending of [...inflight.values()]) {
      storePlain(pending, false);
      settle(pending);
    }
    // Plain text for the session: live streams show their text so far as such.
    for (const live of streams.values()) publishLive(live);
    if (!plainListening) deafenStreams();
    syncProbe();
  }

  function orphanStreams(): void {
    if (deltaLost || disposed) return;
    log('markdown.delta.lost');
    deltaLost = true;
    deafenStreams();
    syncProbe();
  }

  function reconnected(): void {
    if (disposed) return;
    log('markdown.delta.reconnected');
    deltaLost = false;
    for (const live of streams.values()) {
      // The producer re-opens it in full on the new port; its revisions start over in the new worker.
      live.deaf = false;
      live.restart = true;
      live.rev = 0;
    }
    lastWorkerSignal = performance.now();
    syncProbe();
  }

  // ── liveness probe ─────────────────────────────────────────────────────────────────────────────

  /** Runs only while a stream that can still receive patches is open in markdown mode. */
  function syncProbe(): void {
    const listening = [...streams.values()].some((live) => !live.deaf);
    const wanted =
      !disposed && mode === 'markdown' && !deltaLost && listening && backendRef.current?.probe !== undefined;
    if (wanted && probeTimer === undefined) {
      probeTimer = setInterval(() => {
        if (performance.now() - lastWorkerSignal >= PROBE_INTERVAL_MS) backendRef.current?.probe?.();
      }, PROBE_INTERVAL_MS);
    } else if (!wanted && probeTimer !== undefined) {
      clearInterval(probeTimer);
      probeTimer = undefined;
    }
  }

  // ── assembly ───────────────────────────────────────────────────────────────────────────────────

  const connected = connect({ rendered, patch, final, degrade, orphanStreams, reconnected, plainDelta });
  backendRef.current = connected;

  function stats(): ReturnType<MarkdownClient['stats']> {
    return { parseRequests, conversions: Object.fromEntries(conversions) };
  }

  const unregisterDevApi =
    options.devApi === false
      ? () => undefined
      : registerDevApi('markdownStats', async () => ({
          client: stats(),
          worker: mode === 'plain' ? null : await connected.stats().catch(() => null),
        }));

  const attachDeltaPort = connected.attachDeltaPort?.bind(connected);

  return {
    ready: connected.ready,
    store,
    renderMessages,
    openStream,
    closeStream,
    ...(attachDeltaPort
      ? {
          attachDeltaPort(port: MessagePort) {
            if (disposed) port.close();
            else attachDeltaPort(port);
          },
        }
      : {}),
    renderHtml(markdown, document) {
      if (mode === 'plain' || disposed || connected.renderHtml === undefined)
        return Promise.reject(new Error('markdown: the pipeline is unavailable'));
      return connected.renderHtml(markdown, document);
    },
    textOf: (key) => streams.get(key)?.text ?? store.entry(key)?.message.plainText ?? '',
    evictConversation(conversationId) {
      const keys = store.evictConversation(conversationId);
      if (keys.length > 0 && mode === 'markdown') connected.evict(keys);
    },
    stats,
    toEditorDoc(markdown) {
      if (disposed || mode === 'plain' || connected.toEditorDoc === undefined) {
        return Promise.reject(new Error('markdown: the worker is unavailable'));
      }
      return connected.toEditorDoc(markdown);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      upgrades.clear();
      clearTimeout(plainTimer);
      syncProbe();
      unregisterDevApi();
      for (const pending of [...inflight.values()]) settle(pending);
      for (const key of [...streamEndWaiters.keys()]) streamEnded(key);
      streams.clear();
      connected.dispose();
    },
  };
}
