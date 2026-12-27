/**
 * Popover — non-modal floating content anchored to a trigger (IconButton with `trigger.icon`, else Button; a rail
 * NavAction with `appearance: 'rail'`, whose popup then opens beside the rail). It is the `popover` Popout preset
 * (../Popout/presets.ts) on Popout's popover engine core (../Popout/PopoverEngine.tsx): Escape and outside clicks close it and focus returns to the
 * trigger; an explicit Close button serves touch and screen-reader users. Positioned by the shared placement, with
 * the shared FloatingArrow. The popup is a `role="dialog"`, always named: by `title` when given, otherwise by the
 * trigger's label. Anything more (other triggers, sizes, actions, pinning, a phone sheet) is `<Popout>`.
 *
 * PopoverSurface is the popup itself (portal, positioner, header with Close, body, arrow) for library composites
 * whose trigger is not a button of their own (the schedule views' events): they render it inside their own
 * Base UI Popover.Root.
 */
import type { ReactNode, RefObject } from 'react';
import type { MentionAnchor, PopoutConfig, PopoverProps } from '../types.ts';
import { Button } from '../Button/Button.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { NavAction } from '../NavAction/NavAction.tsx';
import { POPOVER_PRESET } from '../Popout/preset-base.ts';
import { PopoverEngine } from '../Popout/PopoverEngine.tsx';
import { PopoutSurface } from '../Popout/PopoutSurface.tsx';

const PRESET: PopoutConfig = POPOVER_PRESET;
/** A rail trigger's popup opens beside the rail, toward the page, aligned to its end. */
const BESIDE: PopoutConfig = { ...PRESET, placement: { side: 'end', align: 'end' } };

export interface PopoverSurfaceProps {
  /** The visible title (copy or data, e.g. an event's title); it names the popup. */
  readonly title?: ReactNode;
  /** Names the popup when there is no title. */
  readonly label?: string;
  readonly children: ReactNode;
  /** `data-ui` stamp of the popup. */
  readonly 'data-ui'?: string;
  /** Opens beside the trigger toward the page, aligned to its end (a rail trigger), instead of below it. */
  readonly beside?: boolean;
  /** Anchors it to this element or box instead of the trigger (a popup with no trigger: a selection in text). */
  readonly anchor?: MentionAnchor;
  /** Takes focus on open (default: the popup's first focusable element). */
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** Where focus goes on close: false leaves it to the caller (default: back to the trigger). */
  readonly finalFocus?: false;
}

export function PopoverSurface({
  title,
  label,
  children,
  'data-ui': ui = PRESET.ui,
  beside = false,
  anchor,
  initialFocus,
  finalFocus,
}: PopoverSurfaceProps) {
  const base = beside ? BESIDE : PRESET;
  return (
    <PopoutSurface
      config={ui === base.ui ? base : { ...base, ui }}
      title={title}
      label={label}
      anchor={anchor}
      initialFocus={initialFocus}
      finalFocus={finalFocus}
    >
      {children}
    </PopoutSurface>
  );
}

export function Popover({ trigger, title, children, open, onOpenChange }: PopoverProps) {
  const rail = trigger.appearance === 'rail' && trigger.icon !== undefined;
  const badge = trigger.badge === undefined ? {} : { badge: trigger.badge };
  const triggerElement = rail ? (
    <NavAction
      placement="rail"
      icon={trigger.icon}
      label={trigger.railLabel ?? trigger.label}
      accessibleLabel={trigger.label}
      {...badge}
    />
  ) : trigger.icon !== undefined ? (
    <IconButton
      icon={trigger.icon}
      label={trigger.label}
      {...badge}
      {...(trigger.variant === undefined ? {} : { variant: trigger.variant })}
    />
  ) : (
    <Button variant="secondary">{trigger.label}</Button>
  );
  return (
    <PopoverEngine
      config={rail ? BESIDE : PRESET}
      trigger={triggerElement}
      title={title}
      label={trigger.label}
      open={open}
      onOpenChange={onOpenChange}
    >
      {children}
    </PopoverEngine>
  );
}
