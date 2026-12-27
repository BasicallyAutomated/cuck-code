/**
 * DateRangePicker — one labelled group (FieldBase `labelFor="group"`) holding a start and an end date field, each
 * with its own visible label and the typing rules of DatePicker, plus one calendar button that opens a range
 * Calendar: the first pick sets the start, the second the end (the popover then closes and focus returns to the
 * button). An end before the start is an error. The group's description and error describe both fields; the
 * start field carries the group's `id` (an ErrorSummary link lands there).
 */
import { useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { DateRange, DateRangePickerProps, IsoDate } from '../types.ts';
import { Calendar } from '../Calendar/Calendar.tsx';
import { compareDates, formatDate } from '../lib/dates.ts';
import { CalendarPopover } from '../DatePicker/CalendarPopover.tsx';
import { readDate, useDateText } from '../DatePicker/date-text.ts';
import pickerStyles from '../DatePicker/DatePicker.module.css';
import { FieldBase, FieldInput, FieldLabel } from '../primitives/FieldBase.tsx';
import styles from './DateRangePicker.module.css';

type End = 'start' | 'end';

export function DateRangePicker({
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
  startLabel,
  endLabel,
}: DateRangePickerProps) {
  const [startText, setStartText] = useDateText(value.start);
  const [endText, setEndText] = useDateText(value.end);
  const [problems, setProblems] = useState<Readonly<Partial<Record<End, CopyText>>>>({});
  const [open, setOpen] = useState(false);
  const limits = { min, max, isDateDisabled, today };

  const order =
    value.start !== null && value.end !== null && compareDates(value.end, value.start) < 0
      ? t('ui.dateRangePicker.endBeforeStart')
      : undefined;
  const problem = problems.start ?? problems.end ?? order;

  const commit = (end: End): void => {
    const text = end === 'start' ? startText : endText;
    const reading = readDate(text, limits);
    if (reading.kind === 'problem') {
      setProblems((previous) => ({ ...previous, [end]: reading.message }));
      return;
    }
    setProblems((previous) => ({ ...previous, [end]: undefined }));
    const date: IsoDate | null = reading.kind === 'date' ? reading.date : null;
    (end === 'start' ? setStartText : setEndText)(date === null ? '' : formatDate(date));
    if (date !== value[end]) onChange({ ...value, [end]: date });
  };

  const pick = (range: DateRange): void => {
    setProblems({});
    setStartText(range.start === null ? '' : formatDate(range.start));
    setEndText(range.end === null ? '' : formatDate(range.end));
    onChange(range);
    if (range.end !== null) setOpen(false);
  };

  return (
    <FieldBase
      data-ui="date-range-picker"
      labelFor="group"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error ?? problem}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: startId, 'aria-labelledby': labelledBy, ...control }) => {
        const endId = `${startId}-end`;
        const calendar = (
          <span className={pickerStyles['trigger']}>
            <CalendarPopover
              label={label}
              triggerLabel={t('ui.dateRangePicker.choose')}
              open={open}
              onOpenChange={setOpen}
              disabled={disabled}
            >
              <Calendar
                mode="range"
                label={label}
                value={value}
                {...(min === undefined ? {} : { min })}
                {...(max === undefined ? {} : { max })}
                {...(isDateDisabled === undefined ? {} : { isDateDisabled })}
                {...(today === undefined ? {} : { today })}
                onChange={pick}
              />
            </CalendarPopover>
          </span>
        );
        const field = (end: End, fieldId: string, text: string, setText: (text: string) => void) => (
          <div className={styles['part']}>
            <FieldLabel htmlFor={fieldId} className={styles['part-label']}>
              {end === 'start'
                ? (startLabel ?? t('ui.dateRangePicker.start'))
                : (endLabel ?? t('ui.dateRangePicker.end'))}
            </FieldLabel>
            <span className={styles['slot']}>
              <FieldInput
                {...control}
                id={fieldId}
                value={text}
                autoComplete="off"
                className={end === 'end' ? pickerStyles['input'] : undefined}
                onChange={(event) => {
                  setText(event.target.value);
                }}
                onBlur={() => {
                  commit(end);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit(end);
                }}
              />
              {/* One calendar for both ends, inside the end field (as DatePicker has it). */}
              {end === 'end' ? calendar : null}
            </span>
          </div>
        );
        return (
          <div role="group" aria-labelledby={labelledBy} className={styles['group']}>
            {field('start', startId, startText, setStartText)}
            {field('end', endId, endText, setEndText)}
          </div>
        );
      }}
    </FieldBase>
  );
}
