/**
 * The app runtime: what AppView gives its blocks (AppRuntime, through context) and the pure helpers blocks share —
 * variables as numbers, expressions (parsed once per text), aggregates and groups of records, and how a record's
 * value reads. No requests here: records and actions come from AppView's caller.
 */
import { createContext, use } from 'react';
import {
  CREATED_AT_COLUMN,
  evaluateAppExpression,
  parseAppExpression,
  type AppAggregateOp,
  type AppExpressionNode,
  type AppField,
  type AppFieldValue,
  type AppVariable,
} from '../contract/index.ts';
import type { AppDataRecord } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { formatMessageTime } from '../Chat/format.ts';
import { formatDate, parseIsoDate } from '../lib/dates.ts';
import type { AppRuntime, AppVariableValue } from '../types.ts';

export const AppRuntimeContext = createContext<AppRuntime | null>(null);

/** The running app's runtime: for blocks (and custom blocks) inside an AppView. */
export function useAppRuntime(): AppRuntime {
  const runtime = use(AppRuntimeContext);
  if (runtime === null) throw new Error('useAppRuntime: app blocks render inside an AppView');
  return runtime;
}

/** App text (data: a label, a title the document holds) where the library wants catalog text. */
export const dataText = (text: string): CopyText => t('ui.apps.data', { text });

/** A variable's starting value. */
export function initialValue(variable: AppVariable): AppVariableValue {
  return variable.initial;
}

/** What a variable is in expressions: a number, a choice's option value, a toggle's 1 or 0. */
export function numericValue(variable: AppVariable, value: AppVariableValue | undefined): number {
  switch (variable.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? value : variable.initial;
    case 'toggle':
      return (typeof value === 'boolean' ? value : variable.initial) ? 1 : 0;
    case 'choice': {
      const id = typeof value === 'string' ? value : variable.initial;
      return variable.options.find((option) => option.id === id)?.value ?? 0;
    }
  }
}

const parsed = new Map<string, AppExpressionNode | null>();

/** An expression's number with `lookup` for its names; 0 when it does not parse (the validator reports why). */
export function evaluate(expression: string, lookup: (name: string) => number | undefined): number {
  let node = parsed.get(expression);
  if (node === undefined) {
    const result = parseAppExpression(expression);
    node = result.ok ? result.node : null;
    parsed.set(expression, node);
  }
  return node === null ? 0 : evaluateAppExpression(node, lookup);
}

const numbersOf = (records: readonly AppDataRecord[], field: string | undefined): number[] =>
  records.flatMap((record) => {
    const value = field === undefined ? undefined : record.values[field];
    return typeof value === 'number' && Number.isFinite(value) ? [value] : [];
  });

/** count, or sum / avg / min / max of a number field (0 when there is nothing to measure). */
export function aggregate(records: readonly AppDataRecord[], op: AppAggregateOp, field?: string): number {
  if (op === 'count') return records.length;
  const values = numbersOf(records, field);
  if (values.length === 0) return 0;
  switch (op) {
    case 'sum':
      return values.reduce((total, value) => total + value, 0);
    case 'avg':
      return values.reduce((total, value) => total + value, 0) / values.length;
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
  }
}

/** One group of a chart: its label (data) and its measure. */
export interface RecordGroup {
  readonly id: string;
  readonly label: string;
  readonly value: number;
}

/**
 * Records grouped by a field's value, measured by `op` over `measureField`: a choice field's groups in its options'
 * order (all of them, empty ones as 0), dates in time order, other values in order of first appearance; records
 * without a value form one "(none)" group at the end.
 */
export function groupRecords(
  records: readonly AppDataRecord[],
  field: AppField,
  op: AppAggregateOp,
  measureField?: string,
): RecordGroup[] {
  const groups = new Map<string, AppDataRecord[]>();
  if (field.type === 'choice') for (const option of field.options ?? []) groups.set(option, []);
  const none: AppDataRecord[] = [];
  for (const record of records) {
    const value = record.values[field.id];
    if (value === undefined || value === null || value === '') {
      none.push(record);
      continue;
    }
    const key = String(value);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const keys = [...groups.keys()];
  if (field.type === 'date') keys.sort();
  const out = keys.map((key) => ({
    id: key,
    label: groupLabel(field, key),
    value: aggregate(groups.get(key) ?? [], op, measureField),
  }));
  if (none.length > 0) out.push({ id: '', label: t('ui.apps.values.none'), value: aggregate(none, op, measureField) });
  return out;
}

function groupLabel(field: AppField, key: string): string {
  if (field.type === 'boolean') return key === 'true' ? t('ui.apps.values.yes') : t('ui.apps.values.no');
  if (field.type === 'date' && parseIsoDate(key) !== undefined) return formatDate(key);
  return key;
}

/** How a record's value of `field` reads in a table cell or a list line (CREATED_AT_COLUMN: when it was added). */
export function valueText(
  record: AppDataRecord,
  field: AppField | typeof CREATED_AT_COLUMN,
  formatNumber: (value: number) => string,
): string {
  if (field === CREATED_AT_COLUMN) return formatMessageTime(record.createdAt);
  const value: AppFieldValue | undefined = record.values[field.id];
  if (value === undefined || value === null || value === '') return '';
  switch (field.type) {
    case 'boolean':
      return value === true ? t('ui.apps.values.yes') : t('ui.apps.values.no');
    case 'number':
      return typeof value === 'number' ? formatNumber(value) : String(value);
    case 'date':
      return typeof value === 'string' && parseIsoDate(value) !== undefined ? formatDate(value) : String(value);
    case 'text':
    case 'choice':
      return String(value);
  }
}

/** What a column or line sorts by: the raw number, the date, else the text. */
export function sortValue(record: AppDataRecord, field: AppField | typeof CREATED_AT_COLUMN): number | string {
  if (field === CREATED_AT_COLUMN) return record.createdAt;
  const value = record.values[field.id];
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value ?? '';
}
