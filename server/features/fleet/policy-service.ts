/**
 * The fleet's policy as a service (ledger A3.15-A3.17): the state (./policy.ts) held in memory and kept in its tables,
 * the reports workers send, the gate the scheduler asks, and the dry run. Every change goes through `apply`, which
 * validates, writes, and only then replaces the state; `preview` never writes and never replaces anything.
 */
import type { CapabilityReport, IdleReport } from '../../../packages/tool-host/src/protocol/index.ts';
import type { Mode } from '../../../packages/agent-runtime/src/types.ts';
import { HttpError } from '../../core/errors.ts';
import type { WaitReason } from './admission-types.ts';
import { dryRun, type DryRun, type FleetView } from './policy-dryrun.ts';
import {
  changeProblem,
  gateVerdict,
  modeCeilingOf,
  newPolicyState,
  policyOf,
  withChange,
  withReports,
  type GateJob,
  type MachinePolicy,
  type PolicyChange,
  type PolicyState,
} from './policy.ts';
import { loadPolicy, saveMachinePolicy, saveRules, type FleetPolicyDb } from './policy-repo.ts';

/** What the scheduler asks (./scheduler.ts); a test passes its own. */
export interface PlacementGate {
  /** Null: the machine may take the job now. */
  verdict(machineId: string, job: GateJob): WaitReason | null;
  /** The mode ceiling a job placed on the machine is held to, or null. */
  modeCeiling(machineId: string): Mode | null;
  /** Why a job that NAMES this machine is refused outright (never merely queued), or null. */
  refusal(machineId: string): string | null;
}

export interface FleetPolicyOptions {
  /** Without a database the policy lives in memory only (tests). */
  readonly db?: FleetPolicyDb | null;
  readonly now: () => Date;
  readonly onChange?: () => void;
}

export class FleetPolicy implements PlacementGate {
  readonly #db: FleetPolicyDb | null;
  readonly #now: () => Date;
  readonly #onChange: () => void;
  #state: PolicyState = newPolicyState();

  constructor(options: FleetPolicyOptions) {
    this.#db = options.db ?? null;
    this.#now = options.now;
    this.#onChange = options.onChange ?? (() => undefined);
  }

  async load(): Promise<void> {
    if (this.#db !== null) this.#state = await loadPolicy(this.#db);
  }

  /** The state as plain data (the board's answer, and what a proof compares before and after). */
  state(): PolicyState {
    return this.#state;
  }

  machinePolicy(machineId: string): MachinePolicy {
    return policyOf(this.#state, machineId);
  }

  verdict(machineId: string, job: GateJob): WaitReason | null {
    return gateVerdict(this.#state, machineId, job, this.#now());
  }

  modeCeiling(machineId: string): Mode | null {
    return modeCeilingOf(this.#state, machineId, this.#now());
  }

  refusal(machineId: string): string | null {
    return policyOf(this.#state, machineId).tags.includes('kiosk')
      ? 'That machine is tagged kiosk, which takes no work until the tag is removed.'
      : null;
  }

  /** A worker's latest signals (hello, then every `sys.stats`). Unknown fields are not carried over. */
  report(machineId: string, reports: { readonly idle?: IdleReport; readonly capabilities?: CapabilityReport }): void {
    this.#state = withReports(this.#state, machineId, reports);
    this.#onChange();
  }

  /** What `change` would do, applying nothing. */
  preview(change: PolicyChange, view: FleetView): DryRun {
    return dryRun(this.#state, view, change, this.#now());
  }

  /** Validates, stores, then replaces the state; the scheduler is told so a waiting job tries again. */
  async apply(change: PolicyChange, by: string | null): Promise<void> {
    const problem = changeProblem(change);
    if (problem !== null) throw new HttpError('validation', problem);
    const next = withChange(this.#state, change);
    if (this.#db !== null) {
      if (change.machineId !== null) {
        await saveMachinePolicy(this.#db, change.machineId, policyOf(next, change.machineId), by);
      }
      if (change.rules !== undefined) await saveRules(this.#db, next.rules, by);
    }
    this.#state = next;
    this.#onChange();
  }
}
