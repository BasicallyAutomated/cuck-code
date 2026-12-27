/**
 * The live progress board (A2b.18; DESIGN § How this plan is tracked): one page per plan. Counts come from the plan
 * file (lines done, left and blocked per wave and per phase, never estimated); each lane shows its current step and
 * last activity, and a quiet one says so in words and a badge as well as a mark; each blocked line says what it waits
 * on; each open question is answerable here, which writes the answer into the plan. Draws from data only
 * (./ProgressView.tsx loads it); its states are loading, error, empty (no plan file) and populated. In the compact
 * layout the wave and phase counts stack.
 */
import { Badge, Heading, ProgressBar, Select, Text } from '@cuckcode/ui';
import type {
  ProgressBoard,
  ProgressCounts,
  ProgressGroup,
  ProgressQuestion,
  ProgressView,
} from '../../../../api/contract/index.ts';
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { agoOf, KNOWN_STATES, KNOWN_STATUSES, percentDone } from './progress-model.ts';
import styles from './Progress.module.css';
import { QuestionCard } from './QuestionCard.tsx';

export interface ProgressProps {
  readonly view: ProgressView;
  /** The question being answered now, if any. */
  readonly answering: string | null;
  readonly onSelectPlan: (path: string) => void;
  readonly onAnswer: (question: ProgressQuestion, optionIds: readonly string[], text: string | null) => void;
}

type Translate = ReturnType<typeof useCopy>;

function Groups({
  title,
  groups,
  nameOf,
}: {
  title: string;
  groups: readonly ProgressGroup[];
  nameOf: (key: string) => string;
}) {
  const t = useCopy();
  return (
    <section className={styles['section']} aria-label={title}>
      <Heading level={3} size="md">
        {title}
      </Heading>
      <ul className={styles['list']}>
        {groups.map((group) => (
          <li key={group.key} className={styles['item']} data-ui="progress-group" data-key={group.key}>
            <ProgressBar
              label={t('progress.group.bar', { name: nameOf(group.key) })}
              value={group.counts.done}
              max={Math.max(1, group.counts.total)}
              valueText={t('progress.group.counts', {
                done: formatCount(group.counts.done),
                left: formatCount(group.counts.left),
                blocked: formatCount(group.counts.blocked),
              })}
              size="sm"
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

const stateWord = (t: Translate, state: string): string =>
  KNOWN_STATES.has(state) ? t(`progress.state.${state as 'open'}`) : state;

function Totals({ counts, queue }: { counts: ProgressCounts; queue: ProgressBoard['queue'] }) {
  const t = useCopy();
  return (
    <div className={styles['totals']} data-ui="progress-totals">
      <ProgressBar
        label={t('progress.totals.bar')}
        value={counts.done}
        max={Math.max(1, counts.total)}
        valueText={t('progress.percent', { percent: formatCount(percentDone(counts)) })}
      />
      <Text weight="semibold">
        {t('progress.totals.summary', { done: formatCount(counts.done), total: formatCount(counts.total) })}
      </Text>
      <Text size="sm" tone="muted">
        {t('progress.totals.detail', { left: formatCount(counts.left), blocked: formatCount(counts.blocked) })}
        {' · '}
        {t('progress.totals.counted')}
        {queue === null
          ? ''
          : ` · ${t('progress.queue.summary', { queued: formatCount(queue.queued), running: formatCount(queue.running) })}`}
      </Text>
    </div>
  );
}

/** The board of the chosen plan (nothing when the project has no plan file: the caller shows its empty state). */
export function Progress(state: ProgressProps) {
  const t = useCopy();
  const { view } = state;
  const board = view.board;
  if (board === null) return null;
  const agoText = (then: string): string => {
    const ago = agoOf(then, board.generatedAt);
    return ago.unit === 'now'
      ? t('progress.ago.now')
      : t(`progress.ago.${ago.unit}`, { count: formatCount(ago.count) });
  };
  // Unnamed on purpose: ProgressList's scroll region already carries the board's name, and a second region
  // of the same name inside it is a duplicate landmark.
  return (
    <section className={styles['board']} data-ui="progress-board">
      <div className={styles['head']}>
        {view.plans.length > 1 ? (
          <Select
            label={t('progress.plan.label')}
            value={board.plan.path}
            options={view.plans.map((plan) => ({
              value: plan.path,
              label: t('progress.verbatim', { text: plan.title }),
            }))}
            onChange={state.onSelectPlan}
          />
        ) : (
          <Heading level={2} size="lg">
            {board.plan.title}
          </Heading>
        )}
        <Totals counts={board.totals} queue={board.queue} />
      </div>

      <div className={styles['groups']}>
        <Groups
          title={t('progress.waves.title')}
          groups={board.waves}
          nameOf={(key) => (key === 'none' ? t('progress.waves.none') : key)}
        />
        <Groups title={t('progress.phases.title')} groups={board.phases} nameOf={(key) => key} />
      </div>

      <section className={styles['section']} aria-label={t('progress.lanes.title')} data-ui="progress-lanes">
        <Heading level={3} size="md">
          {t('progress.lanes.title')}
        </Heading>
        {!board.lanesAvailable ? (
          <Text tone="muted">{t('progress.lanes.unavailable')}</Text>
        ) : board.lanes.length === 0 ? (
          <Text tone="muted">{t('progress.lanes.none')}</Text>
        ) : (
          <ul className={styles['list']}>
            {board.lanes.map((lane) => (
              <li
                key={lane.laneId}
                className={`${styles['item'] ?? ''} ${lane.quiet ? (styles['quiet'] ?? '') : ''}`}
                data-ui="progress-lane"
                data-lane-id={lane.laneId}
                data-quiet={lane.quiet ? 'true' : 'false'}
              >
                <div className={styles['item-head']}>
                  <Text weight="semibold" truncate>
                    {lane.title}
                  </Text>
                  <Badge tone={lane.status === 'active' ? 'accent' : 'neutral'}>
                    {KNOWN_STATUSES.has(lane.status)
                      ? t(`progress.status.${lane.status as 'active'}`)
                      : t('progress.verbatim', { text: lane.status })}
                  </Badge>
                  {lane.quiet ? <Badge tone="warning">{t('progress.lanes.quiet')}</Badge> : null}
                </div>
                <Text size="sm" tone="muted" truncate>
                  {lane.branch}
                </Text>
                <Text size="sm">
                  {lane.currentStep === null
                    ? t('progress.lanes.noStep')
                    : t('progress.lanes.step', { step: lane.currentStep })}
                </Text>
                <Text size="sm" tone={lane.quiet ? 'warning' : 'muted'}>
                  {lane.lastActivityAt === null
                    ? t('progress.lanes.never')
                    : t('progress.lanes.last', { when: agoText(lane.lastActivityAt) })}
                  {lane.quiet
                    ? ` · ${t('progress.lanes.quietHint', { minutes: formatCount(board.quietAfterMinutes) })}`
                    : ''}
                </Text>
                {lane.lines.length === 0 ? null : (
                  <Text size="sm" tone="muted">
                    {t('progress.lanes.lines', { lines: lane.lines.join(', ') })}
                  </Text>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles['section']} aria-label={t('progress.blocked.title')} data-ui="progress-blocked">
        <Heading level={3} size="md">
          {t('progress.blocked.title')}
        </Heading>
        {board.blocked.length === 0 ? (
          <Text tone="muted">{t('progress.blocked.none')}</Text>
        ) : (
          <ul className={styles['list']}>
            {board.blocked.map((line) => (
              <li key={line.id} className={styles['item']} data-ui="progress-blocked-line" data-line-id={line.id}>
                <Text weight="semibold">
                  {line.id} {line.title}
                </Text>
                {line.blockers.map((blocker) => (
                  <div key={blocker.text} className={styles['waits']} data-kind={blocker.kind}>
                    <Badge tone="warning">{t(`progress.kind.${blocker.kind}`)}</Badge>
                    <Text size="sm">{blocker.text}</Text>
                    {blocker.state === null ? null : (
                      <Text size="sm" tone="muted">
                        {stateWord(t, blocker.state)}
                      </Text>
                    )}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles['section']} aria-label={t('progress.questions.title')} data-ui="progress-questions">
        <Heading level={3} size="md">
          {t('progress.questions.title')}
        </Heading>
        {board.questions.length === 0 ? (
          <Text tone="muted">{t('progress.questions.none')}</Text>
        ) : (
          <ul className={styles['list']}>
            {board.questions.map((question) => (
              <QuestionCard
                key={question.questionId}
                question={question}
                pending={state.answering === question.questionId}
                onAnswer={state.onAnswer}
              />
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
