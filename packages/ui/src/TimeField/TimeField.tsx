/**
 * TimeField — FieldBase's text input for a time of day. Typing is read leniently in the catalog's locale ("14:30",
 * "2:30 pm", "9") and committed on blur or Enter, then rewritten the locale's way ("2:30 PM"); text that is not a
 * time stays as typed with an error (the caller's `error` wins). ArrowUp/ArrowDown step by `step` minutes, from the
 * current value or, when empty, from now rounded to the step; the stepped time is written at once.
 */
import { useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { IsoTime, TimeFieldProps } from '../types.ts';
import { addMinutes, formatTime, parseTimeInput, toIsoTime } from '../lib/dates.ts';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import styles from './TimeField.module.css';

const DEFAULT_STEP = 15;
const EXAMPLE = toIsoTime(14, 30);

function nowRounded(step: number): IsoTime {
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  return addMinutes(toIsoTime(0, 0), minutes - (minutes % step));
}

export function TimeField({
  label,
  hideLabel,
  description,
  error,
  disabled,
  required,
  id,
  value,
  onChange,
  step = DEFAULT_STEP,
}: TimeFieldProps) {
  const [text, setText] = useState(() => (value === null ? '' : formatTime(value)));
  const [shown, setShown] = useState(value);
  const [problem, setProblem] = useState<CopyText | undefined>(undefined);
  if (shown !== value) {
    // Follow a value changed from outside (adjusting state to a prop during render).
    setShown(value);
    setText(value === null ? '' : formatTime(value));
  }

  const emit = (next: IsoTime | null): void => {
    setProblem(undefined);
    setText(next === null ? '' : formatTime(next));
    if (next !== value) onChange(next);
  };

  const commit = (): void => {
    if (text.trim() === '') {
      emit(null);
      return;
    }
    const time = parseTimeInput(text);
    if (time === undefined) setProblem(t('ui.timeField.invalid', { example: formatTime(EXAMPLE) }));
    else emit(time);
  };

  return (
    <FieldBase
      data-ui="time-field"
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error ?? problem}
      disabled={disabled}
      required={required}
      id={id}
    >
      {(control) => (
        <FieldInput
          {...control}
          value={text}
          autoComplete="off"
          inputMode="text"
          className={styles['input']}
          onChange={(event) => {
            setText(event.target.value);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') commit();
            else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              const from = parseTimeInput(text) ?? value ?? nowRounded(step);
              const typed = parseTimeInput(text) !== undefined || value !== null;
              emit(typed ? addMinutes(from, event.key === 'ArrowUp' ? step : -step) : from);
            }
          }}
        />
      )}
    </FieldBase>
  );
}
