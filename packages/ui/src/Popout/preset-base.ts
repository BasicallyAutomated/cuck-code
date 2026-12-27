/**
 * The base of every Popout preset and the presets the app's first screen needs (Popover's, Tooltip's, the tour's
 * coach mark), apart from the registry (./presets.ts), so the entry carries only these. The registry includes them
 * under the same names.
 */
import { ESCAPE_ONLY, LIGHT_DISMISS } from '../Overlay/dismiss.ts';
import type { PopoutConfig } from '../types.ts';

export const BASE: PopoutConfig = {
  engine: 'popover',
  triggers: ['click'],
  placement: {},
  arrow: true,
  size: 'auto',
  dismiss: LIGHT_DISMISS,
  initialFocus: true,
  returnFocus: true,
  closeButton: true,
  phone: 'sheet',
  pin: 'none',
  hoverDelay: 300,
  hoverCloseDelay: 150,
  longPressMs: 500,
  ui: 'popout',
};

/** Popover's: a click opens a small panel with a title and Close; stays anchored on phones. */
export const POPOVER_PRESET = { ...BASE, phone: 'popout', ui: 'popover' } as const satisfies PopoutConfig;

/** Tooltip's: a short text hint for a control that already has a name. */
export const TOOLTIP_PRESET = {
  ...BASE,
  engine: 'tooltip',
  triggers: ['hover', 'focus'],
  placement: { side: 'top' },
  closeButton: false,
  initialFocus: false,
  phone: 'popout',
  ui: 'tooltip',
} as const satisfies PopoutConfig;

/** A tour step (Tour shows the tours registry's steps, src/app/tours): opened by the program; only Escape ends it. */
export const COACHMARK_PRESET = {
  ...BASE,
  triggers: ['manual'],
  dismiss: ESCAPE_ONLY,
  returnFocus: false,
  closeButton: false,
  phone: 'popout',
  ui: 'tour',
} as const satisfies PopoutConfig;
