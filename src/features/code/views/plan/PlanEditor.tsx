/** Editing a plan inline (A2.24): its context and each step's title and check; saved as a new version, critiqued again. */
import { useState } from 'react';
import type { CodePlan, CodePlanDocument } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Inline, Stack, TextArea } from '@cuckcode/ui';

export function PlanEditor({
  plan,
  busy,
  onSave,
  onCancel,
}: {
  readonly plan: CodePlan;
  readonly busy: boolean;
  readonly onSave: (document: CodePlanDocument) => void;
  readonly onCancel: () => void;
}) {
  const t = useCopy();
  const [context, setContext] = useState(plan.document.context);
  const [steps, setSteps] = useState(plan.document.steps);
  const patch = (id: string, change: { readonly title?: string; readonly check?: string }) => {
    setSteps((current) => current.map((step) => (step.id === id ? { ...step, ...change } : step)));
  };
  const valid = steps.every((step) => step.title.trim() !== '' && step.check.trim() !== '');
  return (
    <Stack gap="3">
      <TextArea label={t('code.plan.review.context')} value={context} onChange={setContext} rows={3} />
      {steps.map((step) => (
        <Stack key={step.id} gap="1">
          <TextArea
            label={t('code.plan.review.stepTitle', { id: step.id })}
            value={step.title}
            onChange={(title) => {
              patch(step.id, { title });
            }}
            rows={1}
          />
          <TextArea
            label={t('code.plan.review.stepCheck', { id: step.id })}
            value={step.check}
            onChange={(check) => {
              patch(step.id, { check });
            }}
            rows={2}
          />
        </Stack>
      ))}
      <Inline gap="2">
        <Button
          variant="primary"
          disabled={!valid}
          loading={busy}
          onClick={() => {
            onSave({ ...plan.document, context, steps });
          }}
        >
          {t('code.plan.review.saveVersion')}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t('code.plan.review.cancel')}
        </Button>
      </Inline>
    </Stack>
  );
}
