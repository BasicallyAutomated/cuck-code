/**
 * A ledger-style plan file read as data (A2b.18; docs/design/DESIGN.md § How this plan is tracked). Pure: text in,
 * lines out, no clock and no store, so a count is a recount of the file and nothing else.
 *
 * The format (the repository's own `LEDGER.md` is one):
 *  - headings group the lines: `###` a part, `####` a phase (`#### A2b: Long-horizon…` → phase `A2b`);
 *  - a line is `- [ ] **ID** text` (open) or `- [x] **ID** text` (done), at the left margin; its detail is the
 *    indented text and sub-bullets after it, up to the next line or heading;
 *  - a wave is named in the head's parentheses (`(W3)`, `(new; W3)`);
 *  - a line waits on something when an indented bullet says `blocked on …` (or `waiting on …`, `PENDING on …`,
 *    `owner-blocked`); an indented bullet `answered DATE: … (question ID)` says the question was answered.
 *  - sections headed Retired, Later, Intake or Cut hold nothing owed: their lines are not counted.
 */

export interface LedgerLine {
  readonly id: string;
  readonly done: boolean;
  /** The head line's text after the id. */
  readonly title: string;
  /** `W3`, or null when the head names no wave. */
  readonly wave: string | null;
  /** The phase heading's key (`A2b`), or the nearest heading's text when it is not `KEY: …`. */
  readonly phase: string;
  /** 0-based line numbers of the head and of the last line of its detail (inclusive). */
  readonly start: number;
  readonly end: number;
  /** The indented detail lines, as written. */
  readonly detail: readonly string[];
}

export interface Ledger {
  readonly title: string;
  readonly lines: readonly LedgerLine[];
  /** Lines under Retired / Later / Intake / Cut headings: read, never counted. */
  readonly excluded: number;
}

const HEAD = /^- \[( |x|X)\] \*\*([^*]+)\*\*\s*(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*$/;
const NOT_OWED = /^(retired|later|intake|cut)\b/i;
/** A parenthesised group of the head naming a wave: `(W3)`, `(new; W3)`, `(was 2b.15, W3)`. */
const WAVE = /\(([^()]*?[;,]\s*)?W(\d+)\s*(?:[;,][^()]*)?\)/;

export function waveOf(head: string): string | null {
  const found = WAVE.exec(head);
  return found?.[2] === undefined ? null : `W${found[2]}`;
}

/** `A2b: Long-horizon` → `A2b`; `Before building (B)` → the whole heading. */
export function phaseKey(heading: string): string {
  const colon = /^([A-Za-z][A-Za-z0-9]*)\s*:/.exec(heading);
  return colon?.[1] ?? heading;
}

export function parseLedger(text: string): Ledger {
  const rows = text.split(/\r?\n/);
  const lines: LedgerLine[] = [];
  let title = '';
  let phase = '';
  /** The level of the not-owed heading we are under, or 0. */
  let skipLevel = 0;
  let excluded = 0;
  let open: Omit<LedgerLine, 'end' | 'detail'> | null = null;
  const close = (endExclusive: number): void => {
    if (open === null) return;
    let last = endExclusive - 1;
    // Trailing blank lines are not part of the line's detail.
    while (last > open.start && (rows[last] ?? '').trim() === '') last -= 1;
    lines.push({ ...open, end: last, detail: rows.slice(open.start + 1, last + 1) });
    open = null;
  };
  rows.forEach((row, index) => {
    const heading = HEADING.exec(row);
    if (heading !== null) {
      close(index);
      const level = heading[1]?.length ?? 0;
      const name = heading[2] ?? '';
      if (level === 1 && title === '') title = name;
      if (skipLevel > 0 && level <= skipLevel) skipLevel = 0;
      if (skipLevel === 0 && NOT_OWED.test(name)) skipLevel = level;
      if (level >= 2) phase = phaseKey(name);
      return;
    }
    const head = HEAD.exec(row);
    if (head !== null) {
      close(index);
      if (skipLevel > 0) {
        excluded += 1;
        return;
      }
      const rest = head[3] ?? '';
      open = {
        id: (head[2] ?? '').trim(),
        done: head[1] !== ' ',
        title: rest,
        wave: waveOf(rest),
        phase,
        start: index,
      };
      return;
    }
    if (open !== null && !/^\s/.test(row) && row.trim() !== '') close(index);
  });
  close(rows.length);
  return { title, lines, excluded };
}

/** The ids a text names that are lines of the ledger (the longest first, so `A2b.1` never eats `A2b.18`). */
export function idsIn(text: string, known: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/(?<![A-Za-z0-9.])([A-Za-z]{1,3}\d*[a-z]?\.\d+[a-z]?)(?![A-Za-z0-9])/g)) {
    const id = match[1] ?? '';
    if (known.has(id) && !found.includes(id)) found.push(id);
  }
  return found;
}
