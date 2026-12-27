/**
 * Overlay placement: which side of the anchor, how it aligns, and what happens when it does not fit (flip to the
 * other side, shift along the edge, or both). Sides are logical (`start`/`end` follow the writing direction), so a
 * right-to-left page mirrors every placement with no extra code. `positionerProps` turns it into Base UI positioner
 * props; the gap to the anchor is the `--cc-space-2` token (popupSideOffset), read at position time, so 200% text and
 * a rebrand reach it.
 */
import { popupSideOffset } from '../lib/tokens.ts';
import type { OverlayAlign, OverlayCollision, OverlayPlacement, OverlaySide } from '../types.ts';

export type { OverlayAlign, OverlayCollision, OverlayPlacement, OverlaySide };

const SIDES = { top: 'top', bottom: 'bottom', start: 'inline-start', end: 'inline-end' } as const;

const COLLISIONS = {
  'flip-shift': { side: 'flip', align: 'shift', fallbackAxisSide: 'none' },
  flip: { side: 'flip', align: 'flip' },
  shift: { side: 'shift', align: 'shift' },
  none: { side: 'none', align: 'none' },
} as const;

/** Base UI positioner props for a placement (only what differs from Base UI's own defaults is set). */
export function positionerProps(placement: OverlayPlacement = {}) {
  return {
    sideOffset: popupSideOffset,
    ...(placement.side === undefined ? {} : { side: SIDES[placement.side] }),
    ...(placement.align === undefined ? {} : { align: placement.align }),
    ...(placement.collision === undefined ? {} : { collisionAvoidance: COLLISIONS[placement.collision] }),
  };
}
