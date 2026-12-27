/**
 * The spreadsheet document's content (document `kind: 'sheet'`, CAPABILITIES.documents.spreadsheets): a workbook of
 * one or more sheets, each a SPARSE map of cells. Only what the person typed is stored (a cell's `input`: "42",
 * "Total", "=SUM(B2:B9)"), never a computed value: every client (and a backend that wants values, e.g. for search
 * or an export) computes them with the same engine (src/lib/sheets), so a stored sheet can never disagree with
 * itself.
 *
 *  - Addresses are A1 strings on their own sheet ("B3"); formulas refer to other sheets by name ('Q4 plan'!B3).
 *  - Sizes (`columnWidths`, `rowHeights`) are CSS pixels at 100% text: the grid scales them with the text size.
 *  - Colours are NAMES from the brand palette (`SheetPaletteColor`), never raw colours: a rebrand recolours every
 *    sheet, and every pairing keeps its contrast in both schemes.
 *
 * Not a feature's own file: the documents API carries it, the UI library's spreadsheet parts and the engine read
 * it, and the mock seeds it. Autosave and versions work as for markdown documents (see ./documents.ts).
 */
import type { Id } from './common.ts';

/** What a server enforces (and the HTTP schema checks). */
export const SHEET_LIMITS = {
  sheets: 20,
  rows: 10_000,
  columns: 200,
  /** Stored cells across the whole workbook. */
  cells: 100_000,
  /** Characters of one cell's input. */
  input: 10_000,
  /** Characters of a sheet's name. */
  name: 100,
  charts: 10,
} as const;

/** The brand palette a cell's fill and text may use (the library maps each to brand tokens). */
export type SheetPaletteColor = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

/** How a cell's number is written. Absent = general (as typed: up to 10 significant digits). */
export type SheetNumberFormat =
  | { readonly kind: 'general' }
  | { readonly kind: 'number'; readonly decimals: number }
  /** `currency`: an ISO 4217 code ("USD"). */
  | { readonly kind: 'currency'; readonly currency: string; readonly decimals: number }
  /** The value is a fraction: 0.42 is written 42%. */
  | { readonly kind: 'percent'; readonly decimals: number }
  /** The value is a date serial (1900 system, as spreadsheets store dates). */
  | { readonly kind: 'date' };

export interface SheetCellStyle {
  readonly bold?: boolean;
  readonly italic?: boolean;
  /** Absent = by value (numbers at the end, text at the start). */
  readonly align?: 'start' | 'center' | 'end';
  /** Long text wraps onto more lines instead of running into the next cell. */
  readonly wrap?: boolean;
  readonly format?: SheetNumberFormat;
  /** The cell's background, from the brand palette. */
  readonly fill?: SheetPaletteColor;
  /** The cell's text colour, from the brand palette. */
  readonly color?: SheetPaletteColor;
}

/** One stored cell: what was typed, its look, or both (a styled empty cell has no `input`). */
export interface SheetCellData {
  readonly input?: string;
  readonly style?: SheetCellStyle;
}

/** The values a header-row filter hides, per column index ("0" is A). */
export interface SheetFilter {
  /** The header row (0-based); rows below it are filtered, the header itself never is. */
  readonly headerRow: number;
  /** Column index → the displayed values whose rows are hidden. */
  readonly hidden: Readonly<Record<string, readonly string[]>>;
}

/** A chart drawn from a range of the sheet (first column: categories; first row: series names). */
export interface SheetChartSpec {
  readonly id: Id;
  readonly type: 'bar' | 'line' | 'donut';
  /** An A1 range on this sheet ("A1:C7"). */
  readonly range: string;
  readonly title: string;
}

export interface SheetData {
  readonly id: Id;
  /** The tab's name; formulas on other sheets refer to it ('Q4 plan'!B3). Unique in the workbook, any case. */
  readonly name: string;
  readonly rowCount: number;
  readonly columnCount: number;
  /** Sparse: only cells with an input or a style, keyed by A1 address ("B3"). */
  readonly cells: Readonly<Record<string, SheetCellData>>;
  /** Column index ("0" is A) → width in CSS px at 100% text; absent = the default width. */
  readonly columnWidths?: Readonly<Record<string, number>>;
  /** Row index ("0" is row 1) → height in CSS px at 100% text; absent = the default height. */
  readonly rowHeights?: Readonly<Record<string, number>>;
  /** Rows and columns that stay in view while the rest scrolls. */
  readonly frozen?: { readonly rows: number; readonly columns: number };
  readonly filter?: SheetFilter;
  readonly charts?: readonly SheetChartSpec[];
}

/** A whole workbook: its sheets, in tab order (at least one). */
export interface SheetContent {
  readonly sheets: readonly SheetData[];
}

/** A new sheet's size (it grows by inserting rows or columns, up to SHEET_LIMITS). */
export const SHEET_DEFAULTS = { rows: 1_000, columns: 26 } as const;

/** An empty sheet named `name` (the client passes its catalog's "Sheet 1"). */
export function blankSheetData(id: Id, name: string): SheetData {
  return { id, name, rowCount: SHEET_DEFAULTS.rows, columnCount: SHEET_DEFAULTS.columns, cells: {} };
}
