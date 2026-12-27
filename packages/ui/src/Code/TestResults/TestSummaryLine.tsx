/**
 * TestSummaryLine — a test run's counts in one line: the run's status in words (StatusIndicator, its dot toned), then
 * how many passed, failed and were skipped (each with its icon; failed and skipped only when there are any) and how
 * long it took. A list of facts, like MetaLine; it wraps rather than truncating.
 */
import { t } from '../../adapters/strings.ts';
import type { IconName, TestRunStatus, TestSummaryLineProps, Tone } from '../../types.ts';
import { formatElapsedMs } from '../../Chart/format.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { formatCount } from '../../lib/count.ts';
import { StatusIndicator } from '../../StatusIndicator/StatusIndicator.tsx';
import styles from './TestResults.module.css';

const TEST_RUN_TONES: Readonly<Record<'running' | TestRunStatus, Tone>> = {
  running: 'accent',
  passed: 'success',
  failed: 'danger',
  error: 'danger',
  cancelled: 'neutral',
  timed_out: 'warning',
};

interface Fact {
  readonly id: string;
  readonly icon: IconName;
  readonly tone: Tone;
  readonly text: string;
}

export function TestSummaryLine({ status, summary }: TestSummaryLineProps) {
  const facts: Fact[] = [
    {
      id: 'passed',
      icon: 'success',
      tone: 'success',
      text: t('ui.code.tree.tests.passed', { count: formatCount(summary.passed) }),
    },
    ...(summary.failed > 0
      ? [
          {
            id: 'failed',
            icon: 'error' as const,
            tone: 'danger' as const,
            text: t('ui.code.tree.tests.failed', { count: formatCount(summary.failed) }),
          },
        ]
      : []),
    ...(summary.skipped > 0
      ? [
          {
            id: 'skipped',
            icon: 'minus' as const,
            tone: 'neutral' as const,
            text: t('ui.code.tree.tests.skipped', { count: formatCount(summary.skipped) }),
          },
        ]
      : []),
  ];
  return (
    <ul className={styles['summary']} aria-label={t('ui.code.tree.tests.summary')} data-ui="test-summary-line">
      <li className={styles['fact']}>
        <StatusIndicator tone={TEST_RUN_TONES[status]}>{t(`ui.code.tree.tests.status.${status}`)}</StatusIndicator>
      </li>
      {facts.map((fact) => (
        <li key={fact.id} className={styles['fact']}>
          <span className={cx(styles['fact-icon'], styles[fact.tone])}>
            <Icon name={fact.icon} size="sm" />
          </span>
          {fact.text}
        </li>
      ))}
      {summary.durationMs > 0 ? (
        <li className={cx(styles['fact'], styles['duration'])}>{formatElapsedMs(summary.durationMs)}</li>
      ) : null}
    </ul>
  );
}
