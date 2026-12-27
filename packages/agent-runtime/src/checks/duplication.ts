/**
 * Finding copied code (lane HYGIENE, A5.49; the `duplication` check, ./kind-duplication.ts): a block a turn ADDED that
 * repeats code already in the repository, with the existing code's enclosing helper named, so the agent is told
 * "use parseRange in src/lib/range.ts" and not only "this is a copy". Assistants duplicate about 8 times more and
 * refactor far less (the program's § 1, rank 15); the copies then drift.
 *
 * How: the added lines of each changed code file are normalised (whitespace collapsed, comments dropped) and the
 * trivial ones skipped (braces, imports, short lines). Every window of `WINDOW` consecutive significant added lines
 * is looked up by its most distinctive line (a search of the repository that ignores how the whitespace runs), and each file found is compared
 * line by line; a match is grown as far as both sides keep agreeing. A twin made of lines the same turn added is not
 * an EXISTING helper and is not reported; test files and generated files are never the copy or the twin.
 *
 * Not caught: a copy with its names changed (only the text is compared), or one shorter than a window. Bounded: at
 * most `MAX_WINDOWS` lookups and `MAX_FINDINGS` findings a run.
 */
import type { ChangedFile } from './diff-lines.ts';
import { isGeneratedPath } from './diff-lines.ts';

/** Consecutive significant lines a copy must share with its twin to count. */
export const WINDOW = 5;
/** And at least this many characters across the window (normalised), so boilerplate does not count. */
export const WINDOW_MIN_CHARS = 120;
const MAX_WINDOWS = 60;
const MAX_FINDINGS = 10;
const MAX_CANDIDATES = 25;

/** What the check reads the repository through (the tool host's literal search and file reads). */
export interface DuplicationCorpus {
  /** Root-relative files with a line matching `pattern`, a regular expression (any order; a failure answers none). */
  filesContaining(pattern: string): Promise<readonly string[]>;
  /** A file's whole text, or null. */
  read(path: string): Promise<string | null>;
}

export interface CopiedBlock {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  /** The helper the copy sits in, when one is declared above it. */
  readonly name: string | null;
  readonly twin: {
    readonly path: string;
    readonly startLine: number;
    readonly endLine: number;
    readonly name: string | null;
  };
}

const TEST_PATH = /(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(py|go)$/;
const CODE_PATH = /\.([cm]?[jt]sx?|py|rs|go|java|kt|rb|php|cs|swift|scala|vue|svelte)$/;

/** A file the check reads as code that could be copied (or copied from). */
export const isCodePath = (path: string): boolean =>
  CODE_PATH.test(path) && !TEST_PATH.test(path) && !isGeneratedPath(path);

/** Languages whose `#` starts a comment (in JS and TS it is a private field, in Rust an attribute). */
const HASH_COMMENTS =
  /\.(py|pyi|rb|sh|bash|zsh|ya?ml|toml|r|pl|pm|ex|exs|jl|ps1|tf|ini|conf|cfg)$|(^|\/)(Makefile|Dockerfile)$/i;

/**
 * A line with comments dropped and whitespace collapsed ('' for a comment-only line). `path` says whether `#` starts
 * a comment (Python, shell, YAML…; not JS/TS, where `#cache = …` is code); without one it does.
 */
export function normaliseLine(text: string, path?: string): string {
  const trimmed = text.trim();
  if (/^(\/\/|\/\*|\*(\s|\/|$)|--\s)/.test(trimmed)) return '';
  if ((path === undefined || HASH_COMMENTS.test(path)) && /^#(?!!)/.test(trimmed)) return '';
  // A trailing `// …` when the quotes before it are balanced (so a URL inside a string stays).
  const comment = /\s\/\/.*$/.exec(trimmed);
  const code =
    comment !== null && (trimmed.slice(0, comment.index).match(/["'`]/g) ?? []).length % 2 === 0
      ? trimmed.slice(0, comment.index)
      : trimmed;
  return code.replace(/\s+/g, ' ').trim();
}

/** A regular expression finding `normalised` in a file whatever its whitespace runs (the search's anchor). */
export const anchorPattern = (normalised: string): string =>
  normalised.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');

/** A line worth comparing: long enough, with a word in it, and not an import. */
export function isSignificant(normalised: string): boolean {
  return (
    normalised.length >= 16 &&
    /[A-Za-z_$]/.test(normalised) &&
    !/^(import\b|from\s+\S+\s+import\b|export\s+(\*|\{[^}]*\})\s+from\b|#include\b|using\b|package\b|use\s)/.test(
      normalised,
    )
  );
}

interface Sig {
  readonly line: number;
  readonly norm: string;
  readonly raw: string;
}

/** A file's significant lines, in order. */
function significantLines(text: string, path: string): readonly Sig[] {
  const out: Sig[] = [];
  text.split('\n').forEach((raw, index) => {
    const norm = normaliseLine(raw, path);
    if (isSignificant(norm)) out.push({ line: index + 1, norm, raw: raw.trim() });
  });
  return out;
}

/** The added lines in runs of consecutive line numbers, each run's significant lines. */
function addedRuns(file: ChangedFile): readonly (readonly Sig[])[] {
  const runs: Sig[][] = [];
  let current: Sig[] = [];
  let last = -2;
  for (const added of file.added) {
    if (added.line !== last + 1 && current.length > 0) {
      runs.push(current);
      current = [];
    }
    last = added.line;
    const norm = normaliseLine(added.text, file.path);
    if (isSignificant(norm)) current.push({ line: added.line, norm, raw: added.text.trim() });
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

const DECLARATIONS: readonly RegExp[] = [
  /\b(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*[<(]/,
  // An arrow function or a function expression; `const total = (a + b) * c` is not one.
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^()]*\)\s*(?::[^=]+)?=>|\(\s*$|<[^>]*>\s*\(|[A-Za-z_$][\w$]*\s*=>)/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:(?:public|private|protected|static|async|override|readonly)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{=]+)?\{\s*$/,
  /\bclass\s+([A-Za-z_$][\w$]*)/,
];
const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor', 'with']);

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** The `{ … }` depth change of one line, strings and `//` comments skipped. */
function braceDelta(line: string): { readonly delta: number; readonly opened: boolean } {
  let delta = 0;
  let opened = false;
  let quote: string | null = null;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (quote !== null) {
      if (char === '\\') at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '/' && line[at + 1] === '/') break;
    else if (char === '{') {
      delta += 1;
      opened = true;
    } else if (char === '}') delta -= 1;
  }
  return { delta, opened };
}

/** The last line (0-based) of the body of the declaration on line `at`: by its braces, else by indentation. */
export function bodyEnd(lines: readonly string[], at: number): number {
  let depth = 0;
  for (let k = at; k < lines.length && k <= at + 5; k += 1) {
    const { opened } = braceDelta(lines[k] ?? '');
    if (opened) {
      for (let j = at; j < lines.length; j += 1) {
        depth += braceDelta(lines[j] ?? '').delta;
        if (j >= k && depth <= 0) return j;
      }
      return lines.length - 1;
    }
    if ((lines[k] ?? '').trimEnd().endsWith(';')) return k;
  }
  const base = indentOf(lines[at] ?? '');
  let end = at;
  for (let k = at + 1; k < lines.length; k += 1) {
    const line = lines[k] ?? '';
    if (line.trim() === '') continue;
    if (indentOf(line) <= base) break;
    end = k;
  }
  return end;
}

/**
 * The helper whose body holds lines `line`..`endLine` (1-based) of `lines`, looking back at most 80 lines from
 * `line`; null when the span is in no declaration's body (a block after a function is not that function's).
 */
export function enclosingName(lines: readonly string[], line: number, endLine: number = line): string | null {
  for (let at = Math.min(line, lines.length) - 1; at >= 0 && at >= line - 80; at -= 1) {
    const text = lines[at] ?? '';
    for (const pattern of DECLARATIONS) {
      const name = pattern.exec(text)?.[1];
      if (name === undefined || NOT_NAMES.has(name)) continue;
      if (bodyEnd(lines, at) + 1 >= endLine) return name;
      break;
    }
  }
  return null;
}

const sameNorms = (a: readonly Sig[], from: number, b: readonly Sig[], at: number, length: number): boolean => {
  for (let k = 0; k < length; k += 1) if (a[from + k]?.norm !== b[at + k]?.norm) return false;
  return true;
};

/**
 * The added blocks of `changed` that repeat existing code in the corpus, the twin's helper named. Pure over the
 * corpus port (the check passes the tool host's).
 */
export async function findCopies(
  changed: readonly ChangedFile[],
  corpus: DuplicationCorpus,
): Promise<readonly CopiedBlock[]> {
  const added = new Map<string, ReadonlySet<number>>(
    changed.map((file) => [file.path, new Set(file.added.map((line) => line.line))]),
  );
  const texts = new Map<string, Promise<string | null>>();
  const textOf = (path: string): Promise<string | null> => {
    let text = texts.get(path);
    if (text === undefined) {
      text = corpus.read(path).catch(() => null);
      texts.set(path, text);
    }
    return text;
  };
  const found: CopiedBlock[] = [];
  let lookups = 0;
  for (const file of changed) {
    if (!isCodePath(file.path) || file.binary) continue;
    for (const run of addedRuns(file)) {
      let start = 0;
      while (start + WINDOW <= run.length && lookups < MAX_WINDOWS && found.length < MAX_FINDINGS) {
        const window = run.slice(start, start + WINDOW);
        if (window.reduce((sum, sig) => sum + sig.norm.length, 0) < WINDOW_MIN_CHARS) {
          start += 1;
          continue;
        }
        lookups += 1;
        const anchor = window.reduce((best, sig) => (sig.norm.length > best.norm.length ? sig : best));
        const candidates = (await corpus.filesContaining(anchorPattern(anchor.norm)).catch(() => []))
          .map((path) => path.replace(/^\.\//, ''))
          .filter(isCodePath)
          .sort()
          .slice(0, MAX_CANDIDATES);
        const block = await matchIn(candidates, run, start, file, added, textOf);
        if (block === null) {
          start += 1;
          continue;
        }
        found.push(block.copy);
        start = block.nextStart;
      }
    }
  }
  return found;
}

async function matchIn(
  candidates: readonly string[],
  run: readonly Sig[],
  start: number,
  file: ChangedFile,
  added: ReadonlyMap<string, ReadonlySet<number>>,
  textOf: (path: string) => Promise<string | null>,
): Promise<{ readonly copy: CopiedBlock; readonly nextStart: number } | null> {
  for (const path of candidates) {
    const text = await textOf(path);
    if (text === null) continue;
    const lines = text.split('\n');
    const sigs = significantLines(text, path);
    const fresh = added.get(path) ?? new Set<number>();
    for (let at = 0; at + WINDOW <= sigs.length; at += 1) {
      if (!sameNorms(run, start, sigs, at, WINDOW)) continue;
      const twinLines = sigs.slice(at, at + WINDOW);
      // The window's own lines, or lines this turn also added: not an existing helper.
      if (twinLines.every((sig) => fresh.has(sig.line))) continue;
      let length = WINDOW;
      while (
        start + length < run.length &&
        at + length < sigs.length &&
        run[start + length]?.norm === sigs[at + length]?.norm &&
        !fresh.has(sigs[at + length]?.line ?? -1)
      )
        length += 1;
      const copyFirst = run[start] as Sig;
      const copyLast = run[start + length - 1] as Sig;
      const twinFirst = sigs[at] as Sig;
      const twinLast = sigs[at + length - 1] as Sig;
      const own = await textOf(file.path);
      return {
        copy: {
          path: file.path,
          startLine: copyFirst.line,
          endLine: copyLast.line,
          name: own === null ? null : enclosingName(own.split('\n'), copyFirst.line, copyLast.line),
          twin: {
            path,
            startLine: twinFirst.line,
            endLine: twinLast.line,
            name: enclosingName(lines, twinFirst.line, twinLast.line),
          },
        },
        nextStart: start + length,
      };
    }
  }
  return null;
}

/** One finding as the agent is told it: where the copy is, its twin, and what to use instead. */
export function copyFinding(block: CopiedBlock): string {
  const copy = `${block.path}:${String(block.startLine)}-${String(block.endLine)}${block.name === null ? '' : ` (in ${block.name})`}`;
  const twin = `${block.twin.path}:${String(block.twin.startLine)}-${String(block.twin.endLine)}`;
  return block.twin.name === null
    ? `${copy} repeats ${twin}: move that code into one helper and call it from both places, instead of a copy.`
    : `${copy} repeats ${block.twin.name} (${twin}): use ${block.twin.name}, or extend it, instead of a copy.`;
}
