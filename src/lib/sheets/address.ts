/**
 * A1 addresses: 0-based cells and ranges, and their A1 text ("B3", "A1:C10"). Columns run A…XFD (16,384) and rows
 * 1…1,048,576, as in Excel; parsing accepts `$` marks (absolute references) and any letter case.
 *
 * Environment-neutral (main thread and workers).
 */

/** A cell, 0-based: `{ row: 0, col: 0 }` is A1. */
export interface CellAddress {
  readonly row: number;
  readonly col: number;
}

/** A rectangle of cells, inclusive at both ends, normalized (start is top-left, end bottom-right). */
export interface CellRange {
  readonly start: CellAddress;
  readonly end: CellAddress;
}

/** Excel's grid limits (columns A…XFD, rows 1…1,048,576). */
export const MAX_COLUMNS = 16_384;
export const MAX_ROWS = 1_048_576;

/** 0 → "A", 25 → "Z", 26 → "AA". */
export function columnName(col: number): string {
  if (!Number.isInteger(col) || col < 0) throw new RangeError(`invalid column ${String(col)}`);
  let name = '';
  let n = col + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** "A" → 0, "aa" → 26; -1 for anything that is not 1–3 letters within the grid. */
export function columnIndex(name: string): number {
  if (!/^[A-Za-z]{1,3}$/.test(name)) return -1;
  let n = 0;
  for (const char of name.toUpperCase()) n = n * 26 + (char.charCodeAt(0) - 64);
  return n - 1 < MAX_COLUMNS ? n - 1 : -1;
}

/** `{ row: 2, col: 1 }` → "B3". */
export function formatAddress(address: CellAddress): string {
  return `${columnName(address.col)}${String(address.row + 1)}`;
}

const ADDRESS = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/;

/** "B3", "$B$3", "b3" → `{ row: 2, col: 1 }`; null when it is not a cell within the grid. */
export function parseAddress(text: string): CellAddress | null {
  const match = ADDRESS.exec(text.trim());
  if (match === null) return null;
  const col = columnIndex(match[1] ?? '');
  const row = Number(match[2]) - 1;
  if (col < 0 || row < 0 || row >= MAX_ROWS) return null;
  return { row, col };
}

/** The range spanned by two corners, in any order. */
export function normalizeRange(a: CellAddress, b: CellAddress): CellRange {
  return {
    start: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
    end: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
  };
}

/** "A1:B3", or "A1" for a single cell. */
export function formatRange(range: CellRange): string {
  const start = formatAddress(range.start);
  return range.start.row === range.end.row && range.start.col === range.end.col
    ? start
    : `${start}:${formatAddress(range.end)}`;
}

/** "A1:B3" (corners in any order), or "B3" (one cell); null otherwise. */
export function parseRange(text: string): CellRange | null {
  const parts = text.trim().split(':');
  if (parts.length === 1) {
    const cell = parseAddress(parts[0] ?? '');
    return cell === null ? null : { start: cell, end: cell };
  }
  if (parts.length !== 2) return null;
  const a = parseAddress(parts[0] ?? '');
  const b = parseAddress(parts[1] ?? '');
  return a === null || b === null ? null : normalizeRange(a, b);
}

export function rangeContains(range: CellRange, address: CellAddress): boolean {
  return (
    address.row >= range.start.row &&
    address.row <= range.end.row &&
    address.col >= range.start.col &&
    address.col <= range.end.col
  );
}

export function rangeSize(range: CellRange): { readonly rows: number; readonly cols: number } {
  return { rows: range.end.row - range.start.row + 1, cols: range.end.col - range.start.col + 1 };
}

/** Whether two ranges share at least one cell. */
export function rangesOverlap(a: CellRange, b: CellRange): boolean {
  return a.start.row <= b.end.row && b.start.row <= a.end.row && a.start.col <= b.end.col && b.start.col <= a.end.col;
}
