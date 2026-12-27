/**
 * The person's half of a plan (A2.24, § Planning mode › Approve): its status and the critic's problems, approve it
 * whole or step by step, comment on any section, edit it inline into a new version, or close it (finished, or set
 * aside to move on in the same chat: its open steps stay on it as left open, ./useClosePlan.ts). Every session, on the
 * server or on the person's own computer: the plan goes through `actOnCodeSessionPlan`; the agent cannot approve its
 * own.
 */
import { useState } from 'react';
import type { CodePlan, CodePlanAction } from '../../../../api/contract/index.ts';
import { formatDate, formatList, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Button, Callout, Checkbox, Inline, Select, Stack, Text, TextArea, type Tone } from '@cuckcode/ui';
import { PlanDocumentView } from './PlanDocumentView.tsx';
import { PlanEditor } from './PlanEditor.tsx';
import { planEnded } from './plan-close.ts';
import { sectionsOf } from './plan-model.ts';
import { useClosePlan } from './useClosePlan.ts';
import { usePlanReview } from './usePlanReview.ts';

const STATUS_TONE: Readonly<Record<CodePlan['status'], Tone>> = {
  draft: 'neutral',
  critiqued: 'accent',
  approved: 'success',
  needs_reapproval: 'warning',
  done: 'success',
  closed: 'neutral',
};

/** What a closed plan says: when, and the steps it left open (kept on it, never deleted). */
function ClosedNote({ plan }: { readonly plan: CodePlan }) {
  const t = useCopy();
  const closure = plan.closure;
  if (closure === undefined) return null;
  const left = closure.leftOpen.map((id) =>
    t('code.plan.review.step', { id, title: plan.document.steps.find((step) => step.id === id)?.title ?? id }),
  );
  return (
    <Callout tone="neutral" title={t('code.plan.close.closedTitle', { date: formatDate(closure.at) })}>
      <Stack gap="1">
        <Text size="sm">
          {left.length === 0
            ? t('code.plan.close.allFinished')
            : t('code.plan.close.leftOpen', { steps: formatList(left) })}
        </Text>
        <Text size="sm" tone="muted">
          {t('code.plan.close.closedBody')}
        </Text>
      </Stack>
    </Callout>
  );
}

function PlanActions({
  plan,
  act,
  busy,
}: {
  readonly plan: CodePlan;
  readonly act: (action: CodePlanAction) => void;
  readonly busy: boolean;
}) {
  const t = useCopy();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [section, setSection] = useState('context');
  const [comment, setComment] = useState('');
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <PlanEditor
        plan={plan}
        busy={busy}
        onCancel={() => {
          setEditing(false);
        }}
        onSave={(document) => {
          setEditing(false);
          act({ action: 'edit', document });
        }}
      />
    );
  }
  return (
    <Stack gap="3">
      {plan.status === 'critiqued' ? (
        <Stack gap="2">
          {plan.document.steps.map((step) => (
            <Checkbox
              key={step.id}
              label={t('code.plan.review.step', { id: step.id, title: step.title })}
              checked={chosen.includes(step.id)}
              onChange={(checked) => {
                setChosen((current) => (checked ? [...current, step.id] : current.filter((id) => id !== step.id)));
              }}
            />
          ))}
          <Inline gap="2">
            <Button
              variant="primary"
              loading={busy}
              onClick={() => {
                act({ action: 'approve', steps: 'all' });
              }}
            >
              {t('code.plan.review.approveAll')}
            </Button>
            <Button
              disabled={chosen.length === 0 || busy}
              onClick={() => {
                act({ action: 'approve', steps: chosen });
              }}
            >
              {t('code.plan.review.approveChosen', { count: chosen.length })}
            </Button>
          </Inline>
        </Stack>
      ) : null}
      <Stack gap="2">
        <Select
          label={t('code.plan.review.section')}
          value={section}
          options={sectionsOf(plan).map((value) => ({
            value,
            label:
              value === 'context' || value === 'decisions' || value === 'steps' || value === 'risks'
                ? t(`code.plan.review.sections.${value}`)
                : t('code.plan.review.stepSection', { id: value }),
          }))}
          onChange={setSection}
        />
        <TextArea label={t('code.plan.review.comment')} value={comment} onChange={setComment} rows={2} />
        <Inline gap="2">
          <Button
            disabled={comment.trim() === '' || busy}
            onClick={() => {
              act({ action: 'comment', section, text: comment.trim() });
              setComment('');
            }}
          >
            {t('code.plan.review.addComment')}
          </Button>
          <Button
            variant="ghost"
            icon="edit"
            onClick={() => {
              setEditing(true);
            }}
          >
            {t('code.plan.review.edit')}
          </Button>
        </Inline>
      </Stack>
    </Stack>
  );
}

export function PlanReview() {
  const t = useCopy();
  const review = usePlanReview();
  const { plan, act, busy, error } = review;
  const close = useClosePlan(review);
  if (plan === null) return null;
  const ended = planEnded(plan);
  return (
    <Stack gap="3">
      <Inline gap="2">
        <Text weight="semibold">{plan.document.title}</Text>
        <Badge tone={STATUS_TONE[plan.status]}>{t(`code.plan.review.status.${plan.status}`)}</Badge>
        <Text tone="muted" size="sm">
          {t('code.plan.review.version', { version: plan.version })}
        </Text>
        {ended ? null : (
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
        )}
      </Inline>
      {ended ? <ClosedNote plan={plan} /> : null}
      <PlanDocumentView document={plan.document} />
      {plan.status === 'needs_reapproval' ? (
        <Callout tone="warning" title={t('code.plan.review.beyondTitle')}>
          {t('code.plan.review.beyond')}
        </Callout>
      ) : null}
      {plan.problems.length > 0 ? (
        <Callout tone="danger" title={t('code.plan.review.problems')}>
          <Stack gap="1">
            {plan.problems.map((problem, index) => (
              <Text key={`${problem.kind}:${String(index)}`}>{problem.message}</Text>
            ))}
          </Stack>
        </Callout>
      ) : null}
      {plan.comments.map((comment) => (
        <Text key={comment.id} tone="muted" size="sm">
          {t('code.plan.review.commentLine', { section: comment.section, text: comment.text })}
        </Text>
      ))}
      {error === null ? null : <Text tone="danger">{toApiErrorBody(error).message}</Text>}
      {ended ? null : <PlanActions plan={plan} act={act} busy={busy} />}
    </Stack>
  );
}
