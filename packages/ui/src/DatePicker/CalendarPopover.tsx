/**
 * The calendar button of the date fields and the popover it opens (Base UI Popover: a non-modal dialog named by
 * the field's label; Escape or an outside click closes it and focus returns to the button). Opening moves focus to
 * the calendar's focused day, as the date picker dialog pattern does.
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import type { ReactNode } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import { FloatingArrow } from '../FloatingArrow/FloatingArrow.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import { popupSideOffset } from '../lib/tokens.ts';
import motion from '../primitives/popup-motion.module.css';
import styles from './DatePicker.module.css';

export interface CalendarPopoverProps {
  /** Names the popup (the field's label). */
  readonly label: CopyText;
  readonly triggerLabel: CopyText;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly disabled?: boolean | undefined;
  readonly children: ReactNode;
}

const focusedDay = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-ui="date-popover"] [data-focused-day]');

export function CalendarPopover({ label, triggerLabel, open, onOpenChange, disabled, children }: CalendarPopoverProps) {
  return (
    <BasePopover.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <BasePopover.Trigger
        disabled={disabled === true}
        render={<IconButton icon="calendar" label={triggerLabel} size="sm" disabled={disabled === true} />}
      />
      <BasePopover.Portal>
        <BasePopover.Positioner sideOffset={popupSideOffset} align="end" className={styles['positioner']}>
          <BasePopover.Popup
            className={cx(styles['popup'], motion['scale'], motion['exit'])}
            data-ui="date-popover"
            aria-label={label}
            initialFocus={focusedDay}
          >
            {children}
            <BasePopover.Arrow render={<FloatingArrow tone="raised" />} />
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
