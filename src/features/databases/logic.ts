/**
 * The Databases tab's view logic, free of React and copy: how a cell reads, how the "propose a change" form becomes
 * the request (`ProposeDatabaseChangeRequest`: the row named by its primary key, only what changed, each value typed
 * by its column), where a page of rows starts and ends, and which project links a save adds or removes.
 */
import type {
  DatabaseCell,
  DatabaseChangeOperation,
  DatabaseRows,
  DatabaseTable,
  ProposeDatabaseChangeRequest,
} from '../../api/contract/index.ts';

/** Rows per page of the grid (the server takes 1 to 500). */
export const ROWS_PAGE_SIZE = 50;

export type CellKind = 'number' | 'boolean' | 'text';

const NUMBER_TYPE =
  /(^|[^a-z])((tiny|small|medium|big)?int(eger|[248])?|real|float[48]?|double|numeric|decimal|(small|big)?serial)($|[^a-z])/;

/** What a column holds, from the engine's name for its type (anything not a number or a boolean is text). */
export function cellKind(type: string): CellKind {
  const lower = type.toLowerCase();
  if (/(^|[^a-z])bool(ean)?($|[^a-z])/.test(lower)) return 'boolean';
  if (NUMBER_TYPE.test(lower)) return 'number';
  return 'text';
}

/** A cell as text (data), or null for NULL (the view shows its own word for it). */
export const cellText = (cell: DatabaseCell): string | null => (cell === null ? null : String(cell));

/** One field of the proposal form: its text, or NULL. */
export interface CellField {
  readonly text: string;
  readonly isNull: boolean;
}

export type CellFields = Readonly<Record<string, CellField>>;

/** The form's fields for a row (update, delete) or blank ones (insert, `row` null), one per column of the table. */
export function fieldsFromRow(
  table: DatabaseTable,
  columns: readonly string[],
  row: readonly DatabaseCell[] | null,
): CellFields {
  const fields: Record<string, CellField> = {};
  for (const column of table.columns) {
    const index = columns.indexOf(column.name);
    const cell = row === null || index < 0 ? undefined : row[index];
    fields[column.name] =
      cell === undefined
        ? { text: '', isNull: false }
        : cell === null
          ? { text: '', isNull: true }
          : { text: String(cell), isNull: false };
  }
  return fields;
}

type CellParse =
  { readonly ok: true; readonly value: DatabaseCell } | { readonly ok: false; readonly problem: FieldProblem };

const BOOLEAN_WORDS: Readonly<Record<string, boolean>> = {
  true: true,
  t: true,
  '1': true,
  false: false,
  f: false,
  '0': false,
};

function parseCell(kind: CellKind, field: CellField): CellParse {
  if (field.isNull) return { ok: true, value: null };
  if (kind === 'number') {
    const value = Number(field.text.trim());
    return field.text.trim() !== '' && Number.isFinite(value) ? { ok: true, value } : { ok: false, problem: 'number' };
  }
  if (kind === 'boolean') {
    const value = BOOLEAN_WORDS[field.text.trim().toLowerCase()];
    return value === undefined ? { ok: false, problem: 'boolean' } : { ok: true, value };
  }
  return { ok: true, value: field.text };
}

/** Why a field was refused: not a number, not true or false. */
export type FieldProblem = 'number' | 'boolean';

/** Why the whole form was refused: the table has no primary key (update, delete), or nothing would change. */
export type FormProblem = 'noKey' | 'noChange';

export interface ChangeDraft {
  readonly table: DatabaseTable;
  readonly operation: DatabaseChangeOperation;
  /** The page's columns, in its order (the row's cells follow them). */
  readonly columns: readonly string[];
  /** The row as it is (update, delete); null for an insert. */
  readonly row: readonly DatabaseCell[] | null;
  readonly fields: CellFields;
  readonly reason: string;
}

export type ChangeResult =
  | { readonly ok: true; readonly request: ProposeDatabaseChangeRequest }
  | {
      readonly ok: false;
      readonly fields: Readonly<Record<string, FieldProblem>>;
      readonly form: FormProblem | null;
    };

/**
 * The request the form files: `insert` the filled fields; `update` the row's primary key and only the values that
 * differ from the row; `delete` the key alone. Each value is typed by its column (a number column sends a number).
 */
export function buildChangeRequest(draft: ChangeDraft): ChangeResult {
  const { table, operation, columns, row, fields } = draft;
  const problems: Record<string, FieldProblem> = {};
  const values: Record<string, DatabaseCell> = {};
  const key: Record<string, DatabaseCell> = {};
  const keyColumns = table.columns.filter((column) => column.primaryKey);
  if (operation !== 'insert') {
    if (keyColumns.length === 0 || row === null) return { ok: false, fields: {}, form: 'noKey' };
    for (const column of keyColumns) {
      const index = columns.indexOf(column.name);
      if (index < 0) return { ok: false, fields: {}, form: 'noKey' };
      key[column.name] = row[index] ?? null;
    }
  }
  if (operation !== 'delete') {
    for (const column of table.columns) {
      const field = fields[column.name];
      if (field === undefined) continue;
      if (operation === 'insert' && !field.isNull && field.text === '') continue;
      const parsed = parseCell(cellKind(column.type), field);
      if (!parsed.ok) {
        problems[column.name] = parsed.problem;
        continue;
      }
      if (operation === 'update') {
        const index = columns.indexOf(column.name);
        const before = index < 0 ? undefined : row?.[index];
        if (before !== undefined && before === parsed.value) continue;
      }
      values[column.name] = parsed.value;
    }
    if (Object.keys(problems).length > 0) return { ok: false, fields: problems, form: null };
    if (Object.keys(values).length === 0) return { ok: false, fields: {}, form: 'noChange' };
  }
  const reason = draft.reason.trim();
  return {
    ok: true,
    request: {
      table: table.name,
      ...(table.schema === null ? {} : { schema: table.schema }),
      operation,
      ...(operation === 'insert' ? {} : { key }),
      ...(operation === 'delete' ? {} : { values }),
      ...(reason === '' ? {} : { reason }),
    },
  };
}

type Page = Pick<DatabaseRows, 'offset' | 'limit' | 'hasMore'> & { readonly rows: readonly unknown[] };

/** The rows a page shows, counted from 1; null for an empty page. */
export function rowsRange(page: Page): { readonly from: number; readonly to: number } | null {
  if (page.rows.length === 0) return null;
  return { from: page.offset + 1, to: page.offset + page.rows.length };
}

/** Where the next page starts, or null at the end. */
export const nextOffset = (page: Page): number | null => (page.hasMore ? page.offset + page.rows.length : null);

/** Where the previous page starts, or null on the first. */
export const previousOffset = (page: Page): number | null =>
  page.offset <= 0 ? null : Math.max(0, page.offset - page.limit);

/** The links a save makes and removes: added projects linked, dropped ones unlinked, each in its list's order. */
export function linkChanges(
  before: readonly string[],
  after: readonly string[],
): { readonly link: readonly string[]; readonly unlink: readonly string[] } {
  return { link: after.filter((id) => !before.includes(id)), unlink: before.filter((id) => !after.includes(id)) };
}

/** Add shows on an empty list, or when the person manages at least one of what is listed (a manager). */
export const canAddTo = (items: readonly { readonly canManage: boolean }[]): boolean =>
  items.length === 0 || items.some((item) => item.canManage);
