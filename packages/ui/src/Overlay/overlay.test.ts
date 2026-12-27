/**
 * The overlay foundation's pure parts: anchors, placement, dismiss policies, the overlay stack and the blocking queue
 * (priority, then arrival order; a holder keeps the slot until it releases).
 */
import { describe, expect, it } from 'vitest';
import { anchorFromPoint, anchorFromRect, toPositionerAnchor } from './anchor.ts';
import { activeBlockingId, releaseBlocking, requestBlocking, waitingBlockingCount } from './blocking-queue.ts';
import { CONFIRM_DISMISS, LIGHT_DISMISS, MODAL_DISMISS, modalAllowsClose, popoutAllowsClose } from './dismiss.ts';
import { positionerProps } from './placement.ts';
import { getOverlayStack, isTopOverlay, pushOverlay } from './stack.ts';

describe('anchors', () => {
  it('turns a point into a zero-size virtual anchor and a rect into its box; elements pass through', () => {
    expect(anchorFromPoint({ x: 10, y: 20 }).getBoundingClientRect()).toMatchObject({
      x: 10,
      y: 20,
      width: 0,
      height: 0,
    });
    expect(anchorFromRect({ x: 1, y: 2, width: 3, height: 4 }).getBoundingClientRect()).toMatchObject({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
    const point = toPositionerAnchor({ x: 5, y: 6 });
    expect('getBoundingClientRect' in point && point.getBoundingClientRect().x).toBe(5);
    const element = document.createElement('button');
    expect(toPositionerAnchor(element)).toBe(element);
    const ref = { current: element };
    expect(toPositionerAnchor(ref)).toBe(ref);
  });
});

describe('placement', () => {
  it('maps logical sides and collision modes to the positioner, setting only what differs from its defaults', () => {
    expect(Object.keys(positionerProps())).toEqual(['sideOffset']);
    expect(positionerProps({ side: 'end', align: 'end' })).toMatchObject({ side: 'inline-end', align: 'end' });
    expect(positionerProps({ side: 'start' })).toMatchObject({ side: 'inline-start' });
    expect(positionerProps({ collision: 'flip-shift' }).collisionAvoidance).toEqual({
      side: 'flip',
      align: 'shift',
      fallbackAxisSide: 'none',
    });
  });
});

describe('dismiss policies', () => {
  it('light dismiss: outside and Escape close a popout, focus leaving does not; Close always does', () => {
    expect(popoutAllowsClose('outside-press', LIGHT_DISMISS)).toBe(true);
    expect(popoutAllowsClose('escape-key', LIGHT_DISMISS)).toBe(true);
    expect(popoutAllowsClose('focus-out', LIGHT_DISMISS)).toBe(false);
    expect(popoutAllowsClose('close-press', { outside: false, escape: false, blur: false })).toBe(true);
  });

  it('modal modes: any closes on everything, explicit only on Close, required on nothing but an action', () => {
    const reasons = ['escape-key', 'outside-press', 'close-press'] as const;
    expect(reasons.map((reason) => modalAllowsClose(reason, MODAL_DISMISS.any))).toEqual([true, true, true]);
    expect(reasons.map((reason) => modalAllowsClose(reason, MODAL_DISMISS.explicit))).toEqual([false, false, true]);
    expect(reasons.map((reason) => modalAllowsClose(reason, MODAL_DISMISS.required))).toEqual([false, false, false]);
    expect(MODAL_DISMISS.required.role).toBe('alertdialog');
    // A confirmation: Escape cancels, the backdrop does not.
    expect(modalAllowsClose('escape-key', CONFIRM_DISMISS)).toBe(true);
    expect(modalAllowsClose('outside-press', CONFIRM_DISMISS)).toBe(false);
  });
});

describe('overlay stack', () => {
  it('knows the top overlay, in the order they opened', () => {
    const first = pushOverlay('popout');
    const second = pushOverlay('panel');
    expect(isTopOverlay(second.id)).toBe(true);
    expect(isTopOverlay(first.id)).toBe(false);
    second.pop();
    expect(isTopOverlay(first.id)).toBe(true);
    first.pop();
    expect(getOverlayStack()).toEqual([]);
  });
});

describe('blocking queue', () => {
  it('shows one at a time: the first holds the slot; then the highest priority waiting, equal ones in order', () => {
    const first = requestBlocking('normal');
    const second = requestBlocking('normal');
    const urgent = requestBlocking('critical');
    const third = requestBlocking('normal');
    expect(activeBlockingId()).toBe(first);
    expect(waitingBlockingCount()).toBe(3);
    releaseBlocking(first);
    expect(activeBlockingId()).toBe(urgent);
    releaseBlocking(urgent);
    expect(activeBlockingId()).toBe(second);
    // Leaving the line while waiting is fine.
    releaseBlocking(third);
    releaseBlocking(second);
    expect(activeBlockingId()).toBe(0);
    expect(waitingBlockingCount()).toBe(0);
  });
});
