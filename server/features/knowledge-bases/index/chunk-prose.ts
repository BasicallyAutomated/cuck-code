/**
 * The `markdown` and `structured` chunkers (./analyzers.ts).
 *
 *  markdown    one chunk per heading section (ATX headings outside code fences), its heading path recorded
 *              (`Architecture Rules › Uploads`); a section over SECTION_SPLIT characters is cut at paragraphs by the
 *              lines chunker; a heading with almost nothing under it is carried into the next section.
 *  structured  top-level keys of JSON, YAML or TOML grouped up to `max` non-whitespace characters (a
 *              `package.json`'s scripts and dependencies stay together when they fit).
 */
import type { AnalyzedChunk } from './analyzers.ts';
import { chunkPieces, piecesOf, weight } from './chunk-lines.ts';

/** A section longer than this (non-whitespace characters) is split at paragraphs. */
const SECTION_SPLIT = 1_800;
/** A section whose body has fewer non-whitespace characters than this joins the next one. */
const TINY_SECTION = 40;

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

interface Section {
  readonly path: string | null;
  readonly startLine: number;
  readonly lines: string[];
}

export function chunkMarkdown(text: string, max: number): AnalyzedChunk[] {
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  const stack: { level: number; title: string }[] = [];
  const sections: Section[] = [];
  let current: Section = { path: null, startLine: 1, lines: [] };
  let fenced = false;
  lines.forEach((line, index) => {
    if (FENCE.test(line)) fenced = !fenced;
    const heading = fenced ? null : HEADING.exec(line);
    if (heading !== null) {
      if (current.lines.length > 0) sections.push(current);
      const level = heading[1]?.length ?? 1;
      while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= level) stack.pop();
      stack.push({ level, title: (heading[2] ?? '').replace(/[*_`]/g, '') });
      current = { path: stack.map((entry) => entry.title).join(' › '), startLine: index + 1, lines: [] };
    }
    current.lines.push(line);
  });
  if (current.lines.length > 0) sections.push(current);

  const chunks: AnalyzedChunk[] = [];
  let carried: Section | null = null;
  for (const section of sections) {
    const merged: Section =
      carried === null
        ? section
        : {
            path: section.path ?? carried.path,
            startLine: carried.startLine,
            lines: [...carried.lines, ...section.lines],
          };
    carried = null;
    const body = merged.lines.filter((line) => !HEADING.test(line)).join('\n');
    if (weight(body) < TINY_SECTION && section !== sections[sections.length - 1]) {
      carried = merged;
      continue;
    }
    const all = merged.lines.join('\n');
    if (weight(all) === 0) continue;
    if (weight(all) <= SECTION_SPLIT) {
      chunks.push({
        startLine: merged.startLine,
        endLine: merged.startLine + merged.lines.length - 1,
        text: all,
        headingPath: merged.path,
        symbol: null,
        symbolNames: [],
      });
    } else {
      for (const chunk of chunkPieces(piecesOf(all, merged.startLine), max)) {
        chunks.push({ ...chunk, headingPath: merged.path });
      }
    }
  }
  return chunks;
}

/** Where a top-level entry starts: a JSON key at the outer indent, a YAML key at column 0, a TOML table or key. */
function entryStarts(lines: readonly string[]): boolean[] {
  const json =
    lines
      .find((line) => line.trim() !== '')
      ?.trim()
      .startsWith('{') === true;
  let outer = -1;
  if (json) {
    for (const line of lines.slice(1)) {
      const match = /^(\s*)"[^"]*"\s*:/.exec(line);
      if (match !== null) {
        outer = match[1]?.length ?? 0;
        break;
      }
    }
  }
  return lines.map((line) => {
    if (json) return outer >= 0 && new RegExp(`^\\s{${String(outer)}}"[^"]*"\\s*:`).test(line);
    return /^(\[[^\]]+\]|[A-Za-z0-9_."'-]+\s*[:=])/.test(line);
  });
}

export function chunkStructured(text: string, max: number): AnalyzedChunk[] {
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  const starts = entryStarts(lines);
  const entries: { start: number; lines: string[] }[] = [];
  lines.forEach((line, index) => {
    if (starts[index] === true || entries.length === 0) entries.push({ start: index + 1, lines: [] });
    entries[entries.length - 1]?.lines.push(line);
  });
  const chunks: AnalyzedChunk[] = [];
  let group: { start: number; lines: string[] } | null = null;
  let size = 0;
  const flush = () => {
    if (group !== null && weight(group.lines.join('')) > 0) {
      chunks.push({
        startLine: group.start,
        endLine: group.start + group.lines.length - 1,
        text: group.lines.join('\n'),
        headingPath: null,
        symbol: null,
        symbolNames: [],
      });
    }
    group = null;
    size = 0;
  };
  for (const entry of entries) {
    const entrySize = weight(entry.lines.join(''));
    if (entrySize > max) {
      flush();
      chunks.push(...chunkPieces(piecesOf(entry.lines.join('\n'), entry.start), max));
      continue;
    }
    if (size + entrySize > max) flush();
    group ??= { start: entry.start, lines: [] };
    group.lines.push(...entry.lines);
    size += entrySize;
  }
  flush();
  return chunks;
}
