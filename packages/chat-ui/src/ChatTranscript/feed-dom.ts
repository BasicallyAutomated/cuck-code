/**
 * What the transcript engine's keyed feed (the Chat tab's timeline, one-chat step 13c) reads from the DOM and from
 * the person's input: the gesture record that tells their scrolls from the engine's own, the scroller's handlers
 * (only for events of its own DOM), and the small DOM reads the follow, anchoring and focus code share.
 */
import type { FocusEvent, KeyboardEvent, PointerEvent, SyntheticEvent, TouchEvent, UIEvent, WheelEvent } from 'react';

/** Marks a feed row (an `<article>`): the engine's keys and focus find rows by it. */
export const TRANSCRIPT_ROW = 'data-transcript-row';

/** An upward scroll this soon after a pointerdown is a scrollbar drag (overlay scrollbars). */
export const POINTER_SCROLL_WINDOW_MS = 300;
/** A scroll this soon after wheel/touch/key/pointer input on the scroller is the user's own. */
export const USER_SCROLL_WINDOW_MS = 500;
/** Distance from the bottom (px) that still counts as "at the bottom". */
export const AT_BOTTOM_THRESHOLD = 24;

/** The user's latest input on the scroller, for gesture detection. */
export interface GestureState {
  touchY: number;
  pointerAt: number;
  /** A pointer is down on the scroller (released anywhere). */
  pointerHeld: boolean;
  /** Last wheel, touch, scrolling key or pointer input … */
  inputAt: number;
  /** … and the direction it asked for ('any': a scrollbar drag, or a key that does not say). */
  inputDirection: 'up' | 'down' | 'any';
  /** Lowest scrollTop of the current upward gesture: where the user has taken the view. */
  gestureTop: number;
  /**
   * Where the view last was, for telling a scroll event's direction: set by every scroll event, but also by every
   * input and every pin. Scroll events are coalesced into one per frame, so in a busy frame a pin and the gesture
   * after it arrive as ONE event: measured from the event before the pin, a scrollbar drag up from the bottom read
   * as a move down and never stopped the following (the view jumped back when the pointer was released).
   */
  scrollTop: number;
}

export const initialGesture = (): GestureState => ({
  touchY: 0,
  pointerAt: Number.NEGATIVE_INFINITY,
  pointerHeld: false,
  inputAt: Number.NEGATIVE_INFINITY,
  inputDirection: 'any',
  gestureTop: Number.POSITIVE_INFINITY,
  scrollTop: 0,
});

export interface ScrollerHandlers {
  readonly onWheel: (event: WheelEvent<HTMLDivElement>) => void;
  readonly onTouchStart: (event: TouchEvent<HTMLDivElement>) => void;
  readonly onTouchMove: (event: TouchEvent<HTMLDivElement>) => void;
  readonly onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  readonly onScroll: (event: UIEvent<HTMLDivElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly onFocus: (event: FocusEvent<HTMLDivElement>) => void;
  readonly onBlur: (event: FocusEvent<HTMLDivElement>) => void;
}

/**
 * The scroller's handlers, for events that happen in the scroller's own DOM only. React bubbles events from a
 * portal through its React parent, so a message's popups (its More menu, the reaction picker), which render in a
 * portal, would reach these handlers too: the menu item taking focus would read as "focus moved to older
 * content" and stop following (the view then fell behind when the thread pane opened from that menu), and arrow
 * keys or PageUp inside the menu would move through the feed. Those events are not the timeline's.
 */
export function ownEvents(handlers: ScrollerHandlers): ScrollerHandlers {
  const own =
    <E extends SyntheticEvent<HTMLDivElement>>(handler: (event: E) => void) =>
    (event: E): void => {
      if (event.target instanceof Node && !event.currentTarget.contains(event.target)) return;
      handler(event);
    };
  return {
    onWheel: own(handlers.onWheel),
    onTouchStart: own(handlers.onTouchStart),
    onTouchMove: own(handlers.onTouchMove),
    onPointerDown: own(handlers.onPointerDown),
    onScroll: own(handlers.onScroll),
    onKeyDown: own(handlers.onKeyDown),
    onFocus: own(handlers.onFocus),
    onBlur: own(handlers.onBlur),
  };
}

export const isNavigationKey = (key: string): boolean =>
  key === 'ArrowUp' || key === 'ArrowDown' || key === 'PageUp' || key === 'PageDown';

export const isEditable = (element: HTMLElement): boolean =>
  element.isContentEditable || element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;

/**
 * The feed an article belongs to, from the DOM rather than a ref: Virtuoso hands List a new `ref` callback on
 * every render, so React detaches and re-attaches the list's ref around each commit — after the rows' own
 * ref callbacks have run. A ref read from a row's ref callback would be null exactly then.
 */
export const feedOf = (article: HTMLElement): HTMLElement | null =>
  article.parentElement?.closest<HTMLElement>('[role="feed"]') ?? null;

/** Focus has nowhere meaningful to be (on <body>, or on a node that left the document). */
export const focusLost = (): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
};
