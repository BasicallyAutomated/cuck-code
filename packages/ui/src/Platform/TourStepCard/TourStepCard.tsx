/**
 * TourStepCard — one coach mark's content: "Step 2 of 4", the title, the text, then Skip tour at the start and
 * Back / Next (Done on the last step) at the end. Content only (no surface of its own beyond its padding):
 * `Tour` hosts it in an anchored popup.
 */
import { t } from '../../adapters/strings.ts';
import type { TourStepCardProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { formatCount } from '../../lib/count.ts';
import styles from './TourStepCard.module.css';

export function TourStepCard({
  title,
  body,
  index,
  count,
  onNext,
  onBack,
  onSkip,
  titleId,
  nextRef,
}: TourStepCardProps) {
  const last = index >= count - 1;
  return (
    <div className={styles['tour-step-card']} data-ui="tour-step-card">
      <p className={styles['progress']}>
        {t('ui.tour.step', { index: formatCount(index + 1), count: formatCount(count) })}
      </p>
      <p className={styles['title']} {...(titleId === undefined ? {} : { id: titleId })}>
        {title}
      </p>
      <p className={styles['body']}>{body}</p>
      <div className={styles['actions']}>
        {last ? (
          <span />
        ) : (
          <Button size="sm" variant="ghost" onClick={onSkip}>
            {t('ui.tour.skip')}
          </Button>
        )}
        <div className={styles['steps']}>
          {index > 0 && onBack !== undefined ? (
            <Button size="sm" variant="secondary" onClick={onBack}>
              {t('ui.tour.back')}
            </Button>
          ) : null}
          <Button size="sm" variant="primary" onClick={onNext} {...(nextRef === undefined ? {} : { ref: nextRef })}>
            {last ? t('ui.tour.done') : t('ui.tour.next')}
          </Button>
        </div>
      </div>
    </div>
  );
}
