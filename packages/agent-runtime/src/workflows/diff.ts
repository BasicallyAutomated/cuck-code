/**
 * The difference between two scripts, line by line (A4g.11: a fork shows its parent and the difference). A longest-
 * common-subsequence diff after trimming the shared head and tail; when what is left is too large to compare line by
 * line, the middle is shown as removed then added (still correct, only less tidy). Pure and deterministic.
 */

export type DiffOp = 'same' | 'add' | 'del';

export interface DiffLine {
  readonly op: DiffOp;
  readonly text: string;
}

export interface ScriptDiff {
  readonly lines: readonly DiffLine[];
  readonly added: number;
  readonly removed: number;
}

/** Cells of the comparison table one diff may use (above it, the middle is replaced wholesale). */
const MAX_CELLS = 4_000_000;

export function lineDiff(before: string, after: string): ScriptDiff {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail])
    tail += 1;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const out: DiffLine[] = a.slice(0, head).map((text) => ({ op: 'same', text }));
  if (midA.length * midB.length > MAX_CELLS) {
    for (const text of midA) out.push({ op: 'del', text });
    for (const text of midB) out.push({ op: 'add', text });
  } else {
    const rows = midA.length + 1;
    const cols = midB.length + 1;
    const table = new Uint32Array(rows * cols);
    for (let i = midA.length - 1; i >= 0; i -= 1) {
      for (let j = midB.length - 1; j >= 0; j -= 1) {
        table[i * cols + j] =
          midA[i] === midB[j]
            ? (table[(i + 1) * cols + j + 1] ?? 0) + 1
            : Math.max(table[(i + 1) * cols + j] ?? 0, table[i * cols + j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length && j < midB.length) {
      if (midA[i] === midB[j]) {
        out.push({ op: 'same', text: midA[i] ?? '' });
        i += 1;
        j += 1;
      } else if ((table[(i + 1) * cols + j] ?? 0) >= (table[i * cols + j + 1] ?? 0)) {
        out.push({ op: 'del', text: midA[i] ?? '' });
        i += 1;
      } else {
        out.push({ op: 'add', text: midB[j] ?? '' });
        j += 1;
      }
    }
    for (; i < midA.length; i += 1) out.push({ op: 'del', text: midA[i] ?? '' });
    for (; j < midB.length; j += 1) out.push({ op: 'add', text: midB[j] ?? '' });
  }
  for (const text of a.slice(a.length - tail)) out.push({ op: 'same', text });
  return {
    lines: out,
    added: out.filter((line) => line.op === 'add').length,
    removed: out.filter((line) => line.op === 'del').length,
  };
}
