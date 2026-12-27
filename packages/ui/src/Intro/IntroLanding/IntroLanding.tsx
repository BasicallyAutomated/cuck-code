/**
 * IntroLanding — where the intro's mark comes to rest: its children (the brand's mark or lockup) are hidden while an
 * IntroSequence's splash is up and fade in as it goes, so the eye is never drawn twice. Only a mark that was
 * waiting under the splash lands; one mounted later (another page, the intro skipped before it faded) simply
 * shows, so a remount never replays the arrival.
 */
import { useContext, useState } from 'react';
import type { IntroLandingProps } from '../../types.ts';
import { IntroContext, useIntroActive } from '../IntroSequence/intro-context.ts';
import styles from './IntroLanding.module.css';

export function IntroLanding({ children }: IntroLandingProps) {
  const active = useIntroActive();
  const faded = useContext(IntroContext);
  const [waited] = useState(active);
  const state = !waited ? undefined : active ? 'waiting' : faded ? 'landing' : undefined;
  return (
    <span className={styles['landing']} data-ui="intro-landing" data-state={state}>
      {children}
    </span>
  );
}
