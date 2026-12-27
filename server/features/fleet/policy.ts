/**
 * The fleet's placement policy (ledger A3.15, A3.16, A3.17): per machine its tags and idle-only setting, the change
 * rules, and what each worker last REPORTED (idle signals, capabilities). `gateVerdict` is the one pure answer to "may
 * this machine take this job now, and if not, why": the scheduler asks it for every candidate, and the dry run
 * (./policy-dryrun.ts) asks it of a state that does not exist yet.
 *
 * Order of the checks, which is the order of what a person can fix: a tag that bars the machine, what the job needs,
 * the change window, and last the machine's person being at it.
 */
import type { CapabilityReport, IdleReport } from '../../../packages/tool-host/src/protocol/index.ts';
import type { Mode } from '../../../packages/agent-runtime/src/types.ts';
import type { WaitReason } from './admission-types.ts';
import { matchCapability, type PlacementNeeds } from './capability.ts';
import { DEFAULT_CHANGE_RULES, evaluateChange, ruleProblem, type ChangeRule } from './change-rules.ts';
import { DEFAULT_IDLE_POLICY, idleBlock, idlePolicyProblem, type IdlePolicy } from './idle-policy.ts';
import { isUntargetable, normalizeTags } from './tags.ts';

export interface MachinePolicy {
  readonly tags: readonly string[];
  readonly idle: IdlePolicy;
  /**
   * A3.26: what the machine has that a job may need and a report cannot show (`docker`, `git-history`, `firefox`,
   * `home-paths`): declared by a person, in the tag vocabulary. Absent: none declared.
   */
  readonly features?: readonly string[];
}

export interface MachineReports {
  readonly idle: IdleReport | null;
  readonly capabilities: CapabilityReport | null;
}

/** All of it as plain data: a dry run builds a changed copy and asks the same questions of it. */
export interface PolicyState {
  readonly machines: ReadonlyMap<string, MachinePolicy>;
  readonly rules: readonly ChangeRule[];
  readonly reports: ReadonlyMap<string, MachineReports>;
}

/** What a person may change (the board's form, and the dry run's input). */
export interface PolicyChange {
  /** The machine whose tags or idle setting change; null for a change of the rules alone. */
  readonly machineId: string | null;
  readonly tags?: readonly string[];
  readonly idle?: IdlePolicy;
  /** A3.26: replaces the machine's declared features. */
  readonly features?: readonly string[];
  /** Replaces the whole rule set. */
  readonly rules?: readonly ChangeRule[];
}

/** The job a gate judges: its needs, and whether it named the machine. */
export interface GateJob {
  readonly needs?: PlacementNeeds;
  readonly machineId: string | null;
}

export const EMPTY_POLICY: MachinePolicy = { tags: [], idle: DEFAULT_IDLE_POLICY };
const NO_REPORTS: MachineReports = { idle: null, capabilities: null };

export const newPolicyState = (): PolicyState => ({
  machines: new Map(),
  rules: DEFAULT_CHANGE_RULES,
  reports: new Map(),
});

export const policyOf = (state: PolicyState, machineId: string): MachinePolicy =>
  state.machines.get(machineId) ?? EMPTY_POLICY;
export const reportsOf = (state: PolicyState, machineId: string): MachineReports =>
  state.reports.get(machineId) ?? NO_REPORTS;

/** Null when `machineId` may take `job` now; else why not. */
export function gateVerdict(state: PolicyState, machineId: string, job: GateJob, at: Date): WaitReason | null {
  const policy = policyOf(state, machineId);
  const reports = reportsOf(state, machineId);
  if (isUntargetable(policy.tags)) return { kind: 'tag', tag: 'kiosk', why: 'untargetable' };
  const miss = matchCapability(reports.capabilities, job.needs);
  if (miss !== null) return { kind: 'needs', need: miss.need, wanted: miss.wanted };
  const feature = missingFeature(policy.features ?? [], job.needs?.features);
  if (feature !== null) return { kind: 'needs', need: 'feature', wanted: feature };
  const change = evaluateChange(policy.tags, state.rules, at);
  if (change.waiting !== null) return { kind: 'tag', tag: change.waiting.tag, why: 'window' };
  const block = idleBlock(policy.idle, reports.idle, at.getTime());
  return block === null ? null : { kind: 'idle', unknown: block === 'unknown' };
}

/** Every action on this machine needs a person's approval: the mode ceiling for a job placed there. */
export function modeCeilingOf(state: PolicyState, machineId: string, at: Date): Mode | null {
  return evaluateChange(policyOf(state, machineId).tags, state.rules, at).ask ? 'ask' : null;
}

/** Why `change` cannot be made, or null. */
export function changeProblem(change: PolicyChange): string | null {
  if (change.machineId === null && change.rules === undefined) return 'Name a machine, or send the rules.';
  if (
    change.machineId === null &&
    (change.tags !== undefined || change.idle !== undefined || change.features !== undefined)
  ) {
    return 'Tags, features and idle settings belong to a machine.';
  }
  if (change.tags !== undefined && normalizeTags(change.tags) === null) {
    return 'Tags are lower-case words (letters, digits, dashes), at most 8.';
  }
  if (change.features !== undefined && normalizeTags(change.features) === null) {
    return 'Features are lower-case words (letters, digits, dashes), at most 8.';
  }
  if (change.idle !== undefined) {
    const problem = idlePolicyProblem(change.idle);
    if (problem !== null) return problem;
  }
  return change.rules === undefined ? null : ruleProblem(change.rules);
}

/** The state after `change`: a new state, the old one untouched. The change is assumed valid (`changeProblem`). */
export function withChange(state: PolicyState, change: PolicyChange): PolicyState {
  const machines = new Map(state.machines);
  if (change.machineId !== null) {
    const before = policyOf(state, change.machineId);
    machines.set(change.machineId, {
      tags: change.tags === undefined ? before.tags : (normalizeTags(change.tags) ?? before.tags),
      idle: change.idle ?? before.idle,
      features:
        change.features === undefined
          ? (before.features ?? [])
          : (normalizeTags(change.features) ?? before.features ?? []),
    });
  }
  return { ...state, machines, rules: change.rules ?? state.rules };
}

export function withReports(state: PolicyState, machineId: string, reports: Partial<MachineReports>): PolicyState {
  const next = new Map(state.reports);
  next.set(machineId, { ...reportsOf(state, machineId), ...reports });
  return { ...state, reports: next };
}

/** The first feature `needs` asks for that the machine does not declare, or null. */
export function missingFeature(declared: readonly string[], needed: readonly string[] | undefined): string | null {
  for (const feature of needed ?? []) if (!declared.includes(feature.trim().toLowerCase())) return feature;
  return null;
}
