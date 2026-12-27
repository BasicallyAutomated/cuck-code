/**
 * Planning mode's policy (A2.24), pure and total. Four decisions, each security-relevant, so each is one small
 * function the verify script also runs mutants against (scripts/verify/plan-mode.ts):
 *
 *  1. `offeredInMode`: in `plan` the model is OFFERED no write tool at all except the plan (the gate removes them,
 *     rather than telling the model not to use them), and the shell's `run_command` for read-only commands. A tool
 *     only counts as "the plan" (or "the shell") when it is named so AND comes from its own folder, so another folder
 *     cannot smuggle a write in under the name.
 *  2. `decideAction`: the same rule at the moment of execution (a model can name a tool it was not offered; a command
 *     runs only when the safe-command classifier proves it read-only: `planSafeCommand`), and
 *     "nothing runs before approval": while a plan is open, a change runs only once the person approved it, and an
 *     edit only inside the approved steps' files.
 *  3. `approve`: only a plan whose critique came back clean can be approved; an empty or unknown selection is refused.
 *  4. `checkScope`: a new step, a dropped check, a different approach or a touched file outside the approved steps
 *     stops for re-approval.
 *
 * And always: an edit of a plan file (the data folder's `plans/`) is refused, plan or no plan, in every mode.
 */
import type { Mode, ToolEffect } from '../types.ts';
import { isSafeCommand } from '../gate/safe-commands.ts';
import { projectFolders } from '../project-folders.ts';
import { normalizeRelative } from './paths.ts';
import type { ActionVerdict, PlanChange, PlanRecord, PlanStatus, ScopeVerdict } from './types.ts';

/** The one write plan mode allows: putting the plan itself in front of the person. */
export const PLAN_MODE_WRITES: readonly string[] = ['submit_plan'];
export const PLANNING_FOLDER = 'planning';
/**
 * What a write in plan mode answers (a model can name a tool it was not offered): the way out, never a bare "not
 * offered" (2026-12-01, "SlingShot Example": a Plan-mode model that wanted to write a file wrote its to-do list twenty
 * times instead, and never submitted the plan). Refused before the gate, so no person is asked about it.
 */
export const PLAN_MODE_REFUSAL =
  'Plan mode: describe this change in your plan with submit_plan; nothing is written until the person approves';
/**
 * The tool that closes the open plan (../tools/planning/index.ts): it asks the PERSON itself in every mode, so no mode
 * asks before it, and a plan it is about to close never holds it back (a stopped plan is what it is for).
 */
export const PLAN_CLOSE_TOOL = 'close_plan';
/**
 * The shell tool plan mode offers (2026-12-07, backlog plan-mode-gate: a Plan-mode agent could not run `git log`
 * or `ls` to inspect the project): only for a command the safe-command classifier proves read-only.
 */
export const PLAN_SHELL_TOOL = 'run_command';
export const SHELL_FOLDER = 'shell';
/** The tool host's own command call, as a host request names it (../gate/host.ts: its tool, no folder). */
export const HOST_SHELL_TOOL = 'cmd.run';

/**
 * Whether a plan has ended (finished, or closed by the person): it is no longer the session's open plan, so it holds
 * nothing (the gate, the scope watch), recites nothing and asks for no progress.
 */
export const planEnded = (status: PlanStatus): boolean => status === 'done' || status === 'closed';

export interface OfferableTool {
  readonly name: string;
  readonly folder: string;
  readonly readOnly: boolean;
}

/** Whether `tool` is the plan write plan mode allows. */
export function isPlanWrite(tool: Pick<OfferableTool, 'name' | 'folder'>): boolean {
  return tool.folder === PLANNING_FOLDER && PLAN_MODE_WRITES.includes(tool.name);
}

/** Whether `tool` is the planning folder's own `close_plan` (a lookalike from another folder is not). */
export function isPlanClose(tool: Pick<OfferableTool, 'name' | 'folder'>): boolean {
  return tool.folder === PLANNING_FOLDER && tool.name === PLAN_CLOSE_TOOL;
}

/** Whether `tool` is the shell's own `run_command` (a lookalike from another folder is not). */
export function isPlanShell(tool: Pick<OfferableTool, 'name' | 'folder'>): boolean {
  return tool.folder === SHELL_FOLDER && tool.name === PLAN_SHELL_TOOL;
}

/**
 * Whether plan mode lets `command` run: the safe-command classifier (../gate/safe-commands.ts) proves every part of it
 * a read (`git log`, `ls`, `cat`, `node --check`), so nothing it does changes a file, a service or a machine. The one
 * rule every plan gate asks: this policy, the runtime's answer to the host (../gate/host.ts) and the tool host's own
 * plan branch (told by the runtime's in-process port, ../tool-host.ts).
 */
export function planSafeCommand(command: string): boolean {
  return isSafeCommand({ tool: PLAN_SHELL_TOOL, effect: 'execute', target: command });
}

/**
 * The tools a session in `mode` is offered: in `plan`, reads, the plan and the shell (read-only commands only, see
 * decideAction); otherwise all of them.
 */
export function offeredInMode<T extends OfferableTool>(mode: Mode, tools: readonly T[]): readonly T[] {
  if (mode !== 'plan') return tools;
  return tools.filter((tool) => tool.readOnly || isPlanWrite(tool) || isPlanShell(tool));
}

export interface ActionContext {
  readonly mode: Mode;
  readonly tool: OfferableTool;
  readonly effect: ToolEffect;
  /** Root-relative paths the call names (an edit's file); empty when it names none. */
  readonly paths: readonly string[];
  /** The session's open plan, or null when it has none. */
  readonly plan: PlanRecord | null;
  /** The project's data folder (the harness's `dataFolder`): where plan files live; null without a harness. */
  readonly dataFolder: string | null;
  /** A command call's command line (the shell's `run_command`, the host's `cmd.run`): what plan mode classifies. */
  readonly command?: string | undefined;
}

/** The approved steps' files, normalized: what an edit may touch without asking again. */
/** The files of the steps the person has not approved (of an approved plan). */
export function heldScope(plan: PlanRecord): ReadonlySet<string> {
  const held = new Set<string>();
  for (const step of plan.document.steps) {
    if (plan.approvedStepIds.includes(step.id)) continue;
    for (const file of step.files) {
      const path = normalizeRelative(file.path);
      if (path !== null) held.add(path);
    }
  }
  return held;
}

export function approvedScope(plan: PlanRecord): ReadonlySet<string> {
  const scope = new Set<string>();
  if (plan.status !== 'approved') return scope;
  for (const step of plan.document.steps) {
    if (!plan.approvedStepIds.includes(step.id)) continue;
    for (const file of step.files) {
      const path = normalizeRelative(file.path);
      if (path !== null) scope.add(path);
    }
  }
  return scope;
}

const refuse = (reason: string): ActionVerdict => ({ allow: false, reason });
const ALLOW: ActionVerdict = { allow: true };

/**
 * Whether an edit names a plan file (normalized, so `./<folder>//plans/x.md` counts too). Plans live in the project's
 * data folder and the agent never edits them itself (the person approves through the host).
 */
export const touchesPlanFiles = (paths: readonly string[], dataFolder: string | null): boolean => {
  if (dataFolder === null) return false;
  const prefix = projectFolders(dataFolder).plansPrefix;
  return paths.some((path) => (normalizeRelative(path) ?? '').startsWith(prefix));
};

/** Decides one call. Reads always pass; see the file header for the rest. */
export function decideAction(context: ActionContext): ActionVerdict {
  const { mode, tool, plan } = context;
  if (tool.readOnly) return ALLOW;
  // A plan is the person's to approve: an agent's edit of a plan file would approve its own work.
  if (context.effect === 'edit' && touchesPlanFiles(context.paths, context.dataFolder)) {
    return refuse('plan files are written by the planning tools and the person, never edited directly');
  }
  if (mode === 'plan') {
    if (isPlanWrite(tool)) return ALLOW;
    // A command the classifier proves read-only (git log, ls, cat, node --check): nothing it does changes anything.
    const command =
      isPlanShell(tool) || (tool.folder === '' && tool.name === HOST_SHELL_TOOL) ? context.command : undefined;
    return command !== undefined && planSafeCommand(command) ? ALLOW : refuse(PLAN_MODE_REFUSAL);
  }
  // The plan itself and its bookkeeping are always allowed to change the plan record; closing it asks the person.
  if (isPlanWrite(tool) || isPlanClose(tool)) return ALLOW;
  // A finished or closed plan holds nothing (2026-11-29: a new feature in the same chat after the plan).
  if (plan === null || planEnded(plan.status)) return ALLOW;
  if (plan.status !== 'approved') {
    return refuse(
      plan.status === 'needs_reapproval'
        ? 'the work went beyond the approved plan: it waits for the person to approve the change'
        : 'the plan is not approved yet: nothing runs before approval',
    );
  }
  if (context.effect === 'edit') {
    if (context.paths.length === 0) return refuse('an edit that names no file cannot be checked against the plan');
    // An approved plan covers its project folder (2026-11-26: refusing a helper file in its own project was
    // "a little aggressive"): a file inside the project that no step names is allowed, and recorded on the plan as a
    // deviation (./scope-watch.ts › holdToPlan). Refused: a path outside the project, and a file of a step the person
    // did NOT approve (approving some steps still holds the rest).
    const scope = approvedScope(plan);
    const held = heldScope(plan);
    for (const path of context.paths) {
      const normalized = normalizeRelative(path);
      if (normalized === null) return refuse(`${path} is outside the project: it needs re-approval`);
      if (!scope.has(normalized) && held.has(normalized)) {
        return refuse(`${path} belongs to a step the person has not approved yet`);
      }
    }
  }
  return ALLOW;
}

/** Whether a change stays inside what was approved. A plan that is not approved has no scope: nothing is within. */
export function checkScope(plan: PlanRecord, change: PlanChange): ScopeVerdict {
  if (plan.status !== 'approved') return { within: false, reasons: ['the plan is not approved'] };
  switch (change.kind) {
    case 'new_step':
      return { within: false, reasons: [`a new step ("${change.title}") is beyond the approved plan`] };
    case 'drop_check':
      return { within: false, reasons: [`dropping the check of step ${change.stepId} is beyond the approved plan`] };
    case 'new_approach':
      return {
        within: false,
        reasons: [`a different approach for step ${change.stepId} is beyond the approved plan: ${change.summary}`],
      };
    case 'touch': {
      const scope = approvedScope(plan);
      const outside = change.paths.filter((path) => {
        const normalized = normalizeRelative(path);
        return normalized === null || !scope.has(normalized);
      });
      return outside.length === 0
        ? { within: true }
        : { within: false, reasons: outside.map((path) => `${path} is not in an approved step`) };
    }
  }
}

export type ApprovalResult =
  { readonly ok: true; readonly plan: PlanRecord } | { readonly ok: false; readonly reason: string };

/** Approves the whole plan (`'all'`) or the chosen steps. Only a clean critique can be approved. */
export function approve(plan: PlanRecord, steps: 'all' | readonly string[], now: number): ApprovalResult {
  if (plan.status !== 'critiqued' || plan.critique?.ok !== true) {
    return { ok: false, reason: 'only a plan the critic found no problem with can be approved' };
  }
  const known = plan.document.steps.map((step) => step.id);
  const chosen = steps === 'all' ? known : [...new Set(steps)];
  if (chosen.length === 0) return { ok: false, reason: 'approve at least one step' };
  const unknown = chosen.filter((id) => !known.includes(id));
  if (unknown.length > 0) return { ok: false, reason: `no such step: ${unknown.join(', ')}` };
  return { ok: true, plan: { ...plan, status: 'approved', approvedStepIds: chosen, updatedAt: now } };
}

/** The policy as one record, so the proof can run the same claims against a broken copy (a mutant). */
export interface PlanPolicy {
  readonly offeredInMode: typeof offeredInMode;
  readonly decideAction: typeof decideAction;
  readonly checkScope: typeof checkScope;
  readonly approve: typeof approve;
}

export const PLAN_POLICY: PlanPolicy = { offeredInMode, decideAction, checkScope, approve };
