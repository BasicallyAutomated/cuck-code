/**
 * IntroSequence — the app's opening. While `ready` is false an `IntroSplash` covers its children (the brand
 * background, the mark centred). When `ready` turns true the splash fades away (about 200 ms, all CSS) and the UI
 * underneath is simply there; an `IntroLanding` on the first page fades its mark in as the splash goes.
 * The splash stops taking pointer input the moment it starts leaving, and any key or pointer press skips straight
 * to the UI, so the intro never delays interactivity. `onFinish` runs once (finished or skipped).
 *
 * A page inside it can hold the fade past `ready` until its own first content is there (`useIntroHold`), for at
 * most `INTRO_HOLD_CAP_MS` after `ready`, so a page that never gets ready never keeps the splash up.
 *
 * The sequence is over when the splash's fade ends (its `animationend`), so no timer duplicates a CSS duration.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { IntroPhase, IntroSequenceProps } from '../../types.ts';
import { IntroSplash } from '../IntroSplash/IntroSplash.tsx';
import { IntroActiveContext, IntroContext, IntroHoldContext, INTRO_END } from './intro-context.ts';
import styles from './IntroSequence.module.css';

/** How long after `ready` a page's hold (`useIntroHold`) may keep the splash up. */
export const INTRO_HOLD_CAP_MS = 3_000;

export function IntroSequence({ ready, onFinish, children }: IntroSequenceProps) {
  const [phase, setPhase] = useState<IntroPhase>('splash');
  const [animate, setAnimate] = useState(false);
  const finished = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const onFinishRef = useRef(onFinish);
  useEffect(() => {
    onFinishRef.current = onFinish;
  });

  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    setPhase('done');
    onFinishRef.current?.();
  }, []);

  // Holds from the pages inside (useIntroHold): a count in a ref (registered in their layout effects, before the
  // fade effect below runs) and a tick that re-runs that effect when one is released.
  const holds = useRef(0);
  const [released, setReleased] = useState(0);
  const [capped, setCapped] = useState(false);
  const hold = useCallback(() => {
    holds.current += 1;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      holds.current -= 1;
      setReleased((count) => count + 1);
    };
  }, []);

  useEffect(() => {
    if (!ready || phase !== 'splash') return;
    if (holds.current > 0 && !capped) return;
    setPhase('leaving');
    setAnimate(true);
  }, [ready, phase, released, capped]);

  useEffect(() => {
    if (!ready || phase !== 'splash') return undefined;
    const timer = window.setTimeout(() => {
      setCapped(true);
    }, INTRO_HOLD_CAP_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [ready, phase]);

  useEffect(() => {
    if (phase === 'done') return undefined;
    const options = { capture: true, passive: true } as const;
    window.addEventListener('keydown', finish, options);
    window.addEventListener('pointerdown', finish, options);
    return () => {
      window.removeEventListener('keydown', finish, options);
      window.removeEventListener('pointerdown', finish, options);
    };
  }, [phase, finish]);

  useEffect(() => {
    const element = root.current;
    if (phase !== 'leaving' || element === null) return undefined;
    const onEnd = (event: Event) => {
      if (event.target instanceof Element && event.target.hasAttribute(INTRO_END)) finish();
    };
    element.addEventListener('animationend', onEnd);
    return () => {
      element.removeEventListener('animationend', onEnd);
    };
  }, [phase, finish]);

  return (
    <IntroContext value={animate}>
      <IntroActiveContext value={phase !== 'done'}>
        <IntroHoldContext value={phase === 'splash' ? hold : null}>
          <div ref={root} className={styles['sequence']} data-ui="intro-sequence" data-phase={phase}>
            {children}
            {phase !== 'done' && <IntroSplash phase={phase} />}
          </div>
        </IntroHoldContext>
      </IntroActiveContext>
    </IntroContext>
  );
}
