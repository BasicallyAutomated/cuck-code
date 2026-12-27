/**
 * The subagent timeline (A2b.11; DESIGN § Subagents you can see › Timeline view): one swimlane per subagent over
 * time, showing when each ran, waited and finished and where parallel work overlapped (most useful for long runs and
 * best-of-N). Nested subagents are indented under the one that started them. Each lane is a track on the one
 * shared clock; a segment's place is written through the CSSOM (`--_from`, `--_width`; a style attribute in markup
 * is what the CSP refuses). A waiting segment is drawn thinner and an end as a cap, so the states read by shape as
 * well as colour, and each segment names its state and times in words. Draws from data only (./TimelineView.tsx loads it); its four states are loading, error, empty and
 * populated. In the compact layout each lane goes under its name.
 */
import type { ApiErrorBody } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useCallback } from 'react';
import { EmptyState, ErrorState, Skeleton, Text, VisuallyHidden } from '@cuckcode/ui';
import {
  elapsed,
  peakRunning,
  span,
  treeRows,
  type CrewHistory,
  type Segment,
  type SegmentState,
  type TimelineMember,
} from './history.ts';
import styles from './Timeline.module.css';

export type TimelineState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: ApiErrorBody; readonly onRetry: () => void }
  | {
      readonly kind: 'ready';
      readonly members: readonly TimelineMember[];
      readonly history: CrewHistory;
      readonly now: number;
    };

const STATES: readonly SegmentState[] = ['running', 'waiting', 'done', 'failed', 'stopped'];
const DEPTH = ['', 'depth1', 'depth2', 'depth3', 'depth4'] as const;

/** One segment, placed on the track as percentages of the clock. */
function Bar({ segment, from, width, words }: { segment: Segment; from: number; width: number; words: string }) {
  const place = useCallback(
    (node: HTMLSpanElement | null) => {
      node?.style.setProperty('--_from', `${String(from)}%`);
      node?.style.setProperty('--_width', `${String(width)}%`);
    },
    [from, width],
  );
  return (
    <span
      ref={place}
      className={`${styles['segment'] ?? ''} ${styles[segment.state] ?? ''}`}
      data-state={segment.state}
    >
      <VisuallyHidden>{words}</VisuallyHidden>
    </span>
  );
}

export function Timeline({ state }: { readonly state: TimelineState }) {
  const t = useCopy();
  if (state.kind === 'loading') {
    return (
      <div aria-busy="true" aria-label={t('code.timeline.loading')} data-ui="crew-timeline-loading">
        <Skeleton lines={6} />
      </div>
    );
  }
  if (state.kind === 'error') {
    return <ErrorState compact title={t('code.timeline.errorTitle')} error={state.error} onRetry={state.onRetry} />;
  }
  if (state.members.length === 0) {
    return (
      <EmptyState
        icon="clock"
        title={t('code.timeline.empty.title')}
        description={t('code.timeline.empty.description')}
      />
    );
  }
  const { history, now } = state;
  const clock = span(history, now);
  const length = clock.end - clock.start;
  const at = (ms: number): string => elapsed(ms - clock.start);
  const peak = peakRunning(history, now);
  const words = (segment: Segment): string =>
    t('code.timeline.segment', {
      state: t(`code.timeline.state.${segment.state}`),
      from: at(segment.from),
      to: at(segment.to ?? now),
    });
  return (
    <section className={styles['timeline']} aria-label={t('code.timeline.label')} data-ui="crew-timeline">
      <Text size="sm" tone="muted">
        {t('code.timeline.axis', { start: at(clock.start), end: at(clock.end) })}
        {peak > 1 ? ` · ${t(`code.timeline.overlap.${pluralForm(peak)}`, { count: formatCount(peak) })}` : ''}
      </Text>
      <ol className={styles['rows']}>
        {treeRows(state.members).map(({ member, depth }) => {
          const segments = history.get(member.subagentId) ?? [];
          return (
            <li
              key={member.subagentId}
              className={styles['row']}
              data-ui="timeline-row"
              data-depth={depth}
              data-subagent-id={member.subagentId}
            >
              <div className={`${styles['label'] ?? ''} ${styles[DEPTH[Math.min(depth, 4)] ?? ''] ?? ''}`}>
                <Text weight="semibold" truncate>
                  {member.title}
                </Text>
                <Text size="sm" tone="muted" truncate>
                  {member.role}
                </Text>
              </div>
              <div className={styles['track']}>
                {segments.map((segment, index) => (
                  <Bar
                    key={index}
                    segment={segment}
                    from={((segment.from - clock.start) / length) * 100}
                    width={(((segment.to ?? now) - segment.from) / length) * 100}
                    words={words(segment)}
                  />
                ))}
              </div>
            </li>
          );
        })}
      </ol>
      <ul className={styles['legend']} aria-label={t('code.timeline.legend')}>
        {STATES.map((key) => (
          <li key={key} className={styles['key']}>
            <span className={`${styles['swatch'] ?? ''} ${styles[key] ?? ''}`} aria-hidden="true" />
            <Text size="sm">{t(`code.timeline.state.${key}`)}</Text>
          </li>
        ))}
      </ul>
    </section>
  );
}
