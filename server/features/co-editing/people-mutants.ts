/**
 * The proof's mutants of the people half (A4g.10): each is the real rule with one thing wrong, run through the same
 * code and the same checks to show the check catches it (docs/architecture/co-editing.md § Proof).
 *
 *   lineAnchors   a person's edit, written against an older revision, is placed by LINE and column instead of by
 *                 characters: another person's insert on the same line no longer moves it
 *   noFanout      a change is told to nobody: the others learn of it only at their next heartbeat
 */
import { applyOp, SharedText, type AppliedOp, type TextOp } from './text.ts';

/** An edit anchored by (line, column) of the revision it was written against, not by characters. */
export class LineAnchoredText extends SharedText {
  readonly #texts: string[] = [];

  constructor(initial: string) {
    super(initial);
    this.#texts[0] = initial;
  }

  override apply(op: TextOp, author: string): AppliedOp {
    const applied = super.apply(op, author);
    this.#texts[applied.revision] = this.text;
    return applied;
  }

  override rebase(op: TextOp, baseRevision: number): TextOp {
    const base = this.#texts[baseRevision];
    if (base === undefined) return super.rebase(op, baseRevision);
    const place = (offset: number): number => {
      const before = base.slice(0, offset);
      const line = before.split('\n').length - 1;
      const column = offset - (before.lastIndexOf('\n') + 1);
      let shifted = line;
      let text = base;
      for (const applied of this.since(baseRevision)) {
        const at = text.slice(0, applied.from).split('\n').length - 1;
        const removed = text.slice(applied.from, applied.to).split('\n').length - 1;
        const added = applied.insert.split('\n').length - 1;
        if (at < line) shifted += added - removed;
        text = applyOp(text, applied);
      }
      const lines = this.text.split('\n');
      const row = Math.min(Math.max(shifted, 0), lines.length - 1);
      const start = lines.slice(0, row).reduce((sum, each) => sum + each.length + 1, 0);
      return start + Math.min(column, (lines[row] ?? '').length);
    };
    const from = place(op.from);
    return { from, to: Math.max(from, place(op.to)), insert: op.insert };
  }
}

/** Nobody hears a change (the audience rule of ./people-fanout.ts, with the one thing wrong). */
export const noFanout = { peopleAudience: () => null } as const;
