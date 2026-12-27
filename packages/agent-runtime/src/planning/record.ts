/** The plan record's transitions (A2.24): version, critique, progress, deviations, re-approval, and the parts that show it. */
import { checkScope } from './policy.ts';
import type { CritiqueResult } from './critic.ts';
import type {
  PlanChange,
  PlanDocument,
  PlanRecord,
  PlanStepPartShape,
  PlanStepProgress,
  PlanTodoPart,
} from './types.ts';

const finishedStep = (progress: PlanStepProgress | undefined): boolean => progress === 'done' || progress === 'skipped';

export function newPlan(input: {
  readonly id: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly document: PlanDocument;
  readonly now: number;
}): PlanRecord {
  return {
    id: input.id,
    projectId: input.projectId,
    sessionId: input.sessionId,
    version: 1,
    document: input.document,
    status: 'draft',
    critique: null,
    approvedStepIds: [],
    progress: Object.fromEntries(input.document.steps.map((step) => [step.id, 'pending'] as const)),
    deviations: [],
    createdAt: input.now,
    updatedAt: input.now,
  };
}

/**
 * Whether a new version of an APPROVED plan changes only bookkeeping (A5.69, 2026-11-26: test 4b's build stopped for
 * re-approval of "ignore `.cuckcode/`, commit explicit paths" written into two finished steps): every step not yet done
 * or skipped is exactly as approved (title, files, reuses, check, lane), no step is added or removed, and the plan's
 * title, context, decisions and lanes are unchanged. Finished steps and the notes (risks, assumptions, known
 * unknowns) may say more. Anything else is a change of what the remaining work does, and needs the person again.
 */
export function housekeepingOnly(open: PlanRecord, next: PlanDocument): boolean {
  if (open.status !== 'approved') return false;
  const before = open.document;
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  if (before.title !== next.title || before.context !== next.context) return false;
  if (!same(before.decisions, next.decisions) || !same(before.lanes, next.lanes)) return false;
  if (
    !same(
      before.steps.map((step) => step.id),
      next.steps.map((step) => step.id),
    )
  )
    return false;
  return before.steps.every((step, at) => {
    const progress = open.progress[step.id];
    if (progress === 'done' || progress === 'skipped') return true;
    const after = next.steps[at];
    return (
      step.title === after?.title &&
      step.check === after.check &&
      step.laneId === after.laneId &&
      same(step.files, after.files) &&
      same(step.reuses, after.reuses)
    );
  });
}

/**
 * A bookkeeping version of an approved plan (`housekeepingOnly`): a new version that KEEPS the approval and the
 * progress, the amendment written into the deviations (inside the scope), so the work goes on.
 */
export function amendKeepingApproval(plan: PlanRecord, document: PlanDocument, now: number): PlanRecord {
  return {
    ...plan,
    version: plan.version + 1,
    document,
    critique: null,
    deviations: [
      ...plan.deviations,
      {
        at: now,
        stepId: null,
        reason: `amended to version ${String(plan.version + 1)}: only finished steps or the notes changed, so it stays approved`,
        beyondScope: false,
      },
    ],
    updatedAt: now,
  };
}

/** A new idea folded in: a new version, back to draft (it needs a new critique and a new approval). */
export function amend(plan: PlanRecord, document: PlanDocument, now: number): PlanRecord {
  const progress: Record<string, PlanStepProgress> = {};
  for (const step of document.steps) progress[step.id] = plan.progress[step.id] ?? 'pending';
  return {
    ...plan,
    version: plan.version + 1,
    document,
    status: 'draft',
    critique: null,
    approvedStepIds: [],
    progress,
    updatedAt: now,
  };
}

export function withCritique(plan: PlanRecord, critique: CritiqueResult, now: number): PlanRecord {
  return { ...plan, critique, status: critique.ok ? 'critiqued' : 'draft', updatedAt: now };
}

export function markStep(plan: PlanRecord, stepId: string, status: PlanStepProgress, now: number): PlanRecord {
  if (!plan.document.steps.some((step) => step.id === stepId)) return plan;
  const progress = { ...plan.progress, [stepId]: status };
  const finished = plan.document.steps.every((step) => finishedStep(progress[step.id]));
  return { ...plan, progress, status: finished && plan.status === 'approved' ? 'done' : plan.status, updatedAt: now };
}

/**
 * The person closes the plan (2026-11-29 in the
 * same chat): it ends `done` when no step is left open, else `closed`, with the open steps kept on the record as left
 * open (their progress unchanged). Its version, approval, comments and deviations stay as they were: the history shows
 * what was and was not done. Only the person closes a plan (the host's action, or `close_plan` after asking them).
 */
export function closePlan(plan: PlanRecord, input: { readonly by: string | null; readonly now: number }): PlanRecord {
  const leftOpen = plan.document.steps.filter((step) => !finishedStep(plan.progress[step.id])).map((step) => step.id);
  return {
    ...plan,
    status: leftOpen.length === 0 ? 'done' : 'closed',
    closure: { at: input.now, by: input.by, leftOpen },
    updatedAt: input.now,
  };
}

/**
 * The plan a finished task reports on (its known unknowns): never one the person closed. It was set aside, and its
 * open steps are not the new work's (2026-11-29: a later feature in the same chat listed the old plan's steps
 * as not finished).
 */
export const planToReport = (plan: PlanRecord | null): PlanRecord | null =>
  plan === null || (plan.closure ?? null) !== null ? null : plan;

/**
 * A change the approved plan refused, written into it for the person to see (`refused`, inside the scope: it stops
 * nothing by itself). The same refusal twice in a row is kept once.
 */
export function withRefusal(plan: PlanRecord, reason: string, now: number): PlanRecord {
  const last = plan.deviations.at(-1);
  if (last?.refused === true && last.reason === reason) return plan;
  return {
    ...plan,
    deviations: [...plan.deviations, { at: now, stepId: null, reason, beyondScope: false, refused: true }],
    updatedAt: now,
  };
}

export type DeviationResult =
  | { readonly stopped: false; readonly plan: PlanRecord }
  | { readonly stopped: true; readonly plan: PlanRecord; readonly reasons: readonly string[] };

/**
 * Writes a deviation into the plan with its reason. Within the approved scope it is recorded and work goes on;
 * beyond it the plan stops for re-approval (`needs_reapproval`, no steps approved) and the reasons say why.
 */
export function recordDeviation(
  plan: PlanRecord,
  input: { readonly stepId: string | null; readonly reason: string; readonly change: PlanChange; readonly now: number },
): DeviationResult {
  const verdict = checkScope(plan, input.change);
  const entry = { at: input.now, stepId: input.stepId, reason: input.reason, beyondScope: !verdict.within };
  if (verdict.within) {
    return { stopped: false, plan: { ...plan, deviations: [...plan.deviations, entry], updatedAt: input.now } };
  }
  return {
    stopped: true,
    reasons: verdict.reasons,
    plan: {
      ...plan,
      status: 'needs_reapproval',
      critique: null,
      approvedStepIds: [],
      deviations: [...plan.deviations, entry],
      updatedAt: input.now,
    },
  };
}

/** The to-do list the person sees: one item per step. */
export function todoPart(plan: PlanRecord): PlanTodoPart {
  return {
    type: 'plan',
    id: `plan:${plan.id}`,
    todos: plan.document.steps.map((step) => {
      const progress = plan.progress[step.id] ?? 'pending';
      return {
        id: step.id,
        content: step.title,
        status:
          progress === 'done' || progress === 'skipped'
            ? 'completed'
            : progress === 'in_progress'
              ? 'in_progress'
              : 'pending',
      };
    }),
  };
}

/** One step as it runs; re-sent whenever its status changes. */
export function stepPart(plan: PlanRecord, stepId: string): PlanStepPartShape | null {
  const step = plan.document.steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) return null;
  return {
    type: 'plan_step',
    id: `plan_step:${plan.id}:${step.id}`,
    planId: plan.id,
    stepId: step.id,
    title: step.title,
    status: plan.progress[step.id] ?? 'pending',
    files: step.files.map((file) => file.path),
    laneId: step.laneId,
  };
}

/** The plan as a Markdown document, for the project's `<data folder>/plans/` folder and the decision log. */
export function planMarkdown(plan: PlanRecord): string {
  const doc = plan.document;
  const lines: string[] = [
    `# ${doc.title}`,
    '',
    `Version ${String(plan.version)} · ${plan.status}`,
    '',
    '## Context',
    '',
    doc.context,
    '',
  ];
  lines.push('## Decisions', '');
  for (const decision of doc.decisions) lines.push(`- ${decision.text} — ${decision.reason}`);
  lines.push('', '## Steps', '');
  for (const step of doc.steps) {
    lines.push(`### ${step.id}. ${step.title}`, '');
    for (const file of step.files) lines.push(`- ${file.path}${file.isNew ? ' (new)' : ''}`);
    if (step.reuses.length > 0) lines.push(`- reuses: ${step.reuses.join(', ')}`);
    lines.push(`- check: ${step.check}`);
    if (step.estimate !== null) {
      lines.push(`- estimate: about ${String(step.estimate.minutes)} min, $${step.estimate.costUsd.toFixed(2)}`);
    }
    lines.push('');
  }
  lines.push('## Risks, assumptions and known unknowns', '');
  for (const risk of doc.risks) lines.push(`- risk: ${risk}`);
  for (const assumption of doc.assumptions) lines.push(`- assumption: ${assumption}`);
  for (const unknown of doc.knownUnknowns) lines.push(`- unknown: ${unknown}`);
  const comments = plan.comments ?? [];
  if (comments.length > 0) {
    lines.push('', '## Comments', '');
    for (const comment of comments) lines.push(`- on ${comment.section}: ${comment.text}`);
  }
  if (plan.deviations.length > 0) {
    lines.push('', '## Deviations', '');
    for (const deviation of plan.deviations) {
      const note = deviation.refused === true ? ' (refused)' : deviation.beyondScope ? ' (re-approved)' : '';
      lines.push(`- ${deviation.stepId ?? 'plan'}: ${deviation.reason}${note}`);
    }
  }
  const closure = plan.closure ?? null;
  if (closure !== null) {
    const when = new Date(closure.at).toISOString().slice(0, 10);
    lines.push('', '## Closed', '', `Closed on ${when}${closure.by === null ? '' : ` by ${closure.by}`}.`);
    if (closure.leftOpen.length === 0) lines.push('Every step was finished.');
    else {
      lines.push('Left open (set aside, not done):');
      for (const id of closure.leftOpen) {
        const step = doc.steps.find((candidate) => candidate.id === id);
        lines.push(`- ${id}. ${step?.title ?? id} (${plan.progress[id] ?? 'pending'})`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

/** The person comments on a section (A2.24 "comment on any section"). A comment changes no status. */
export function commentOn(
  plan: PlanRecord,
  comment: { readonly id: string; readonly section: string; readonly text: string; readonly by: string },
  now: number,
): PlanRecord {
  return { ...plan, comments: [...(plan.comments ?? []), { ...comment, at: now }], updatedAt: now };
}
