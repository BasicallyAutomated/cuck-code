/**
 * StepList — an ordered list of a plan's steps: a mark per status (an icon, a spinner while running) and the status
 * in words after the title, so no state relies on colour or shape alone. The running step is `aria-current="step"`.
 */
import { t } from '../adapters/strings.ts';
import type { IconName, StepListProps, StepStatus } from '../types.ts';
import { formatMessageTime } from '../Chat/format.ts';
import { Icon } from '../Icon/Icon.tsx';
import { Spinner } from '../Spinner/Spinner.tsx';
import { cx } from '../lib/cx.ts';
import styles from './StepList.module.css';

const MARKS: Readonly<Record<Exclude<StepStatus, 'running'>, IconName>> = {
  pending: 'clock',
  done: 'success',
  failed: 'error',
  skipped: 'minus',
};

export function StepList({ label, steps }: StepListProps) {
  return (
    <ol aria-label={label} className={styles['step-list']} data-ui="step-list">
      {steps.map((step) => (
        <li
          key={step.id}
          className={cx(styles['step'], styles[step.status])}
          {...(step.status === 'running' ? { 'aria-current': 'step' as const } : {})}
        >
          <span className={styles['mark']} aria-hidden="true">
            {step.status === 'running' ? <Spinner size="sm" /> : <Icon name={MARKS[step.status]} size="sm" />}
          </span>
          <span className={styles['text']}>
            <span className={styles['title']}>{step.title}</span>
            <span className={styles['state']}>
              {t(`ui.steps.status.${step.status}`)}
              {step.time === undefined ? null : (
                <>
                  <span aria-hidden="true">{` ${t('ui.metaLine.separator')} `}</span>
                  <time dateTime={step.time}>{formatMessageTime(step.time)}</time>
                </>
              )}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}
