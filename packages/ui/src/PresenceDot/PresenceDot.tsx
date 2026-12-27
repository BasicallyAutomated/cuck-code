/**
 * PresenceDot — a person's presence as a small mark whose SHAPE says the state as well as its colour: a filled
 * disc (online), a crescent (away), a disc with a bar knocked out (busy) and a hollow ring (offline). On its own it
 * is a named image ("Away"); `Avatar presence` draws the same glyph, decorative, and names it with the person.
 */
import { presenceLabel } from './presence.ts';
import type { Presence, PresenceDotProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import styles from './PresenceDot.module.css';

const DISC = 'M6 1a5 5 0 1 1 0 10a5 5 0 1 1 0-10z';

/** Each state's shape on a 12-unit grid, all filled (even-odd cuts the holes), so forced colours keep them. */
const SHAPES: Readonly<Record<Presence, string>> = {
  online: DISC,
  // The disc with a circle bitten out of its top end: a crescent moon.
  away: 'M5.83 1A5 5 0 1 0 11 6.17A3.75 3.75 0 0 1 5.83 1z',
  // The disc with a rounded bar knocked out: "do not disturb".
  busy: `${DISC}M4 5h4a1 1 0 0 1 0 2h-4a1 1 0 0 1 0-2z`,
  // A ring: the disc minus a smaller one.
  offline: `${DISC}M6 2.75a3.25 3.25 0 1 0 0 6.5a3.25 3.25 0 1 0 0-6.5z`,
};

/** The glyph alone (decorative), shared with Avatar: it fills its box, in the state's ink. */
export function PresenceGlyph({ presence }: { readonly presence: Presence }) {
  return (
    <svg
      viewBox="0 0 12 12"
      aria-hidden="true"
      focusable="false"
      data-ui="presence-dot"
      data-presence={presence}
      className={cx(styles['glyph'], styles[presence])}
    >
      <path d={SHAPES[presence]} fillRule="evenodd" />
    </svg>
  );
}

export function PresenceDot({ presence, size = 'md' }: PresenceDotProps) {
  return (
    <span role="img" aria-label={presenceLabel(presence)} className={cx(styles['dot'], styles[size])}>
      <PresenceGlyph presence={presence} />
    </span>
  );
}
