/**
 * The typed side of the date fields (DatePicker, DateRangePicker): what the field shows for a value, and what a
 * typed text means — a date, empty, or a problem in catalog words. The text is the user's while they type; it is
 * rewritten in the locale's form only when it is committed (blur, Enter) or the value changes from outside.
 */
import { useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { IsoDate } from '../types.ts';
import { compareDates, formatDate, parseDateInput, todayIso } from '../lib/dates.ts';

export interface DateLimitsInput {
  readonly min?: IsoDate | undefined;
  readonly max?: IsoDate | undefined;
  readonly isDateDisabled?: ((date: IsoDate) => boolean) | undefined;
  readonly today?: IsoDate | undefined;
}

export type DateReading =
  | { readonly kind: 'empty' }
  | { readonly kind: 'date'; readonly date: IsoDate }
  | { readonly kind: 'problem'; readonly message: CopyText };

/** What a typed text means against the limits. */
export function readDate(text: string, limits: DateLimitsInput): DateReading {
  if (text.trim() === '') return { kind: 'empty' };
  const date = parseDateInput(text);
  if (date === undefined) {
    return {
      kind: 'problem',
      message: t('ui.datePicker.invalid', { example: formatDate(limits.today ?? todayIso()) }),
    };
  }
  return problemWith(date, limits) ?? { kind: 'date', date };
}

/** Why a date cannot be chosen, if it cannot. */
export function problemWith(date: IsoDate, limits: DateLimitsInput): DateReading | undefined {
  const { min, max, isDateDisabled } = limits;
  if (min !== undefined && compareDates(date, min) < 0) {
    return { kind: 'problem', message: t('ui.datePicker.tooEarly', { min: formatDate(min) }) };
  }
  if (max !== undefined && compareDates(date, max) > 0) {
    return { kind: 'problem', message: t('ui.datePicker.tooLate', { max: formatDate(max) }) };
  }
  if (isDateDisabled?.(date) === true) {
    return { kind: 'problem', message: t('ui.datePicker.unavailable', { date: formatDate(date) }) };
  }
  return undefined;
}

/**
 * The field's text for a value: follows the value when it changes from outside (a calendar pick, a reset), and
 * is otherwise what the user typed.
 */
export function useDateText(value: IsoDate | null): readonly [string, (text: string) => void] {
  const [text, setText] = useState(() => (value === null ? '' : formatDate(value)));
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    // Adjusting state to a changed prop during render (React's documented pattern), not in an effect.
    setShown(value);
    setText(value === null ? '' : formatDate(value));
  }
  return [text, setText];
}
