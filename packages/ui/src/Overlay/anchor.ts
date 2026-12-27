/**
 * Overlay anchors: what a floating overlay is positioned against. Any element (a button, a tab, a nav item, a table
 * cell, a graph node), a ref to one, a virtual box (a text range, a caret, a canvas region: anything with
 * `getBoundingClientRect`), a point (the pointer of a context-click), or a function returning one of those at
 * position time. `toPositionerAnchor` turns it into what Base UI's positioner takes.
 */
import type { RefObject } from 'react';
import type { OverlayAnchor, OverlayPoint, OverlayRect, VirtualAnchor } from '../types.ts';

export type { OverlayAnchor, OverlayPoint, OverlayRect, VirtualAnchor };

export type PositionerAnchor =
  Element | RefObject<Element | null> | VirtualAnchor | (() => Element | VirtualAnchor | null);

/** A virtual anchor for a fixed box (a selection's box, a cell measured once). */
export function anchorFromRect(rect: OverlayRect): VirtualAnchor {
  return { getBoundingClientRect: () => DOMRect.fromRect(rect) };
}

/** A virtual anchor of no size at a point (where a context-click or a long press happened). */
export function anchorFromPoint(point: OverlayPoint): VirtualAnchor {
  return anchorFromRect({ x: point.x, y: point.y, width: 0, height: 0 });
}

const isPoint = (anchor: OverlayAnchor): anchor is OverlayPoint =>
  typeof anchor === 'object' &&
  !('current' in anchor) &&
  !('getBoundingClientRect' in anchor) &&
  typeof (anchor as Partial<OverlayPoint>).x === 'number';

/** The anchor in the shape Base UI's positioner takes (a point becomes a virtual anchor). */
export function toPositionerAnchor(anchor: OverlayAnchor): PositionerAnchor {
  return isPoint(anchor) ? anchorFromPoint(anchor) : anchor;
}
