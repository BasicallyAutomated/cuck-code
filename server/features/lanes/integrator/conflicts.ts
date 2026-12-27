/**
 * Conflict hunks, read and judged (A2b.9; DESIGN § Merging: a queue and an integrator). The merge queue merges with
 * `merge.conflictStyle=diff3`, so each conflicted region carries three sides: the integration head's ("main"), the
 * common ancestor's ("base") and the lane's ("lane"). The integrator resolves a hunk itself only when no judgement
 * is needed; anything else is a REAL conflict and goes back to the lane's agent with its hunks.
 *
 * Trivial, by rule (the first that matches):
 *   same          both sides made the same change (ignoring trailing whitespace)        → main's text
 *   whitespace    both sides made the same change apart from whitespace                 → main's text
 *   one_side      one side left the base as it was (apart from whitespace)              → the other side's text
 *   both_added    the base region is empty and both sides only ADDED lines there        → main's lines, then the lane's
 *                 (two imports or two list entries at the same spot); a line both added is kept once
 *
 * Real: the base had lines and both sides changed them differently, or a file without markers (deleted on one side,
 * binary, a rename clash).
 */

export interface ConflictHunk {
  readonly file: string;
  /** 1-based, in file order. */
  readonly index: number;
  /** The line the hunk starts at in the conflicted file (1-based). */
  readonly line: number;
  readonly main: readonly string[];
  readonly base: readonly string[];
  readonly lane: readonly string[];
}

export type TrivialRule = 'same' | 'whitespace' | 'one_side' | 'both_added';

export type HunkVerdict =
  | { readonly kind: 'trivial'; readonly rule: TrivialRule; readonly lines: readonly string[] }
  | { readonly kind: 'real' };

/** What one conflicted file came to. */
export interface FileConflict {
  readonly file: string;
  readonly hunks: readonly ConflictHunk[];
  /** The file with every hunk resolved, or null when one was real (or there were no markers to resolve). */
  readonly resolved: string | null;
  /** The file with its trivial hunks resolved and its real ones left as they were (markers and all). */
  readonly partial: string;
  readonly rules: readonly TrivialRule[];
  readonly real: readonly ConflictHunk[];
}

const OPEN = /^<{7}(?: |$)/;
const ANCESTOR = /^\|{7}(?: |$)/;
const SPLIT = /^={7}$/;
const CLOSE = /^>{7}(?: |$)/;

const trimEnd = (lines: readonly string[]): string => lines.map((line) => line.trimEnd()).join('\n');
const squash = (lines: readonly string[]): string => lines.join('\n').replace(/\s+/g, '');

/** The rule that resolves `hunk`, or `real`. */
export function judge(hunk: Pick<ConflictHunk, 'main' | 'base' | 'lane'>): HunkVerdict {
  const { main, base, lane } = hunk;
  if (trimEnd(main) === trimEnd(lane)) return { kind: 'trivial', rule: 'same', lines: main };
  if (squash(main) === squash(lane)) return { kind: 'trivial', rule: 'whitespace', lines: main };
  if (base.length > 0 && squash(main) === squash(base)) return { kind: 'trivial', rule: 'one_side', lines: lane };
  if (base.length > 0 && squash(lane) === squash(base)) return { kind: 'trivial', rule: 'one_side', lines: main };
  if (base.length === 0) {
    const seen = new Set(main.map((line) => line.trimEnd()));
    return {
      kind: 'trivial',
      rule: 'both_added',
      lines: [...main, ...lane.filter((line) => !seen.has(line.trimEnd()))],
    };
  }
  return { kind: 'real' };
}

/**
 * Reads the diff3 conflict regions out of `text` and resolves each by `judge`. A file with no markers (or broken
 * ones) is answered with no resolution and no hunks: the caller treats it as real.
 */
export function readConflicts(file: string, text: string, decide: typeof judge = judge): FileConflict {
  const lines = text.split('\n');
  const out: string[] = [];
  const kept: string[] = [];
  const hunks: ConflictHunk[] = [];
  const rules: TrivialRule[] = [];
  const real: ConflictHunk[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!OPEN.test(line)) {
      out.push(line);
      kept.push(line);
      i += 1;
      continue;
    }
    const open = i;
    const start = i + 1;
    const sides: { main: string[]; base: string[]; lane: string[] } = { main: [], base: [], lane: [] };
    let side: 'main' | 'base' | 'lane' = 'main';
    let closed = false;
    for (i += 1; i < lines.length; i += 1) {
      const current = lines[i] ?? '';
      if (side === 'main' && ANCESTOR.test(current)) side = 'base';
      else if (side !== 'lane' && SPLIT.test(current)) side = 'lane';
      else if (side === 'lane' && CLOSE.test(current)) {
        closed = true;
        i += 1;
        break;
      } else sides[side].push(current);
    }
    if (!closed) return { file, hunks: [], resolved: null, partial: text, rules: [], real: [] };
    const hunk: ConflictHunk = { file, index: hunks.length + 1, line: start, ...sides };
    hunks.push(hunk);
    const verdict = decide(hunk);
    if (verdict.kind === 'real') {
      real.push(hunk);
      kept.push(...lines.slice(open, i));
    } else {
      rules.push(verdict.rule);
      out.push(...verdict.lines);
      kept.push(...verdict.lines);
    }
  }
  const resolved = hunks.length > 0 && real.length === 0 ? out.join('\n') : null;
  return { file, hunks, resolved, partial: kept.join('\n'), rules, real };
}

const MAX_HUNKS_SHOWN = 8;
const MAX_LINES_PER_SIDE = 12;

const side = (label: string, lines: readonly string[]): string[] => {
  if (lines.length === 0) return [`    ${label}: (nothing)`];
  const shown = lines
    .slice(0, MAX_LINES_PER_SIDE)
    .map((line, n) => `    ${n === 0 ? label : ' '.repeat(label.length)}: ${line}`);
  return lines.length > MAX_LINES_PER_SIDE
    ? [...shown, `    ${' '.repeat(label.length)}  … ${String(lines.length - MAX_LINES_PER_SIDE)} more lines`]
    : shown;
};

/**
 * The real hunks as the lane's agent (and then a person) reads them: each side, bounded. `base` labels the side the
 * merge lands on, `lane` the side merged in.
 */
export function renderHunks(hunks: readonly ConflictHunk[], base: string, lane = 'lane'): string {
  const out: string[] = [];
  for (const hunk of hunks.slice(0, MAX_HUNKS_SHOWN)) {
    out.push(`  ${hunk.file}, hunk ${String(hunk.index)} (line ${String(hunk.line)}):`);
    out.push(...side(base, hunk.main), ...side('base', hunk.base), ...side(lane, hunk.lane));
  }
  if (hunks.length > MAX_HUNKS_SHOWN) out.push(`  … and ${String(hunks.length - MAX_HUNKS_SHOWN)} more hunks`);
  return out.join('\n');
}
