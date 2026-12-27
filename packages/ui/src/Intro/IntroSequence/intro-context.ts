/**
 * The intro's shared state: whether the fade is playing (true from the moment the splash starts leaving, so an
 * `IntroLanding` fades its mark in as the splash goes; false when the intro was skipped before it started, or
 * outside any intro), whether the splash is still up (`useIntroActive`), and the holds a page inside it puts on the
 * fade until its own first content is there (`useIntroHold`). `INTRO_END` marks the element whose animationend
 * ends the sequence.
 */
import { createContext, useContext, useLayoutEffect } from 'react';

export const IntroContext = createContext(false);

export const IntroActiveContext = createContext(false);

/**
 * True while an enclosing IntroSequence still shows its splash (waiting or leaving): something that would pop up
 * over the app on start (a tour, a prompt) waits for it. False outside an intro.
 */
export function useIntroActive(): boolean {
  return useContext(IntroActiveContext);
}

/** Registers one hold on the fade; the function it returns releases it (once). Null outside an intro. */
export type IntroHold = () => () => void;

export const IntroHoldContext = createContext<IntroHold | null>(null);

/**
 * While `pending` is true, an enclosing IntroSequence keeps its splash up after it is `ready` (the router has
 * loaded): a page whose first content needs its own data or fonts (the chat welcome the mark lands on) holds the
 * fade until that content is there, so it is drawn under the splash rather than after the flight. The hold is
 * capped by IntroSequence, so a page that never gets ready cannot keep the splash up. Registered in a layout
 * effect, before the sequence decides to fade in its passive one. A no-op outside an intro or once it is over.
 */
export function useIntroHold(pending: boolean): void {
  const hold = useContext(IntroHoldContext);
  useLayoutEffect(() => {
    if (!pending || hold === null) return undefined;
    return hold();
  }, [pending, hold]);
}

export const INTRO_END = 'data-intro-end';
