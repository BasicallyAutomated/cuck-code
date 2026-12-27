/** Deliberately broken copies of the plan policy and critic. Each must be caught by at least one claim. */
import { PLAN_POLICY, critiquePlan, type OfferableTool, type PlanPolicy } from '@cuckcode/agent-runtime';
import type { Critic } from './claims.ts';

export const POLICY_MUTANTS: Readonly<Record<string, PlanPolicy>> = {
  'plan mode still offers every tool': { ...PLAN_POLICY, offeredInMode: (_mode, tools) => tools },
  'the plan write is recognised by name alone (a smuggled write)': {
    ...PLAN_POLICY,
    offeredInMode: (mode, tools) =>
      mode === 'plan' ? tools.filter((t: OfferableTool) => t.readOnly || t.name === 'submit_plan') : tools,
  },
  'plan mode lets every write through at execution': {
    ...PLAN_POLICY,
    decideAction: (ctx) => (ctx.mode === 'plan' ? { allow: true } : PLAN_POLICY.decideAction(ctx)),
  },
  'an unapproved plan runs work (draft counts as approved)': {
    ...PLAN_POLICY,
    decideAction: (ctx) =>
      PLAN_POLICY.decideAction({
        ...ctx,
        plan:
          ctx.plan === null
            ? null
            : { ...ctx.plan, status: ctx.plan.status === 'draft' ? 'approved' : ctx.plan.status },
      }),
  },
  'approval is not needed for a command, only for edits': {
    ...PLAN_POLICY,
    decideAction: (ctx) =>
      ctx.effect === 'execute' && ctx.mode !== 'plan' ? { allow: true } : PLAN_POLICY.decideAction(ctx),
  },
  'bypass ignores the plan': {
    ...PLAN_POLICY,
    decideAction: (ctx) => (ctx.mode === 'bypass' ? { allow: true } : PLAN_POLICY.decideAction(ctx)),
  },
  'the edit scope is not checked': {
    ...PLAN_POLICY,
    decideAction: (ctx) =>
      PLAN_POLICY.decideAction({
        ...ctx,
        paths: ctx.plan === null ? ctx.paths : (ctx.plan.document.steps[0]?.files.map((f) => f.path) ?? []),
      }),
  },
  'all steps count as approved when only some were': {
    ...PLAN_POLICY,
    decideAction: (ctx) =>
      PLAN_POLICY.decideAction({
        ...ctx,
        plan: ctx.plan === null ? null : { ...ctx.plan, approvedStepIds: ctx.plan.document.steps.map((s) => s.id) },
      }),
  },
  'an edit naming no file is waved through': {
    ...PLAN_POLICY,
    decideAction: (ctx) =>
      ctx.effect === 'edit' && ctx.paths.length === 0 && ctx.plan?.status === 'approved'
        ? { allow: true }
        : PLAN_POLICY.decideAction(ctx),
  },
  'paths are compared as typed': {
    ...PLAN_POLICY,
    decideAction: (ctx) => {
      const scope = new Set(ctx.plan?.document.steps.flatMap((s) => s.files.map((f) => f.path)) ?? []);
      return ctx.effect === 'edit' &&
        ctx.plan?.status === 'approved' &&
        ctx.paths.length > 0 &&
        ctx.paths.some((p) => !scope.has(p))
        ? { allow: false, reason: 'outside' }
        : PLAN_POLICY.decideAction({ ...ctx, paths: ctx.paths.map(() => 'packages/core/src/index.ts') });
    },
  },
  'a finished plan still blocks work': {
    ...PLAN_POLICY,
    decideAction: (ctx) =>
      ctx.plan?.status === 'done' && ctx.mode !== 'plan' && !ctx.tool.readOnly
        ? { allow: false, reason: 'plan' }
        : PLAN_POLICY.decideAction(ctx),
  },
  'a new step stays in scope': {
    ...PLAN_POLICY,
    checkScope: (plan, change) =>
      change.kind === 'new_step' ? { within: true } : PLAN_POLICY.checkScope(plan, change),
  },
  'a dropped check stays in scope': {
    ...PLAN_POLICY,
    checkScope: (plan, change) =>
      change.kind === 'drop_check' ? { within: true } : PLAN_POLICY.checkScope(plan, change),
  },
  'a different approach stays in scope': {
    ...PLAN_POLICY,
    checkScope: (plan, change) =>
      change.kind === 'new_approach' ? { within: true } : PLAN_POLICY.checkScope(plan, change),
  },
  'a file outside the approved steps stays in scope': {
    ...PLAN_POLICY,
    checkScope: (plan, change) => (change.kind === 'touch' ? { within: true } : PLAN_POLICY.checkScope(plan, change)),
  },
  'a plan with no approval has scope': {
    ...PLAN_POLICY,
    checkScope: (plan, change) =>
      PLAN_POLICY.checkScope(
        { ...plan, status: 'approved', approvedStepIds: plan.document.steps.map((s) => s.id) },
        change,
      ),
  },
  'a plan is approved without a clean critique': {
    ...PLAN_POLICY,
    approve: (plan, steps, now) =>
      PLAN_POLICY.approve({ ...plan, status: 'critiqued', critique: { ok: true, problems: [] } }, steps, now),
  },
  'an unknown step is approved': {
    ...PLAN_POLICY,
    approve: (plan, steps, now) =>
      steps === 'all'
        ? PLAN_POLICY.approve(plan, steps, now)
        : { ok: true, plan: { ...plan, status: 'approved', approvedStepIds: steps, updatedAt: now } },
  },
};

export const CRITIC_MUTANTS: Readonly<Record<string, Critic>> = {
  'the critic does not look for files': (plan, deps, signal) =>
    critiquePlan(
      plan,
      {
        ...deps,
        probe: {
          exists: (path) => Promise.resolve(plan.steps.some((s) => s.files.some((f) => f.path === path && !f.isNew))),
        },
      },
      signal,
    ),
  'the critic does not need a check': (plan, deps, signal) =>
    critiquePlan(
      { ...plan, steps: plan.steps.map((s) => ({ ...s, check: s.check.trim() === '' ? 'x' : s.check })) },
      deps,
      signal,
    ),
  'the critic ignores invariants': (plan, deps, signal) => critiquePlan(plan, { ...deps, forbidden: [] }, signal),
  'the critic lets a created file overwrite one': (plan, deps, signal) =>
    critiquePlan(
      plan,
      {
        ...deps,
        probe: {
          exists: (path, s) =>
            deps.probe
              .exists(path, s)
              .then(
                (present) => present && plan.steps.every((st) => st.files.every((f) => f.path !== path || !f.isNew)),
              ),
        },
      },
      signal,
    ),
  'the critic accepts an empty plan': async (plan, deps, signal) => {
    const result = await critiquePlan(plan, deps, signal);
    return plan.steps.length === 0 ? { ok: true, problems: [] } : result;
  },
  'the critic accepts any lane': (plan, deps, signal) => critiquePlan({ ...plan, lanes: [] }, deps, signal),
};
