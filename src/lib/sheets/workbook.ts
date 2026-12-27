/**
 * The workbook: sheets of cells (raw inputs as typed), their values, and the dependency graph that keeps the values
 * current with as little work as possible.
 *
 * Inputs: '' clears a cell; `=…` is a formula; anything else is a literal read by `parseCellInput` (numbers,
 * percentages, amounts, dates, booleans, text). The number format an input implies is NOT kept here (the sheet's
 * styles own formats): the workbook holds values only.
 *
 * The graph. Every formula cell lists its precedents: single references and ranges, resolved to sheet ids. The
 * reverse edges are kept two ways so that big ranges cost nothing per cell:
 *  - single references: a map from a cell to the formula cells that name it;
 *  - ranges: per sheet, a map from each formula cell to the ranges it reads there. Who depends on a changed cell
 *    is then its single dependents plus the formulas with a range on its sheet that contains it: a scan of that
 *    sheet's range listeners (one entry per range written in a formula, not per cell it covers), so
 *    `SUM(A1:A100000)` is one entry, whatever the range's size.
 * Edges are by ADDRESS, so a formula reading an empty cell recalculates when something is typed there.
 *
 * Recalculation (`setCells`): the changed cells and everything that depends on them, transitively, are dirty; the
 * dirty formulas are evaluated once each in topological order (Kahn's algorithm over the dirty subgraph), so a
 * change recalculates only what it reaches. What Kahn cannot order is on a cycle or downstream of one: the cycles'
 * members (strongly connected components of more than one cell, or a cell that reads itself) become #CIRC!, and the
 * cells downstream are evaluated after them, reading the error (IFERROR can catch it). Breaking the cycle recovers on
 * the next change. Volatile functions (TODAY, NOW) refresh on `recalculateAll` only.
 *
 * Structure (insert or delete rows or columns, rename or remove a sheet) rewrites the formula TEXT of every sheet
 * (./rewrite.ts), moves the inputs, then rebuilds the graph and recalculates everything: rare operations, kept simple.
 *
 * Environment-neutral (main thread and workers).
 */
import { normalizeRange, rangeContains, type CellRange } from './address.ts';
import { evaluateFormula } from './evaluate.ts';
import { parseCellInput } from './format.ts';
import { isFormulaInput, parseFormula, walkFormula, formatFormula, type FormulaAst } from './parse.ts';
import { removeSheetInAst, renameSheetInAst, rewriteAstForStructure, type StructureOp } from './rewrite.ts';
import { sameValue, sheetError, type CellValue } from './values.ts';

export interface WorkbookOptions {
  /** The current instant for TODAY and NOW (default: the clock). */
  readonly now?: () => Date;
  /** Test hook: called each time a formula cell is evaluated. */
  readonly onEvaluate?: (ref: CellRef) => void;
}

export interface CellRef {
  readonly sheetId: string;
  readonly row: number;
  readonly col: number;
}

export interface CellInputChange extends CellRef {
  readonly input: string;
}

interface Precedents {
  /** Cell ids read one by one. */
  readonly cells: readonly string[];
  /** Ranges read, by sheet id. */
  readonly ranges: readonly { readonly sheetId: string; readonly range: CellRange }[];
  /** Whether it names a sheet that does not exist (re-resolved when a sheet is added). */
  readonly unresolved: boolean;
}

interface CellState {
  readonly input: string;
  /** The parsed formula; null for a literal or a formula that does not parse. */
  readonly ast: FormulaAst | null;
  readonly formula: boolean;
  value: CellValue;
  precedents: Precedents | null;
}

interface SheetState {
  readonly id: string;
  name: string;
  readonly cells: Map<string, CellState>;
  /** Formula cell id → the ranges it reads on THIS sheet. */
  readonly rangeListeners: Map<string, CellRange[]>;
}

const CIRC = sheetError('#CIRC!');
const SYNTAX = sheetError('#ERROR!');

const localKey = (row: number, col: number): string => `${String(row)}:${String(col)}`;
const cellId = (sheetId: string, row: number, col: number): string => `${String(row)}:${String(col)}|${sheetId}`;

function parseId(id: string): CellRef {
  const bar = id.indexOf('|');
  const colon = id.indexOf(':');
  return { row: Number(id.slice(0, colon)), col: Number(id.slice(colon + 1, bar)), sheetId: id.slice(bar + 1) };
}

export class Workbook {
  private readonly sheets = new Map<string, SheetState>();
  /** Lower-cased sheet name → id. */
  private readonly names = new Map<string, string>();
  /** Cell id → the formula cells that reference it on its own. */
  private readonly singleDependents = new Map<string, Set<string>>();
  private readonly now: () => Date;
  private readonly onEvaluate: ((ref: CellRef) => void) | undefined;

  constructor(options: WorkbookOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.onEvaluate = options.onEvaluate;
  }

  // ── Sheets ────────────────────────────────────────────────────────────────────────────────────────

  addSheet(id: string, name: string): void {
    if (this.sheets.has(id)) throw new Error(`sheet ${id} already exists`);
    if (this.names.has(name.toLowerCase())) throw new Error(`a sheet is already called ${name}`);
    this.sheets.set(id, { id, name, cells: new Map(), rangeListeners: new Map() });
    this.names.set(name.toLowerCase(), id);
    // Formulas that named this sheet before it existed now resolve.
    if (this.hasUnresolved()) this.rebuild();
  }

  removeSheet(id: string): void {
    const sheet = this.sheets.get(id);
    if (sheet === undefined) return;
    this.sheets.delete(id);
    this.names.delete(sheet.name.toLowerCase());
    this.rewriteAll((ast) => removeSheetInAst(ast, sheet.name));
  }

  renameSheet(id: string, name: string): void {
    const sheet = this.sheets.get(id);
    if (sheet === undefined || sheet.name === name) return;
    const taken = this.names.get(name.toLowerCase());
    if (taken !== undefined && taken !== id) throw new Error(`a sheet is already called ${name}`);
    const previous = sheet.name;
    this.names.delete(previous.toLowerCase());
    sheet.name = name;
    this.names.set(name.toLowerCase(), id);
    this.rewriteAll((ast) => renameSheetInAst(ast, previous, name));
  }

  sheetIds(): readonly string[] {
    return [...this.sheets.keys()];
  }

  sheetName(id: string): string | undefined {
    return this.sheets.get(id)?.name;
  }

  /** The id of the sheet called `name` (any case). */
  sheetIdByName(name: string): string | undefined {
    return this.names.get(name.toLowerCase());
  }

  // ── Cells ─────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Sets raw inputs and recalculates what they reach, once. Returns every cell whose value changed (the edited
   * cells included when their value did).
   */
  setCells(changes: readonly CellInputChange[]): readonly CellRef[] {
    const seeds = new Set<string>();
    const before = new Map<string, CellValue>();
    for (const change of changes) {
      const sheet = this.requireSheet(change.sheetId);
      const id = cellId(change.sheetId, change.row, change.col);
      if (!before.has(id)) before.set(id, this.valueById(id));
      this.apply(sheet, change.row, change.col, change.input);
      seeds.add(id);
    }
    return this.recalculate(seeds, before);
  }

  input(sheetId: string, row: number, col: number): string {
    return this.sheets.get(sheetId)?.cells.get(localKey(row, col))?.input ?? '';
  }

  value(sheetId: string, row: number, col: number): CellValue {
    return this.sheets.get(sheetId)?.cells.get(localKey(row, col))?.value ?? null;
  }

  /** The parsed formula of a cell, or null (a literal, an empty cell, a formula that does not parse). */
  formula(sheetId: string, row: number, col: number): FormulaAst | null {
    return this.sheets.get(sheetId)?.cells.get(localKey(row, col))?.ast ?? null;
  }

  /** The sheet's non-empty inputs, in no particular order. */
  *inputs(sheetId: string): Iterable<readonly [row: number, col: number, input: string]> {
    const sheet = this.sheets.get(sheetId);
    if (sheet === undefined) return;
    for (const [key, cell] of sheet.cells) {
      const colon = key.indexOf(':');
      yield [Number(key.slice(0, colon)), Number(key.slice(colon + 1)), cell.input];
    }
  }

  /** The cells a formula reads directly (ranges expanded cell by cell). */
  precedents(ref: CellRef): readonly CellRef[] {
    const precedents = this.sheets.get(ref.sheetId)?.cells.get(localKey(ref.row, ref.col))?.precedents;
    if (precedents == null) return [];
    const refs = precedents.cells.map(parseId);
    for (const { sheetId, range } of precedents.ranges) {
      for (let row = range.start.row; row <= range.end.row; row += 1) {
        for (let col = range.start.col; col <= range.end.col; col += 1) refs.push({ sheetId, row, col });
      }
    }
    return refs;
  }

  /** The formula cells that read this cell directly. */
  dependents(ref: CellRef): readonly CellRef[] {
    return [...this.dependentIds(cellId(ref.sheetId, ref.row, ref.col))].map(parseId);
  }

  // ── Structure ─────────────────────────────────────────────────────────────────────────────────────

  insertRows(sheetId: string, at: number, count: number): void {
    this.restructure(sheetId, { kind: 'insert', axis: 'row', at, count });
  }

  deleteRows(sheetId: string, at: number, count: number): void {
    this.restructure(sheetId, { kind: 'delete', axis: 'row', at, count });
  }

  insertColumns(sheetId: string, at: number, count: number): void {
    this.restructure(sheetId, { kind: 'insert', axis: 'col', at, count });
  }

  deleteColumns(sheetId: string, at: number, count: number): void {
    this.restructure(sheetId, { kind: 'delete', axis: 'col', at, count });
  }

  /** Re-evaluates every formula (volatile functions included). */
  recalculateAll(): void {
    const seeds = new Set<string>();
    const before = new Map<string, CellValue>();
    for (const sheet of this.sheets.values()) {
      for (const [key, cell] of sheet.cells) {
        if (!cell.formula) continue;
        const id = `${key}|${sheet.id}`;
        seeds.add(id);
        before.set(id, cell.value);
      }
    }
    this.recalculate(seeds, before, false);
  }

  // ── Internals ─────────────────────────────────────────────────────────────────────────────────────

  private requireSheet(sheetId: string): SheetState {
    const sheet = this.sheets.get(sheetId);
    if (sheet === undefined) throw new Error(`no sheet ${sheetId}`);
    return sheet;
  }

  private valueById(id: string): CellValue {
    const { sheetId, row, col } = parseId(id);
    return this.value(sheetId, row, col);
  }

  private hasUnresolved(): boolean {
    for (const sheet of this.sheets.values()) {
      for (const cell of sheet.cells.values()) if (cell.precedents?.unresolved === true) return true;
    }
    return false;
  }

  /** Replaces one cell's input and its outgoing edges (no recalculation). */
  private apply(sheet: SheetState, row: number, col: number, input: string): void {
    const key = localKey(row, col);
    const id = cellId(sheet.id, row, col);
    const previous = sheet.cells.get(key);
    if (previous?.precedents != null) this.unlink(id, previous.precedents);
    if (input === '') {
      sheet.cells.delete(key);
      return;
    }
    if (!isFormulaInput(input)) {
      sheet.cells.set(key, { input, ast: null, formula: false, value: parseCellInput(input).value, precedents: null });
      return;
    }
    const parsed = parseFormula(input.slice(1));
    if (!parsed.ok) {
      sheet.cells.set(key, { input, ast: null, formula: true, value: SYNTAX, precedents: null });
      return;
    }
    const precedents = this.collectPrecedents(parsed.ast, sheet.id);
    sheet.cells.set(key, { input, ast: parsed.ast, formula: true, value: previous?.value ?? null, precedents });
    this.link(id, precedents);
  }

  private collectPrecedents(ast: FormulaAst, sheetId: string): Precedents {
    const cells = new Set<string>();
    const ranges: { sheetId: string; range: CellRange }[] = [];
    let unresolved = false;
    for (const node of walkFormula(ast)) {
      if (node.type !== 'ref' && node.type !== 'range') continue;
      const target = node.sheet === null ? sheetId : this.names.get(node.sheet.toLowerCase());
      if (target === undefined) {
        unresolved = true;
        continue;
      }
      if (node.type === 'ref') cells.add(cellId(target, node.point.row, node.point.col));
      else ranges.push({ sheetId: target, range: normalizeRange(node.start, node.end) });
    }
    return { cells: [...cells], ranges, unresolved };
  }

  private link(id: string, precedents: Precedents): void {
    for (const cell of precedents.cells) {
      let set = this.singleDependents.get(cell);
      if (set === undefined) {
        set = new Set();
        this.singleDependents.set(cell, set);
      }
      set.add(id);
    }
    for (const { sheetId, range } of precedents.ranges) {
      const listeners = this.sheets.get(sheetId)?.rangeListeners;
      if (listeners === undefined) continue;
      const list = listeners.get(id);
      if (list === undefined) listeners.set(id, [range]);
      else list.push(range);
    }
  }

  private unlink(id: string, precedents: Precedents): void {
    for (const cell of precedents.cells) {
      const set = this.singleDependents.get(cell);
      set?.delete(id);
      if (set?.size === 0) this.singleDependents.delete(cell);
    }
    for (const { sheetId } of precedents.ranges) this.sheets.get(sheetId)?.rangeListeners.delete(id);
  }

  private dependentIds(id: string): Set<string> {
    const found = new Set(this.singleDependents.get(id));
    const ref = parseId(id);
    const listeners = this.sheets.get(ref.sheetId)?.rangeListeners;
    if (listeners !== undefined) {
      for (const [dependent, ranges] of listeners) {
        if (ranges.some((range) => rangeContains(range, ref))) found.add(dependent);
      }
    }
    return found;
  }

  private cellById(id: string): CellState | undefined {
    const { sheetId, row, col } = parseId(id);
    return this.sheets.get(sheetId)?.cells.get(localKey(row, col));
  }

  /** The dirty formulas `id` reads (its edges inside the dirty subgraph). */
  private dirtyPrecedents(
    cell: CellState,
    dirty: ReadonlySet<string>,
    dirtyBySheet: ReadonlyMap<string, readonly CellRef[]>,
  ): string[] {
    const found: string[] = [];
    const precedents = cell.precedents;
    if (precedents === null) return found;
    for (const id of precedents.cells) if (dirty.has(id)) found.push(id);
    for (const { sheetId, range } of precedents.ranges) {
      const candidates = dirtyBySheet.get(sheetId) ?? [];
      const area = (range.end.row - range.start.row + 1) * (range.end.col - range.start.col + 1);
      if (area < candidates.length) {
        for (let row = range.start.row; row <= range.end.row; row += 1) {
          for (let col = range.start.col; col <= range.end.col; col += 1) {
            const id = cellId(sheetId, row, col);
            if (dirty.has(id)) found.push(id);
          }
        }
      } else {
        for (const ref of candidates) {
          if (rangeContains(range, ref)) found.push(cellId(ref.sheetId, ref.row, ref.col));
        }
      }
    }
    return found;
  }

  private evaluateCell(id: string): void {
    const cell = this.cellById(id);
    if (cell === undefined || !cell.formula || cell.ast === null) return;
    const ref = parseId(id);
    this.onEvaluate?.(ref);
    cell.value = evaluateFormula(cell.ast, {
      sheetId: ref.sheetId,
      row: ref.row,
      col: ref.col,
      resolveSheet: (name) => this.names.get(name.toLowerCase()) ?? null,
      cell: (sheetId, row, col) => this.value(sheetId, row, col),
      now: this.now,
    });
  }

  /** `expand`: add what the seeds reach (false when the seeds are every formula already). */
  private recalculate(seeds: ReadonlySet<string>, before: Map<string, CellValue>, expand = true): CellRef[] {
    // 1. Everything the seeds reach.
    const dirty = new Set<string>(seeds);
    const queue = expand ? [...seeds] : [];
    while (queue.length > 0) {
      const id = queue.pop() ?? '';
      for (const dependent of this.dependentIds(id)) {
        if (dirty.has(dependent)) continue;
        dirty.add(dependent);
        queue.push(dependent);
      }
    }
    for (const id of dirty) if (!before.has(id)) before.set(id, this.valueById(id));

    // 2. The dirty formulas and their edges among themselves.
    const formulas = new Set<string>();
    const bySheet = new Map<string, CellRef[]>();
    for (const id of dirty) {
      const cell = this.cellById(id);
      if (cell?.formula !== true || cell.ast === null) continue;
      formulas.add(id);
      const ref = parseId(id);
      const list = bySheet.get(ref.sheetId);
      if (list === undefined) bySheet.set(ref.sheetId, [ref]);
      else list.push(ref);
    }
    const reads = new Map<string, string[]>();
    const readers = new Map<string, string[]>();
    for (const id of formulas) {
      const cell = this.cellById(id);
      if (cell === undefined) continue;
      const precedents = this.dirtyPrecedents(cell, formulas, bySheet);
      reads.set(id, precedents);
      for (const precedent of precedents) {
        const list = readers.get(precedent);
        if (list === undefined) readers.set(precedent, [id]);
        else list.push(id);
      }
    }

    // 3. Kahn: evaluate in dependency order.
    const done = new Set<string>();
    const order = (candidates: ReadonlySet<string>, satisfied: ReadonlySet<string>): void => {
      const pending = new Map<string, number>();
      const ready: string[] = [];
      for (const id of candidates) {
        const count = (reads.get(id) ?? []).filter((p) => candidates.has(p) && !satisfied.has(p)).length;
        pending.set(id, count);
        if (count === 0) ready.push(id);
      }
      while (ready.length > 0) {
        const id = ready.pop() ?? '';
        this.evaluateCell(id);
        done.add(id);
        for (const reader of readers.get(id) ?? []) {
          const left = pending.get(reader);
          if (left === undefined) continue;
          pending.set(reader, left - 1);
          if (left - 1 === 0) ready.push(reader);
        }
      }
    };
    order(formulas, new Set());

    // 4. What is left is on a cycle or downstream of one.
    const left = new Set([...formulas].filter((id) => !done.has(id)));
    if (left.size > 0) {
      const cyclic = this.cycleMembers(left, reads);
      for (const id of cyclic) {
        const cell = this.cellById(id);
        if (cell !== undefined) cell.value = CIRC;
        done.add(id);
      }
      const downstream = new Set([...left].filter((id) => !cyclic.has(id)));
      order(downstream, cyclic);
    }

    // 5. What changed.
    const changed: CellRef[] = [];
    for (const [id, previous] of before) {
      if (!sameValue(previous, this.valueById(id))) changed.push(parseId(id));
    }
    return changed;
  }

  /** Tarjan's strongly connected components over `nodes`: members of components that are cycles. */
  private cycleMembers(nodes: ReadonlySet<string>, reads: ReadonlyMap<string, readonly string[]>): Set<string> {
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const members = new Set<string>();
    let counter = 0;
    const edges = (id: string): string[] => (reads.get(id) ?? []).filter((p) => nodes.has(p));

    // Iterative, so a long chain cannot overflow the call stack.
    for (const root of nodes) {
      if (index.has(root)) continue;
      const work: { id: string; next: number }[] = [{ id: root, next: 0 }];
      index.set(root, counter);
      low.set(root, counter);
      counter += 1;
      stack.push(root);
      onStack.add(root);
      while (work.length > 0) {
        const frame = work[work.length - 1];
        if (frame === undefined) break;
        const out = edges(frame.id);
        if (frame.next < out.length) {
          const target = out[frame.next] ?? '';
          frame.next += 1;
          if (!index.has(target)) {
            index.set(target, counter);
            low.set(target, counter);
            counter += 1;
            stack.push(target);
            onStack.add(target);
            work.push({ id: target, next: 0 });
          } else if (onStack.has(target)) {
            low.set(frame.id, Math.min(low.get(frame.id) ?? 0, index.get(target) ?? 0));
          }
          continue;
        }
        work.pop();
        const parent = work[work.length - 1];
        if (parent !== undefined) low.set(parent.id, Math.min(low.get(parent.id) ?? 0, low.get(frame.id) ?? 0));
        if (low.get(frame.id) !== index.get(frame.id)) continue;
        const component: string[] = [];
        for (;;) {
          const member = stack.pop();
          if (member === undefined) break;
          onStack.delete(member);
          component.push(member);
          if (member === frame.id) break;
        }
        const selfLoop = component.length === 1 && out.includes(frame.id);
        if (component.length > 1 || selfLoop) for (const member of component) members.add(member);
      }
    }
    return members;
  }

  /** Rewrites every formula's AST, then rebuilds and recalculates everything. */
  private rewriteAll(rewrite: (ast: FormulaAst, sheet: SheetState) => FormulaAst): void {
    for (const sheet of this.sheets.values()) {
      for (const [key, cell] of sheet.cells) {
        if (cell.ast === null) continue;
        const next = `=${formatFormula(rewrite(cell.ast, sheet))}`;
        if (next !== cell.input) sheet.cells.set(key, { ...cell, input: next });
      }
    }
    this.rebuild();
  }

  /** Rebuilds the graph from the inputs and recalculates every formula. */
  private rebuild(): void {
    const all: { sheet: SheetState; row: number; col: number; input: string }[] = [];
    for (const sheet of this.sheets.values()) {
      for (const [row, col, input] of this.inputs(sheet.id)) all.push({ sheet, row, col, input });
      sheet.cells.clear();
      sheet.rangeListeners.clear();
    }
    this.singleDependents.clear();
    for (const { sheet, row, col, input } of all) this.apply(sheet, row, col, input);
    this.recalculateAll();
  }

  private restructure(sheetId: string, change: Omit<StructureOp, 'sheetName' | 'formulaSheetName'>): void {
    const target = this.requireSheet(sheetId);
    if (change.count <= 0 || change.at < 0) return;
    // Formulas everywhere first (their own cells have not moved yet; positions are rewritten, not text).
    for (const sheet of this.sheets.values()) {
      for (const [key, cell] of sheet.cells) {
        if (cell.ast === null) continue;
        const op: StructureOp = { ...change, sheetName: target.name, formulaSheetName: sheet.name };
        const next = `=${formatFormula(rewriteAstForStructure(cell.ast, op))}`;
        if (next !== cell.input) sheet.cells.set(key, { ...cell, input: next });
      }
    }
    // Then the target sheet's cells move.
    const moved: [string, CellState][] = [];
    for (const [key, cell] of target.cells) {
      const colon = key.indexOf(':');
      const row = Number(key.slice(0, colon));
      const col = Number(key.slice(colon + 1));
      const position = change.axis === 'row' ? row : col;
      let next: number | null;
      if (change.kind === 'insert') next = position >= change.at ? position + change.count : position;
      else if (position < change.at) next = position;
      else if (position >= change.at + change.count) next = position - change.count;
      else next = null;
      if (next === null) continue;
      moved.push([change.axis === 'row' ? localKey(next, col) : localKey(row, next), cell]);
    }
    target.cells.clear();
    for (const [key, cell] of moved) target.cells.set(key, cell);
    this.rebuild();
  }
}
