/**
 * The Uploads and imports form's numbers (./SettingsSection.tsx), apart from the view: what each field shows (GB for a
 * size, hours for the import's time, a count as is) and the request a draft saves. A size or count with "No limit"
 * saves 0; an empty or invalid field makes the form unsavable (`requestOf` answers null).
 */
import type { SetUploadLimitsRequest, UploadLimitValues } from '../../../../api/contract/index.ts';

export type LimitKey = keyof UploadLimitValues;

export interface LimitDraft {
  /** In the field's unit (GB, hours or files); null while the field is empty. */
  readonly amount: number | null;
  readonly noLimit: boolean;
}

const GB = 1024 ** 3;
const HOUR = 3600;

/** A field's unit in the stored one (bytes, seconds, files). */
const unitOf = (key: LimitKey): number => {
  if (key === 'importDeadlineSeconds') return HOUR;
  return key.endsWith('Bytes') ? GB : 1;
};

/** A stored value in the field's unit, rounded to what the field shows (two decimals). */
export const amountOf = (key: LimitKey, value: number): number => Math.round((value / unitOf(key)) * 100) / 100;

export function draftOf(values: UploadLimitValues): Readonly<Record<LimitKey, LimitDraft>> {
  const entries = (Object.keys(values) as LimitKey[]).map((key): [LimitKey, LimitDraft] => {
    const value = values[key];
    const noLimit = value === 0 && key !== 'importDeadlineSeconds';
    return [key, { amount: noLimit ? null : amountOf(key, value), noLimit }];
  });
  return Object.fromEntries(entries) as Record<LimitKey, LimitDraft>;
}

/** The request the draft saves, or null when a field without "No limit" is empty or not positive. */
export function requestOf(draft: Readonly<Record<LimitKey, LimitDraft>>): SetUploadLimitsRequest | null {
  const request: Partial<Record<LimitKey, number>> = {};
  for (const key of Object.keys(draft) as LimitKey[]) {
    const { amount, noLimit } = draft[key];
    if (noLimit) {
      request[key] = 0;
      continue;
    }
    if (amount === null || !Number.isFinite(amount) || amount <= 0) return null;
    const stored = Math.round(amount * unitOf(key));
    if (stored < 1 || stored > Number.MAX_SAFE_INTEGER) return null;
    request[key] = stored;
  }
  return request;
}
