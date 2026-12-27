/**
 * IntroSplash — the intro's brand screen: the background colour edge to edge with the brand centred and still. With
 * a wordmark installed it is the large wordmark ('Cuck' + 'CODE', the tag eye as the O where the brand's
 * `wordmark.eyeO` allows it, else the mark before the words), the same size as the welcome screen's, which takes over
 * from it; without one, the mark alone, sized to the window (a fifth of its shorter side, between 6 and 12 rem).
 * `leaving` fades the whole screen away (the base duration, about 200 ms), and the fade's end is the sequence's end
 * (`data-intro-end`). Decorative: the UI it covers carries the names and the loading announcements.
 */
import type { IntroSplashProps } from '../../types.ts';
import { kitBrand } from '../../adapters/brand.ts';
import { BrandMark } from '../../BrandMark/BrandMark.tsx';
import { Wordmark } from '../../Wordmark/Wordmark.tsx';
import { INTRO_END } from '../IntroSequence/intro-context.ts';
import styles from './IntroSplash.module.css';

export function IntroSplash({ phase }: IntroSplashProps) {
  const lockup = kitBrand().wordmark !== undefined;
  return (
    <div
      className={styles['splash']}
      data-ui="intro-splash"
      data-phase={phase}
      aria-hidden="true"
      {...{ [INTRO_END]: '' }}
    >
      {lockup ? (
        <Wordmark size="lg" decorative />
      ) : (
        <div className={styles['mark']}>
          <BrandMark size="fill" decorative />
        </div>
      )}
    </div>
  );
}
