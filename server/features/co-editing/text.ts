/**
 * The shared live copy's text (A4g.9; docs/architecture/co-editing.md): one string, a revision counter and the ops
 * that made each revision. Every edit names the revision it was written against; one written against an older
 * revision is REBASED through the ops applied since (each of its two ends mapped like a cursor), so two agents
 * editing different places at the same time both land where they meant to.
 *
 * Positions are CHARACTER offsets (UTF-16 code units, what JavaScript strings index), never line numbers: an insert
 * of three lines above a region moves the region's offsets by the inserted length and the region still covers the
 * same text. `mapPosition` is the one rule, used for an edit's ends and a claim's ends alike.
 */

/** One replacement: the characters `[from, to)` of the text it was written against become `insert`. */
export interface TextOp {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface AppliedOp extends TextOp {
  /** The revision this op produced (the text before it is revision - 1). */
  readonly revision: number;
  readonly author: string;
}

/** Which side a position sticks to when text is inserted exactly at it: -1 stays before, 1 moves after. */
export type Assoc = -1 | 1;

/** Ops kept for rebasing; an edit written against an older revision than these must re-read. */
export const HISTORY_LIMIT = 500;

export class TextOpError extends Error {
  readonly code: 'out_of_range' | 'stale_revision' | 'future_revision';
  constructor(code: TextOpError['code'], message: string) {
    super(message);
    this.name = 'TextOpError';
    this.code = code;
  }
}

/** Where `pos` (in the text before `op`) is in the text after it. */
export function mapPosition(pos: number, op: TextOp, assoc: Assoc): number {
  const delta = op.insert.length - (op.to - op.from);
  if (pos < op.from) return pos;
  if (pos > op.to) return pos + delta;
  // On or inside the replaced range: a pure insert at `pos` keeps it before or puts it after the new text; inside a
  // replaced range the position collapses onto the range's start or the new text's end.
  if (op.from === op.to) return assoc < 0 ? pos : pos + op.insert.length;
  if (pos === op.from && assoc < 0) return op.from;
  if (pos === op.to && assoc > 0) return op.from + op.insert.length;
  return assoc < 0 ? op.from : op.from + op.insert.length;
}

/** `op` (written against the text before `applied`) as it applies after it. */
export function rebaseOp(op: TextOp, applied: TextOp): TextOp {
  if (op.from === op.to) {
    const at = mapPosition(op.from, applied, 1);
    return { from: at, to: at, insert: op.insert };
  }
  const from = mapPosition(op.from, applied, 1);
  const to = Math.max(from, mapPosition(op.to, applied, -1));
  return { from, to, insert: op.insert };
}

export function applyOp(text: string, op: TextOp): string {
  return `${text.slice(0, op.from)}${op.insert}${text.slice(op.to)}`;
}

/** Line (1-based) of a character offset: for people and models reading a claim, never for anchoring. */
export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

export class SharedText {
  #text: string;
  #revision = 0;
  readonly #history: AppliedOp[] = [];

  constructor(initial: string) {
    this.#text = initial;
  }

  get text(): string {
    return this.#text;
  }

  get revision(): number {
    return this.#revision;
  }

  /** The ops applied after `revision`, oldest first. */
  since(revision: number): readonly AppliedOp[] {
    if (revision > this.#revision) throw new TextOpError('future_revision', `revision ${String(revision)} is ahead`);
    const oldest = this.#revision - this.#history.length;
    if (revision < oldest) {
      throw new TextOpError('stale_revision', `revision ${String(revision)} is older than the kept history`);
    }
    return this.#history.slice(revision - oldest);
  }

  /** `op` as written against `baseRevision`, rebased onto the current text (not applied). */
  rebase(op: TextOp, baseRevision: number): TextOp {
    let current = op;
    for (const applied of this.since(baseRevision)) current = rebaseOp(current, applied);
    return current;
  }

  /** Applies `op` (already in current coordinates) and answers it with its revision. */
  apply(op: TextOp, author: string): AppliedOp {
    if (op.from < 0 || op.to < op.from || op.to > this.#text.length) {
      throw new TextOpError('out_of_range', `[${String(op.from)}, ${String(op.to)}) is outside the text`);
    }
    this.#text = applyOp(this.#text, op);
    this.#revision += 1;
    const applied: AppliedOp = { ...op, revision: this.#revision, author };
    this.#history.push(applied);
    if (this.#history.length > HISTORY_LIMIT) this.#history.shift();
    return applied;
  }
}
