/**
 * DatePicker — FieldBase's text input for typing a date (read in the catalog's locale, see lib/dates.ts) with a
 * calendar button inside its inline end that opens a Calendar in a popover. Typing commits on blur or Enter: a
 * date is emitted and rewritten in the locale's medium form ("Oct 14, 2026"), an empty field emits null, and text
 * that is not an allowed date stays as typed with an error under the field (the caller's `error` wins).
 * Picking a day in the calendar commits it, closes the popover and returns focus to the button.
 */
import { useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { DatePickerProps, IsoDate } from '../types.ts';
import { Calendar } from '../Calendar/Calendar.tsx';
import { formatDate } from '../lib/dates.ts';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import { CalendarPopover } from './CalendarPopover.tsx';
import { readDate, useDateText } from './date-text.ts';
import styles from './DatePicker.module.css';

export function DatePicker({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  min,
  max,
  isDateDisabled,
  today,
}: DatePickerProps) {
  const [text, setText] = useDateText(value);
  const [problem, setProblem] = useState<CopyText | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const limits = { min, max, isDateDisabled, today };

  const commit = (): void => {
    const reading = readDate(text, limits);
    if (reading.kind === 'problem') {
      setProblem(reading.message);
      return;
    }
    setProblem(undefined);
    const next: IsoDate | null = reading.kind === 'date' ? reading.date : null;
    setText(next === null ? '' : formatDate(next));
    if (next !== value) onChange(next);
  };

  return (
    <FieldBase
      data-ui="date-picker"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error ?? problem}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <>
          <FieldInput
            {...control}
            value={text}
            autoComplete="off"
            className={styles['input']}
            onChange={(event) => {
              setText(event.target.value);
            }}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit();
            }}
          />
          <span className={styles['trigger']}>
            <CalendarPopover
              label={label}
              triggerLabel={t('ui.datePicker.choose')}
              open={open}
              onOpenChange={setOpen}
              disabled={disabled}
            >
              <Calendar
                label={label}
                value={value}
                {...(min === undefined ? {} : { min })}
                {...(max === undefined ? {} : { max })}
                {...(isDateDisabled === undefined ? {} : { isDateDisabled })}
                {...(today === undefined ? {} : { today })}
                onChange={(date) => {
                  setProblem(undefined);
                  setText(formatDate(date));
                  if (date !== value) onChange(date);
                  setOpen(false);
                }}
              />
            </CalendarPopover>
          </span>
        </>
      )}
    </FieldBase>
  );
}
