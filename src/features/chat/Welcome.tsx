/**
 * The new-conversation welcome: the wordmark (the mark as the O of CODE, the brand's large appearance), the
 * invitation (a level-2 heading under the page h1) and one line of encouragement. Shown on /chat and in an open conversation that has no messages yet;
 * the composer sits right under it (see `.welcome` in chat.module.css), so the screen reads as one centred group.
 *
 * The art is decorative: the heading says what the screen is, and the app is already named in the shell. A short
 * page (a small window, a phone on its side, zoomed text) leaves it out, so the composer stays within reach.
 */
import { useCopy } from '../../copy/index.ts';
import { Heading, IntroLanding, Text, Wordmark } from '@cuckcode/ui';
import styles from './chat.module.css';

export interface WelcomeProps {
  /** A short page: words only, without the wordmark. */
  readonly short: boolean;
}

export function Welcome({ short }: WelcomeProps) {
  const t = useCopy();
  return (
    <div className={short ? styles['hero-short'] : styles['hero']}>
      {short ? null : (
        <span className={styles['hero-mark']}>
          {/* On a start that plays the app's intro, the mark fades in here as the splash goes (never drawn twice). */}
          <IntroLanding>
            <Wordmark size="lg" decorative />
          </IntroLanding>
        </span>
      )}
      <div className={styles['hero-title']}>
        <Heading level={2} size="3xl" weight="medium">
          {t('chat.welcome.title')}
        </Heading>
      </div>
      <div className={styles['hero-body']}>
        <Text as="p" tone="muted">
          {t('chat.welcome.body')}
        </Text>
      </div>
    </div>
  );
}
