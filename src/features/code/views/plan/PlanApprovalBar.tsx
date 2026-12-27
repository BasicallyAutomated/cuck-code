/**
 * "The plan is waiting for your approval", above the composer on the desk and the phone (2026-11-26): the
 * agent holds every change until the plan is approved, in every mode, and saying "approved" in the chat does not
 * approve it, so the button must be where the person is looking. Step-by-step approval, comments and edits stay in the
 * Plan panel (./PlanReview.tsx).
 *
 * When the plan stopped the work (stopped for re-approval, or it refused a change, ./plan-close.ts › planBarOf) the
 * bar says why and offers beside re-approving (2026-11-29: moving on to a new
 * feature in the same chat): the plan closes with its open steps left open, and holds the work no more.
 */
import { useState } from 'react';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Callout, Icon, Inline, Stack, Text } from '@cuckcode/ui';
import line from '../compact-line.module.css';
import { planBarOf, type PlanBar } from './plan-close.ts';
import { useClosePlan } from './useClosePlan.ts';
import { usePlanReview } from './usePlanReview.ts';

type T = ReturnType<typeof useCopy>;

export function PlanApprovalBar({
  onGoToPlan,
  compact = false,
}: {
  readonly onGoToPlan?: () => void;
  /** One line (a phone): the words that it waits, Approve or Set aside, and Open (the plan, with why it is back). */
  readonly compact?: boolean;
}) {
  const t = useCopy();
  const review = usePlanReview();
  const { plan, act, busy, error, loadError, reload } = review;
  const close = useClosePlan(review);
  // "Keep the plan" on a refused change hides it until the plan refuses another.
  const [kept, setKept] = useState<string | null>(null);
  const bar = planBarOf(plan, kept);
  if (loadError !== null) return <PlanLoadFailed compact={compact} error={loadError} onRetry={reload} />;
  if (bar === null) return null;
  const waiting = bar.kind === 'waiting';
  const approve = waiting ? (
    <Button
      variant="primary"
      size="sm"
      loading={busy}
      onClick={() => {
        act({ action: 'approve', steps: 'all' });
      }}
    >
      {compact ? t('code.plan.review.approveShort') : t('code.plan.review.approvePlan')}
    </Button>
  ) : null;
  const setAside =
    !waiting || bar.cameBack ? (
      <Button
        variant={waiting ? 'secondary' : 'primary'}
        size="sm"
        loading={busy && !waiting}
        onClick={() => {
          close(bar.plan);
        }}
      >
        {compact ? t('code.plan.close.setAsideShort') : t('code.plan.close.setAside')}
      </Button>
    ) : null;
  const open =
    onGoToPlan === undefined ? null : (
      <Button variant="secondary" size="sm" onClick={onGoToPlan}>
        {compact ? t('code.plan.review.openShort') : t('code.plan.review.goToPlan')}
      </Button>
    );
  if (compact) {
    return (
      <div role="status" className={line['line']} data-ui="plan-approval-line">
        <Icon name="plan" />
        <span className={line['words']}>
          <Text size="sm" weight="medium" truncate>
            {error !== null
              ? toApiErrorBody(error).message
              : waiting
                ? t('code.plan.review.waitingShort')
                : t('code.plan.close.stoppedShort')}
          </Text>
        </span>
        <span className={line['actions']}>
          {approve}
          {setAside}
          {open}
        </span>
      </div>
    );
  }
  const why = whyOf(t, bar);
  return (
    <div role="status">
      <Callout tone={waiting ? 'accent' : 'warning'} title={titleOf(t, bar)}>
        <Stack gap="2">
          {why === null ? null : (
            <Text size="sm" weight="medium">
              {why}
            </Text>
          )}
          <Text size="sm">{bodyOf(t, bar)}</Text>
          {waiting && bar.cameBack ? <Text size="sm">{t('code.plan.close.orSetAside')}</Text> : null}
          {error === null ? null : (
            <Text size="sm" tone="danger">
              {toApiErrorBody(error).message}
            </Text>
          )}
          <Inline gap="2">
            {approve}
            {setAside}
            {bar.kind === 'refused' ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setKept(bar.at);
                }}
              >
                {t('code.plan.close.keep')}
              </Button>
            ) : null}
            {open}
          </Inline>
        </Stack>
      </Callout>
    </div>
  );
}

/**
 * The chat's plan could not be loaded: said here, with a way to try again. Silence here read as "nothing to approve"
 * while the agent waited (2026-12-23).
 */
function PlanLoadFailed({
  compact,
  error,
  onRetry,
}: {
  readonly compact: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
}) {
  const t = useCopy();
  const retry = (
    <Button variant="secondary" size="sm" onClick={onRetry}>
      {t('code.plan.review.loadRetry')}
    </Button>
  );
  if (compact)
    return (
      <div role="status" className={line['line']} data-ui="plan-load-failed">
        <Icon name="plan" />
        <span className={line['words']}>
          <Text size="sm" weight="medium" truncate>
            {t('code.plan.review.loadFailedShort')}
          </Text>
        </span>
        <span className={line['actions']}>{retry}</span>
      </div>
    );
  return (
    <div role="status">
      <Callout tone="danger" title={t('code.plan.review.loadFailedTitle')}>
        <Stack gap="2">
          <Text size="sm">{t('code.plan.review.loadFailedBody')}</Text>
          <Text size="sm" tone="muted">
            {toApiErrorBody(error).message}
          </Text>
          <Inline gap="2">{retry}</Inline>
        </Stack>
      </Callout>
    </div>
  );
}

const titleOf = (t: T, bar: PlanBar) =>
  bar.kind === 'waiting'
    ? t('code.plan.review.waitingTitle')
    : bar.kind === 'stopped'
      ? t('code.plan.close.stoppedTitle')
      : t('code.plan.close.refusedTitle');

/** Why it is back (2026-11-26: the card reappeared after an approval with nothing saying why). */
function whyOf(t: T, bar: PlanBar) {
  if (bar.kind === 'refused') return t('code.plan.close.refusedWhy', { reason: bar.reason });
  if (bar.kind === 'stopped')
    return bar.reason === null ? null : t('code.plan.review.backBecause', { reason: bar.reason });
  const stop = bar.plan.deviations.findLast((entry) => entry.beyondScope);
  if (stop !== undefined) return t('code.plan.review.backBecause', { reason: stop.reason });
  return bar.plan.version > 1 ? t('code.plan.review.newVersion', { version: String(bar.plan.version) }) : null;
}

const bodyOf = (t: T, bar: PlanBar) =>
  bar.kind === 'stopped'
    ? t('code.plan.close.stoppedBody')
    : bar.kind === 'refused'
      ? t('code.plan.close.refusedBody')
      : t('code.plan.review.waitingBody', { title: bar.plan.document.title });
