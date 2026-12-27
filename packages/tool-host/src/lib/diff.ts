/**
 * Line diffs: Myers' O(ND) algorithm over lines (after trimming the common head and tail), hunks with context in
 * unified-diff form, strict patch application (no fuzz: every context and removed line must match), and a
 * unified-diff parser (git's output).
 */
import type { DiffHunk } from '../protocol/tools.ts';
import { splitLines } from './text.ts';

interface Op {
  readonly kind: 'same' | 'del' | 'add';
  readonly text: string;
}

/** The edit script turning `a` into `b`, line by line. */
export function diffLines(a: readonly string[], b: readonly string[]): Op[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    tail += 1;
  }
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const ops: Op[] = a.slice(0, head).map((text) => ({ kind: 'same', text }));
  ops.push(...myers(midA, midB));
  ops.push(...a.slice(a.length - tail).map((text): Op => ({ kind: 'same', text })));
  return ops;
}

function myers(a: readonly string[], b: readonly string[]): Op[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ kind: 'add', text }));
  if (m === 0) return a.map((text) => ({ kind: 'del', text }));
  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0))) x = v[offset + k + 1] ?? 0;
      else x = (v[offset + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Walk the trace back from (n, m).
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const vd = trace[d] ?? v;
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && (vd[offset + k - 1] ?? 0) < (vd[offset + k + 1] ?? 0))) prevK = k + 1;
    else prevK = k - 1;
    const prevX = vd[offset + prevK] ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      ops.push({ kind: 'same', text: a[x] ?? '' });
    }
    if (d > 0) {
      if (x === prevX) {
        y -= 1;
        ops.push({ kind: 'add', text: b[y] ?? '' });
      } else {
        x -= 1;
        ops.push({ kind: 'del', text: a[x] ?? '' });
      }
    }
  }
  return ops.reverse();
}

/** Hunks of the change from `before` to `after` (`\n` texts), with `context` lines around each change. */
export function diffHunks(before: string, after: string, context = 3): DiffHunk[] {
  const ops = diffLines(splitLines(before), splitLines(after));
  const hunks: DiffHunk[] = [];
  let index = 0;
  let oldLine = 1;
  let newLine = 1;
  // Positions (old/new line numbers) before each op.
  const positions = ops.map((op) => {
    const at = { old: oldLine, new: newLine };
    if (op.kind !== 'add') oldLine += 1;
    if (op.kind !== 'del') newLine += 1;
    return at;
  });
  while (index < ops.length) {
    while (index < ops.length && ops[index]?.kind === 'same') index += 1;
    if (index >= ops.length) break;
    const start = Math.max(0, index - context);
    let end = index;
    // Extend while the next change is within 2 × context of the last one.
    for (;;) {
      while (end < ops.length && ops[end]?.kind !== 'same') end += 1;
      let next = end;
      while (next < ops.length && ops[next]?.kind === 'same') next += 1;
      if (next < ops.length && next - end <= context * 2) end = next;
      else {
        end = Math.min(ops.length, end + context);
        break;
      }
    }
    const slice = ops.slice(start, end);
    const at = positions[start] ?? { old: 1, new: 1 };
    const oldLines = slice.filter((op) => op.kind !== 'add').length;
    const newLines = slice.filter((op) => op.kind !== 'del').length;
    hunks.push({
      oldStart: oldLines === 0 ? at.old - 1 : at.old,
      oldLines,
      newStart: newLines === 0 ? at.new - 1 : at.new,
      newLines,
      lines: slice.map((op) => (op.kind === 'same' ? ' ' : op.kind === 'del' ? '-' : '+') + op.text),
    });
    index = end;
  }
  return hunks;
}

/** `@@ -1,3 +1,4 @@` and the hunk's lines, for display and for patches. */
export function formatHunks(hunks: readonly DiffHunk[], path?: string): string {
  const header = path === undefined ? [] : [`--- a/${path}`, `+++ b/${path}`];
  const body = hunks.flatMap((hunk) => [
    `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@`,
    ...hunk.lines,
  ]);
  return [...header, ...body].join('\n') + (body.length > 0 ? '\n' : '');
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The hunks of a one-file unified diff (headers before the first `@@` are ignored). */
export function parseHunks(patch: string): DiffHunk[] | null {
  const hunks: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }[] = [];
  let current: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] } | null =
    null;
  for (const line of patch.replace(/\r\n/g, '\n').split('\n')) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      if (current) hunks.push(current);
      current = {
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      continue;
    }
    if (!current) continue;
    if (line.startsWith(' ') || line.startsWith('-') || line.startsWith('+')) current.lines.push(line);
    else if (line === '') current.lines.push(' ');
    // `\ No newline at end of file` and anything else: ignored.
  }
  if (current) hunks.push(current);
  for (const hunk of hunks) {
    // A trailing blank line read as context only if the counts need it.
    const count = (prefix: string) => hunk.lines.filter((line) => line.startsWith(prefix)).length;
    while (count(' ') + count('-') > hunk.oldLines && hunk.lines.at(-1) === ' ') hunk.lines.pop();
    if (count(' ') + count('-') !== hunk.oldLines || count(' ') + count('+') !== hunk.newLines) return null;
  }
  return hunks.length > 0 ? hunks : null;
}

/** Applies hunks to `\n` text strictly; null when any context or removed line differs. */
export function applyHunks(text: string, hunks: readonly DiffHunk[]): string | null {
  const lines = splitLines(text);
  const out: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    const start = hunk.oldLines === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (start < cursor || start > lines.length) return null;
    out.push(...lines.slice(cursor, start));
    let at = start;
    for (const line of hunk.lines) {
      const body = line.slice(1);
      if (line.startsWith('+')) out.push(body);
      else {
        if (lines[at] !== body) return null;
        if (line.startsWith(' ')) out.push(body);
        at += 1;
      }
    }
    cursor = at;
  }
  out.push(...lines.slice(cursor));
  const trailingNewline = text === '' || text.endsWith('\n');
  return out.length === 0 ? '' : out.join('\n') + (trailingNewline ? '\n' : '');
}

/** One file of a multi-file unified diff (git's `diff --git` output). */
export interface ParsedDiffFile {
  readonly oldPath: string | null;
  readonly newPath: string | null;
  readonly binary: boolean;
  readonly hunks: readonly DiffHunk[];
}

/** Splits `git diff` output per file. Paths come from the `---`/`+++` lines (`/dev/null` → null). */
export function parseUnifiedDiff(text: string): ParsedDiffFile[] {
  const files: ParsedDiffFile[] = [];
  const sections = text.split(/^diff --git /m).slice(1);
  for (const section of sections) {
    const lines = section.split('\n');
    const header = lines[0] ?? '';
    const names = /^a\/(.+) b\/(.+)$/.exec(header);
    let oldPath: string | null = names?.[1] ?? null;
    let newPath: string | null = names?.[2] ?? null;
    let binary = false;
    for (const line of lines) {
      if (line.startsWith('@@')) break;
      if (line.startsWith('--- ')) oldPath = line === '--- /dev/null' ? null : line.slice(4).replace(/^a\//, '');
      if (line.startsWith('+++ ')) newPath = line === '+++ /dev/null' ? null : line.slice(4).replace(/^b\//, '');
      if (line.startsWith('new file mode')) oldPath = null;
      if (line.startsWith('deleted file mode')) newPath = null;
      if (line.startsWith('Binary files ')) binary = true;
    }
    const hunkStart = section.indexOf('\n@@');
    const hunks = hunkStart < 0 ? [] : (parseHunks(section.slice(hunkStart + 1)) ?? []);
    files.push({ oldPath, newPath, binary, hunks });
  }
  return files;
}
