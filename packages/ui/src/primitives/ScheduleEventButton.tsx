/**
 * ScheduleEventButton — one event in a schedule view (TimeGrid block, all-day lane bar, MonthGrid chip, AgendaList
 * row): a Pressable named with the event's title and time range (Intl) that opens the caller's details in a
 * popover titled by the event. Without `renderDetails` it is plain content, named the same way for screen readers.
 *
 * Internal to packages/ui/src (it takes className/style for the composites' geometry; public props never do). The tone
 * paints a tint and an edge stripe (schedule-event.module.css); it is never the only way to tell events apart.
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { ScheduleEvent } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { eventName } from '../lib/schedule.ts';
import { PopoverSurface } from '../Popover/Popover.tsx';
import { Pressable } from './Pressable.tsx';
import hidden from './visually-hidden.module.css';
import styles from './schedule-event.module.css';

export type ScheduleEventShape = 'block' | 'bar' | 'chip' | 'row';

export interface ScheduleEventButtonProps {
  readonly event: ScheduleEvent;
  readonly renderDetails?: ((event: ScheduleEvent, close: () => void) => ReactNode) | undefined;
  readonly shape: ScheduleEventShape;
  /** The visible content (title, time, detail), laid out by the composite. */
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
  /** -1 keeps it out of the tab order (MonthGrid chips: the day cell is the keyboard route). */
  readonly tabIndex?: number | undefined;
  /** The event started before the shown piece, or goes on after it (squares that edge). */
  readonly continuesBefore?: boolean | undefined;
  readonly continuesAfter?: boolean | undefined;
  /** Too short for two lines: the time sits beside the title. */
  readonly short?: boolean | undefined;
  /** `data-ui` stamp of the composite's event. */
  readonly 'data-ui': string;
}

export function ScheduleEventButton({
  event,
  renderDetails,
  shape,
  children,
  className,
  style,
  tabIndex,
  continuesBefore = false,
  continuesAfter = false,
  short = false,
  'data-ui': ui,
}: ScheduleEventButtonProps) {
  const [open, setOpen] = useState(false);
  const name = eventName(event);
  const shared = {
    className: cx(styles['event'], styles[shape], className),
    style,
    'data-tone': event.tone ?? 'neutral',
    'data-continues-before': continuesBefore ? '' : undefined,
    'data-continues-after': continuesAfter ? '' : undefined,
    'data-short': short ? '' : undefined,
  };

  if (renderDetails === undefined) {
    return (
      <div {...shared} data-ui={ui}>
        <span className={hidden['visually-hidden']}>{name}</span>
        <span className={styles['content']} aria-hidden="true">
          {children}
        </span>
      </div>
    );
  }

  return (
    <BasePopover.Root open={open} onOpenChange={setOpen}>
      <BasePopover.Trigger
        render={
          <Pressable
            {...shared}
            appearance="bare"
            inset
            data-ui={ui}
            aria-label={name}
            {...(tabIndex === undefined ? {} : { tabIndex })}
          />
        }
      >
        <span className={styles['content']}>{children}</span>
      </BasePopover.Trigger>
      <PopoverSurface title={event.title} data-ui="schedule-event-details">
        {/* A component, so the details render only while the popup is mounted (not for every event). */}
        <Details
          render={() =>
            renderDetails(event, () => {
              setOpen(false);
            })
          }
        />
      </PopoverSurface>
    </BasePopover.Root>
  );
}

function Details({ render }: { readonly render: () => ReactNode }) {
  return render();
}
