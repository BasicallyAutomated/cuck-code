/**
 * The YAML frontmatter of an instruction file, as Claude Code reads it on rules files: a leading `---` block whose
 * `paths:` makes the rule CONDITIONAL (it applies only to files matching one of its globs, and is loaded when the work
 * reaches such a file). Only `paths` is read; every other key is ignored. The block is always stripped from the text
 * the model sees.
 *
 * `paths` may be an inline list (`paths: ["plugins/**", src/*.ts]`), a block list (`- plugins/**` lines) or a
 * scalar (`paths: plugins/**, docs/**`, split on commas). `{a,b}` alternatives expand; `**`, `*` and `?` match as the
 * plan's globs do (../../planning/paths.ts).
 */
import { matchesGlob } from '../../planning/paths.ts';

export interface Frontmatter {
  /** The rule's globs; null when the file has no `paths` (an unconditional file). */
  readonly paths: readonly string[] | null;
  /** The text after the block (the whole text when there is none). */
  readonly body: string;
}

/** A byte-order mark some editors put first. */
const BOM = String.fromCharCode(0xfeff);

const unquote = (value: string): string =>
  value
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();

function listOf(value: string): string[] {
  const trimmed = value.trim();
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  return inner
    .split(',')
    .map(unquote)
    .filter((entry) => entry !== '');
}

/** Splits a leading frontmatter block off `text`; a file without a closed block is all body. */
export function parseFrontmatter(text: string): Frontmatter {
  const normalized = text.startsWith(BOM) ? text.slice(1) : text;
  const lines = normalized.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { paths: null, body: text };
  const close = lines.findIndex((line, at) => at > 0 && line.trim() === '---');
  if (close < 0) return { paths: null, body: text };
  let paths: string[] | null = null;
  for (let at = 1; at < close; at += 1) {
    const match = /^paths\s*:(.*)$/.exec(lines[at] ?? '');
    if (match === null) continue;
    const rest = (match[1] ?? '').trim();
    if (rest !== '') {
      paths = listOf(rest);
      continue;
    }
    const block: string[] = [];
    for (let next = at + 1; next < close; next += 1) {
      const item = /^\s*-\s+(.*)$/.exec(lines[next] ?? '');
      if (item === null) break;
      block.push(unquote(item[1] ?? ''));
      at = next;
    }
    paths = block.filter((entry) => entry !== '');
  }
  const body = lines
    .slice(close + 1)
    .join('\n')
    .replace(/^\n+/, '');
  return { paths, body };
}

/** `a/{b,c}/*.ts` → `a/b/*.ts`, `a/c/*.ts` (nested braces too). */
export function expandBraces(glob: string): string[] {
  const open = glob.indexOf('{');
  if (open < 0) return [glob];
  let depth = 0;
  for (let at = open; at < glob.length; at += 1) {
    const char = glob.charAt(at);
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        const parts: string[] = [];
        let level = 0;
        let start = open + 1;
        for (let inner = open + 1; inner < at; inner += 1) {
          const c = glob.charAt(inner);
          if (c === '{') level += 1;
          else if (c === '}') level -= 1;
          else if (c === ',' && level === 0) {
            parts.push(glob.slice(start, inner));
            start = inner + 1;
          }
        }
        parts.push(glob.slice(start, at));
        const head = glob.slice(0, open);
        const tail = glob.slice(at + 1);
        return parts.flatMap((part) => expandBraces(`${head}${part}${tail}`));
      }
    }
  }
  return [glob];
}

/** Whether a root-relative path matches one of a conditional rule's globs (a leading `./` or `/` is ignored). */
export function matchesRule(globs: readonly string[], path: string): boolean {
  return globs.some((glob) => expandBraces(glob.replace(/^\.?\//, '')).some((expanded) => matchesGlob(expanded, path)));
}
