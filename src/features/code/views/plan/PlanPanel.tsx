/**
 * The plan and what is still unverified, above the agent's transcript (A2.24, A2.29): the plan's steps ticking off
 * live, each with its files (open in the editor), and the "Not verified" list the finished task reported. The
 * known-unknowns list is never blank: an empty one says so. It stays current: a test run that passed after the task
 * (the Tests tab) settles its untested files and its tests check, and says so; the list itself folds under one line
 * so it never squeezes the transcript (app hunt 13). On a server project the plan can be approved, commented on and
 * edited here (./PlanReview.tsx), and closed. A closed or finished plan folds its steps under one line, so the old
 * plan does not sit over the next work in the same chat (2026-11-29). A task whose success no passing test or
 * second-machine check backs carries an "Unverified" badge with the engine's reason (HW.14).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Button, Disclosure, ProgressBar, Stack, StepList, Text } from '@cuckcode/ui';
import { knownUnknownsWithTime, planViewOf, stepStatusOf, unknownsNow, type VerificationBadge } from './plan-model.ts';
import { selectMessages, selectRunning, useAgentSelector, useWorkspace } from '../../state/workspace.ts';
import { PlanReview } from './PlanReview.tsx';
import { planEnded } from './plan-close.ts';
import { usePlanReview } from './usePlanReview.ts';

/** The copy key of each verification badge (HW.14). */
const BADGE_KEY = {
  unverified: 'unverified',
  test: 'test',
  second_machine: 'second_machine',
  'test-since': 'testSince',
} as const satisfies Record<NonNullable<VerificationBadge>, string>;

/** When the agent last stopped while this page was open (null: no turn ended here). */
function useTurnEndedAt(running: boolean): number | null {
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const was = useRef(running);
  useEffect(() => {
    if (was.current && !running) setEndedAt(Date.now());
    was.current = running;
  }, [running]);
  return running ? Number.POSITIVE_INFINITY : endedAt;
}

export function PlanPanel() {
  const t = useCopy();
  const { agent, openFile, tests } = useWorkspace();
  // Slices: the parts change when a part arrives, not on every streamed word.
  const messages = useAgentSelector(agent, selectMessages);
  const running = useAgentSelector(agent, selectRunning);
  const plan = useMemo(() => planViewOf({ messages }), [messages]);
  const found = useMemo(() => knownUnknownsWithTime({ messages }), [messages]);
  const turnEndedAt = useTurnEndedAt(running);
  const unknowns = found === null ? null : unknownsNow(found, tests.run, turnEndedAt);
  const { plan: served } = usePlanReview();
  if (plan === null && unknowns === null) return null;
  // The transcript's plan, closed or finished on the server: its steps stay readable, folded.
  const ended = plan !== null && served !== null && served.id === plan.planId && planEnded(served);
  const steps =
    plan === null ? null : (
      <>
        <ProgressBar
          label={t('code.plan.progress')}
          value={plan.done}
          max={Math.max(plan.steps.length, 1)}
          valueText={t('code.plan.progressText', { done: plan.done, total: plan.steps.length })}
        />
        <StepList
          label={t('code.plan.steps')}
          steps={plan.steps.map((step) => ({
            id: step.stepId,
            title: step.title,
            status: stepStatusOf(step.status),
          }))}
        />
        {plan.steps.flatMap((step) =>
          step.files.map((path) => (
            <Button
              key={`${step.stepId}:${path}`}
              variant="ghost"
              icon="file"
              onClick={() => {
                openFile(path);
              }}
            >
              {t('code.plan.open', { path })}
            </Button>
          )),
        )}
      </>
    );
  return (
    <Stack gap="3">
      {plan !== null ? <PlanReview /> : null}
      {steps === null ? null : ended ? (
        <Disclosure showLabel={t('code.plan.close.showSteps')} hideLabel={t('code.plan.close.hideSteps')}>
          <Stack gap="2">{steps}</Stack>
        </Disclosure>
      ) : (
        steps
      )}
      {unknowns === null ? null : (
        <Stack gap="2">
          <Text weight="semibold">{t('code.plan.unknowns.title')}</Text>
          {unknowns.badge === null ? null : (
            <Text tone="muted">
              <Badge tone={unknowns.badge === 'unverified' ? 'warning' : 'success'}>
                {t(`code.plan.unknowns.verification.${BADGE_KEY[unknowns.badge]}`)}
              </Badge>
              {unknowns.reason === null ? null : <> {unknowns.reason}</>}
            </Text>
          )}
          {unknowns.passedSince === null ? null : (
            <Text tone="muted">
              {t(`code.plan.unknowns.testsPassedSince.${pluralForm(unknowns.passedSince)}`, {
                count: formatCount(unknowns.passedSince),
              })}
            </Text>
          )}
          {unknowns.items.length === 0 ? (
            <Text tone="muted">{t('code.plan.unknowns.none')}</Text>
          ) : (
            <Disclosure
              showLabel={t(`code.plan.unknowns.show.${pluralForm(unknowns.items.length)}`, {
                count: formatCount(unknowns.items.length),
              })}
              hideLabel={t('code.plan.unknowns.hide')}
            >
              <Stack gap="2">
                {unknowns.items.map((item) => (
                  <Text key={item.id}>
                    <Badge tone={item.kind === 'untested' ? 'warning' : 'neutral'}>
                      {t(`code.plan.unknowns.kind.${item.kind}`)}
                    </Badge>{' '}
                    {item.text}
                  </Text>
                ))}
              </Stack>
            </Disclosure>
          )}
        </Stack>
      )}
    </Stack>
  );
}
