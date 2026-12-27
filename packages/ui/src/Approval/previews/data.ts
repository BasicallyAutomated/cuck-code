/**
 * The preview kinds' data guards (each checks one `ApprovalPreviewDataMap` shape: src/api/contract/approval-requests.ts)
 * and the helpers that turn values into text. A guard that refuses the data sends the request to the key-value preview.
 */
import type { ApprovalData, ApprovalPreviewDataMap } from '../../contract/app-contract.generated.ts';
import { LOCALE } from '../../strings/locale.ts';
import type { DiffHunk, MoneyValue } from '../../types.ts';

export type Data<K extends keyof ApprovalPreviewDataMap> = ApprovalPreviewDataMap[K];

/* ── guards ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isStrings = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every(isString);
const optional = (value: unknown, check: (value: unknown) => boolean): boolean => value === undefined || check(value);

const isHunk = (value: unknown): value is DiffHunk =>
  isRecord(value) &&
  isNumber(value['oldStart']) &&
  isNumber(value['oldLines']) &&
  isNumber(value['newStart']) &&
  isNumber(value['newLines']) &&
  isStrings(value['lines']);

export const isDiffData = (data: unknown): data is Data<'diff'> =>
  isRecord(data) && isString(data['path']) && Array.isArray(data['hunks']) && data['hunks'].every(isHunk);

export const isCommandData = (data: unknown): data is Data<'command'> =>
  isRecord(data) && isString(data['command']) && optional(data['cwd'], isString);

export const isEmailData = (data: unknown): data is Data<'email'> =>
  isRecord(data) &&
  isStrings(data['to']) &&
  optional(data['cc'], isStrings) &&
  isString(data['subject']) &&
  isString(data['body']);

export const isCalendarData = (data: unknown): data is Data<'calendar_event'> =>
  isRecord(data) &&
  isString(data['title']) &&
  isString(data['start']) &&
  isString(data['end']) &&
  optional(data['location'], isString) &&
  optional(data['attendees'], isStrings);

export const isHttpData = (data: unknown): data is Data<'http_request'> =>
  isRecord(data) &&
  isString(data['method']) &&
  isString(data['url']) &&
  optional(data['headers'], (headers) => isRecord(headers) && Object.values(headers).every(isString)) &&
  optional(data['body'], isString);

const isPaymentLine = (value: unknown): boolean =>
  isRecord(value) && isString(value['label']) && isNumber(value['amountMicros']);

export const isPaymentData = (data: unknown): data is Data<'payment'> =>
  isRecord(data) &&
  isString(data['payee']) &&
  isNumber(data['amountMicros']) &&
  isString(data['currency']) &&
  optional(data['lines'], (lines) => Array.isArray(lines) && lines.every(isPaymentLine)) &&
  optional(data['method'], isString);

const FILE_OPERATIONS = ['create', 'write', 'move', 'copy', 'delete'] as const;

export const isFileData = (data: unknown): data is Data<'file_operation'> =>
  isRecord(data) &&
  FILE_OPERATIONS.some((operation) => operation === data['operation']) &&
  isStrings(data['paths']) &&
  optional(data['destination'], isString) &&
  optional(data['bytes'], isNumber);

export const isPlanData = (data: unknown): data is Data<'plan'> =>
  isRecord(data) &&
  isStrings(data['steps']) &&
  optional(data['questions'], isStrings) &&
  optional(data['estimate'], isString);

const isSelfMigration = (value: unknown): boolean =>
  isRecord(value) && isString(value['name']) && typeof value['reversible'] === 'boolean' && isStrings(value['reasons']);
const isCommit = (value: unknown): boolean => isRecord(value) && isString(value['sha']) && isString(value['subject']);
const isStringOrNull = (value: unknown): boolean => value === null || isString(value);

export const isSelfDeployData = (data: unknown): data is Data<'self_deploy'> =>
  isRecord(data) &&
  isString(data['target']) &&
  isString(data['from']) &&
  isString(data['to']) &&
  Array.isArray(data['commits']) &&
  data['commits'].every(isCommit) &&
  isNumber(data['commitCount']) &&
  Array.isArray(data['migrations']) &&
  data['migrations'].every(isSelfMigration) &&
  typeof data['reversible'] === 'boolean' &&
  isStringOrNull(data['snapshot']) &&
  isStringOrNull(data['buildHost']) &&
  isStringOrNull(data['buildCaps']) &&
  isNumber(data['gateMinutes']) &&
  typeof data['codeRequired'] === 'boolean';

export const isObjectData = (data: unknown): data is ApprovalData => isRecord(data);

/* ── values as text ───────────────────────────────────────────────────────────────────────────────────────────── */

/** A value of a key-value preview as one line of text (objects and arrays as compact JSON). */
export function valueText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return '—';
  }
}

/** Micro-units (1 USD = 1 000 000) as the library's MoneyValue (minor units of the currency). */
export function microsToMoney(amountMicros: number, currency: string): MoneyValue {
  let digits: number;
  try {
    digits =
      new Intl.NumberFormat(LOCALE, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  return { amountMinor: Math.round(amountMicros / 10 ** (6 - digits)), currency };
}
