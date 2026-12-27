/**
 * Idle-only machines on the hub's side (ledger A3.16; DESIGN.md § Harness ideas 10). A worker that is someone's own
 * computer can be limited to the times its person is away. The worker reports the signals (`IdleReport`, protocol 1.3:
 * input idle seconds, screen lock, outside hours); this decides whether the machine may take a NEW job now.
 *
 * Fails closed: an idle-only machine with no report, a stale report, or only unknown signals is NOT away, so it takes
 * nothing. A job already running is never touched here (the board's controls and the ladder own that).
 */
import { isAway, type IdleReport } from '../../../packages/tool-host/src/protocol/index.ts';

export interface IdlePolicy {
  /** Off: the machine takes work whenever its reservation has room. */
  readonly idleOnly: boolean;
  /** How long without input counts as away, when no other signal says so. */
  readonly minIdleSeconds: number;
}

export const DEFAULT_IDLE_POLICY: IdlePolicy = { idleOnly: false, minIdleSeconds: 300 };

/** A report older than this is no report: the person may have come back since the last sample. */
export const IDLE_REPORT_MAX_AGE_MS = 90_000;

export const idlePolicyProblem = (policy: IdlePolicy): string | null =>
  !Number.isInteger(policy.minIdleSeconds) || policy.minIdleSeconds < 30 || policy.minIdleSeconds > 86_400
    ? 'Idle time is between 30 seconds and a day.'
    : null;

/** Why a machine may not take a job for its person's sake, or null. */
export type IdleBlock = 'busy' | 'unknown';

export function idleBlock(policy: IdlePolicy, report: IdleReport | null | undefined, nowMs: number): IdleBlock | null {
  if (!policy.idleOnly) return null;
  if (report === null || report === undefined || nowMs - report.sampledAt > IDLE_REPORT_MAX_AGE_MS) return 'unknown';
  return isAway(report, policy.minIdleSeconds) ? null : 'busy';
}
