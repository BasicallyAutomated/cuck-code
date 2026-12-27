/**
 * WhenPicker — pick a moment (WhenPickerProps): a popover (PopoverSurface on Base UI's Popover) opened by a button,
 * holding the ready-made times (each a button with its weekday and time), and a date and a time of the user's own,
 * checked to be in the future and before `max`. A choice closes the popover and focus returns to the trigger.
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import { useId, useState } from 'react';
import { t } from '../adapters/strings.ts';
import type { WhenPickerProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { DatePicker } from '../DatePicker/DatePicker.tsx';
import { Divider } from '../Divider/Divider.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { compareDates, parseIsoDate, parseIsoTime, todayIso } from '../lib/dates.ts';
import { formatInstant } from '../lib/instant-format.ts';
import { PopoverSurface } from '../Popover/Popover.tsx';
import { TimeField } from '../TimeField/TimeField.tsx';
import styles from './WhenPicker.module.css';

/** The local moment of a date and a time of day, as an ISO timestamp (undefined when either is unreadable). */
function moment(date: string, time: string): Date | undefined {
  const day = parseIsoDate(date);
  const clock = parseIsoTime(time);
  if (day === undefined || clock === undefined) return undefined;
  return new Date(day.year, day.month - 1, day.day, clock.hour, clock.minute, 0, 0);
}

export function WhenPicker({
  trigger,
  title,
  presets,
  onPick,
  min,
  max,
  confirmLabel,
  clear,
  disabled = false,
  now,
}: WhenPickerProps) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>('08:00');
  const [error, setError] = useState<ReturnType<typeof t> | undefined>(undefined);
  const idPrefix = useId();
  const today = todayIso(now);

  const pick = (at: string): void => {
    onPick(at);
    setOpen(false);
  };

  const confirm = (): void => {
    const chosen = date === null || time === null ? undefined : moment(date, time);
    const reference = now ?? new Date();
    if (chosen === undefined) setError(t('ui.whenPicker.incomplete'));
    else if (chosen.getTime() <= reference.getTime()) setError(t('ui.whenPicker.past'));
    else if (max !== undefined && date !== null && compareDates(date, max) > 0) setError(t('ui.whenPicker.tooLate'));
    else {
      setError(undefined);
      pick(chosen.toISOString());
    }
  };

  const triggerElement =
    trigger.icon !== undefined ? (
      <IconButton icon={trigger.icon} label={trigger.label} variant="ghost" size="sm" disabled={disabled} />
    ) : (
      <Button variant="secondary" size="sm" disabled={disabled}>
        {trigger.label}
      </Button>
    );

  return (
    <BasePopover.Root open={open} onOpenChange={setOpen}>
      <BasePopover.Trigger render={triggerElement} />
      <PopoverSurface title={title ?? trigger.label} data-ui="when-picker">
        <div className={styles['panel']}>
          {clear === undefined ? null : (
            <Button
              variant="ghost"
              size="sm"
              align="start"
              fullWidth
              icon="close"
              onClick={() => {
                clear.onSelect();
                setOpen(false);
              }}
            >
              {clear.label}
            </Button>
          )}
          {presets.length === 0 ? null : (
            <ul className={styles['presets']} aria-label={t('ui.whenPicker.presets')}>
              {presets.map((preset) => (
                <li key={preset.id}>
                  <Button
                    variant="ghost"
                    size="sm"
                    align="start"
                    fullWidth
                    onClick={() => {
                      pick(preset.at);
                    }}
                  >
                    {t('ui.whenPicker.preset', { label: preset.label, time: formatInstant(preset.at, 'weekdayTime') })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Divider />
          <div className={styles['custom']} role="group" aria-label={t('ui.whenPicker.custom')}>
            <DatePicker
              id={`${idPrefix}-date`}
              label={t('ui.whenPicker.date')}
              value={date}
              onChange={(next) => {
                setDate(next);
                setError(undefined);
              }}
              min={min ?? today}
              {...(max === undefined ? {} : { max })}
              today={today}
            />
            <TimeField
              id={`${idPrefix}-time`}
              label={t('ui.whenPicker.time')}
              value={time}
              onChange={(next) => {
                setTime(next);
                setError(undefined);
              }}
              {...(error === undefined ? {} : { error })}
            />
            <Button variant="primary" size="sm" onClick={confirm}>
              {confirmLabel}
            </Button>
          </div>
        </div>
      </PopoverSurface>
    </BasePopover.Root>
  );
}
