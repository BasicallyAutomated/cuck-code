/**
 * How an instruction file over its share is given to a session (devices program D15: never cut silently at the start
 * only). A file that fits is given whole. A file that does not becomes, in order:
 *
 *  1. its ALWAYS sections, whole (./sections.ts: `<!-- always -->` on the heading line, or frontmatter `always:`), under
 *     a line saying what follows;
 *  2. its start, up to what the share leaves (cut at a line end);
 *  3. an INDEX of every heading of level 1 to 3: its line, its size, and whether its text is given above;
 *  4. the marker: how much was kept and how to load any indexed section, through the `read_instructions` tool (a
 *     session of this runtime) or the file tool from the heading's line (a Claude Code engine run, which has no such
 *     tool).
 *
 * A file with no heading at all has nothing to index: it keeps the old form, its start and `cutMarker`.
 *
 * The always sections and the index are never cut; the start fills what is left of the limit, and a limit too small
 * for them gives no start at all (the text is then a little longer than the limit: the loader counts what it really
 * used). The always sections themselves are bounded by `alwaysLimit` (the root files': their cap, so they are
 * protected before other files are shared out, ./load.ts); a section that does not fit there stays in the index.
 */
import { cutTo, type CutText } from './budget.ts';
import { READ_INSTRUCTIONS_TOOL, instructionSections, type InstructionSection } from './sections.ts';

/** How an agent loads one indexed section. */
export type SectionReader = 'tool' | 'file';

export interface FitOptions {
  /**
   * Headings the file's frontmatter lists as always-load: the loader strips the block before fitting, so it passes
   * them here (headings carrying `<!-- always -->` are found in the text itself).
   */
  readonly always?: readonly string[];
  /** Lines between the file's line 1 and the text's (a stripped frontmatter block): the index names the file's lines. */
  readonly lineOffset?: number;
  /** The most the always sections may take; default the limit. */
  readonly alwaysLimit?: number;
  /** Default `tool` (`read_instructions`); `file` for a Claude Code engine run. */
  readonly reader?: SectionReader;
}

export interface FittedText extends CutText {
  /** True when the text carries a heading index (a file with headings, over its limit). */
  readonly indexed: boolean;
}

/** The most index lines a file gets; past it, the index says how many more `read_instructions` lists. */
export const MAX_INDEX_ENTRIES = 400;
/** Below this, no start is given (a few lines are not worth their label). */
const MIN_START_CHARS = 200;

const MARKER = /<!--\s*always\s*-->/i;

/** A heading as compared: no `#`s, no always marker, spaces collapsed, lower case. */
export const headingKey = (heading: string): string =>
  heading
    .replace(/^#+\s*/, '')
    .replace(MARKER, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** A heading's slug, as GitHub anchors make it: `### Production identity pins` → `production-identity-pins`. */
export const headingSlug = (heading: string): string =>
  headingKey(heading)
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

/** `instructionSections(text)`, with the headings `always` names flagged too. */
export function sectionsOf(text: string, always: readonly string[] = []): readonly InstructionSection[] {
  const listed = new Set(always.map(headingKey));
  return instructionSections(text).map((section) =>
    section.always || !listed.has(headingKey(section.heading)) ? section : { ...section, always: true },
  );
}

/**
 * The always sections given in full: in file order, an always section inside another one already picked is not
 * repeated, and they are taken while they fit `limit` together (separators counted).
 */
export function alwaysSections(sections: readonly InstructionSection[], limit: number): readonly InstructionSection[] {
  const picked: InstructionSection[] = [];
  let used = 0;
  for (const section of sections) {
    if (!section.always) continue;
    if (picked.some((outer) => section.start >= outer.start && section.end <= outer.end)) continue;
    const cost = section.chars + 2;
    if (used + cost > limit) continue;
    picked.push(section);
    used += cost;
  }
  return picked;
}

/** The characters a root file's always sections take in full (what the loader protects before sharing). */
export function protectedChars(text: string, cap: number, always: readonly string[] = []): number {
  const picked = alwaysSections(sectionsOf(text, always), cap);
  return picked.reduce((sum, section) => sum + section.chars + 2, 0);
}

const sizeOf = (chars: number): string => `${chars.toLocaleString('en-US')} chars`;

/** One index line: `- ## Heading (line 12, 3,401 chars)`, plus `, above` when its text is given here. */
function indexLine(section: InstructionSection, lineOffset: number, given: boolean): string {
  const where = `line ${String(section.line + lineOffset)}, ${sizeOf(section.chars)}`;
  return `- ${'#'.repeat(section.level)} ${section.heading} (${where}${given ? ', above' : ''})`;
}

function readerHint(path: string, reader: SectionReader): string {
  return reader === 'tool'
    ? `load any section in the index with ${READ_INSTRUCTIONS_TOOL} {"path": ${JSON.stringify(path)}, "section": "<heading>"}`
    : `read any section in the index with the file tool at ${path}, from the line the index gives`;
}

/** The marker an indexed file ends with. */
export const indexMarker = (kept: number, total: number, path: string, reader: SectionReader = 'tool'): string =>
  `[cut: kept ${String(kept)} of ${String(total)} characters; ${readerHint(path, reader)}]`;

/** The text's first `room` characters, cut at a line end when one is close (as `cutTo` cuts), trailing space dropped. */
function startOf(text: string, room: number): string {
  let kept = text.slice(0, Math.max(0, room));
  const lineEnd = kept.lastIndexOf('\n');
  if (kept.length < text.length && lineEnd > 0 && kept.length - lineEnd < 2_000) kept = kept.slice(0, lineEnd);
  return kept.replace(/\s+$/, '');
}

/** `text` fitted to `limit` characters as described above; unchanged when it fits. */
export function fitInstruction(text: string, limit: number, path: string, options: FitOptions = {}): FittedText {
  if (text.length <= limit) return { text, truncated: false, totalChars: text.length, indexed: false };
  const sections = sectionsOf(text, options.always);
  if (sections.length === 0) return { ...cutTo(text, limit, path), indexed: false };
  const reader = options.reader ?? 'tool';
  const lineOffset = options.lineOffset ?? 0;
  const always = alwaysSections(sections, Math.max(0, options.alwaysLimit ?? limit));

  // The index, the marker and the labels are fixed costs; the start takes what is left. An always section the start
  // already holds whole is not repeated, which frees room for more start: settle in a few rounds (it only grows).
  const listed = sections.slice(0, MAX_INDEX_ENTRIES);
  const more = sections.length - listed.length;
  const head = `[Always-load sections of ${path}, in full (the file is over its share: its start and an index of its headings follow):]`;
  const startLabel = `[${path} from its start:]`;
  const indexHead = `[Index of ${path}: every heading, its line and size ("above": its text is given here).]`;
  const moreLine =
    more > 0
      ? `- … ${String(more)} more headings: ${READ_INSTRUCTIONS_TOOL} {"path": ${JSON.stringify(path)}} lists every one`
      : '';
  // Room for the marker's numbers (they are at most the file's length in digits each).
  const markerCost = indexMarker(text.length, text.length, path, reader).length + 2;
  let repeated: readonly InstructionSection[] = always;
  let startEnd = 0;
  let start = '';
  for (let round = 0; round < 4; round += 1) {
    const alwaysChars = repeated.reduce((sum, section) => sum + section.chars + 2, 0);
    const indexChars =
      indexHead.length +
      listed.reduce((sum, section) => sum + indexLine(section, lineOffset, true).length + 1, 0) +
      moreLine.length +
      2;
    const labels = (repeated.length > 0 ? head.length + startLabel.length + 4 : 0) + 2;
    const room = limit - alwaysChars - indexChars - markerCost - labels;
    start = room < MIN_START_CHARS ? '' : startOf(text, room);
    startEnd = start.length;
    const next = always.filter((section) => section.end > startEnd);
    if (next.length === repeated.length) break;
    repeated = next;
  }

  const givenWhole = (section: InstructionSection): boolean =>
    section.end <= startEnd || repeated.some((outer) => section.start >= outer.start && section.end <= outer.end);
  const index = [
    indexHead,
    ...listed.map((section) => indexLine(section, lineOffset, givenWhole(section))),
    ...(moreLine === '' ? [] : [moreLine]),
  ].join('\n');
  const alwaysText = repeated.map((section) => text.slice(section.start, section.end).replace(/\s+$/, ''));
  const kept = alwaysText.reduce((sum, part) => sum + part.length, 0) + start.length;
  const parts: string[] = [];
  if (alwaysText.length > 0) {
    parts.push(head, ...alwaysText);
    if (start !== '') parts.push(startLabel);
  }
  if (start !== '') parts.push(start);
  parts.push(index, indexMarker(kept, text.length, path, reader));
  return { text: parts.join('\n\n'), truncated: true, totalChars: text.length, indexed: true };
}
