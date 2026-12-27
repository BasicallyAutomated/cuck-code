/**
 * "Close plan", the same everywhere (the Plan panel, the plan's card, the approval bar, `/plan done`): it asks first,
 * naming the steps still open (they stay on the plan as left open), then closes it through the plan's own action and
 * says how it went (the project's plan document is marked closed with it, when it has one).
 */
import { useConfirm, useToast } from '@cuckcode/ui';
import type { CodePlan } from '../../../../api/contract/index.ts';
import { formatList, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { openSteps } from './plan-close.ts';
import type { PlanReviewState } from './usePlanReview.ts';

/** `review` is the plan's state (./usePlanReview.ts); the returned close takes the open plan, or null for none known. */
export function useClosePlan(review: Pick<PlanReviewState, 'actAsync'>): (plan: CodePlan | null) => void {
  const t = useCopy();
  const confirm = useConfirm();
  const toast = useToast();
  return (plan) => {
    const open = plan === null ? [] : openSteps(plan);
    const description =
      plan === null
        ? t('code.plan.close.confirmNone')
        : open.length === 0
          ? t('code.plan.close.confirmDone')
          : t('code.plan.close.confirmOpen', {
              steps: formatList(open.map((step) => t('code.plan.review.step', { id: step.id, title: step.title }))),
            });
    void (async () => {
      const yes = await confirm({
        title:
          plan === null
            ? t('code.plan.close.confirmTitleNone')
            : t('code.plan.close.confirmTitle', { title: plan.document.title }),
        description,
        confirmLabel: t('code.plan.close.action'),
      });
      if (!yes) return;
      try {
        const answer = await review.actAsync({ action: 'close' });
        toast.show({
          title: t('code.plan.close.closed'),
          ...(answer.planDocumentClosed === true ? { description: t('code.plan.close.documentClosed') } : {}),
          tone: 'success',
        });
      } catch (error) {
        toast.show({
          title: t('code.plan.close.failed'),
          description: t(`errors.code.${toApiErrorBody(error).code}`),
          tone: 'danger',
        });
      }
    })();
  };
}
