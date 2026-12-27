/**
 * The plan critic (§ Planning mode, step 5): checks a plan against the code before the person sees it. Every file the
 * plan names as existing must exist, every file it creates must not, every step needs a check, steps and lanes must
 * agree, and nothing may contradict the project's invariants or instruction rules. Problems go back to the planner.
 * Pure over two small ports, so it needs no model: the critic SUBAGENT adds judgement on top of these hard checks.
 */
import { matchesGlob, normalizeRelative } from './paths.ts';
import type { PlanDocument, PlanProblem } from './types.ts';

export interface FileProbe {
  exists(path: string, signal: AbortSignal): Promise<boolean>;
}

/** A path the project forbids plans to create or touch (an invariant of kind `forbid_path`, or an instruction). */
export interface ForbiddenPath {
  readonly glob: string;
  readonly kind: 'invariant' | 'instruction';
  readonly why: string;
}

export interface CritiqueResult {
  readonly ok: boolean;
  readonly problems: readonly PlanProblem[];
  /**
   * What the plan should still consider, without blocking it (A5.68): a step that builds a behaviour whose check only
   * tests its parts. Absent: nothing to add.
   */
  readonly advice?: readonly string[];
}

/**
 * Checks that run the product, or a behaviour, as a whole (A5.68, 2026-11-26): OpenCode's full-lap AI check found its
 * AI stuck on the grass and made it add a recovery; Cuck Code's AI check only asserted "brake > 0 near the hairpin",
 * which can never find that. Words, not judgement: the model-judged critic is A5.55.
 */
const WHOLE_CHECK =
  /end[- ]to[- ]end|\be2e\b|closed[- ]loop|integration|headless|in[- ]browser|browser|screenshot|playwright|puppeteer|smoke|simulat|full (?:run|race|lap|game|flow|request|session|pipeline|round trip)|whole|a (?:complete|full) |through the real|drive[sn]? (?:it|the|a) |round[- ]trip|boots?\b|starts? the (?:app|server|game)|runs? the (?:app|server|game|cli|binary)|completes? (?:a|the) (?:lap|race|run|flow)/i;

/** A step that builds a behaviour (a loop, an agent, a service, a flow), judged by its title: these want a whole check. */
const BEHAVIOUR_STEP =
  /\b(?:ai|agent|bot|physics|simulation|sim|engine|game ?loop|loop|race|controller|scheduler|worker|service|server|api|endpoint|pipeline|flow|wizard|checkout|sync|state machine|player|opponent|driver)\b/i;

/** Plans this long must check the product as a whole at least once (shorter ones are small changes). */
export const WHOLE_CHECK_MIN_STEPS = 4;

export function hasWholeCheck(check: string): boolean {
  return WHOLE_CHECK.test(check);
}

export async function critiquePlan(
  plan: PlanDocument,
  deps: { readonly probe: FileProbe; readonly forbidden: readonly ForbiddenPath[] },
  signal: AbortSignal,
): Promise<CritiqueResult> {
  const problems: PlanProblem[] = [];
  const add = (kind: PlanProblem['kind'], stepId: string | null, message: string): void => {
    problems.push({ kind, stepId, message });
  };
  if (plan.steps.length === 0) add('no_steps', null, 'the plan has no steps');
  const ids = new Set<string>();
  // Paths an earlier step creates: a later step may edit them though they are not on disk yet.
  const createdEarlier = new Set<string>();
  for (const step of plan.steps) {
    if (ids.has(step.id)) add('duplicate_step', step.id, `two steps are named ${step.id}`);
    ids.add(step.id);
    if (step.check.trim() === '') add('no_check', step.id, `step ${step.id} says nothing about how it is checked`);
    for (const file of step.files) {
      const path = normalizeRelative(file.path);
      if (path === null) {
        add('path', step.id, `${file.path} is not a root-relative path inside the project`);
        continue;
      }
      for (const rule of deps.forbidden) {
        if (matchesGlob(rule.glob, path)) add(rule.kind, step.id, `${path} is ruled out: ${rule.why}`);
      }
      const present = await deps.probe.exists(path, signal);
      if (!file.isNew && !present && !createdEarlier.has(path))
        add('missing_file', step.id, `${path} does not exist (mark it new, or fix the path)`);
      if (file.isNew && present && !createdEarlier.has(path))
        add('file_exists', step.id, `${path} already exists but the step creates it`);
      if (file.isNew) createdEarlier.add(path);
    }
  }
  // A5.68: a plan of some size checks the product as a whole somewhere (usually its last step), and each step that
  // builds a behaviour is advised to check that behaviour run whole, not only its parts.
  if (plan.steps.length >= WHOLE_CHECK_MIN_STEPS && !plan.steps.some((step) => hasWholeCheck(step.check))) {
    const last = plan.steps.at(-1)?.id ?? null;
    add(
      'no_whole_check',
      last,
      'no step checks the result as a whole: give the last step (or each step that builds a behaviour) a check that runs ' +
        'it end to end the way it will be used (start the app and drive it, a headless full run, an integration test, a ' +
        'browser screenshot read back), not only unit tests of its parts',
    );
  }
  const advice: string[] = [];
  for (const step of plan.steps) {
    if (BEHAVIOUR_STEP.test(step.title) && step.check.trim() !== '' && !hasWholeCheck(step.check))
      advice.push(
        `step ${step.id} builds a behaviour, and its check tests its parts only: add one that runs it whole and closed ` +
          'loop (for an AI: a full lap through the real physics staying on the road; for a service: a real request ' +
          'through it), which finds what part tests cannot (an AI stuck on the grass)',
      );
  }
  for (const lane of plan.lanes) {
    for (const stepId of lane.stepIds) {
      if (!ids.has(stepId))
        add('unknown_lane_step', stepId, `lane ${lane.id} names step ${stepId}, which is not in the plan`);
    }
  }
  return { ok: problems.length === 0, problems, ...(advice.length === 0 ? {} : { advice }) };
}
