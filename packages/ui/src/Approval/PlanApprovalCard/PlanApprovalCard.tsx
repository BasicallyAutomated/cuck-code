/**
 * PlanApprovalCard — a research-shaped run's plan, before it starts: the steps (edit, reorder, add, remove), the
 * questions it has (answer them), the estimate, then Start / Reject. Start sends the edited plan as `editedArgs`
 * (`steps`, `answers`): the request's `fields` must allow them (docs/recipes/plug-in-your-research-harness.md).
 * Afterwards it shows the plan as sent and who decided. Built on useApproval and the ApprovalCard parts.
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ApprovalData } from '../../contract/app-contract.generated.ts';
import type { PlanApprovalCardProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { Text } from '../../Text/Text.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { ApprovalCard } from '../ApprovalCard/parts.ts';
import { isPlanData } from '../previews/data.ts';
import { dataText } from '../text.ts';
import { useApproval } from '../useApproval.ts';
import styles from './PlanApprovalCard.module.css';

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** The plan needs one step at least, none of them blank. */
function validatePlan(args: ApprovalData) {
  const steps = strings(args['steps']);
  return steps.length === 0 || steps.some((step) => step.trim() === '') ? { steps: t('ui.approval.plan.empty') } : {};
}

let nextKey = 0;
const newKey = () => {
  nextKey += 1;
  return `plan-step-${String(nextKey)}`;
};

export function PlanApprovalCard({ request, onDecision, now }: PlanApprovalCardProps) {
  const approval = useApproval({
    request,
    preset: 'review-edit',
    overrides: { kind: () => t('ui.approval.kind.plan'), icon: 'plan', edit: 'never' },
    validate: validatePlan,
    ...(onDecision === undefined ? {} : { onDecision }),
    ...(now === undefined ? {} : { now }),
  });
  const plan = isPlanData(request.preview.data) ? request.preview.data : { steps: strings(request.args['steps']) };
  // While pending, the plan as edited so far; once decided, the plan as sent (the edited one, when it was).
  const shown = approval.interactive ? approval.args : (request.decision?.editedArgs ?? request.args);
  const steps = shown['steps'] === undefined ? plan.steps : strings(shown['steps']);
  const questions = plan.questions ?? [];
  const answers = strings(shown['answers']);
  // Stable keys for the step rows (a moved row keeps its field and focus), reset with the request.
  const [keys, setKeys] = useState<{ readonly id: string; readonly list: readonly string[] }>(() => ({
    id: request.id,
    list: steps.map(newKey),
  }));
  let rowKeys = keys.list;
  if (keys.id !== request.id || rowKeys.length !== steps.length) {
    rowKeys = steps.map((_, index) => keys.list[index] ?? newKey());
    setKeys({ id: request.id, list: rowKeys });
  }
  const editable = approval.interactive;
  // The step last focused: on a touch screen only its tools show (UI-SPEC CC-7); the others stay plain text.
  const [active, setActive] = useState<string | null>(null);
  const setSteps = (next: readonly string[], nextKeys: readonly string[]) => {
    setKeys({ id: request.id, list: nextKeys });
    approval.setArg('steps', next);
  };
  const move = (index: number, by: -1 | 1) => {
    const to = index + by;
    const nextSteps = [...steps];
    const nextKeys = [...rowKeys];
    [nextSteps[index], nextSteps[to]] = [nextSteps[to] ?? '', nextSteps[index] ?? ''];
    [nextKeys[index], nextKeys[to]] = [nextKeys[to] ?? newKey(), nextKeys[index] ?? newKey()];
    setSteps(nextSteps, nextKeys);
  };
  const problem = approval.problems['steps'];

  return (
    <ApprovalCard.Frame approval={approval}>
      <ApprovalCard.Header approval={approval} />
      <ApprovalCard.Timer approval={approval} />
      {plan.estimate === undefined ? null : (
        <Text as="p" size="sm" tone="muted">
          {t('ui.approval.preview.plan.estimate', { estimate: plan.estimate })}
        </Text>
      )}
      <div role="group" aria-label={t('ui.approval.plan.stepsLabel')} className={styles['plan']}>
        <Text as="p" size="sm" weight="semibold">
          {t('ui.approval.plan.stepsLabel')}
        </Text>
        {editable ? (
          <ol className={styles['steps']}>
            {steps.map((step, index) => {
              const n = index + 1;
              return (
                // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- not an interaction: it notes which row's own controls (the field and its tools) took focus, so the row keeps its tools after a tap
                <li
                  key={rowKeys[index]}
                  className={styles['step']}
                  {...(active === rowKeys[index] ? { 'data-active': '' } : {})}
                  onFocus={() => {
                    setActive(rowKeys[index] ?? null);
                  }}
                >
                  <span className={styles['field']}>
                    <TextField
                      label={t('ui.approval.plan.step', { n })}
                      hideLabel
                      value={step}
                      onChange={(value) => {
                        setSteps(
                          steps.map((current, at) => (at === index ? value : current)),
                          rowKeys,
                        );
                      }}
                    />
                  </span>
                  <span className={styles['tools']}>
                    <IconButton
                      icon="arrowUp"
                      size="sm"
                      variant="ghost"
                      label={t('ui.approval.plan.moveUp', { n })}
                      disabled={index === 0}
                      onClick={() => {
                        move(index, -1);
                      }}
                    />
                    <IconButton
                      icon="arrowDown"
                      size="sm"
                      variant="ghost"
                      label={t('ui.approval.plan.moveDown', { n })}
                      disabled={index === steps.length - 1}
                      onClick={() => {
                        move(index, 1);
                      }}
                    />
                    <IconButton
                      icon="trash"
                      size="sm"
                      variant="ghost"
                      label={t('ui.approval.plan.removeStep', { n })}
                      disabled={steps.length === 1}
                      onClick={() => {
                        setSteps(
                          steps.filter((_, at) => at !== index),
                          rowKeys.filter((_, at) => at !== index),
                        );
                      }}
                    />
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <ol className={styles['steps']}>
            {steps.map((step, index) => (
              <li key={rowKeys[index]} className={styles['read']}>
                <Text size="sm">{dataText(step)}</Text>
              </li>
            ))}
          </ol>
        )}
        {problem === undefined ? null : (
          <Text as="p" size="sm" tone="danger">
            {problem}
          </Text>
        )}
        {editable ? (
          <span>
            <Button
              size="sm"
              variant="ghost"
              icon="plus"
              onClick={() => {
                setSteps([...steps, t('ui.approval.plan.newStep')], [...rowKeys, newKey()]);
              }}
            >
              {t('ui.approval.plan.addStep')}
            </Button>
          </span>
        ) : null}
      </div>
      {questions.length === 0 ? null : (
        <div role="group" aria-label={t('ui.approval.preview.plan.questions')} className={styles['plan']}>
          <Text as="p" size="sm" weight="semibold">
            {t('ui.approval.preview.plan.questions')}
          </Text>
          {questions.map((question, index) =>
            editable ? (
              <TextArea
                key={question}
                label={dataText(question)}
                description={t('ui.approval.plan.answer')}
                rows={2}
                value={answers[index] ?? ''}
                onChange={(value) => {
                  const next = questions.map((_, at) => (at === index ? value : (answers[at] ?? '')));
                  approval.setArg('answers', next);
                }}
              />
            ) : (
              <div key={question} className={styles['read']}>
                <Text size="sm">{dataText(question)}</Text>
                {answers[index] === undefined || answers[index] === '' ? null : (
                  <Text size="sm" tone="muted">
                    {dataText(answers[index])}
                  </Text>
                )}
              </div>
            ),
          )}
        </div>
      )}
      <ApprovalCard.Comment approval={approval} />
      <ApprovalCard.Actions approval={approval} />
      <ApprovalCard.Status request={request} />
      <ApprovalCard.Result request={request} />
    </ApprovalCard.Frame>
  );
}
