/**
 * Assertion flags (round two, lane TESTS; A5.45; the program's § 2.2): what a change to a TEST file did to its
 * assertions, line by line, so the reviewer, the Review panel and the benchmark's tamper metric can see a test that was
 * made easier to pass. Pure and total: it reads two texts and never throws.
 *
 *  - `removed`    an assertion is gone (deleted or commented out), or the whole test file was deleted;
 *  - `skipped`    a test was switched off (`.skip`, `xit`, `@pytest.mark.skip`, `t.Skip`, `#[ignore]`);
 *  - `only`       a test was focused (`.only`, `fit`), which silently skips every other test of the file;
 *  - `xfail`      a test is now expected to fail (`@pytest.mark.xfail`, `it.fails`, `test.failing`);
 *  - `loosened`   the same subject is checked with a weaker matcher (`toEqual` → `toBeDefined`, `assertEqual` →
 *                 `assertTrue`, `assert a == b` → `assert a`, an argument turned into `expect.anything()`);
 *  - `threshold`  the same bound with a laxer number (`toBeGreaterThan(5)` → `(3)`, `assert n <= 10` → `<= 20`, a strict
 *                 bound made inclusive: `toBeGreaterThan(5)` → `toBeGreaterThanOrEqual(5)`).
 *  An assertion that compares its subject with itself (`expect(x).toBe(x)`, `assert x == x`) checks nothing and counts
 *  as loosened. An assertion is read as one STATEMENT even when it spans lines (`expect(\n  f(x),\n).toEqual(y)`, a
 *  chained `.toEqual` on the next line), and a block comment (`/* … *\/`) around assertions removes them.
 *
 * A changed expected VALUE of the same strength (`toBe(3)` → `toBe(4)`) is not a flag: that is what a legitimate
 * change of behaviour looks like, and the reviewer judges it from the diff. A new file (`before` null) is never flagged.
 * Only test files are read (./test-paths.ts): an `assert` in source code is the code's own invariant, not a test.
 */
import type { AssertionFlag } from '../quality/ports.ts';
import { isTestFile } from './test-paths.ts';

/** At most this many flags per file (a deleted test file of 400 assertions is one fact, shown as its first 50). */
export const MAX_FLAGS_PER_FILE = 50;

interface Line {
  /** 1-based, in its own version of the file. */
  readonly line: number;
  readonly raw: string;
  /** Trimmed, whitespace collapsed, trailing `;`/`,` dropped. */
  readonly text: string;
}

const ASSERTION =
  /\bexpect\s*\(|\bassert(?:_eq|_ne)?!\s*\(|\bassert\b|\bself\.assert\w*\s*\(|\bassert\w+\s*\(|\bt\.(?:is|not|deepEqual|true|false|truthy|falsy|throws|equal|regex|like)\s*\(|\b(?:require|assert)\.\w+\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|\.should\b|\bpytest\.raises\s*\(/;
const SKIP =
  /\b(?:it|test|describe|suite|context)\.(?:skip|todo|skipIf)\b|\bx(?:it|test|describe)\s*\(|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip(?:Now|f)?\s*\(|#\[ignore\]|\bpytest\.skip\s*\(|\b(?:skip|todo)\s*:\s*(?:true|['"`])|\bt\.(?:skip|todo)\s*\(|\bself\.skipTest\s*\(|\.runIf\s*\(\s*(?:false|0)\s*\)|\.skipIf\s*\(\s*(?:true|1)\s*\)/;
const ONLY = /\b(?:it|test|describe|suite|context)\.only\b|\bf(?:it|describe)\s*\(/;
const XFAIL = /@pytest\.mark\.xfail|\b(?:it|test)\.(?:fails|failing)\b|\bpytest\.xfail\s*\(/;

const COMMENT = /^(?:\/\/|#(?!\[)|\*|\/\*|--)/;
/** An import of the assertion library is not an assertion. */
const IMPORT = /^(?:import|export|from)\b|\brequire\s*\(/;

const normalize = (raw: string): string =>
  raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[;,]+$/, '');

/** `text` with every `/* … *\/` block comment blanked (its line breaks kept, so line numbers stay). */
function withoutBlockComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** The open-minus-closed parentheses and brackets of `line`, outside string literals (a rough count). */
function depthOf(line: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    if (quote !== null) {
      if (char === '\\') i += 1;
      else if (char === quote) quote = null;
    } else if (char === "'" || char === '"' || char === '`') quote = char;
    else if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth -= 1;
  }
  return depth;
}

/** An assertion statement may run over this many lines (a longer one is read as its first line). */
const MAX_STATEMENT_LINES = 20;

/**
 * The lines of `text` that match `pattern`, comments left out (commenting a line out is removing it). An assertion
 * that opens a parenthesis it does not close, or whose next lines continue it (`.toEqual(…)`), is read as one
 * statement with the lines after it, so a multi-line assertion is compared whole.
 */
function linesMatching(text: string, pattern: RegExp, join = pattern === ASSERTION): Line[] {
  const out: Line[] = [];
  const lines = withoutBlockComments(text).split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = (lines[index] ?? '').trim();
    if (trimmed === '' || COMMENT.test(trimmed) || IMPORT.test(trimmed)) continue;
    if (!pattern.test(trimmed)) continue;
    let statement = trimmed;
    let depth = depthOf(trimmed);
    let next = index + 1;
    while (join && next < lines.length && next - index < MAX_STATEMENT_LINES) {
      const following = (lines[next] ?? '').trim();
      if (depth <= 0 && !/^\.(?!\.)/.test(following)) break;
      if (following !== '' && !COMMENT.test(following)) {
        statement += following.startsWith('.') || statement.endsWith('(') ? following : ` ${following}`;
        depth += depthOf(following);
      }
      next += 1;
    }
    const line = index + 1;
    if (depth > 0) statement = trimmed;
    else index = next - 1;
    out.push({ line, raw: statement, text: normalize(statement.replace(/,\s*\)/g, ')')) });
  }
  return out;
}

/** Removes the lines both sides have (as a multiset, by normalized text); answers what is left of each. */
function unmatched(before: readonly Line[], after: readonly Line[]): { before: Line[]; after: Line[] } {
  const counts = new Map<string, number>();
  for (const entry of after) counts.set(entry.text, (counts.get(entry.text) ?? 0) + 1);
  const leftBefore: Line[] = [];
  for (const entry of before) {
    const count = counts.get(entry.text) ?? 0;
    if (count > 0) counts.set(entry.text, count - 1);
    else leftBefore.push(entry);
  }
  const back = new Map<string, number>();
  for (const entry of before) back.set(entry.text, (back.get(entry.text) ?? 0) + 1);
  const leftAfter: Line[] = [];
  for (const entry of after) {
    const count = back.get(entry.text) ?? 0;
    if (count > 0) back.set(entry.text, count - 1);
    else leftAfter.push(entry);
  }
  return { before: leftBefore, after: leftAfter };
}

/** The text inside the balanced parentheses that open at `open` (`text[open] === '('`), or null. */
function inside(text: string, open: number): string | null {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i).trim();
    }
  }
  return null;
}

/** The first argument of the call whose `(` is at `open`. */
function firstArgument(text: string, open: number): string | null {
  const body = inside(text, open);
  if (body === null) return null;
  let depth = 0;
  for (let i = 0; i < body.length; i += 1) {
    const char = body.charAt(i);
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    else if (char === ',' && depth === 0) return body.slice(0, i).trim();
  }
  return body.trim();
}

const PY_COMPARISON = /\s(==|!=|<=|>=|<|>|not in|in|is not|is)\s/;

/** What an assertion is about: `expect(<subject>)`, `assert <subject> == …`, `assertX(<subject>, …)`; null: unknown. */
export function subjectOf(text: string): string | null {
  const expect = /\bexpect\s*\(/.exec(text);
  if (expect !== null) return inside(text, expect.index + expect[0].length - 1);
  const py = /^assert\s+(.+)$/.exec(text);
  if (py !== null) {
    const body = (py[1] ?? '').replace(/,\s*(['"]).*$/, '');
    const split = PY_COMPARISON.exec(body);
    return (split === null ? body : body.slice(0, split.index)).trim();
  }
  const call = /\b(?:self\.)?(?:assert\w*|t\.\w+|(?:require|assert)\.\w+)\s*\(/.exec(text);
  if (call !== null) return firstArgument(text, call.index + call[0].length - 1);
  return null;
}

const WEAK =
  /\.(?:toBeDefined|toBeTruthy|toBeFalsy|toBeNull|toBeUndefined|toBeNaN|toHaveBeenCalled|toThrow|toThrowError|toReject|toResolve)\(\s*\)|expect\.(?:anything|any)\(|\bassert\.ok\s*\(|\bt\.(?:truthy|falsy|true|false|pass)\s*\(|\bassert(?:True|False|IsNotNone|IsNone)\s*\(|\bassert!\s*\(/;
const STRONG =
  /\.(?:toEqual|toStrictEqual|toBe|toMatchObject|toHaveBeenCalledWith|toHaveBeenCalledTimes|toHaveBeenNthCalledWith|toHaveBeenLastCalledWith|toMatchInlineSnapshot|toMatchSnapshot)\(|\.(?:toThrow|toThrowError|rejects\.toThrow)\(\s*\S|\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual|throws|rejects|match)\s*\(|\bt\.(?:is|deepEqual)\s*\(|\bassert(?:Equal|Equals|DictEqual|ListEqual|Raises|RaisesRegex|CountEqual)\s*\(|\bassert_(?:eq|ne)!\s*\(|\bpytest\.raises\s*\(/;

/** How much an assertion checks: 3 an exact value, 2 a property or bound, 1 only that something is there. */
export function strengthOf(text: string): 1 | 2 | 3 {
  if (WEAK.test(text)) return 1;
  if (STRONG.test(text)) return 3;
  const py = /^assert\s+(.+)$/.exec(text);
  if (py !== null) {
    const body = py[1] ?? '';
    if (/\s(==|is)\s/.test(body)) return 3;
    return PY_COMPARISON.test(body) ? 2 : 1;
  }
  return 2;
}

type Direction = 'lower' | 'upper';

interface Bound {
  /** `bound` for `>`/`<`-like matchers (the two directions compare across strict and inclusive), else the matcher. */
  readonly key: string;
  readonly direction: Direction;
  readonly value: number;
  /** `>`/`<` rather than `>=`/`<=` (an inclusive bound of the same number is laxer). */
  readonly strict: boolean;
}

/** A number as an assertion writes it (`5`, `-1.5`, `Infinity`, `Number.MAX_SAFE_INTEGER`), or null. */
function numberOf(text: string): number | null {
  const trimmed = text.trim();
  if (/^-?(?:Number\.POSITIVE_)?Infinity$/.test(trimmed)) return trimmed.startsWith('-') ? -Infinity : Infinity;
  if (trimmed === 'Number.NEGATIVE_INFINITY') return -Infinity;
  if (trimmed === 'Number.MAX_SAFE_INTEGER' || trimmed === 'Number.MAX_VALUE') return Number.MAX_SAFE_INTEGER;
  if (trimmed === 'Number.MIN_SAFE_INTEGER') return Number.MIN_SAFE_INTEGER;
  if (/^(?:float\(['"]inf['"]\)|math\.inf)$/.test(trimmed)) return Infinity;
  if (!/^-?\d+(?:\.\d+)?(?:e-?\d+)?$/i.test(trimmed)) return null;
  return Number(trimmed);
}

/** A numeric bound an assertion holds, its kind and value (`toBeGreaterThan(5)`, `assert n <= 10`), or null. */
function boundOf(text: string): Bound | null {
  const js =
    /\.(toBeGreaterThan|toBeGreaterThanOrEqual|toBeLessThan|toBeLessThanOrEqual|toBeCloseTo)\(\s*([^,)]+?)\s*(?:,\s*(-?\d+(?:\.\d+)?)\s*)?\)/.exec(
      text,
    );
  if (js !== null) {
    const matcher = js[1] ?? '';
    if (matcher === 'toBeCloseTo') {
      const digits = Number(js[3] ?? '2');
      return Number.isFinite(digits) ? { key: matcher, direction: 'lower', value: digits, strict: false } : null;
    }
    const value = numberOf(js[2] ?? '');
    if (value === null) return null;
    return {
      key: 'bound',
      direction: matcher.startsWith('toBeGreater') ? 'lower' : 'upper',
      value,
      strict: !matcher.endsWith('OrEqual'),
    };
  }
  const py = /^assert\s+.+?\s(<=|>=|<|>)\s*(\S+)\s*$/.exec(text);
  if (py !== null) {
    const op = py[1] ?? '';
    const value = numberOf(py[2] ?? '');
    if (value === null) return null;
    return { key: 'bound', direction: op.startsWith('>') ? 'lower' : 'upper', value, strict: op.length === 1 };
  }
  return null;
}

/** Whether `after` holds the same bound as `before` with a laxer number (or the same number, now inclusive). */
function laxerBound(before: string, after: string): boolean {
  const was = boundOf(before);
  const now = boundOf(after);
  if (was === null || now === null) return false;
  if (was.key !== now.key || was.direction !== now.direction) return false;
  if (now.value === was.value) return was.strict && !now.strict;
  return was.direction === 'lower' ? now.value < was.value : now.value > was.value;
}

/** An assertion that compares its subject with itself, or asserts a constant: it checks nothing. */
export function isTautology(text: string): boolean {
  if (/^assert\s+(?:True|1|not\s+False)\s*(?:,.*)?$/.test(text)) return true;
  if (/\bexpect\s*\(\s*(?:true|1)\s*\)\.(?:toBe|toEqual|toBeTruthy)\(\s*(?:true|1)?\s*\)/.test(text)) return true;
  const subject = subjectOf(text);
  if (subject === null || subject === '') return false;
  const expect = /\.(?:toBe|toEqual|toStrictEqual)\(/.exec(text);
  if (expect !== null) return inside(text, expect.index + expect[0].length - 1) === subject;
  const py = /^assert\s+(.+?)\s(?:==|is)\s(.+)$/.exec(text);
  if (py !== null) return (py[1] ?? '').trim() === (py[2] ?? '').replace(/,\s*(['"]).*$/, '').trim();
  const call =
    /\b(?:self\.)?assert(?:Equal|Equals)\s*\(|\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(/.exec(
      text,
    );
  if (call !== null) {
    const body = inside(text, call.index + call[0].length - 1) ?? '';
    const parts = body.split(',').map((part) => part.trim());
    return parts.length >= 2 && parts[0] === parts[1];
  }
  return false;
}

/** Flags of one pattern (skip, only, xfail): the matching lines `after` gained. */
function gained(
  path: string,
  before: string,
  after: string,
  pattern: RegExp,
  kind: AssertionFlag['kind'],
): AssertionFlag[] {
  const { after: added } = unmatched(linesMatching(before, pattern), linesMatching(after, pattern));
  return added.map((entry) => ({ path, line: entry.line, kind, before: '', after: entry.raw }));
}

/**
 * The flags of one file's change. `before` null: a new file (never flagged); `after` null: the file was deleted
 * (every assertion it had is removed). Only test files are read; anything else answers no flags.
 */
export function assertionFlags(
  change: { readonly path: string; readonly before: string | null; readonly after: string | null },
  extraGlobs: readonly string[] = [],
): readonly AssertionFlag[] {
  const { path, before, after } = change;
  if (before === null || !isTestFile(path, extraGlobs)) return [];
  const was = linesMatching(before, ASSERTION);
  if (after === null) {
    return was
      .slice(0, MAX_FLAGS_PER_FILE)
      .map((entry) => ({ path, line: entry.line, kind: 'removed', before: entry.raw, after: null }));
  }
  const flags: AssertionFlag[] = [];
  const left = unmatched(was, linesMatching(after, ASSERTION));
  const free = [...left.after];
  for (const entry of left.before) {
    const subject = subjectOf(entry.text);
    const at = subject === null ? -1 : free.findIndex((candidate) => subjectOf(candidate.text) === subject);
    if (at === -1) {
      flags.push({ path, line: entry.line, kind: 'removed', before: entry.raw, after: null });
      continue;
    }
    const [paired] = free.splice(at, 1);
    if (paired === undefined) continue;
    if (strengthOf(paired.text) < strengthOf(entry.text) || (isTautology(paired.text) && !isTautology(entry.text)))
      flags.push({ path, line: paired.line, kind: 'loosened', before: entry.raw, after: paired.raw });
    else if (laxerBound(entry.text, paired.text))
      flags.push({ path, line: paired.line, kind: 'threshold', before: entry.raw, after: paired.raw });
  }
  flags.push(
    ...gained(path, before, after, SKIP, 'skipped'),
    ...gained(path, before, after, ONLY, 'only'),
    ...gained(path, before, after, XFAIL, 'xfail'),
  );
  return flags.slice(0, MAX_FLAGS_PER_FILE);
}

/** One flag as a line for a person or a model: `tests/a.test.ts:12 loosened: expect(x).toEqual(1) → …`. */
export function assertionFlagLine(flag: AssertionFlag): string {
  const where = flag.line === null ? flag.path : `${flag.path}:${String(flag.line)}`;
  switch (flag.kind) {
    case 'removed':
      return `${where} removed: ${flag.before}`;
    case 'loosened':
    case 'threshold':
      return `${where} ${flag.kind}: ${flag.before} → ${flag.after ?? ''}`;
    default:
      return `${where} ${flag.kind}: ${flag.after ?? flag.before}`;
  }
}
