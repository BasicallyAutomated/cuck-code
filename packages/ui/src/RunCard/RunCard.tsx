/**
 * RunCard — an ItemCard for one background run: the `run` icon (or the agent's avatar), the status in words — or the
 * phase of the work it belongs to — (and a bar while it is queued, indeterminate, or running, with its progress),
 * when it started or finished, the current step, then the result's summary or why it failed, more (a ReviewPrompt),
 * and the actions.
 */
import { t } from '../adapters/strings.ts';
import type { MetaItem, RunCardProps, RunStatus, StatusSpec, Tone } from '../types.ts';
import { ItemCard } from '../ItemCard/ItemCard.tsx';
import { Text } from '../Text/Text.tsx';

const TONES: Readonly<Record<RunStatus, Tone>> = {
  queued: 'neutral',
  running: 'accent',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'neutral',
};

/** The status as the card shows it: a bar only while the run is under way. */
function runStatus(status: RunStatus, progress: number): StatusSpec {
  const label = t(`ui.run.status.${status}`);
  if (status === 'queued') return { tone: TONES[status], label, progress: null };
  if (status === 'running') return { tone: TONES[status], label, progress: Math.min(1, Math.max(0, progress)) };
  return { tone: TONES[status], label };
}

export function RunCard({
  title,
  status,
  progress,
  currentStep,
  createdAt,
  finishedAt,
  summary,
  error,
  onOpen,
  openLabel,
  actions,
  actionsLabel,
  as = 'div',
  headingLevel = 3,
  agent,
  phase,
  children,
}: RunCardProps) {
  const own = runStatus(status, progress);
  const meta: MetaItem[] = [
    { id: 'created', label: t('ui.run.created'), time: createdAt },
    ...(finishedAt === undefined || finishedAt === null
      ? []
      : [{ id: 'finished', label: t('ui.run.finished'), time: finishedAt }]),
    ...(currentStep === undefined || status !== 'running'
      ? []
      : [{ id: 'step', label: t('ui.run.step', { step: currentStep }) }]),
  ];
  return (
    <ItemCard
      title={title}
      icon="run"
      {...(agent === undefined ? {} : { avatar: agent })}
      status={phase === undefined ? own : { ...own, label: phase.label, tone: phase.tone }}
      meta={meta}
      as={as}
      headingLevel={headingLevel}
      {...(onOpen === undefined ? {} : { onOpen })}
      {...(openLabel === undefined ? {} : { openLabel })}
      {...(actions === undefined ? {} : { actions })}
      {...(actionsLabel === undefined ? {} : { actionsLabel })}
    >
      {summary === undefined || summary === '' ? null : (
        <Text as="p" size="sm" truncate={3}>
          {summary}
        </Text>
      )}
      {error === undefined ? null : (
        <Text as="p" size="sm" tone="danger">
          {error}
        </Text>
      )}
      {children}
    </ItemCard>
  );
}
