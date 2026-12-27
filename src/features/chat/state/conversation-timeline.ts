/**
 * ConversationTimeline — one conversation's history controller: it turns the history query's pages into
 * TimelineIndex rows, and owns paging state for the timeline's edge (PageEdge + "Load earlier messages").
 *
 * Rules it enforces:
 *  - Parse before insert: a page's messages are rendered by the markdown pipeline (in the worker, converted
 *    on the main thread in ≤ 4 ms slices) BEFORE their ids reach the index, so a row always mounts at its
 *    final height and never in the `pending` render state. A render that misses the deadline becomes plain
 *    text and is upgraded later, off-screen (see the markdown RenderStore). What else a row draws from the
 *    server (each reply's info line, `prepare`) is read in the same wait, for at most HISTORY_PREPARE_MS.
 *  - Open = the last screenful, plus ONE more page before first paint when that page cannot fill the viewport.
 *  - One paging operation at a time: `fetchOlder` hands back the in-flight promise instead of starting a
 *    second fetch, and asks TanStack not to cancel a running fetch (`cancelRefetch: false`) — a second
 *    trigger can never throw away a page that is being parsed.
 *  - A failed page shows an inline error and waits for Retry (no automatic retry, no loop).
 *
 * It is not a React object: it lives in the chat runtime as long as the conversation's history query (and any
 * stream in it), so a stream that finishes while the user is elsewhere still lands in the right rows.
 */
import type { ApiErrorBody, CursorPage, Message } from '../../../api/contract/index.ts';
import type { MarkdownClient } from '../../../app/markdown/index.ts';
import type { HistoryData } from './queries.ts';
import { TimelineIndex, renderItemsOf } from './timeline-index.ts';

/** The timeline's top edge: idle (more older history may load), loading, failed, or the beginning reached. */
export type EdgeState = 'idle' | 'loading' | 'error' | 'end';

/**
 * Who asked for an older page: the user ("Load earlier messages", Retry) or the view itself (buffering ahead
 * of the scroll position). Only pages the user asked for are announced.
 */
export type PageOrigin = 'user' | 'prefetch';

export interface TimelineState {
  /** Rows exist and the timeline may mount (the first screenful is parsed). */
  readonly ready: boolean;
  readonly edge: EdgeState;
  readonly edgeError: ApiErrorBody | null;
}

/** The parts of a TanStack infinite-query observer result this controller needs. */
export interface HistoryFetchResult {
  readonly data: HistoryData | undefined;
  readonly isFetchPreviousPageError: boolean;
  readonly error: unknown;
}

/** What the controller calls to page (bound to the mounted query observer, or a standalone one). */
export interface HistorySource {
  fetchPreviousPage(options: { readonly cancelRefetch: false }): Promise<HistoryFetchResult>;
}

export interface ConversationTimelineDeps {
  readonly conversationId: string;
  readonly markdown: MarkdownClient;
  /** Error body for a failed fetch (the shell's mapping: ApiRequestError → its body). */
  readonly toErrorBody: (error: unknown) => ApiErrorBody;
  /** Viewport height used for the underfill check before the timeline has a scroller to measure. */
  readonly viewportHeight: () => number;
  /** Minimum row height estimate (brand.layout.minRowEstimatePx). */
  readonly minRowHeight: number;
  /**
   * What a page needs besides its words before its rows mount (each finished reply's info line,
   * src/app/message-calls): awaited beside the parse, for at most HISTORY_PREPARE_MS. A line that filled in after
   * its row mounted grew the rows above the reader and moved what they read (40 px on "Load earlier messages" and
   * on a width change, tests/browser/chat/scroll.test.tsx, since the line came in 5565d9167).
   */
  readonly prepare?: (messages: readonly Message[]) => Promise<void>;
}

/** Parse deadline for history pages; unfinished messages fall back to plain text (upgraded off-screen). */
export const HISTORY_PARSE_DEADLINE_MS = 2_000;

/** The most a page waits for `prepare` (a slow read then fills in under its row; the words never wait for it). */
export const HISTORY_PREPARE_MS = 600;

type Listener = () => void;

const INITIAL_STATE: TimelineState = { ready: false, edge: 'idle', edgeError: null };

export class ConversationTimeline {
  readonly index: TimelineIndex;
  readonly #deps: ConversationTimelineDeps;
  #state: TimelineState = INITIAL_STATE;
  readonly #listeners = new Set<Listener>();
  readonly #prependListeners = new Set<(added: number, origin: PageOrigin) => void>();
  /** Pages already turned into rows (identity: structuralSharing is off, so pages keep their objects). */
  #inserted = new WeakSet<CursorPage<Message>>();
  /** The oldest page inserted: its prevCursor says whether older history exists. */
  #oldest: CursorPage<Message> | null = null;
  /** Serializes reconciliations: pages are inserted strictly in the order they were fetched. */
  #queue: Promise<void> = Promise.resolve();
  #source: HistorySource | null = null;
  #inflight: Promise<void> | null = null;
  /** Origin of the page in flight ('user' wins when a user request joins a prefetch). */
  #inflightOrigin: PageOrigin = 'prefetch';
  #disposed = false;

  constructor(deps: ConversationTimelineDeps) {
    this.#deps = deps;
    this.index = new TimelineIndex(deps.conversationId);
  }

  get conversationId(): string {
    return this.#deps.conversationId;
  }

  // ── state for React ──────────────────────────────────────────────────────────────────────────

  get state(): TimelineState {
    return this.#state;
  }

  readonly subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getState = (): TimelineState => this.#state;

  /** Fires after older rows were inserted (announcement, keep-buffering), with who asked for them. */
  onPrepend(listener: (added: number, origin: PageOrigin) => void): () => void {
    this.#prependListeners.add(listener);
    return () => {
      this.#prependListeners.delete(listener);
    };
  }

  get hasOlder(): boolean {
    return this.#oldest !== null && this.#oldest.prevCursor !== null;
  }

  // ── wiring ───────────────────────────────────────────────────────────────────────────────────

  /** Binds the observer that pages this history (the mounted query hook, or the dev preload). */
  attach(source: HistorySource): () => void {
    this.#source = source;
    return () => {
      if (this.#source === source) this.#source = null;
    };
  }

  /**
   * Reconciles query data with the rows: the first data seeds the index (after parsing, with one extra page
   * when the first cannot fill the viewport); pages that appear in front of the inserted ones are prepended.
   * Resolves once everything known so far is inserted.
   */
  sync(data: HistoryData | undefined): Promise<void> {
    if (!data || data.pages.length === 0) return this.#queue;
    this.#queue = this.#queue.then(() => this.#reconcile(data)).catch(() => undefined);
    return this.#queue;
  }

  /**
   * Loads one older page (parse, then prepend). Concurrent calls share the in-flight operation; nothing
   * happens at the beginning of the conversation or while a failed page waits for Retry.
   */
  fetchOlder(origin: PageOrigin = 'prefetch'): Promise<void> {
    if (this.#inflight) {
      if (origin === 'user') this.#inflightOrigin = 'user';
      return this.#inflight;
    }
    const source = this.#source;
    if (!source || !this.#state.ready || !this.hasOlder || this.#state.edge === 'error') return Promise.resolve();
    this.#inflightOrigin = origin;
    this.#setEdge('loading', null);
    const run = (async () => {
      try {
        const result = await source.fetchPreviousPage({ cancelRefetch: false });
        if (this.#isDisposed()) return;
        if (result.isFetchPreviousPageError) {
          this.#setEdge('error', this.#deps.toErrorBody(result.error));
          return;
        }
        await this.sync(result.data);
        // Nothing new arrived (e.g. a concurrent sync inserted it): settle the edge here.
        if (this.#state.edge === 'loading') this.#setEdge(this.hasOlder ? 'idle' : 'end', null);
      } finally {
        this.#inflight = null;
        this.#inflightOrigin = 'prefetch';
      }
    })();
    this.#inflight = run;
    return run;
  }

  /** Retry after a failed page (inline Retry, the user's request): clears the error and loads again. */
  retryOlder(): Promise<void> {
    if (this.#state.edge === 'error') this.#setEdge('idle', null);
    return this.fetchOlder('user');
  }

  /**
   * The history query was replaced (garbage-collected, then opened again): its new pages are unknown, so the
   * next data reconciles against the rows as if it were older history (rows already present only update).
   */
  forgetPages(): void {
    this.#inserted = new WeakSet();
    this.#oldest = null;
  }

  dispose(): void {
    this.#disposed = true;
    this.#listeners.clear();
    this.#prependListeners.clear();
    this.#source = null;
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────────

  async #reconcile(initial: HistoryData): Promise<void> {
    if (this.#isDisposed()) return;
    let data = initial;
    const seeding = this.#oldest === null;
    if (seeding && data.pages.length === 1 && this.#underfilled(data.pages[0]) && this.#source) {
      // One more page before first paint: the newest page alone cannot fill the viewport.
      const result = await this.#source.fetchPreviousPage({ cancelRefetch: false });
      if (this.#isDisposed()) return;
      if (!result.isFetchPreviousPageError && result.data) data = result.data;
    }
    // Pages in front of the inserted ones (ascending order). Anything else (a refetch that replaced the
    // window) only updates rows that are already present.
    const front: CursorPage<Message>[] = [];
    for (const page of data.pages) {
      if (this.#inserted.has(page)) break;
      front.push(page);
    }
    if (front.length === 0) return;
    const messages = front.flatMap((page) => page.data);
    if (messages.length > 0) {
      await Promise.all([this.#parse(messages), this.#prepare(messages)]);
      if (this.#isDisposed()) return;
    }
    const added = this.index.prepend(messages);
    for (const page of front) this.#inserted.add(page);
    const oldest = front[0];
    if (oldest) this.#oldest = oldest;
    const edge: EdgeState = this.hasOlder ? 'idle' : 'end';
    this.#setState({ ready: true, edge, edgeError: null });
    if (!seeding && added > 0) {
      // A page from the request in flight carries its origin; anything else arrived on its own.
      const origin = this.#inflight ? this.#inflightOrigin : 'prefetch';
      for (const listener of [...this.#prependListeners]) listener(added, origin);
    }
  }

  /** Read after awaits (a plain field read would keep TypeScript's narrowing from before the await). */
  #isDisposed(): boolean {
    return this.#disposed;
  }

  #underfilled(page: CursorPage<Message> | undefined): boolean {
    if (page?.prevCursor == null) return false;
    return page.data.length * this.#deps.minRowHeight < this.#deps.viewportHeight();
  }

  async #parse(messages: readonly Message[]): Promise<void> {
    const { markdown, conversationId } = this.#deps;
    const items = messages.flatMap((message) => renderItemsOf(message, conversationId));
    try {
      await markdown.renderMessages(items, { deadlineMs: HISTORY_PARSE_DEADLINE_MS });
    } catch {
      // Rendering never blocks history: a failed batch leaves its rows in plain-text mode (RenderStore).
    }
  }

  /** `deps.prepare` for a page, never failing and never longer than HISTORY_PREPARE_MS. */
  async #prepare(messages: readonly Message[]): Promise<void> {
    const prepare = this.#deps.prepare;
    if (prepare === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, HISTORY_PREPARE_MS);
    });
    try {
      await Promise.race([prepare(messages).catch(() => undefined), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  #setEdge(edge: EdgeState, edgeError: ApiErrorBody | null): void {
    this.#setState({ ...this.#state, edge, edgeError });
  }

  #setState(next: TimelineState): void {
    const current = this.#state;
    if (current.ready === next.ready && current.edge === next.edge && current.edgeError === next.edgeError) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }
}
