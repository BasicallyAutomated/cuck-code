/**
 * Machine tags, change rules, idle-only machines and what each worker reported about itself (ledger A3.15-A3.17;
 * DESIGN.md § Additions 7 and § Harness ideas 10-11). The fleet board's policy panels read and change them; the server
 * (server/features/fleet/policy-service.ts) holds the truth. Endpoints are declared in ./fleet.ts.
 */
import type { IsoTimestamp } from './common.ts';
import type { FleetWaitReason } from './fleet.ts';

export interface FleetChangeWindow {
  /** An IANA zone: the clock the window is read in. */
  readonly timeZone: string;
  /** ISO weekdays, 1 = Monday. */
  readonly days: readonly number[];
  readonly startMinute: number;
  readonly endMinute: number;
}

/** A tag's rule about changes: every action asks, or changes wait for a window of business time. */
export interface FleetChangeRule {
  readonly id: string;
  readonly tag: string;
  readonly requires: 'ask' | 'window';
  readonly window: FleetChangeWindow | null;
}

export interface FleetReportedGpu {
  readonly vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other';
  readonly name: string;
  readonly vramBytes: number | null;
}

/** What a machine said it is (null on the machine: it has not reported). */
export interface FleetCapabilities {
  readonly os: string;
  readonly osVersion: string | null;
  readonly arch: string;
  readonly cores: number;
  readonly memoryBytes: number;
  readonly gpus: readonly FleetReportedGpu[];
}

export interface FleetMachinePolicy {
  readonly id: string;
  readonly label: string;
  readonly online: boolean;
  readonly tags: readonly string[];
  /** Takes work only while its person is away. */
  readonly idleOnly: boolean;
  readonly minIdleSeconds: number;
  /** Away right now by the worker's last report: null when it has none (or it is stale): unknown is never away. */
  readonly away: boolean | null;
  readonly capabilities: FleetCapabilities | null;
  /** Every action there asks (a rule on one of its tags), now. */
  readonly asks: boolean;
  /** A3.26: what the machine declares it has (`docker`, `git-history`), which a job may need. */
  readonly features?: readonly string[] | undefined;
}

export interface FleetPolicyData {
  readonly machines: readonly FleetMachinePolicy[];
  readonly rules: readonly FleetChangeRule[];
  /** The tags offered as choices: the built-in ones, then any in use. */
  readonly knownTags: readonly string[];
  readonly generatedAt: IsoTimestamp;
}

/** PUT or POST /v1/fleet/policy[/preview]: a machine's tags and idle setting, or the rules alone (`machineId` null). */
export interface FleetPolicyChangeRequest {
  readonly machineId: string | null;
  readonly tags?: readonly string[] | undefined;
  readonly idleOnly?: boolean | undefined;
  readonly minIdleSeconds?: number | undefined;
  /** A3.26: replaces the machine's declared features. */
  readonly features?: readonly string[] | undefined;
  /** Replaces the whole rule set. */
  readonly rules?: readonly FleetChangeRule[] | undefined;
}

/** What the dry run says about one running job: it stays, and/or its actions now need approval. */
export interface FleetDryRunRunning {
  readonly jobId: string;
  readonly label: string;
  readonly machineId: string;
  readonly effects: readonly ('keeps-running' | 'now-asks')[];
}

/** What it says about one waiting job: where it could go before and after. */
export interface FleetDryRunQueued {
  readonly jobId: string;
  readonly label: string;
  readonly before: readonly string[];
  readonly after: readonly string[];
  readonly effect: 'moves' | 'waits' | 'unblocked';
  readonly reason: FleetWaitReason | null;
}

/** The answer to a dry run: nothing was applied. */
export interface FleetPolicyDryRun {
  readonly applied: false;
  readonly machineId: string | null;
  /** Why the change is not valid, or null. */
  readonly problem: string | null;
  readonly running: readonly FleetDryRunRunning[];
  readonly queued: readonly FleetDryRunQueued[];
}
