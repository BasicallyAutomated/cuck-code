/** What the person's actions on a plan do (approve, edit, comment in, close): the host's endpoints call these. */
import {
  amend,
  amendKeepingApproval,
  closePlan,
  commentOn,
  housekeepingOnly,
  newPlan,
  withCritique,
} from './record.ts';
import { approve } from './policy.ts';
import { critiquePlan, type FileProbe, type ForbiddenPath } from './critic.ts';
import type { PlanStore } from './store.ts';
import type { PlanDocument, PlanRecord } from './types.ts';

/** Puts a document in front of the critic and stores the result (a new plan, or a new version of the open one). */
export async function submitPlan(input: {
  readonly store: PlanStore;
  readonly probe: FileProbe;
  readonly forbidden: readonly ForbiddenPath[];
  readonly projectId: string;
  readonly sessionId: string;
  readonly document: PlanDocument;
  readonly newId: () => string;
  readonly now: number;
  readonly signal: AbortSignal;
}): Promise<PlanRecord> {
  const open = await input.store.current(input.sessionId);
  // A version that only touches finished steps or the notes keeps an approved plan approved (A5.69), once its own
  // critique is clean; anything else is a new draft that needs the person again.
  if (open !== null && housekeepingOnly(open, input.document)) {
    const kept = amendKeepingApproval(open, input.document, input.now);
    const critique = await critiquePlan(
      kept.document,
      { probe: input.probe, forbidden: input.forbidden },
      input.signal,
    );
    const saved = critique.ok
      ? { ...kept, critique, updatedAt: input.now }
      : withCritique({ ...kept, status: 'draft', approvedStepIds: [] }, critique, input.now);
    await input.store.save(saved);
    return saved;
  }
  const base =
    open === null
      ? newPlan({
          id: input.newId(),
          projectId: input.projectId,
          sessionId: input.sessionId,
          document: input.document,
          now: input.now,
        })
      : amend(open, input.document, input.now);
  const critique = await critiquePlan(base.document, { probe: input.probe, forbidden: input.forbidden }, input.signal);
  const saved = withCritique(base, critique, input.now);
  await input.store.save(saved);
  return saved;
}

export type PlanActionResult =
  { readonly ok: true; readonly plan: PlanRecord } | { readonly ok: false; readonly reason: string };

/** The person approves the whole plan or some steps. Refused unless the critic's last word was clean. */
export async function approvePlan(
  store: PlanStore,
  sessionId: string,
  steps: 'all' | readonly string[],
  now: number,
  by: string | null = null,
): Promise<PlanActionResult> {
  const open = await store.current(sessionId);
  if (open === null) return { ok: false, reason: 'no plan is waiting' };
  const result = approve(open, steps, now);
  if (!result.ok) return result;
  const plan: PlanRecord = { ...result.plan, approvedBy: by };
  await store.save(plan);
  return { ok: true, plan };
}

/**
 * The person closes the session's open plan (finished, or set aside to move on): its open steps stay on it as left
 * open, and it no longer holds the session's work. Refused when no plan is open.
 */
export async function closeSessionPlan(
  store: PlanStore,
  sessionId: string,
  now: number,
  by: string | null = null,
): Promise<PlanActionResult> {
  const open = await store.current(sessionId);
  if (open === null) return { ok: false, reason: 'no plan is open' };
  const plan = closePlan(open, { by, now });
  await store.save(plan);
  return { ok: true, plan };
}

/** The person comments on a section of the open plan. */
export async function commentOnPlan(
  store: PlanStore,
  sessionId: string,
  comment: { readonly id: string; readonly section: string; readonly text: string; readonly by: string },
  now: number,
): Promise<PlanActionResult> {
  const open = await store.current(sessionId);
  if (open === null) return { ok: false, reason: 'no plan is open' };
  const sections = ['context', 'decisions', 'steps', 'risks', ...open.document.steps.map((step) => step.id)];
  if (!sections.includes(comment.section)) return { ok: false, reason: `no section ${comment.section} in the plan` };
  if (comment.text.trim() === '') return { ok: false, reason: 'a comment needs text' };
  const plan = commentOn(open, { ...comment, text: comment.text.trim() }, now);
  await store.save(plan);
  return { ok: true, plan };
}

/**
 * The person edits the plan inline: their document becomes a new version, critiqued like the model's (an edited plan
 * is approved like any other, never by the edit itself).
 */
export async function editPlan(
  input: Omit<Parameters<typeof submitPlan>[0], 'newId'> & { readonly newId?: () => string },
): Promise<PlanActionResult> {
  const open = await input.store.current(input.sessionId);
  if (open === null) return { ok: false, reason: 'no plan is open' };
  const plan = await submitPlan({ ...input, newId: input.newId ?? (() => open.id) });
  return { ok: true, plan };
}
