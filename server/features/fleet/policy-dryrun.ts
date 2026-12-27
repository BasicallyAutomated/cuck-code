/**
 * The dry run of a policy change (ledger A3.15; DESIGN.md § Additions 7: "automations must do a dry run first wherever
 * the tool supports one"). It answers "what would move" for a tag, an idle setting or a rule change, and applies
 * NOTHING: it builds the changed state as a new value (`withChange` never mutates), asks the same gate the scheduler
 * asks, and lists the differences. Pure, so the proof can compare the policy before and after byte for byte.
 */
import type { WaitReason } from './admission-types.ts';
import {
  changeProblem,
  gateVerdict,
  modeCeilingOf,
  withChange,
  type GateJob,
  type PolicyChange,
  type PolicyState,
} from './policy.ts';

/** What the fleet holds right now that a change could touch (the service reads it from the core). */
export interface FleetView {
  /** The machines that are up. */
  readonly machines: readonly { readonly id: string }[];
  readonly running: readonly { readonly id: string; readonly label: string; readonly machineId: string }[];
  readonly queued: readonly { readonly id: string; readonly label: string; readonly job: GateJob }[];
}

export interface DryRunRunning {
  readonly jobId: string;
  readonly label: string;
  readonly machineId: string;
  /** `keeps-running`: it stays (a running job is never taken off a machine); `now-asks`: its actions now need approval. */
  readonly effects: readonly ('keeps-running' | 'now-asks')[];
}

export interface DryRunQueued {
  readonly jobId: string;
  readonly label: string;
  /** The machines that could take it now, before and after the change. */
  readonly before: readonly string[];
  readonly after: readonly string[];
  /** `moves`: it would go elsewhere; `waits`: nothing could take it; `unblocked`: something could now. */
  readonly effect: 'moves' | 'waits' | 'unblocked';
  /** Why it would wait, when it waits. */
  readonly reason: WaitReason | null;
}

export interface DryRun {
  /** Always false: a dry run applies nothing. */
  readonly applied: false;
  readonly machineId: string | null;
  readonly problem: string | null;
  readonly running: readonly DryRunRunning[];
  readonly queued: readonly DryRunQueued[];
}

function takers(state: PolicyState, view: FleetView, job: GateJob, at: Date): readonly string[] {
  return view.machines
    .filter((machine) => job.machineId === null || machine.id === job.machineId)
    .filter((machine) => gateVerdict(state, machine.id, job, at) === null)
    .map((machine) => machine.id);
}

export function dryRun(state: PolicyState, view: FleetView, change: PolicyChange, at: Date): DryRun {
  const problem = changeProblem(change);
  if (problem !== null) return { applied: false, machineId: change.machineId, problem, running: [], queued: [] };
  const next = withChange(state, change);
  const running: DryRunRunning[] = [];
  for (const job of view.running) {
    const effects: ('keeps-running' | 'now-asks')[] = [];
    const wasOpen = gateVerdict(state, job.machineId, { machineId: null }, at) === null;
    if (wasOpen && gateVerdict(next, job.machineId, { machineId: null }, at) !== null) effects.push('keeps-running');
    if (modeCeilingOf(state, job.machineId, at) === null && modeCeilingOf(next, job.machineId, at) === 'ask') {
      effects.push('now-asks');
    }
    if (effects.length > 0) running.push({ jobId: job.id, label: job.label, machineId: job.machineId, effects });
  }
  const queued: DryRunQueued[] = [];
  for (const waiting of view.queued) {
    const before = takers(state, view, waiting.job, at);
    const after = takers(next, view, waiting.job, at);
    if (before.length === after.length && before.every((id, index) => id === after[index])) continue;
    const effect = after.length === 0 ? 'waits' : before.length === 0 ? 'unblocked' : 'moves';
    const reason = effect === 'waits' ? firstReason(next, view, waiting.job, at) : null;
    queued.push({ jobId: waiting.id, label: waiting.label, before, after, effect, reason });
  }
  return { applied: false, machineId: change.machineId, problem: null, running, queued };
}

function firstReason(state: PolicyState, view: FleetView, job: GateJob, at: Date): WaitReason | null {
  for (const machine of view.machines) {
    if (job.machineId !== null && machine.id !== job.machineId) continue;
    const verdict = gateVerdict(state, machine.id, job, at);
    if (verdict !== null) return verdict;
  }
  return null;
}
