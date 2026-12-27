/**
 * SourcesProgressCard — a research-shaped run while it works: what it researches, the step it is on, how many
 * sources it has read (of how many it plans), each source with its state, and Stop. A quiet bordered card in a
 * reply (like PartCard), its status in words. The sources are external links (they open in the browser).
 */
import { t } from '../../adapters/strings.ts';
import type { SourcesProgressCardProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { pluralForm } from '../../lib/count.ts';
import { Link } from '../../Link/Link.tsx';
import { ProgressBar } from '../../ProgressBar/ProgressBar.tsx';
import { StatusIndicator } from '../../StatusIndicator/StatusIndicator.tsx';
import { Text } from '../../Text/Text.tsx';
import type { Tone } from '../../types.ts';
import { dataText } from '../../Approval/text.ts';
import styles from './SourcesProgressCard.module.css';

const RUN_TONES = {
  running: 'accent',
  done: 'success',
  cancelled: 'neutral',
  failed: 'danger',
} as const satisfies Record<SourcesProgressCardProps['status'], Tone>;

const SOURCE_TONES = {
  queued: 'neutral',
  reading: 'accent',
  read: 'success',
  skipped: 'neutral',
} as const satisfies Record<SourcesProgressCardProps['sources'][number]['status'], Tone>;

export function SourcesProgressCard({
  title,
  step,
  status,
  sources,
  sourcesPlanned,
  onStop,
}: SourcesProgressCardProps) {
  const read = sources.filter((source) => source.status === 'read').length;
  const running = status === 'running';
  const valueText =
    sourcesPlanned === null
      ? t(`ui.approval.sources.read.${pluralForm(read)}`, { count: read })
      : t('ui.approval.sources.readOf', { read, planned: sourcesPlanned });
  const value =
    sourcesPlanned === null || sourcesPlanned === 0 ? (running ? null : 100) : (read / sourcesPlanned) * 100;
  return (
    <div
      role="group"
      aria-label={t('ui.approval.cardName', { kind: t('ui.approval.sources.kind'), title })}
      className={styles['card']}
      data-ui="sources-progress-card"
      data-status={status}
    >
      <div className={styles['header']}>
        <span className={styles['icon']} aria-hidden="true">
          <Icon name="search" size="sm" />
        </span>
        <span className={styles['title']}>
          <span className={styles['kind']}>{t('ui.approval.sources.kind')}</span>
          <span className={styles['subject']}>{title}</span>
        </span>
        <span className={styles['status']}>
          <StatusIndicator tone={RUN_TONES[status]}>{t(`ui.approval.sources.run.${status}`)}</StatusIndicator>
        </span>
      </div>
      {step === '' ? null : (
        <Text as="p" size="sm" tone="muted">
          {dataText(step)}
        </Text>
      )}
      <ProgressBar label={t('ui.approval.sources.list')} hideLabel value={value} valueText={valueText} size="sm" />
      {sources.length === 0 ? null : (
        <ul className={styles['sources']} aria-label={t('ui.approval.sources.list')}>
          {sources.map((source) => (
            <li key={source.id} className={styles['source']}>
              <span className={styles['source-title']}>
                <Link to={source.url} external>
                  {dataText(source.title)}
                </Link>
              </span>
              <StatusIndicator tone={SOURCE_TONES[source.status]}>
                {t(`ui.approval.sources.status.${source.status}`)}
              </StatusIndicator>
            </li>
          ))}
        </ul>
      )}
      {running && onStop !== undefined ? (
        <span>
          <Button size="sm" variant="secondary" icon="stop" onClick={onStop}>
            {t('ui.approval.sources.stop')}
          </Button>
        </span>
      ) : null}
    </div>
  );
}
