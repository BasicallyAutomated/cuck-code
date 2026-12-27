/**
 * The deploy runner's shapes: targets, jobs, steps, and what crosses the HMAC channel. Plain data, no I/O.
 */
import type { Classification, DeployPlan } from './classify.ts';
import type { RollbackRule } from './rollback-rule.ts';

/** A command the operator configured: an argv run without a shell, with `{placeholders}` filled from the job. */
export interface CommandSpec {
  readonly name: string;
  readonly argv: readonly string[];
  readonly timeoutMs: number;
  readonly cwd?: string;
}

/** Every check may pin the certificate its HTTPS answer must come with (tls-pin.ts). */
export type HealthCheck =
  | { readonly kind: 'version'; readonly url: string; readonly field: string; readonly tlsPin?: string }
  | { readonly kind: 'page'; readonly url: string; readonly contains: string; readonly tlsPin?: string }
  | {
      readonly kind: 'read';
      readonly url: string;
      readonly method: 'GET' | 'POST';
      readonly body?: string;
      readonly contains: string;
      readonly tlsPin?: string;
    };

export interface HealthGate {
  /** The whole gate's budget after the restart: past it the deploy rolls back. */
  readonly timeoutMs: number;
  readonly intervalMs: number;
  /** At least one version, one page and one read check (never "the container is up"). */
  readonly checks: readonly HealthCheck[];
}

/**
 * A deploy target: any project's deployment, the app's own hub included; nothing here names one.
 * `images` are repositories: a deploy of version V moves `<repo>:V` to `<repo>:latest` after saving the old
 * `<repo>:latest` as `<repo>:rollback`.
 */
export interface TargetConfig {
  readonly id: string;
  readonly name: string;
  /** The app's project this deployment belongs to, when it has one. */
  readonly projectId: string | null;
  readonly images: readonly string[];
  readonly compose: {
    readonly project: string;
    readonly files: readonly string[];
    readonly cwd: string;
    readonly services: readonly string[];
  };
  /** Gates that run before anything changes (a version preflight, compose parity, a key check). */
  readonly preGates: readonly CommandSpec[];
  /** Steps after the restart (a schema push, a post-push script). */
  readonly postRestart: readonly CommandSpec[];
  /** Takes the snapshot a not-reversible deploy needs; `{snapshotPath}` is where it must write. */
  readonly snapshot: CommandSpec | null;
  /**
   * Puts the snapshot at `{snapshotPath}` back (the target stopped first). With it, a rollback of a not-reversible
   * deploy that never reached `deployed` restores the data by itself; after `deployed` a person chooses (the status
   * page). Without it, a rollback only moves images back, as before.
   */
  readonly restore: CommandSpec | null;
  readonly snapshotDir: string;
  /** A deploy needs the person's authenticator code (checked here, never by the hub). */
  readonly requireCode: boolean;
  /**
   * A lock file (flock) every command that changes the target runs under: tags, compose, the snapshot, the restore
   * and the post-restart steps. Another tool that changes the target (the watchdog's rollback) takes the same lock,
   * so the two never act at once. Null: no lock.
   */
  readonly targetLock: string | null;
  readonly health: HealthGate;
  /** How long a rollback's own health check may take. */
  readonly rollbackHealthTimeoutMs: number;
  /** A deployed version is confirmed (its `:rollback` released) after this long with the gate still passing. */
  readonly confirmAfterMs: number;
}

/** The person's go-ahead: the approval card they accepted. */
export interface Acceptance {
  readonly approvalId: string;
  readonly acceptedBy: string;
  readonly acceptedAt: string;
  /** The authenticator code the person typed on the card, for a target with `requireCode` (never stored). */
  readonly code?: string;
}

export interface DeployRequest {
  readonly targetId: string;
  readonly version: string;
  readonly plan: DeployPlan;
  readonly acceptance: Acceptance;
  /** True when no person is watching (a scheduled or chained deploy). */
  readonly unattended: boolean;
  /** The owner's out-of-office mode as the hub knows it. */
  readonly outOfOffice: boolean;
  /** Only for a not-reversible deploy in out-of-office mode: the owner confirmed on the card, naming the snapshot. */
  readonly outOfOfficeOverride?: { readonly confirmedBy: string; readonly snapshotName: string };
  /**
   * Only for the app deploying itself: the full commits of the running build and of `version` (`cc-<12 hex>` of
   * `to`). The build is handed `to` as `{commit}`, never the 12-hex id, which git could resolve to another commit.
   */
  readonly self?: { readonly from: string; readonly to: string };
}

export type JobStatus = 'running' | 'deployed' | 'succeeded' | 'rolling_back' | 'rolled_back' | 'aborted' | 'failed';

export const ACTIVE_STATUSES: readonly JobStatus[] = ['running', 'rolling_back'];

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';
export type StepPhase = 'deploy' | 'rollback';

export interface StepRecord {
  readonly ord: number;
  readonly name: string;
  readonly phase: StepPhase;
  readonly status: StepStatus;
  readonly attempts: number;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly detail: string | null;
}

export interface LogEntry {
  readonly seq: number;
  readonly at: string;
  readonly level: 'info' | 'warn' | 'error';
  readonly text: string;
}

export interface JobRecord {
  readonly id: string;
  readonly targetId: string;
  readonly version: string;
  readonly status: JobStatus;
  readonly request: DeployRequest;
  readonly classification: Classification;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly previousVersion: string | null;
  readonly snapshotPath: string | null;
  readonly reason: string | null;
  readonly confirmAt: string | null;
  readonly rollbackRequested: boolean;
  /** When the job first reached `deployed` (its health gate passed); null while it never did. */
  readonly deployedAt: string | null;
}

/** How a rollback goes: with the snapshot put back, or the images only. */
export type RollbackMode = 'restore' | 'image';

export interface JobView extends JobRecord {
  readonly steps: readonly StepRecord[];
  readonly log: readonly LogEntry[];
  /**
   * Set when only a person may decide how this job rolls back: it cannot be undone, it reached `deployed`, and its
   * target can restore. `snapshotAt` is when the copy was taken (what a restore loses is everything since).
   */
  readonly rollbackChoice: { readonly snapshotPath: string; readonly snapshotAt: string | null } | null;
}

export interface TargetView {
  readonly id: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly images: readonly string[];
  readonly lockedBy: string | null;
  readonly unconfirmedJobId: string | null;
  readonly currentVersion: string | null;
  readonly lastJob: { readonly id: string; readonly status: JobStatus; readonly version: string } | null;
}

/** What the watchdog polls. */
export interface WatchView {
  readonly runnerId: string;
  readonly now: string;
  readonly jobs: readonly {
    readonly id: string;
    readonly targetId: string;
    readonly status: JobStatus;
    readonly createdAt: string;
    /** When the first step that changes what runs started; null while none has (the watchdog's deadline counts from here). */
    readonly changedAt: string | null;
    /** The shared rollback rule for this job now (rollback-rule.ts): what a rollback by the watchdog may do. */
    readonly rule: RollbackRule;
  }[];
}

export type RefusalCode =
  | 'unknown_target'
  | 'locked'
  | 'rollback_unconfirmed'
  | 'not_reversible_out_of_office'
  | 'not_reversible_unattended'
  | 'not_reversible_no_snapshot'
  | 'watchdog_not_watching'
  | 'code_required'
  | 'code_wrong'
  | 'code_locked'
  | 'choice_needed'
  | 'invalid';

export class Refusal extends Error {
  override readonly name = 'Refusal';
  readonly code: RefusalCode;
  constructor(code: RefusalCode, message: string) {
    super(message);
    this.code = code;
  }
}
