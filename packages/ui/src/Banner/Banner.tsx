/**
 * Banner — a page-level message that stays while its situation lasts: a toned strip (the tone's soft fill, its
 * icon in the tone's ink, text in the regular ink) with a title, an optional description, an optional action and an
 * optional dismiss button. A named region (landmark) of the page, named by its title, so it can be found again.
 *
 * It does not announce itself by default (a banner present on arrival is read with the page). `announce` speaks
 * the title once when it mounts, politely, or assertively for the danger tone and the offline preset.
 *
 * Dismissing removes the dismiss button the user is on, so focus moves first to the page's main region (or its
 * focusable h1), never to <body>.
 */
import { useEffect, useId, useRef } from 'react';
import { t } from '../adapters/strings.ts';
import type { BannerProps, IconName, Tone } from '../types.ts';
import { announce as speak } from '../Announcer/store.ts';
import { Button } from '../Button/Button.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import styles from './Banner.module.css';

const TONE_ICON: Readonly<Record<Tone, IconName>> = {
  neutral: 'info',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'error',
};

/** Where focus goes when the banner leaves under it: the page's focusable h1, else its main region. */
function focusPage(from: HTMLElement): void {
  const main = from.closest('main') ?? document.querySelector('main');
  const target = main?.querySelector<HTMLElement>('h1[tabindex="-1"]') ?? main;
  if (target?.hasAttribute('tabindex') === true) target.focus();
}

export function Banner(props: BannerProps) {
  const { preset, action, secondaryAction, onDismiss, announce = false } = props;
  const offline = preset === 'offline';
  const title = props.title ?? t('ui.banner.offline.title');
  const description = props.description ?? (offline ? t('ui.banner.offline.description') : undefined);
  const tone: Tone = props.tone ?? (offline ? 'warning' : 'accent');
  const icon: IconName = props.icon ?? (offline ? 'offline' : TONE_ICON[tone]);
  const titleId = useId();
  const ref = useRef<HTMLElement>(null);

  const urgent = offline || tone === 'danger';
  // Once, on arrival: the title only (the description stays on screen to be read on demand).
  const spoken = useRef(false);
  useEffect(() => {
    if (!announce || spoken.current) return;
    spoken.current = true;
    speak(title, urgent ? 'assertive' : 'polite');
  }, [announce, title, urgent]);

  return (
    <section
      ref={ref}
      aria-labelledby={titleId}
      className={cx(styles['banner'], styles[tone])}
      data-ui="banner"
      data-preset={preset}
    >
      <div className={styles['message']}>
        <span className={styles['icon']}>
          <Icon name={icon} />
        </span>
        <div className={styles['content']}>
          <p id={titleId} className={styles['title']}>
            {title}
          </p>
          {description === undefined ? null : <p className={styles['description']}>{description}</p>}
        </div>
      </div>
      {action === undefined && secondaryAction === undefined && onDismiss === undefined ? null : (
        <div className={styles['actions']}>
          {action === undefined ? null : (
            <Button variant="secondary" size="sm" onClick={action.onClick}>
              {action.label}
            </Button>
          )}
          {secondaryAction === undefined ? null : (
            <Button variant="ghost" size="sm" onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </Button>
          )}
          {onDismiss === undefined ? null : (
            <IconButton
              icon="close"
              size="sm"
              label={t('ui.banner.dismiss')}
              onClick={() => {
                const element = ref.current;
                if (element?.contains(document.activeElement) === true) focusPage(element);
                onDismiss();
              }}
            />
          )}
        </div>
      )}
    </section>
  );
}
