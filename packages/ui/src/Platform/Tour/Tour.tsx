/**
 * Tour — coach marks over the page: the `coachmark` Popout preset (../../Popout/presets.ts). Each step's popup
 * (Popout's popover engine core, non-modal, no trigger of its own) is anchored to the element inside the step's TourAnchor, with the shared FloatingArrow pointing at it, and holds a
 * TourStepCard. The steps shown are those whose anchor is on the page when the tour opens (a switched-off
 * capability or another layout leaves a step out).
 *
 * Keyboard: focus moves to Next (Done) on every step; Tab reaches Back and Skip; Escape skips. Clicks elsewhere do
 * not end it (the page stays usable beside it). When it ends, focus goes back where it was before it opened.
 * The popup is a `dialog` named by the step's title and described as part of the tour (`label`).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { TourProps, TourStep } from '../../types.ts';
import type { OverlaySide } from '../../Overlay/placement.ts';
import { COACHMARK_PRESET } from '../../Popout/preset-base.ts';
import { PopoverEngine } from '../../Popout/PopoverEngine.tsx';
import { findTourAnchor } from '../TourAnchor/anchor.ts';
import { TourStepCard } from '../TourStepCard/TourStepCard.tsx';
import styles from './Tour.module.css';

/** The coach-mark preset; each step picks its side. */
const PRESET = COACHMARK_PRESET;
const SIDES: Readonly<Record<NonNullable<TourStep['side']>, OverlaySide>> = {
  top: 'top',
  bottom: 'bottom',
  'inline-start': 'start',
  'inline-end': 'end',
};

export function Tour({ label, steps, open, onClose }: TourProps) {
  const titleId = useId();
  const nextRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [shown, setShown] = useState<readonly TourStep[] | null>(null);
  const [index, setIndex] = useState(0);

  if (!open && shown !== null) setShown(null);

  // Which steps can show: decided once per opening, from the anchors on the page after it has rendered (the next
  // frame, so anchors mounted with the tour count). Where focus was is kept, to give it back at the end.
  useLayoutEffect(() => {
    if (!open) return undefined;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() => {
      setIndex(0);
      setShown(steps.filter((step) => findTourAnchor(step.anchor) !== null));
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [open, steps]);

  const step = shown?.[index];
  const anchor = step === undefined ? null : findTourAnchor(step.anchor);

  useEffect(() => {
    if (anchor === null) return;
    anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    nextRef.current?.focus();
  }, [anchor]);

  const close = (reason: 'completed' | 'skipped'): void => {
    const target = returnFocus.current;
    onClose(reason);
    if (target?.isConnected === true) target.focus();
  };

  if (!open || step === undefined || anchor === null) return null;
  return (
    <PopoverEngine
      config={{ ...PRESET, placement: { ...PRESET.placement, side: SIDES[step.side ?? 'bottom'] } }}
      open
      onOpenChange={(next) => {
        // The coach-mark preset lets only Escape through (outside presses and focus leaving keep it).
        if (!next) close('skipped');
      }}
      anchor={anchor}
      initialFocus={nextRef}
      finalFocus={false}
      popupClassName={styles['popup']}
      roleDescription={label}
      labelledBy={titleId}
    >
      <TourStepCard
        title={step.title}
        body={step.body}
        index={index}
        count={shown?.length ?? 0}
        titleId={titleId}
        nextRef={nextRef}
        onNext={() => {
          if (index >= (shown?.length ?? 0) - 1) close('completed');
          else setIndex(index + 1);
        }}
        onBack={() => {
          setIndex(Math.max(0, index - 1));
        }}
        onSkip={() => {
          close('skipped');
        }}
      />
    </PopoverEngine>
  );
}
