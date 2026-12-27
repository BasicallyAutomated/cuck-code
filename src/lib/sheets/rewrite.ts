/**
 * Rewriting the references in formula text:
 *  - `shiftFormula`: fill and paste. A formula copied `dRow` rows down and `dCol` columns right moves its RELATIVE
 *    references by as much; `$` parts stay. A reference pushed off the grid becomes `#REF!`.
 *  - `rewriteForStructure`: inserting or deleting rows or columns. Every reference to the changed sheet moves with
 *    its cells, absolute or not (as in Excel). A reference into deleted rows becomes `#REF!`; a range loses the
 *    deleted part (and is `#REF!` when nothing is left); a range grows when rows are inserted inside it (below its
 *    first row, up to its last).
 *  - `renameSheetInFormula` / `removeSheetInFormula`: a sheet's new name, or `#REF!` for references to a removed one.
 * Inputs that are not formulas, or do not parse, are returned unchanged.
 *
 * Environment-neutral (main thread and workers).
 */
import { MAX_COLUMNS, MAX_ROWS } from './address.ts';
import { formatFormula, isFormulaInput, mapReferences, parseFormula, type FormulaAst, type RefPoint } from './parse.ts';

const REF: FormulaAst = { type: 'error', code: '#REF!' };

/** Applies `rewrite` to a formula input's AST; non-formulas and unparsable formulas come back unchanged. */
function rewriteInput(input: string, rewrite: (ast: FormulaAst) => FormulaAst): string {
  if (!isFormulaInput(input)) return input;
  const parsed = parseFormula(input.slice(1));
  if (!parsed.ok) return input;
  return `=${formatFormula(rewrite(parsed.ast))}`;
}

const onGrid = (point: RefPoint): boolean =>
  point.row >= 0 && point.row < MAX_ROWS && point.col >= 0 && point.col < MAX_COLUMNS;

function shiftPoint(point: RefPoint, dRow: number, dCol: number): RefPoint {
  return {
    ...point,
    row: point.rowAbs ? point.row : point.row + dRow,
    col: point.colAbs ? point.col : point.col + dCol,
  };
}

/** A parsed formula moved by (dRow, dCol): relative references shift, absolute parts stay. */
export function shiftAst(ast: FormulaAst, dRow: number, dCol: number): FormulaAst {
  return mapReferences(ast, (node) => {
    if (node.type === 'ref') {
      const point = shiftPoint(node.point, dRow, dCol);
      return onGrid(point) ? { ...node, point } : REF;
    }
    const start = shiftPoint(node.start, dRow, dCol);
    const end = shiftPoint(node.end, dRow, dCol);
    return onGrid(start) && onGrid(end) ? { ...node, start, end } : REF;
  });
}

/** A formula input as it reads after being copied `dRow` rows down and `dCol` columns right (fill, paste). */
export function shiftFormula(input: string, dRow: number, dCol: number): string {
  if (dRow === 0 && dCol === 0) return input;
  return rewriteInput(input, (ast) => shiftAst(ast, dRow, dCol));
}

/** Rows or columns inserted or deleted on one sheet. */
export interface StructureOp {
  readonly kind: 'insert' | 'delete';
  readonly axis: 'row' | 'col';
  /** The name of the sheet whose rows or columns change. */
  readonly sheetName: string;
  /** The first row or column inserted (before which the new ones go) or deleted, 0-based. */
  readonly at: number;
  readonly count: number;
  /** The name of the sheet the formula is on (its unqualified references point there). */
  readonly formulaSheetName: string;
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A position on the axis after an insert (always moves) or a delete (null: deleted). */
function movePosition(position: number, op: StructureOp): number | null {
  if (op.kind === 'insert') return position >= op.at ? position + op.count : position;
  if (position < op.at) return position;
  if (position >= op.at + op.count) return position - op.count;
  return null;
}

const axisOf = (point: RefPoint, axis: 'row' | 'col'): number => (axis === 'row' ? point.row : point.col);
const withAxis = (point: RefPoint, axis: 'row' | 'col', value: number): RefPoint =>
  axis === 'row' ? { ...point, row: value } : { ...point, col: value };

/** A parsed formula after rows or columns change on `op.sheetName`. */
export function rewriteAstForStructure(ast: FormulaAst, op: StructureOp): FormulaAst {
  return mapReferences(ast, (node) => {
    if (!sameName(node.sheet ?? op.formulaSheetName, op.sheetName)) return node;
    if (node.type === 'ref') {
      const moved = movePosition(axisOf(node.point, op.axis), op);
      if (moved === null || moved >= (op.axis === 'row' ? MAX_ROWS : MAX_COLUMNS)) return REF;
      return { ...node, point: withAxis(node.point, op.axis, moved) };
    }
    const first = Math.min(axisOf(node.start, op.axis), axisOf(node.end, op.axis));
    const last = Math.max(axisOf(node.start, op.axis), axisOf(node.end, op.axis));
    const startIsFirst = axisOf(node.start, op.axis) <= axisOf(node.end, op.axis);
    let newFirst: number;
    let newLast: number;
    if (op.kind === 'insert') {
      newFirst = first >= op.at ? first + op.count : first;
      newLast = last >= op.at ? last + op.count : last;
    } else {
      const end = op.at + op.count;
      if (first >= op.at && last < end) return REF;
      newFirst = first < op.at ? first : first >= end ? first - op.count : op.at;
      newLast = last < op.at ? last : last >= end ? last - op.count : op.at - 1;
      if (newLast < newFirst) return REF;
    }
    const limit = op.axis === 'row' ? MAX_ROWS : MAX_COLUMNS;
    if (newLast >= limit) return REF;
    const start = withAxis(node.start, op.axis, startIsFirst ? newFirst : newLast);
    const end = withAxis(node.end, op.axis, startIsFirst ? newLast : newFirst);
    return { ...node, start, end };
  });
}

/** A formula input after rows or columns change on `op.sheetName` (see the module comment). */
export function rewriteForStructure(input: string, op: StructureOp): string {
  return rewriteInput(input, (ast) => rewriteAstForStructure(ast, op));
}

/** References to sheet `from` (any case) now name `to`. */
export function renameSheetInAst(ast: FormulaAst, from: string, to: string): FormulaAst {
  return mapReferences(ast, (node) =>
    node.sheet !== null && sameName(node.sheet, from) ? { ...node, sheet: to } : node,
  );
}

export function renameSheetInFormula(input: string, from: string, to: string): string {
  return rewriteInput(input, (ast) => renameSheetInAst(ast, from, to));
}

/** References to sheet `name` (removed) become `#REF!`. */
export function removeSheetInAst(ast: FormulaAst, name: string): FormulaAst {
  return mapReferences(ast, (node) => (node.sheet !== null && sameName(node.sheet, name) ? REF : node));
}

export function removeSheetInFormula(input: string, name: string): string {
  return rewriteInput(input, (ast) => removeSheetInAst(ast, name));
}
