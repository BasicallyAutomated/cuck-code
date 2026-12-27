/**
 * Co-editing in the editor (A4g.10; docs/architecture/co-editing.md § People): attaches to a CodeEditor's view, keeps
 * the document equal to the shared copy through `CollabEngine`, shows the others' cursors and the agents' claims
 * (./collab-view.ts), and keeps this person present while the editor is open.
 *
 * One loop, one rule: `sync` is the only thing that reads the copy and the only thing that updates the editor from it;
 * it runs when a hint says the copy changed, after our own edits were accepted, when our cursor moved and on a
 * heartbeat. It never overlaps itself: a request for another run while one is out is folded into one more run.
 */
import { EditorSelection, StateEffect, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { CollabEngine } from './collab-engine.ts';
import type { CodeEditorCollab, CollabAnswer, CollabApi, CollabSnapshot, CollabStatus } from './collab-types.ts';
import { claimFilter, collabTheme, remoteChange, setClaims, setPeers } from './collab-view.ts';

export interface CollabTiming {
  /** After typing, wait this long to send (so a burst is one send). */
  readonly sendDelayMs: number;
  /** After the cursor moves, wait this long to tell the others. */
  readonly cursorDelayMs: number;
  /** Stay present: well inside the server's 30 s window. */
  readonly heartbeatMs: number;
}

export const DEFAULT_TIMING: CollabTiming = { sendDelayMs: 30, cursorDelayMs: 120, heartbeatMs: 10_000 };

export interface CollabOptions<Extra> {
  readonly api: CollabApi<Extra>;
  /** Calls `listener` when the copy changed (a realtime hint); answers how to stop. */
  readonly hints: (listener: () => void) => () => void;
  readonly onSnapshot: (snapshot: CollabSnapshot<Extra>) => void;
  /** The words for a typed-inside-a-claim refusal (the caller's copy). */
  readonly claimedMessage: string;
  readonly timing?: CollabTiming;
}

export class Collab<Extra = unknown> implements CodeEditorCollab {
  readonly #o: CollabOptions<Extra>;
  readonly #timing: CollabTiming;
  #view: EditorView | null = null;
  #engine: CollabEngine | null = null;
  #answer: CollabAnswer<Extra> | null = null;
  #status: CollabStatus = 'connecting';
  #refused: string | null = null;
  #running = false;
  #again = false;
  #sending = false;
  #lastCursor = '';
  #timers = new Set<ReturnType<typeof setTimeout>>();
  #abort: AbortController | null = null;

  constructor(options: CollabOptions<Extra>) {
    this.#o = options;
    this.#timing = options.timing ?? DEFAULT_TIMING;
  }

  /** The extensions a CodeEditor with this collab adds (what `attach` appends to the view). */
  #extensions() {
    return [
      collabTheme,
      claimFilter(
        () => this.#engine !== null,
        (message) => {
          this.#refused = message;
          this.#publish();
        },
        this.#o.claimedMessage,
      ),
    ];
  }

  attach(view: EditorView): () => void {
    this.#view = view;
    const listener = EditorView.updateListener.of((update) => {
      this.#onUpdate(update.selectionSet, update.transactions);
    });
    view.dispatch({ effects: StateEffect.appendConfig.of([...this.#extensions(), listener]) });
    const off = this.#o.hints(() => void this.sync());
    const beat = setInterval(() => void this.sync(), this.#timing.heartbeatMs);
    void this.sync();
    return () => {
      off();
      clearInterval(beat);
      for (const timer of this.#timers) clearTimeout(timer);
      this.#timers.clear();
      this.#abort?.abort();
      this.#o.api.leave?.();
      this.#view = null;
    };
  }

  /** Another run was asked for while this one was out (a hint, a typed edit, a partial answer). */
  #wantsAnother(): boolean {
    return this.#again;
  }

  /** Still attached to an editor (a `detach` during an await clears it). */
  #attached(): boolean {
    return this.#view !== null;
  }

  #later(work: () => void, ms: number): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      work();
    }, ms);
    this.#timers.add(timer);
  }

  #publish(): void {
    const engine = this.#engine;
    this.#o.onSnapshot({
      status: this.#status,
      answer: this.#answer,
      refused: this.#refused,
      unsent: engine !== null && !engine.idle,
    });
  }

  #onUpdate(selectionSet: boolean, transactions: readonly Transaction[]): void {
    const engine = this.#engine;
    const mine = transactions.filter((tr) => tr.docChanged && tr.annotation(remoteChange) !== true);
    if (engine !== null && mine.length > 0) {
      for (const tr of mine) engine.local(tr.changes);
      this.#refused = null;
      this.#publish();
      this.#later(() => void this.send(), this.#timing.sendDelayMs);
    } else if (selectionSet) {
      this.#later(() => void this.sync(), this.#timing.cursorDelayMs);
    }
  }

  /** Sends what was typed (one batch at a time); once accepted, reads the copy to see it confirmed. */
  async send(): Promise<void> {
    const engine = this.#engine;
    if (engine === null || this.#sending) return;
    const batch = engine.next();
    if (batch === null) return;
    this.#sending = true;
    try {
      await this.#o.api.edit(batch);
    } catch (error) {
      const text = engine.discard();
      this.#refused = error instanceof Error ? error.message : String(error);
      this.#replaceDocument(text);
    } finally {
      this.#sending = false;
    }
    this.#publish();
    await this.sync();
    this.#later(() => void this.send(), this.#timing.sendDelayMs);
  }

  /** Reads the copy (single-flight) and brings the editor, the cursors and the claims up to it. */
  async sync(): Promise<void> {
    const view = this.#view;
    if (view === null) return;
    if (this.#running) {
      this.#again = true;
      return;
    }
    this.#running = true;
    this.#abort = new AbortController();
    try {
      do {
        this.#again = false;
        const engine = this.#engine;
        const selection = view.state.selection.main;
        const cursorKey = `${String(selection.anchor)}:${String(selection.head)}`;
        const cursor =
          engine !== null && engine.idle && cursorKey !== this.#lastCursor
            ? { revision: engine.revision, anchor: selection.anchor, head: selection.head }
            : null;
        const answer = await this.#o.api.sync(
          { since: engine === null ? null : engine.revision, cursor },
          this.#abort.signal,
        );
        if (!this.#attached()) return;
        if (cursor !== null) this.#lastCursor = cursorKey;
        this.#apply(answer);
        this.#status = 'live';
      } while (this.#wantsAnother());
    } catch {
      if (this.#attached()) this.#status = 'offline';
    } finally {
      this.#running = false;
      this.#publish();
      // The answer may have confirmed what was in flight, and what was typed meanwhile is waiting its turn.
      if (this.#engine?.ready === true) this.#later(() => void this.send(), this.#timing.sendDelayMs);
    }
  }

  #apply(answer: CollabAnswer<Extra>): void {
    const view = this.#view;
    if (view === null) return;
    this.#answer = answer;
    if (answer.text !== null) {
      this.#engine = new CollabEngine(answer.you, answer.text, answer.revision);
      this.#replaceDocument(answer.text);
    } else if (this.#engine !== null) {
      const shown = this.#engine.receive(answer.ops);
      if (shown !== null) {
        view.dispatch({ changes: shown, annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)] });
      }
      if (this.#engine.revision < answer.revision) this.#again = true;
      if (this.#engine.drifted(view.state.doc.toString())) this.#replaceDocument(this.#engine.mirror);
    }
    const engine = this.#engine;
    if (engine === null) return;
    const where = (position: number): number => Math.min(engine.toLocal(position), view.state.doc.length);
    view.dispatch({
      effects: [
        setPeers.of(
          answer.people
            .filter((person) => person.id !== answer.you)
            .map((person) => ({
              ...person,
              cursor:
                person.cursor === null
                  ? null
                  : { anchor: where(person.cursor.anchor), head: where(person.cursor.head) },
            })),
        ),
        setClaims.of(answer.claims.map((claim) => ({ ...claim, start: where(claim.start), end: where(claim.end) }))),
      ],
      annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)],
    });
  }

  /** Puts `text` in the editor as one external change, keeping the cursor where it can be. */
  #replaceDocument(text: string): void {
    const view = this.#view;
    if (view === null) return;
    const current = view.state.doc.toString();
    if (current === text) return;
    const head = Math.min(view.state.selection.main.head, text.length);
    view.dispatch({
      changes: { from: 0, to: current.length, insert: text },
      selection: EditorSelection.cursor(head),
      annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)],
    });
  }
}
