/**
 * Chunking at symbol boundaries (cAST, EMNLP Findings 2025): each top-level declaration is a candidate; small
 * siblings are merged greedily up to CHUNK_CHARS non-whitespace characters; an oversize declaration is split by its
 * own children (a class by its methods), and only a node with no children left is split at line ends. The lines
 * between declarations (imports, comments, statements) travel with the declaration after them, so every line of the
 * file is in exactly one chunk.
 */
import { CHUNK_CHARS, type AnalyzedChunk } from './types.ts';

/** One declaration (or other top-level node) as the chunker sees it. */
export interface ChunkUnit {
  readonly startLine: number;
  readonly endLine: number;
  /** Its symbol (index into the analysis' symbols), or null for a plain statement. */
  readonly symbol: number | null;
  /** The name its children are scoped under (`CostTrackingService`), or null. */
  readonly scopeName: string | null;
  /** Its own units (a class's members), read only when the node is too big for one chunk. */
  readonly children: () => readonly ChunkUnit[];
}

/** Non-whitespace characters of lines `from..to` (1-based, inclusive). */
function weightOf(weights: readonly number[], from: number, to: number): number {
  let sum = 0;
  for (let line = from; line <= to; line += 1) sum += weights[line - 1] ?? 0;
  return sum;
}

const textOf = (lines: readonly string[], from: number, to: number): string => lines.slice(from - 1, to).join('\n');

interface Span {
  readonly startLine: number;
  readonly endLine: number;
  readonly symbol: number | null;
  readonly scope: readonly string[];
}

/** Splits lines `from..to` at line ends into pieces of at most `limit` weight (a single long line is one piece). */
function splitLines(weights: readonly number[], from: number, to: number, limit: number): [number, number][] {
  const out: [number, number][] = [];
  let start = from;
  let weight = 0;
  for (let line = from; line <= to; line += 1) {
    const w = weights[line - 1] ?? 0;
    if (weight > 0 && weight + w > limit) {
      out.push([start, line - 1]);
      start = line;
      weight = 0;
    }
    weight += w;
  }
  if (start <= to) out.push([start, to]);
  return out;
}

/** Each unit stretched backwards over the gap before it, so the spans cover `from..to` without holes. */
function covering(
  units: readonly ChunkUnit[],
  from: number,
  to: number,
): { unit: ChunkUnit | null; s: number; e: number }[] {
  const sorted = [...units]
    .filter((unit) => unit.endLine >= from && unit.startLine <= to)
    .sort((a, b) => a.startLine - b.startLine);
  const out: { unit: ChunkUnit | null; s: number; e: number }[] = [];
  let cursor = from;
  for (const unit of sorted) {
    const s = Math.max(cursor, Math.min(unit.startLine, to));
    const e = Math.min(to, Math.max(unit.endLine, s));
    if (e < cursor) continue;
    out.push({ unit, s: cursor, e });
    cursor = e + 1;
    if (cursor > to) break;
  }
  if (cursor <= to) {
    const last = out.at(-1);
    if (last === undefined) out.push({ unit: null, s: cursor, e: to });
    else last.e = to;
  }
  return out;
}

function spansOf(
  weights: readonly number[],
  units: readonly ChunkUnit[],
  from: number,
  to: number,
  scope: readonly string[],
  limit: number,
): Span[] {
  const pieces: Span[] = [];
  for (const part of covering(units, from, to)) {
    const weight = weightOf(weights, part.s, part.e);
    if (weight <= limit || part.unit === null) {
      if (weight <= limit)
        pieces.push({ startLine: part.s, endLine: part.e, symbol: part.unit?.symbol ?? null, scope });
      else
        for (const [s, e] of splitLines(weights, part.s, part.e, limit))
          pieces.push({ startLine: s, endLine: e, symbol: null, scope });
      continue;
    }
    const unit = part.unit;
    const inner = unit.children().filter((child) => child.startLine > unit.startLine || child.endLine < unit.endLine);
    const childScope = unit.scopeName === null ? scope : [...scope, unit.scopeName];
    if (inner.length === 0) {
      for (const [s, e] of splitLines(weights, part.s, part.e, limit))
        pieces.push({ startLine: s, endLine: e, symbol: unit.symbol, scope });
      continue;
    }
    pieces.push(...spansOf(weights, inner, part.s, part.e, childScope, limit));
  }
  // Greedy merge of neighbours that fit together (same scope only, so a chunk's heading stays true).
  const merged: Span[] = [];
  for (const piece of pieces) {
    const last = merged.at(-1);
    if (last?.scope.join('.') === piece.scope.join('.') && weightOf(weights, last.startLine, piece.endLine) <= limit) {
      merged[merged.length - 1] = {
        startLine: last.startLine,
        endLine: piece.endLine,
        symbol: last.symbol === null ? piece.symbol : piece.symbol === null ? last.symbol : -1,
        scope: last.scope,
      };
    } else merged.push(piece);
  }
  return merged;
}

/** The chunks of a file of `text` whose top-level nodes are `units`. */
export function castChunks(text: string, units: readonly ChunkUnit[], limit: number = CHUNK_CHARS): AnalyzedChunk[] {
  const lines = text.split('\n');
  if (text === '') return [];
  const weights = lines.map((line) => line.replace(/\s+/g, '').length);
  return spansOf(weights, units, 1, lines.length, [], limit).map((span) => ({
    startLine: span.startLine,
    endLine: span.endLine,
    text: textOf(lines, span.startLine, span.endLine),
    headingPath: span.scope.length === 0 ? null : span.scope.join(' › '),
    symbol: span.symbol === null || span.symbol < 0 ? null : span.symbol,
  }));
}
