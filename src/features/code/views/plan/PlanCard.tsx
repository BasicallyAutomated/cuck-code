/**
 * The plan's card in the transcript (the `plan` part the planning tools send as `plan:<id>`) for the Code tab's
 * AgentPartsProvider (`renderers`): while the plan is the session's open one it offers "Close plan" (./useClosePlan.ts,
 * the same as the panel's), and once it is closed it says so instead of a progress count it will never finish. Any
 * other plan part (the agent's own task list) is the kit's card, unchanged.
 */
import { AgentPlanCard, Button, Inline, PartCard, Stack, TodoList } from '@cuckcode/ui';
import type { AgentPlanCardProps } from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';
import { planEnded } from './plan-close.ts';
import { useClosePlan } from './useClosePlan.ts';
import { usePlanReview } from './usePlanReview.ts';

export function PlanCard(props: AgentPlanCardProps) {
  const t = useCopy();
  const review = usePlanReview();
  const { plan, busy } = review;
  const close = useClosePlan(review);
  if (plan === null || props.part.id !== `plan:${plan.id}`) return <AgentPlanCard {...props} />;
  if (planEnded(plan))
    return (
      <PartCard
        icon="plan"
        kind={t('ui.code.parts.kind.plan')}
        status={{ tone: 'neutral', label: t(`code.plan.review.status.${plan.status}`) }}
      >
        {props.part.todos.length === 0 ? null : (
          <TodoList label={t('ui.code.parts.plan.list')} todos={props.part.todos} />
        )}
      </PartCard>
    );
  return (
    <Stack gap="2">
      <AgentPlanCard {...props} />
      <Inline gap="2">
        <Button
          variant="ghost"
          size="sm"
          icon="archive"
          disabled={busy}
          onClick={() => {
            close(plan);
          }}
        >
          {t('code.plan.close.action')}
        </Button>
      </Inline>
    </Stack>
  );
}
