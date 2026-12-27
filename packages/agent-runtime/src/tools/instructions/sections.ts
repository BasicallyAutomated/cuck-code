/**
 * The sections of an instruction file (devices program D15: "oversized instruction files: never cut silently at the
 * start only"). A file over its cap (./budget.ts) is given to a session as, in order:
 *
 *  1. its ALWAYS sections, whole: a section whose heading line carries ALWAYS_MARKER (`## Identity pins <!-- always -->`)
 *     or whose heading the file's frontmatter lists (`always: [Identity pins, Don'ts]`);
 *  2. its start, up to the share the budget leaves it;
 *  3. an INDEX of every heading of level 1 to 3 (its line and size), with a marker saying how to load one: the tool
 *     READ_INSTRUCTIONS_TOOL `{ path, section? }` returns that section's text (`text.slice(start, end)`), or the index.
 *
 * The rule applies to every instruction source (the root files, nested ones, rules files, transfer-carried and
 * inherited ones, and the Claude Code engine's appended prompt). This file holds the pure half both sides share: the
 * section parser and the types. The loader and the tool are the instructions lane's.
 *
 * What counts as a heading: an ATX heading (`#`, `##`, `###` then a space; up to three spaces before it; closing `#`s
 * dropped) outside a fenced code block and outside the leading frontmatter block. Setext headings (underlined) and
 * levels 4–6 are not headings here: they stay inside their section.
 */

/** The marker that makes a section always load (on its heading line; spaces inside the comment and case do not matter). */
export const ALWAYS_MARKER = '<!-- always -->';
/** The deepest heading level the index lists. */
export const INSTRUCTION_SECTION_MAX_LEVEL = 3;
/** The tool an agent loads one section of an oversized instruction file with. */
export const READ_INSTRUCTIONS_TOOL = 'read_instructions';

/** `read_instructions`'s input: the file (as the index names it) and, optionally, a section by its heading text. */
export interface ReadInstructionsInput {
  readonly path: string;
  /**
   * The heading's text as the index shows it (without `#`s or the marker), matched ignoring case, or its slug, or
   * `line N`. Absent: the answer is the file's index.
   */
  readonly section?: string;
}

export interface InstructionSection {
  /** The heading's text: no `#`s, no closing `#`s, no ALWAYS_MARKER, trimmed. */
  readonly heading: string;
  readonly level: 1 | 2 | 3;
  /** 1-based line of the heading in the whole text (the frontmatter's lines counted). */
  readonly line: number;
  /** Character offset where the heading line starts. */
  readonly start: number;
  /**
   * Character offset where the section ends (exclusive): the start of the next heading of the same or a higher level
   * (a smaller number), or the end of the text. A section holds its deeper headings.
   */
  readonly end: number;
  /** `end - start`. */
  readonly chars: number;
  /** Its heading carries ALWAYS_MARKER, or the frontmatter's `always` names it. */
  readonly always: boolean;
}

const MARKER = /<!--\s*always\s*-->/i;
const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BOM = String.fromCharCode(0xfeff);

const normalize = (heading: string): string =>
  heading
    .replace(/^#+\s*/, '')
    .replace(MARKER, '')
    .trim()
    .toLowerCase();

const unquote = (value: string): string =>
  value
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();

/** The frontmatter's `always:` headings (an inline list, a comma-separated scalar or a `- item` block), and where the block ends. */
function frontmatterAlways(lines: readonly string[]): {
  readonly always: readonly string[];
  readonly bodyLine: number;
} {
  if (lines[0]?.replace(BOM, '').trim() !== '---') return { always: [], bodyLine: 0 };
  const close = lines.findIndex((line, at) => at > 0 && line.trim() === '---');
  if (close < 0) return { always: [], bodyLine: 0 };
  const always: string[] = [];
  for (let at = 1; at < close; at += 1) {
    const match = /^always\s*:(.*)$/.exec(lines[at] ?? '');
    if (match === null) continue;
    const rest = (match[1] ?? '').trim();
    if (rest !== '') {
      const inner = rest.startsWith('[') && rest.endsWith(']') ? rest.slice(1, -1) : rest;
      always.push(...inner.split(',').map(unquote));
      continue;
    }
    for (let next = at + 1; next < close; next += 1) {
      const item = /^\s*-\s+(.*)$/.exec(lines[next] ?? '');
      if (item === null) break;
      always.push(unquote(item[1] ?? ''));
      at = next;
    }
  }
  return { always: always.filter((entry) => entry !== ''), bodyLine: close + 1 };
}

/** Every heading of level 1–3 of `text` with its line, character range and always flag, in order. */
export function instructionSections(text: string): readonly InstructionSection[] {
  const lines = text.split('\n');
  const front = frontmatterAlways(lines.map((line) => line.replace(/\r$/, '')));
  const listed = new Set(front.always.map(normalize));
  const found: { heading: string; level: 1 | 2 | 3; line: number; start: number; marked: boolean }[] = [];
  let offset = 0;
  let fence: string | null = null;
  lines.forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    if (index < front.bodyLine) return;
    const line = raw.replace(/\r$/, '');
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch !== null) {
      const mark = fenceMatch[1] ?? '';
      if (fence === null) fence = mark;
      else if (mark.startsWith(fence.charAt(0)) && mark.length >= fence.length) fence = null;
      return;
    }
    if (fence !== null) return;
    const heading = HEADING.exec(line);
    if (heading === null) return;
    const level = (heading[1] ?? '#').length as 1 | 2 | 3;
    const body = (heading[2] ?? '').replace(/[ \t]+#+$/, '').replace(/^#+$/, '');
    const marked = MARKER.test(body);
    found.push({ heading: body.replace(MARKER, '').trim(), level, line: index + 1, start, marked });
  });
  return found.map((section, at) => {
    const next = found.slice(at + 1).find((later) => later.level <= section.level);
    const end = next === undefined ? text.length : next.start;
    return {
      heading: section.heading,
      level: section.level,
      line: section.line,
      start: section.start,
      end,
      chars: end - section.start,
      always: section.marked || listed.has(normalize(section.heading)),
    };
  });
}
