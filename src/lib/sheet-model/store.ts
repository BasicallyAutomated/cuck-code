/**
 * The sheet model: ONE store a spreadsheet goes through. It holds the stored content (SheetContent) and a live
 * Workbook (src/lib/sheets) that computes every value, applies edits as operations (`SheetOp`), keeps undo and
 * redo, and notifies subscribers once per change (React reads it with `useSheetStore`, packages/ui/src/Spreadsheet).
 *
 * The collaboration seam (Wave 5G, not built): everything that changes a sheet goes through `apply`, `undo`,
 * `redo` and `replace`, and everything that reads one through `getSnapshot` / `value` / `display`. A multiplayer
 * store implements this same interface over a Yjs document (a Y.Map per sheet of cell address → cell, plus maps for
 * sizes and charts): `apply` writes the op's cell changes in one Y transaction, remote updates call the same
 * Workbook `setCells` and notify, and undo/redo become a Y.UndoManager scoped to the local origin. The UI and the
 * feature never change: they only know `SheetStore` (docs/recipes/spreadsheets.md › Making it multiplayer).
 *
 * Snapshots are immutable and share structure with the previous one, so history keeps whole snapshots (cheap)
 * and a subscriber can compare them by identity.
 */
import type {
  SheetCellData,
  SheetCellStyle,
  SheetChartSpec,
  SheetContent,
  SheetData,
  SheetFilter,
} from '../../api/contract/index.ts';
import { SHEET_LIMITS } from '../../api/contract/index.ts';
import {
  compareValues,
  extendSeries,
  formatAddress,
  formatCellValue,
  isFormulaInput,
  parseAddress,
  parseCellInput,
  shiftFormula,
  Workbook,
  type CellAddress,
  type CellRange,
  type CellValue,
} from '../sheets/index.ts';
import {
  cellAt,
  CellWrites,
  compactCell,
  mergeStyle,
  moveCells,
  replaceSheet,
  sheetById,
  shiftCharts,
  shiftFilter,
  shiftIndex,
  shiftSizes,
  withOptional,
  type StylePatch,
} from './content.ts';

/** One cell's new input ('' clears it; '=…' is a formula). */
export interface CellInputEdit {
  readonly row: number;
  readonly col: number;
  readonly input: string;
}

/**
 * A block of cells to paste, row by row. `internal`: copied in this app (its styles paste too); `origin`: where it
 * was copied from (formulas shift by the distance; a cut has none, so they paste as they were).
 */
export interface PasteBlock {
  readonly cells: readonly (readonly { readonly input: string; readonly style?: SheetCellStyle }[])[];
  readonly internal?: boolean;
  readonly origin?: CellAddress;
}

export type SheetOp =
  | { readonly kind: 'setInputs'; readonly sheetId: string; readonly cells: readonly CellInputEdit[] }
  | { readonly kind: 'setStyle'; readonly sheetId: string; readonly range: CellRange; readonly patch: StylePatch }
  | { readonly kind: 'clear'; readonly sheetId: string; readonly range: CellRange; readonly what: 'contents' | 'all' }
  | {
      readonly kind: 'insertRows' | 'deleteRows' | 'insertColumns' | 'deleteColumns';
      readonly sheetId: string;
      readonly at: number;
      readonly count: number;
    }
  | { readonly kind: 'resizeColumn'; readonly sheetId: string; readonly col: number; readonly width: number }
  | { readonly kind: 'resizeRow'; readonly sheetId: string; readonly row: number; readonly height: number }
  | { readonly kind: 'freeze'; readonly sheetId: string; readonly rows: number; readonly columns: number }
  | { readonly kind: 'addSheet'; readonly sheet: SheetData }
  | { readonly kind: 'removeSheet'; readonly sheetId: string }
  | { readonly kind: 'renameSheet'; readonly sheetId: string; readonly name: string }
  | {
      readonly kind: 'sort';
      readonly sheetId: string;
      /** The rows to reorder (the header row is not in it) and the columns that move with them. */
      readonly range: CellRange;
      readonly column: number;
      readonly direction: 'ascending' | 'descending';
    }
  | { readonly kind: 'setFilter'; readonly sheetId: string; readonly filter: SheetFilter | null }
  | { readonly kind: 'addChart'; readonly sheetId: string; readonly chart: SheetChartSpec }
  | { readonly kind: 'updateChart'; readonly sheetId: string; readonly chart: SheetChartSpec }
  | { readonly kind: 'removeChart'; readonly sheetId: string; readonly chartId: string }
  | { readonly kind: 'paste'; readonly sheetId: string; readonly at: CellAddress; readonly block: PasteBlock }
  | {
      readonly kind: 'fill';
      readonly sheetId: string;
      /** The selection the fill handle was dragged from. */
      readonly source: CellRange;
      /** The whole range after the drag (it contains `source` and extends it down, up, left or right). */
      readonly target: CellRange;
    };

export interface SheetSnapshot {
  readonly content: SheetContent;
  /** Increments on every change, values included (a grid re-renders its visible cells on it). */
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/** Function properties, not methods: each may be passed around on its own (`useSyncExternalStore(store.subscribe…)`). */
export interface SheetStore {
  readonly getSnapshot: () => SheetSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** A cell's computed value. */
  readonly value: (sheetId: string, row: number, col: number) => CellValue;
  /** A cell's value as the grid writes it (its number format, the store's locale). */
  readonly display: (sheetId: string, row: number, col: number) => string;
  readonly apply: (op: SheetOp) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  /** Takes another copy wholesale (a reload after a conflict): history starts again. */
  readonly replace: (content: SheetContent) => void;
}

export interface SheetStoreOptions {
  /** BCP-47 locale numbers and dates are written in. */
  readonly locale: string;
  /** "Now" for TODAY() and NOW() (tests pass a fixed date). */
  readonly now?: () => Date;
  /** Undo steps kept (default 100). */
  readonly historyLimit?: number;
}

function rangeCells(range: CellRange, each: (row: number, col: number) => void): void {
  for (let row = range.start.row; row <= range.end.row; row += 1) {
    for (let col = range.start.col; col <= range.end.col; col += 1) each(row, col);
  }
}

const inRange = (range: CellRange, row: number, col: number): boolean =>
  row >= range.start.row && row <= range.end.row && col >= range.start.col && col <= range.end.col;

function loadWorkbook(content: SheetContent, now: (() => Date) | undefined): Workbook {
  const workbook = new Workbook(now === undefined ? {} : { now });
  for (const sheet of content.sheets) workbook.addSheet(sheet.id, sheet.name);
  const edits = content.sheets.flatMap((sheet) =>
    Object.entries(sheet.cells).flatMap(([key, cell]) => {
      const at = parseAddress(key);
      return at === null || cell.input === undefined || cell.input === ''
        ? []
        : [{ sheetId: sheet.id, row: at.row, col: at.col, input: cell.input }];
    }),
  );
  workbook.setCells(edits);
  return workbook;
}

/** The sheets' cells rebuilt from the workbook's inputs (after it rewrote formulas), styles kept or `styled`. */
function syncInputs(
  content: SheetContent,
  workbook: Workbook,
  styled?: { sheetId: string; cells: SheetData['cells'] },
) {
  return {
    sheets: content.sheets.map((sheet) => {
      const source = styled?.sheetId === sheet.id ? styled.cells : sheet.cells;
      const cells: Record<string, SheetCellData> = {};
      for (const [key, cell] of Object.entries(source)) {
        if (cell.style !== undefined) cells[key] = { style: cell.style };
      }
      for (const [row, col, input] of workbook.inputs(sheet.id)) {
        const key = formatAddress({ row, col });
        cells[key] = { ...cells[key], input };
      }
      return { ...sheet, cells };
    }),
  };
}

export function createSheetStore(initial: SheetContent, options: SheetStoreOptions): SheetStore {
  const { locale, now } = options;
  const historyLimit = options.historyLimit ?? 100;
  let content = initial;
  let workbook = loadWorkbook(content, now);
  let revision = 0;
  let undoStack: SheetContent[] = [];
  let redoStack: SheetContent[] = [];
  let snapshot: SheetSnapshot = { content, revision, canUndo: false, canRedo: false };
  const listeners = new Set<() => void>();
  const displays = new Map<string, string>();

  const publish = (): void => {
    revision += 1;
    displays.clear();
    snapshot = { content, revision, canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 };
    for (const listener of listeners) listener();
  };

  const sheetOf = (sheetId: string): SheetData => {
    const sheet = sheetById(content, sheetId);
    if (sheet === undefined) throw new Error(`sheet-model: no sheet ${sheetId}`);
    return sheet;
  };

  /** Writes inputs (styles kept; a typed "12%" or date gives an unformatted cell its format) and recalculates. */
  const writeInputs = (sheetId: string, edits: readonly CellInputEdit[]): void => {
    if (edits.length === 0) return;
    const sheet = sheetOf(sheetId);
    const cells = new CellWrites(sheet.cells);
    for (const edit of edits) {
      const key = formatAddress(edit);
      const style = cells.get(key)?.style;
      const literal = isFormulaInput(edit.input) ? undefined : parseCellInput(edit.input).format;
      const nextStyle = literal !== undefined && style?.format === undefined ? { ...style, format: literal } : style;
      const cell = compactCell(edit.input, nextStyle);
      cells.set(key, cell);
    }
    content = replaceSheet(content, { ...sheet, cells: cells.result() });
    workbook.setCells(edits.map((edit) => ({ sheetId, ...edit })));
  };

  const writeStyles = (sheetId: string, range: CellRange, patch: StylePatch): void => {
    const sheet = sheetOf(sheetId);
    const cells = new CellWrites(sheet.cells);
    rangeCells(range, (row, col) => {
      const key = formatAddress({ row, col });
      const cell = compactCell(cells.get(key)?.input, mergeStyle(cells.get(key)?.style, patch));
      cells.set(key, cell);
    });
    content = replaceSheet(content, { ...sheet, cells: cells.result() });
  };

  const structural = (
    op: Extract<SheetOp, { kind: 'insertRows' | 'deleteRows' | 'insertColumns' | 'deleteColumns' }>,
  ) => {
    const sheet = sheetOf(op.sheetId);
    const axis = op.kind === 'insertRows' || op.kind === 'deleteRows' ? 'row' : 'col';
    const inserting = op.kind === 'insertRows' || op.kind === 'insertColumns';
    const limit = axis === 'row' ? SHEET_LIMITS.rows : SHEET_LIMITS.columns;
    const size = axis === 'row' ? sheet.rowCount : sheet.columnCount;
    const count = inserting ? Math.min(op.count, limit - size) : Math.min(op.count, size - 1);
    if (count <= 0) return false;
    const delta = inserting ? count : -count;
    if (op.kind === 'insertRows') workbook.insertRows(op.sheetId, op.at, count);
    else if (op.kind === 'deleteRows') workbook.deleteRows(op.sheetId, op.at, count);
    else if (op.kind === 'insertColumns') workbook.insertColumns(op.sheetId, op.at, count);
    else workbook.deleteColumns(op.sheetId, op.at, count);
    const styled = moveCells(sheet.cells, (row, col) => {
      if (axis === 'row') {
        const next = shiftIndex(row, op.at, delta);
        return next === null ? null : { row: next, col };
      }
      const next = shiftIndex(col, op.at, delta);
      return next === null ? null : { row, col: next };
    });
    content = syncInputs(content, workbook, { sheetId: op.sheetId, cells: styled });
    let moved = sheetOf(op.sheetId);
    moved = axis === 'row' ? { ...moved, rowCount: size + delta } : { ...moved, columnCount: size + delta };
    if (axis === 'row') moved = withOptional(moved, 'rowHeights', shiftSizes(moved.rowHeights, op.at, delta));
    else moved = withOptional(moved, 'columnWidths', shiftSizes(moved.columnWidths, op.at, delta));
    moved = withOptional(moved, 'charts', shiftCharts(moved.charts, axis, op.at, delta));
    moved = withOptional(moved, 'filter', shiftFilter(moved.filter, axis, op.at, delta));
    if (moved.frozen !== undefined) {
      const key = axis === 'row' ? 'rows' : 'columns';
      const frozen = moved.frozen[key];
      const next = op.at < frozen ? Math.max(op.at, frozen + delta) : frozen;
      moved = { ...moved, frozen: { ...moved.frozen, [key]: next } };
    }
    content = replaceSheet(content, moved);
    return true;
  };

  const sortRows = (op: Extract<SheetOp, { kind: 'sort' }>): void => {
    const sheet = sheetOf(op.sheetId);
    const { range } = op;
    const rows: { readonly from: number; readonly key: CellValue }[] = [];
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      rows.push({ from: row, key: workbook.value(op.sheetId, row, op.column) });
    }
    // Stable, and empty cells stay last in either direction (compareValues).
    const sorted = rows.toSorted((a, b) => compareValues(a.key, b.key, op.direction) || a.from - b.from);
    const edits: CellInputEdit[] = [];
    const cells = new CellWrites(sheet.cells);
    sorted.forEach(({ from }, index) => {
      const to = range.start.row + index;
      for (let col = range.start.col; col <= range.end.col; col += 1) {
        const source = cellAt(sheet, from, col);
        const input = source?.input ?? '';
        edits.push({ row: to, col, input: isFormulaInput(input) ? shiftFormula(input, to - from, 0) : input });
        const key = formatAddress({ row: to, col });
        const cell = compactCell(undefined, source?.style);
        cells.set(key, cell);
      }
    });
    content = replaceSheet(content, { ...sheet, cells: cells.result() });
    writeInputs(op.sheetId, edits);
  };

  const paste = (op: Extract<SheetOp, { kind: 'paste' }>): void => {
    const sheet = sheetOf(op.sheetId);
    const { block, at } = op;
    const edits: CellInputEdit[] = [];
    const styles: { row: number; col: number; style: SheetCellStyle | undefined }[] = [];
    block.cells.forEach((line, r) => {
      line.forEach((cell, c) => {
        const row = at.row + r;
        const col = at.col + c;
        if (row >= sheet.rowCount || col >= sheet.columnCount) return;
        const origin = block.origin;
        const input =
          origin !== undefined && isFormulaInput(cell.input)
            ? shiftFormula(cell.input, at.row - origin.row, at.col - origin.col)
            : cell.input;
        edits.push({ row, col, input });
        if (block.internal === true) styles.push({ row, col, style: cell.style });
      });
    });
    if (styles.length > 0) {
      const cells = new CellWrites(sheet.cells);
      for (const { row, col, style } of styles) {
        const key = formatAddress({ row, col });
        const next = compactCell(cells.get(key)?.input, style);
        cells.set(key, next);
      }
      content = replaceSheet(content, { ...sheet, cells: cells.result() });
    }
    writeInputs(op.sheetId, edits);
  };

  const fill = (op: Extract<SheetOp, { kind: 'fill' }>): void => {
    const sheet = sheetOf(op.sheetId);
    const { source, target } = op;
    const vertical = target.start.col === source.start.col && target.end.col === source.end.col;
    const edits: CellInputEdit[] = [];
    const cells = new CellWrites(sheet.cells);
    const lanes = vertical
      ? { from: source.start.col, to: source.end.col }
      : { from: source.start.row, to: source.end.row };
    for (let lane = lanes.from; lane <= lanes.to; lane += 1) {
      const sources: { row: number; col: number }[] = [];
      if (vertical) for (let row = source.start.row; row <= source.end.row; row += 1) sources.push({ row, col: lane });
      else for (let col = source.start.col; col <= source.end.col; col += 1) sources.push({ row: lane, col });
      const inputs = sources.map(({ row, col }) => cellAt(sheet, row, col)?.input ?? '');
      const forward = vertical ? target.end.row > source.end.row : target.end.col > source.end.col;
      const targets: { row: number; col: number }[] = [];
      if (vertical) {
        if (forward)
          for (let row = source.end.row + 1; row <= target.end.row; row += 1) targets.push({ row, col: lane });
        else for (let row = source.start.row - 1; row >= target.start.row; row -= 1) targets.push({ row, col: lane });
      } else if (forward) {
        for (let col = source.end.col + 1; col <= target.end.col; col += 1) targets.push({ row: lane, col });
      } else {
        for (let col = source.start.col - 1; col >= target.start.col; col -= 1) targets.push({ row: lane, col });
      }
      const ordered = forward ? inputs : inputs.toReversed();
      const series = extendSeries(ordered, targets.length);
      targets.forEach((to, index) => {
        const from = forward ? sources[index % sources.length] : sources.toReversed()[index % sources.length];
        if (from === undefined) return;
        const input = series?.[index] ?? cellAt(sheet, from.row, from.col)?.input ?? '';
        edits.push({
          ...to,
          input:
            series === null && isFormulaInput(input)
              ? shiftFormula(input, to.row - from.row, to.col - from.col)
              : input,
        });
        const key = formatAddress(to);
        const cell = compactCell(undefined, cellAt(sheet, from.row, from.col)?.style);
        cells.set(key, cell);
      });
    }
    content = replaceSheet(content, { ...sheet, cells: cells.result() });
    writeInputs(op.sheetId, edits);
  };

  /** Applies an op to `content` and the workbook; false when it changed nothing. */
  const perform = (op: SheetOp): boolean => {
    switch (op.kind) {
      case 'setInputs': {
        const sheet = sheetOf(op.sheetId);
        const edits = op.cells.filter((edit) => (cellAt(sheet, edit.row, edit.col)?.input ?? '') !== edit.input);
        writeInputs(op.sheetId, edits);
        return edits.length > 0;
      }
      case 'setStyle':
        writeStyles(op.sheetId, op.range, op.patch);
        return true;
      case 'clear': {
        const sheet = sheetOf(op.sheetId);
        const edits: CellInputEdit[] = [];
        for (const key of Object.keys(sheet.cells)) {
          const at = parseAddress(key);
          if (at !== null && inRange(op.range, at.row, at.col) && sheet.cells[key]?.input !== undefined) {
            edits.push({ ...at, input: '' });
          }
        }
        if (op.what === 'all') {
          const cells: Record<string, SheetCellData> = {};
          for (const [key, cell] of Object.entries(sheet.cells)) {
            const at = parseAddress(key);
            if (at === null || !inRange(op.range, at.row, at.col)) cells[key] = cell;
            else if (cell.input !== undefined) cells[key] = { input: cell.input };
          }
          content = replaceSheet(content, { ...sheet, cells });
        }
        writeInputs(op.sheetId, edits);
        return edits.length > 0 || op.what === 'all';
      }
      case 'insertRows':
      case 'deleteRows':
      case 'insertColumns':
      case 'deleteColumns':
        return structural(op);
      case 'resizeColumn': {
        const sheet = sheetOf(op.sheetId);
        content = replaceSheet(content, {
          ...sheet,
          columnWidths: { ...sheet.columnWidths, [String(op.col)]: Math.round(op.width) },
        });
        return true;
      }
      case 'resizeRow': {
        const sheet = sheetOf(op.sheetId);
        content = replaceSheet(content, {
          ...sheet,
          rowHeights: { ...sheet.rowHeights, [String(op.row)]: Math.round(op.height) },
        });
        return true;
      }
      case 'freeze': {
        const sheet = sheetOf(op.sheetId);
        const frozen = op.rows === 0 && op.columns === 0 ? undefined : { rows: op.rows, columns: op.columns };
        content = replaceSheet(content, withOptional(sheet, 'frozen', frozen));
        return true;
      }
      case 'addSheet':
        if (content.sheets.length >= SHEET_LIMITS.sheets) return false;
        workbook.addSheet(op.sheet.id, op.sheet.name);
        content = { sheets: [...content.sheets, op.sheet] };
        return true;
      case 'removeSheet':
        if (content.sheets.length <= 1) return false;
        workbook.removeSheet(op.sheetId);
        content = syncInputs({ sheets: content.sheets.filter((sheet) => sheet.id !== op.sheetId) }, workbook);
        return true;
      case 'renameSheet': {
        const name = op.name.trim();
        const sheet = sheetOf(op.sheetId);
        if (name === '' || name === sheet.name) return false;
        workbook.renameSheet(op.sheetId, name);
        content = syncInputs(replaceSheet(content, { ...sheet, name }), workbook);
        return true;
      }
      case 'sort':
        sortRows(op);
        return true;
      case 'setFilter': {
        const sheet = sheetOf(op.sheetId);
        content = replaceSheet(content, withOptional(sheet, 'filter', op.filter ?? undefined));
        return true;
      }
      case 'addChart': {
        const sheet = sheetOf(op.sheetId);
        if ((sheet.charts?.length ?? 0) >= SHEET_LIMITS.charts) return false;
        content = replaceSheet(content, { ...sheet, charts: [...(sheet.charts ?? []), op.chart] });
        return true;
      }
      case 'updateChart': {
        const sheet = sheetOf(op.sheetId);
        const charts = (sheet.charts ?? []).map((chart) => (chart.id === op.chart.id ? op.chart : chart));
        content = replaceSheet(content, { ...sheet, charts });
        return true;
      }
      case 'removeChart': {
        const sheet = sheetOf(op.sheetId);
        const charts = (sheet.charts ?? []).filter((chart) => chart.id !== op.chartId);
        content = replaceSheet(content, withOptional(sheet, 'charts', charts.length === 0 ? undefined : charts));
        return true;
      }
      case 'paste':
        paste(op);
        return true;
      case 'fill':
        fill(op);
        return true;
    }
  };

  /** Moves to `next` (undo, redo): cell edits through the workbook when only inputs differ, else a reload. */
  const restore = (next: SheetContent): void => {
    const sameShape =
      next.sheets.length === content.sheets.length &&
      next.sheets.every((sheet, index) => {
        const current = content.sheets[index];
        return (
          current?.id === sheet.id &&
          current.name === sheet.name &&
          current.rowCount === sheet.rowCount &&
          current.columnCount === sheet.columnCount
        );
      });
    if (!sameShape) {
      content = next;
      workbook = loadWorkbook(content, now);
      return;
    }
    const edits = next.sheets.flatMap((sheet, index) => {
      const current = content.sheets[index];
      if (current === undefined || current.cells === sheet.cells) return [];
      const keys = new Set([...Object.keys(current.cells), ...Object.keys(sheet.cells)]);
      return [...keys].flatMap((key) => {
        const before = current.cells[key]?.input ?? '';
        const after = sheet.cells[key]?.input ?? '';
        const at = parseAddress(key);
        return before === after || at === null ? [] : [{ sheetId: sheet.id, row: at.row, col: at.col, input: after }];
      });
    });
    content = next;
    workbook.setCells(edits);
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    value: (sheetId, row, col) => workbook.value(sheetId, row, col),
    display(sheetId, row, col) {
      const key = `${sheetId}\u0000${String(row)}\u0000${String(col)}`;
      const cached = displays.get(key);
      if (cached !== undefined) return cached;
      const sheet = sheetById(content, sheetId);
      const format = sheet === undefined ? undefined : cellAt(sheet, row, col)?.style?.format;
      const text = formatCellValue(workbook.value(sheetId, row, col), format, locale);
      displays.set(key, text);
      return text;
    },
    apply(op) {
      const before = content;
      if (!perform(op) || content === before) {
        content = before;
        return;
      }
      undoStack = [...undoStack.slice(-(historyLimit - 1)), before];
      redoStack = [];
      publish();
    },
    undo() {
      const previous = undoStack.at(-1);
      if (previous === undefined) return;
      undoStack = undoStack.slice(0, -1);
      redoStack = [...redoStack, content];
      restore(previous);
      publish();
    },
    redo() {
      const next = redoStack.at(-1);
      if (next === undefined) return;
      redoStack = redoStack.slice(0, -1);
      undoStack = [...undoStack, content];
      restore(next);
      publish();
    },
    replace(next) {
      content = next;
      workbook = loadWorkbook(content, now);
      undoStack = [];
      redoStack = [];
      publish();
    },
  };
}
