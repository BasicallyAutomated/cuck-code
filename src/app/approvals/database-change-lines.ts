/**
 * The `database_change` preview's data: its guard and the diff's lines, apart from the view that draws them
 * (./DatabaseChangePreview.tsx), so that file exports components only.
 */
import type { DatabaseCell, DatabaseChangePreview as Preview } from '../../api/contract/index.ts';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCell = (value: unknown): value is DatabaseCell =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value);
const isRows = (value: unknown): boolean =>
  isRecord(value) &&
  Array.isArray(value['columns']) &&
  value['columns'].every((column) => typeof column === 'string') &&
  Array.isArray(value['rows']) &&
  value['rows'].every((row) => Array.isArray(row) && row.every(isCell));

/** The preview's data guard: anything else is drawn as key-value pairs by the card. */
export const isDatabaseChangePreview = (data: unknown): data is Preview =>
  isRecord(data) &&
  typeof data['database'] === 'string' &&
  (data['engine'] === 'sqlite' || data['engine'] === 'postgres') &&
  typeof data['table'] === 'string' &&
  (data['operation'] === 'insert' || data['operation'] === 'update' || data['operation'] === 'delete') &&
  typeof data['statement'] === 'string' &&
  (data['before'] === null || isRows(data['before'])) &&
  (data['values'] === null || (isRecord(data['values']) && Object.values(data['values']).every(isCell)));

/** One column of the diff: the cell now (absent on an insert) and after Apply (absent: unchanged or deleted). */
export interface ChangeLine {
  readonly column: string;
  readonly before?: DatabaseCell;
  readonly after?: DatabaseCell;
  /** Apply writes a different value here. */
  readonly changed: boolean;
}

/**
 * The diff's lines: every column of the row as it is (update, delete), then any value written to a column the row
 * did not show; an insert lists its values. Changed lines first, so the change is what the person reads first.
 */
export function changeLines(preview: Preview): readonly ChangeLine[] {
  const values = preview.values ?? {};
  const row = preview.before?.rows[0];
  const columns = preview.before?.columns ?? [];
  const lines: ChangeLine[] = [];
  if (preview.operation !== 'insert' && row !== undefined) {
    columns.forEach((column, index) => {
      const before = row[index] ?? null;
      if (preview.operation === 'delete') {
        lines.push({ column, before, changed: true });
        return;
      }
      const written = Object.hasOwn(values, column);
      const after = values[column];
      lines.push(
        written && after !== undefined
          ? { column, before, after, changed: after !== before }
          : { column, before, changed: false },
      );
    });
  }
  for (const [column, after] of Object.entries(values)) {
    if (!columns.includes(column) || preview.operation === 'insert' || row === undefined) {
      lines.push({ column, after, changed: true });
    }
  }
  return [...lines.filter((line) => line.changed), ...lines.filter((line) => !line.changed)];
}
