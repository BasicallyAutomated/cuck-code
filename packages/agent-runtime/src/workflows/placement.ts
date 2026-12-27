/**
 * Placement policies (A4g.12): which machine runs what, kept apart from the workflows that use it. A policy is a
 * named, versioned list of rules a workflow version REFERS to by name; it never repeats them. Swap or edit the
 * policy and the same flows' jobs move to other machines with no edit to any flow.
 *
 * A job is one pass of the script (`pass`) or one check (`verify`, by its step id). The first rule that matches
 * places it; none matching, the policy's fallback; no policy (or no fallback), the project's own sandbox machine.
 * Pure: the host turns the machine it names into a sandbox there.
 */

export const PLACEMENT_JOB_KINDS = ['pass', 'verify', 'any'] as const;
export type PlacementJobKind = (typeof PLACEMENT_JOB_KINDS)[number];

export interface PlacementRule {
  readonly kind: PlacementJobKind;
  /** Step ids it matches (an id, or a prefix ending in `*`); empty: every step of its kind. */
  readonly steps: readonly string[];
  /** The machine (a runner's id) the matching jobs run on. */
  readonly machine: string;
}

export interface PlacementPolicy {
  readonly name: string;
  readonly version: number;
  readonly rules: readonly PlacementRule[];
  /** Where a job no rule matches runs; null: the project's own sandbox machine. */
  readonly fallback: string | null;
}

export interface PlacementJob {
  readonly kind: 'pass' | 'verify';
  /** The check's step id (`tests`); null for a pass. */
  readonly stepId: string | null;
}

export interface PlacementDecision {
  /** Null: the project's own sandbox machine. */
  readonly machine: string | null;
  /** The rule that placed it (its index), or null for the fallback. */
  readonly rule: number | null;
}

/** At most this many rules in one policy. */
export const MAX_PLACEMENT_RULES = 64;

const stepMatches = (pattern: string, id: string | null): boolean => {
  if (id === null) return false;
  return pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id;
};

export function placeJob(policy: PlacementPolicy | null, job: PlacementJob): PlacementDecision {
  if (policy === null) return { machine: null, rule: null };
  for (const [index, rule] of policy.rules.entries()) {
    if (rule.kind !== 'any' && rule.kind !== job.kind) continue;
    if (rule.steps.length > 0 && !rule.steps.some((pattern) => stepMatches(pattern, job.stepId))) continue;
    return { machine: rule.machine, rule: index };
  }
  return { machine: policy.fallback, rule: null };
}

/** Every machine a policy may place a job on (for the description's "which machines it uses"). */
export const machinesOf = (policy: PlacementPolicy): readonly string[] => [
  ...new Set([...policy.rules.map((rule) => rule.machine), ...(policy.fallback === null ? [] : [policy.fallback])]),
];
