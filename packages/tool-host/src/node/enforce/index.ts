/**
 * Enforcement on the Node tool host (ledger A3.9): the probe (./probe.ts), the per-job scope (./scope.ts), and the
 * glue the host uses — a `sys.stats` that carries the report, and a process wrapper that starts every command in
 * its job's limits when the host was created with them (`createNodeToolHost({ enforce })`).
 *
 * A worker (CC14's `cuck worker`) creates one host per lease with the lease's request as the limits; the board then
 * shows what each machine can really hold a job to. A host made without limits starts commands as it always did.
 */
import { spawn } from 'node:child_process';
import type { HostStats } from '../../host/types.ts';
import type { EnforcementReport } from '../../protocol/tools.ts';
import { enforcementFrom, probeFacts, type EnforcementFacts } from './probe.ts';
import { freezeArgv, wrapJob, type JobLimits, type WrappedJob } from './scope.ts';
import { DEFAULT_GATE_LIMITS, gateArgv, type ExternalGate } from './gate.ts';

export { enforcementFrom, parseControllers, probeFacts, type Controller, type EnforcementFacts } from './probe.ts';
export { freezeArgv, scopeUnit, wrapJob, type JobLimits, type WrappedJob } from './scope.ts';
export { DEFAULT_GATE_LIMITS, gateArgv, parseGatePrefix, type ExternalGate } from './gate.ts';
export {
  createLongLivedEnforcer,
  defaultLongLivedLimits,
  LongLivedProcesses,
  machineScopeFacts,
  scopeWorks,
  type LongLivedEnforcer,
  type LongLivedOptions,
  type LongLivedPlacement,
} from './long-lived.ts';

/** `sys.stats` with the machine's enforcement report added (protocol 1.2). */
export function withEnforcement(stats: HostStats, report: EnforcementReport): HostStats {
  return {
    read: async (signal) => ({ ...(await stats.read(signal)), enforcement: report }),
  };
}

export interface Enforcer {
  readonly facts: EnforcementFacts;
  readonly report: EnforcementReport;
  readonly limits: JobLimits | null;
  /** The machine's own memory gate every command goes through (./gate.ts); null: the worker's own scopes. */
  readonly gate: ExternalGate | null;
  /** The argv for a job's command (unchanged without limits). */
  wrap(jobId: string, argv: readonly string[]): WrappedJob;
  /** Freezes or thaws a job started with a unit; false when it has none (the caller sends SIGSTOP / SIGCONT). */
  freeze(unit: string | null, freeze: boolean): Promise<boolean>;
}

export async function createEnforcer(
  limits: JobLimits | null,
  facts?: EnforcementFacts,
  gate?: ExternalGate | null,
): Promise<Enforcer> {
  const known = facts ?? (await probeFacts());
  const probed = enforcementFrom(known);
  if (gate !== undefined && gate !== null) {
    // The gate holds memory; what else it holds is its own business, so cpu and pids are reported as not capped.
    const report: EnforcementReport = { memory: 'hard', cpu: 'none', pids: 'none', gpu: probed.gpu };
    const held = limits ?? DEFAULT_GATE_LIMITS;
    return {
      facts: known,
      report,
      // Never null under a gate, so every command is wrapped (a Full lease is held to the default).
      limits: held,
      gate,
      wrap: (jobId, argv) => ({ argv: gateArgv(gate, held, jobId, argv), unit: null, applied: report }),
      // No unit of ours to freeze: the caller sends SIGSTOP / SIGCONT to the group.
      freeze: () => Promise.resolve(false),
    };
  }
  const report = probed;
  return {
    facts: known,
    report,
    limits,
    gate: null,
    wrap: (jobId, argv) =>
      limits === null
        ? { argv, unit: null, applied: { memory: 'none', cpu: 'none', pids: 'none', gpu: report.gpu } }
        : wrapJob(jobId, argv, limits, known, report),
    freeze: (unit, freeze) =>
      unit === null
        ? Promise.resolve(false)
        : new Promise((resolve) => {
            const [command, ...args] = freezeArgv(unit, freeze, known);
            const child = spawn(command ?? 'systemctl', args, { stdio: 'ignore' });
            child.once('error', () => {
              resolve(false);
            });
            child.once('close', (code) => {
              resolve(code === 0);
            });
          }),
  };
}
