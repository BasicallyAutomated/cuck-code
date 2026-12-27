/**
 * The `lines` chunker (./analyzers.ts): blank-line-separated blocks merged greedily up to `max` non-whitespace
 * characters; a block over `max` is split at line ends; a single line over LONG_LINE (minified code, a data row) is
 * cut into pieces on the same line number. Every chunk keeps its exact 1-based line range, and nothing of the text is
 * dropped except whitespace-only blocks.
 */
import type { AnalyzedChunk } from './analyzers.ts';

/** A line longer than this (characters) is cut into pieces of this size. */
const LONG_LINE = 4_000;

export const weight = (text: string): number => text.replace(/\s+/g, '').length;

interface Piece {
  readonly line: number;
  readonly text: string;
}

const chunkOf = (pieces: readonly Piece[]): AnalyzedChunk => ({
  startLine: pieces[0]?.line ?? 1,
  endLine: pieces[pieces.length - 1]?.line ?? 1,
  text: pieces.map((piece) => piece.text).join('\n'),
  headingPath: null,
  symbol: null,
  symbolNames: [],
});

/** The text's lines as pieces, a long line cut into several (same line number). `first` is the first line's number. */
export function piecesOf(text: string, first = 1): Piece[] {
  const out: Piece[] = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.length <= LONG_LINE) out.push({ line: first + index, text: line });
    else
      for (let at = 0; at < line.length; at += LONG_LINE)
        out.push({ line: first + index, text: line.slice(at, at + LONG_LINE) });
  });
  return out;
}

/** Blank-line blocks merged up to `max` non-whitespace characters. */
export function chunkPieces(pieces: readonly Piece[], max: number): AnalyzedChunk[] {
  const blocks: Piece[][] = [];
  let block: Piece[] = [];
  for (const piece of pieces) {
    if (piece.text.trim() === '') {
      if (block.length > 0) blocks.push(block);
      block = [];
    } else block.push(piece);
  }
  if (block.length > 0) blocks.push(block);

  const chunks: AnalyzedChunk[] = [];
  let current: Piece[] = [];
  let size = 0;
  const flush = () => {
    if (current.length > 0) chunks.push(chunkOf(current));
    current = [];
    size = 0;
  };
  for (const each of blocks) {
    const blockSize = weight(each.map((piece) => piece.text).join(''));
    if (blockSize > max) {
      flush();
      for (const piece of each) {
        const pieceSize = weight(piece.text);
        if (size + pieceSize > max && current.length > 0) flush();
        current.push(piece);
        size += pieceSize;
      }
      flush();
      continue;
    }
    if (size + blockSize > max) flush();
    if (current.length > 0) {
      // keep the blank line between blocks in the chunk's text, so the slice reads like the file
      const last = current[current.length - 1];
      const gap = (each[0]?.line ?? 0) - (last?.line ?? 0) - 1;
      for (let i = 0; i < gap; i += 1) current.push({ line: (last?.line ?? 0) + 1 + i, text: '' });
    }
    current.push(...each);
    size += blockSize;
  }
  flush();
  return chunks;
}

export function chunkLines(text: string, max: number, firstLine = 1): AnalyzedChunk[] {
  return chunkPieces(piecesOf(text, firstLine), max);
}
