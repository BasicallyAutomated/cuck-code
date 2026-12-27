/**
 * The browser half of co-editing, without the editor (A4g.10; docs/architecture/co-editing.md § People): what a person
 * has typed that the copy has not confirmed, and how what others did reaches their document.
 *
 *   mirror     the copy's text at `revision`, as the server has it (every op applied in revision order)
 *   inflight   the edits sent and not yet in the log, written against the mirror
 *   buffer     what was typed since, written against the mirror with the inflight applied
 *
 * The editor shows mirror + inflight + buffer. An edit by someone else is transformed over both (so the editor gets
 * one change that keeps the cursor and the typing in place) and each pending change is mapped over it, with ours going
 * AFTER theirs at a shared position: the server applied theirs first, and rebases ours exactly that way. Once the log
 * shows our own ops the inflight is done and the mirror has them as the server applied them, so whatever a
 * transform got slightly differently (two people replacing overlapping text) is corrected by the mirror: `drift`
 * says when the editor's text must be replaced by it.
 */
import { ChangeSet, Text } from '@codemirror/state';

export interface CollabEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface CollabOp extends CollabEdit {
  readonly revision: number;
  readonly author: string;
}

export interface CollabSend {
  /** The revision the edits are written against (the mirror's). */
  readonly revision: number;
  readonly edits: readonly CollabEdit[];
}

/** The server takes this many edits at once (src/api/worker/http/co-editing.ts); more are sent as one. */
export const MAX_EDITS_PER_SEND = 200;

const applyEdit = (text: string, edit: CollabEdit): string =>
  `${text.slice(0, edit.from)}${edit.insert}${text.slice(edit.to)}`;

const applyChanges = (text: string, changes: ChangeSet): string => changes.apply(Text.of(text.split('\n'))).toString();

export class CollabEngine {
  readonly #me: string;
  #mirror: string;
  #revision: number;
  #inflight: ChangeSet | null = null;
  #inflightCount = 0;
  #buffer: ChangeSet | null = null;

  constructor(me: string, text: string, revision: number) {
    this.#me = me;
    this.#mirror = text;
    this.#revision = revision;
  }

  get revision(): number {
    return this.#revision;
  }

  get mirror(): string {
    return this.#mirror;
  }

  /** Nothing typed is waiting for the copy: the editor's text should be the mirror. */
  get idle(): boolean {
    return this.#inflight === null && (this.#buffer === null || this.#buffer.empty);
  }

  /** Typed text is waiting and nothing is in flight: `next()` has something to send. */
  get ready(): boolean {
    return this.#inflight === null && this.#buffer !== null && !this.#buffer.empty;
  }

  get sending(): boolean {
    return this.#inflight !== null;
  }

  /** What the editor should show: the mirror with everything pending applied. */
  get localText(): string {
    let text = this.#mirror;
    for (const pending of [this.#inflight, this.#buffer]) if (pending !== null) text = applyChanges(text, pending);
    return text;
  }

  /** The editor shows something other than the copy, though nothing typed is waiting: replace it with the mirror. */
  drifted(editorText: string): boolean {
    return this.idle && editorText !== this.#mirror;
  }

  /** The user's change to the editor's document (relative to what it showed). */
  local(changes: ChangeSet): void {
    if (changes.empty) return;
    this.#buffer = this.#buffer === null ? changes : this.#buffer.compose(changes);
  }

  /** The next edits to send (once nothing is in flight), or null. */
  next(): CollabSend | null {
    if (this.#inflight !== null || this.#buffer === null || this.#buffer.empty) return null;
    const edits: CollabEdit[] = [];
    this.#buffer.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      edits.push({ from: fromA, to: toA, insert: inserted.toString() });
    });
    this.#inflight = this.#buffer;
    this.#buffer = null;
    if (edits.length <= MAX_EDITS_PER_SEND) {
      this.#inflightCount = edits.length;
      return { revision: this.#revision, edits };
    }
    // Too many separate edits for one call: one edit over the whole stretch they touch.
    const first = edits[0];
    const last = edits[edits.length - 1];
    if (first === undefined || last === undefined) return null;
    const after = applyChanges(this.#mirror, this.#inflight);
    const tail = this.#mirror.length - last.to;
    this.#inflightCount = 1;
    return {
      revision: this.#revision,
      edits: [{ from: first.from, to: last.to, insert: after.slice(first.from, after.length - tail) }],
    };
  }

  /** The send was refused or failed: what was typed is dropped, the editor goes back to the mirror. */
  discard(): string {
    this.#inflight = null;
    this.#inflightCount = 0;
    this.#buffer = null;
    return this.#mirror;
  }

  /** Starts over from the copy's whole text (first call, or the copy could no longer replay what was missed). */
  reset(text: string, revision: number): void {
    this.#mirror = text;
    this.#revision = revision;
    this.discard();
  }

  /** A position of the mirror as the editor has it now (through what is pending). */
  toLocal(position: number, assoc: -1 | 1 = 1): number {
    let at = position;
    for (const pending of [this.#inflight, this.#buffer]) if (pending !== null) at = pending.mapPos(at, assoc);
    return at;
  }

  /**
   * The log after `revision`, oldest first. Our own ops (once all of the inflight's are there) confirm it; anyone
   * else's become the one change to apply to the editor (null: nothing to show).
   */
  receive(ops: readonly CollabOp[]): ChangeSet | null {
    let shown: ChangeSet | null = null;
    let diverged = false;
    let index = 0;
    while (index < ops.length) {
      const op = ops[index];
      if (op === undefined) break;
      if (op.revision <= this.#revision) {
        index += 1;
        continue;
      }
      if (op.revision !== this.#revision + 1) break;
      if (op.author === this.#me && this.#inflight !== null) {
        const mine = ops.slice(index, index + this.#inflightCount);
        const whole = mine.length === this.#inflightCount && mine.every((own) => own.author === this.#me);
        if (!whole) break;
        const expected = applyChanges(this.#mirror, this.#inflight);
        for (const own of mine) {
          this.#mirror = applyEdit(this.#mirror, own);
          this.#revision = own.revision;
        }
        // Two people replaced overlapping text and the copy settled it another way than the transform did: what was
        // typed since is relative to a text that does not exist, so it is dropped and the editor takes the mirror.
        if (expected !== this.#mirror) {
          this.#buffer = null;
          diverged = true;
        }
        this.#inflight = null;
        this.#inflightCount = 0;
        index += mine.length;
        continue;
      }
      const remote = ChangeSet.of({ from: op.from, to: op.to, insert: op.insert }, this.#mirror.length);
      this.#mirror = applyEdit(this.#mirror, op);
      this.#revision = op.revision;
      index += 1;
      let toEditor = remote;
      if (this.#inflight !== null) {
        const over = remote.map(this.#inflight, true);
        this.#inflight = this.#inflight.map(remote, false);
        toEditor = over;
      }
      if (this.#buffer !== null) {
        const over = toEditor.map(this.#buffer, true);
        this.#buffer = this.#buffer.map(toEditor, false);
        toEditor = over;
      }
      if (!diverged) shown = shown === null ? toEditor : shown.compose(toEditor);
    }
    // Diverged: what the editor shows is not a text the mirror can be mapped from (`drifted` replaces it).
    return diverged ? null : shown;
  }
}
