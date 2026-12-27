/**
 * The deploy executor: admits a deploy (classifier, lock, rollback-tag guard), then carries it step by step through
 * to a confirmed deploy or a rollback, whether or not whoever asked for it stays connected.
 *
 *   deploy:   pre-gate:* → record-current → [snapshot] → tag-rollback → place-new → restart → post:* → health-gate
 *             → deployed (lock released; `:rollback` still held) → confirmed after `confirmAfterMs` → succeeded
 *   rollback: [rollback-stop → rollback-restore] → rollback-retag → rollback-restart → rollback-health → rolled_back
 *             (failure → failed: a person acts)
 *
 * The bracketed restore runs only for a deploy that cannot be undone, on a target that can restore, that never
 * reached `deployed` but whose new version was started (`restoreRule`): no step of the new version was confirmed
 * healthy, so the snapshot is exactly the state to go back to. After `deployed` a rollback of such a deploy is never
 * automatic: the job waits for a person (`failed`), who chooses on the status page between restoring the copy (and
 * losing what was written since) and moving the images back only.
 *
 * Every step is journaled before and after it runs, and every step is safe to run again, so a runner that restarts
 * picks up at the step it was on. Forward progress needs the watchdog to have polled recently (the fence): a runner
 * the watchdog cannot see never moves a deploy forward, because the watchdog may be rolling it back.
 *
 * The rule methods (`guardAllows`, `fenceOk`, `classify`, `gateDeadline`, `outOfOfficeAllows`, `snapshotHolds`,
 * `restoreRule`, `changed`, `codeVerdict`, `retryNeedsCode`, `planFileContent`) are protected so the self-deploy verify
 * can weaken exactly one of them (scripts/verify/lib/self-deploy-mutants.ts). `restoreRule` and `changed` read the
 * one shared rule (rollback-rule.ts), which job-facts.ts and the watchdog's view read too.
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Alert } from './alerts/outbox.ts';
import { classifyDeploy, type Classification } from './classify.ts';
import { VERSION } from './config.ts';
import type { DeployEngine } from './engine.ts';
import { checkHealth, describeGate, type HttpGet } from './health.ts';
import type { Journal, NewStep } from './journal.ts';
import { changedAtOf, changedFacts, restoreRuleOf, rollbackRuleOf, type RuleFacts } from './rollback-rule.ts';
import type { PlanFile } from './self-plan.ts';
import type { ShipLog } from './shiplog.ts';
import { codeStepKey, verifyTotp } from '../status/totp.ts';
import {
  ACTIVE_STATUSES,
  Refusal,
  type CommandSpec,
  type DeployRequest,
  type RollbackMode,
  type JobRecord,
  type JobView,
  type TargetConfig,
  type TargetView,
  type WatchView,
} from './types.ts';

export interface ExecutorDeps {
  readonly runnerId: string;
  readonly journal: Journal;
  readonly engine: DeployEngine;
  readonly targets: ReadonlyMap<string, TargetConfig>;
  readonly http: HttpGet;
  readonly alerts: { raise(alert: Alert): void };
  readonly shipLog: ShipLog;
  /** Null: no watchdog, no fence. */
  readonly fence: { readonly quietMs: number } | null;
  readonly log: (line: string) => void;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Whose authenticator codes a `requireCode` target takes (the status page's users). */
  readonly codeUsers?: readonly { readonly name: string; readonly secret: Buffer }[];
  /** Where per-job files a command is handed (`{planFile}`) are written (0700). */
  readonly jobsDir?: string;
}

const OUT_OF_OFFICE_KEY = 'out_of_office';
const LAST_WATCHED_KEY = 'last_watched_at';
const CODE_TRIES_KEY = 'deploy_code_tries';
const CODE_MAX_TRIES = 5;
const CODE_LOCK_MS = 5 * 60_000;
/** The rollback steps that change the target: the watchdog's own rollback (bin/watchdog-rollback) does each of them. */
const ROLLBACK_CHANGES = new Set(['rollback-stop', 'rollback-restore', 'rollback-retag', 'rollback-restart']);
/** How long a runner that is back waits for the watchdog's report of a rollback it did (it is sent at its next poll). */
const TAKEOVER_REPORT_GRACE_MS = 5_000;
export const WATCHDOG_DID_IT = 'done by the watchdog: it rolled this deploy back while this runner was unreachable';
export const ALREADY_BACK = 'nothing to do: the target already runs its :rollback images';
/** How long the watchdog may take after its rollback command to report it (it checks the target's health first). */
const TAKEOVER_HEALTH_WAIT_MS = 5 * 60_000;

/** What `codeVerdict` answers for a request to a `requireCode` target. */
export type CodeVerdict = 'ok' | 'missing' | 'wrong' | 'locked';

/**
 * Who retries a job: a person signed in on the status page (two-factor sign-in), or the hub, which on a `requireCode`
 * target must carry a fresh authenticator code to run an aborted deploy again (the hub's secret is readable by
 * agents in the app's container, so the secret alone is never a person's consent).
 */
export type RetryProof = { readonly by: 'person' } | { readonly by: 'hub'; readonly code?: string };

/** How an automatic rollback goes: restore the snapshot, move images only, or wait for a person to choose. */
export type RestoreRule = RollbackMode | 'ask';

/** Placeholders a command uses that cost a look at the target (`{servedVersion}`) or a file (`{planFile}`). */
const uses = (spec: CommandSpec, key: string): boolean =>
  spec.argv.some((a) => a.includes(`{${key}}`)) || (spec.cwd?.includes(`{${key}}`) ?? false);

/**
 * A snapshot that is a folder (a cold copy of a data folder) counts as taken only when it holds this manifest (the
 * sha256 of every file), which the snapshot command writes last.
 */
export const SNAPSHOT_MANIFEST = 'manifest.sha256';

/** The snapshot file a not-reversible deploy writes; derived from the card, so the card can name it in advance. */
export const plannedSnapshotName = (targetId: string, approvalId: string): string =>
  `${targetId}-${approvalId.replace(/[^A-Za-z0-9_-]/g, '_')}.snapshot`;

class StepFailure extends Error {
  override readonly name = 'StepFailure';
}

/** A deploy step after which what runs (or whether it runs) may differ: the watchdog must know the job first. */
function changesWhatRuns(name: string): boolean {
  return (
    name === 'snapshot' ||
    name === 'place-new' ||
    name === 'restart' ||
    name === 'health-gate' ||
    name.startsWith('post:')
  );
}

export class DeployExecutor {
  protected readonly deps: ExecutorDeps;
  private readonly drives = new Map<string, Promise<void>>();
  private readonly confirmTimers = new Map<string, NodeJS.Timeout>();
  private lastWatchedAt: number;
  private stopped = false;
  /** The jobs the watchdog's last poll was handed (`watchView`): what it could roll back if this runner went quiet. */
  private watchedJobs = new Set<string>();
  /** When a job first waited for the watchdog to see it before a change step. */
  private readonly unseenSince = new Map<string, number>();

  /** Read through a method: `stop()` flips it while a step is awaited, which narrowing cannot see. */
  private isStopped(): boolean {
    return this.stopped;
  }

  constructor(deps: ExecutorDeps) {
    this.deps = deps;
    this.lastWatchedAt = Number(deps.journal.getValue(LAST_WATCHED_KEY) ?? 0);
  }

  protected now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private sleep(ms: number): Promise<void> {
    return this.deps.sleep?.(ms) ?? new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ---------------------------------------------------------------- rules (the verify's mutants weaken these)

  /**
   * Whether this rollback's change step was already done by someone else: the watchdog's takeover while this runner
   * was stopped, frozen or cut off (measured on the proof site, 2026-11-24: a runner let go after the watchdog had
   * rolled back retagged and restarted the target a second time). A runner that lost the fence may be the one that was
   * away, so first it waits for whoever holds the target lock (the watchdog's own rollback holds it while it acts), and
   * a short while for the watchdog's report. Then it reads the state:
   *   - retag and restart are done when every image is already on its `:rollback` and the target serves only those
   *     images (whoever did it: the step would change nothing);
   *   - stop and restore are done only when, on top of that, the watchdog's takeover is recorded (its command restores
   *     before it retags, under the same rule): without that report a restore may still be owed, so the runner waits
   *     for it (the watchdog reports at its next poll, after checking the target's health), and then does them itself.
   * Null: the runner does the step itself, under the target lock as always.
   */
  protected async watchdogRolledBack(job: JobRecord, target: TargetConfig, step: string): Promise<string | null> {
    const fence = this.deps.fence;
    const fenceLost = fence !== null && !this.fenceOk();
    if (fence !== null && fenceLost) {
      this.say(
        job.id,
        target.id,
        'warn',
        'the watchdog has not polled lately: it may be rolling back, so this waits for it',
      );
      if (target.targetLock !== null)
        await this.deps.engine
          .run(
            {
              name: 'wait-for-the-target-lock',
              argv: ['flock', '-w', String(Math.ceil(fence.quietMs / 1000)), target.targetLock, 'true'],
              timeoutMs: fence.quietMs + 5000,
            },
            {},
          )
          .catch(() => undefined);
      const grace = this.now().getTime() + TAKEOVER_REPORT_GRACE_MS;
      while (!this.tookOver(job.id) && this.now().getTime() < grace && !this.isStopped()) await this.sleep(250);
    }
    // A runner that kept the fence and has no report was here all along: nobody else rolled back.
    if (!fenceLost && !this.tookOver(job.id)) return null;
    if (!(await this.onRollbackImages(job, target))) return null;
    if (step === 'rollback-retag' || step === 'rollback-restart')
      return this.tookOver(job.id) ? WATCHDOG_DID_IT : ALREADY_BACK;
    if (fence !== null && fenceLost && !this.tookOver(job.id)) {
      const until = this.now().getTime() + fence.quietMs + TAKEOVER_HEALTH_WAIT_MS;
      while (!this.tookOver(job.id) && this.now().getTime() < until && !this.isStopped()) await this.sleep(1000);
    }
    return this.tookOver(job.id) ? WATCHDOG_DID_IT : null;
  }

  /** Every image is on its `:rollback` (the one recorded before the deploy) and the target serves only those. */
  private async onRollbackImages(job: JobRecord, target: TargetConfig): Promise<boolean> {
    const recorded = this.recorded(job.id);
    const back: string[] = [];
    for (const repo of target.images) {
      const id = recorded[repo] ?? (await this.deps.engine.imageId(`${repo}:rollback`));
      if (id === null || (await this.deps.engine.imageId(`${repo}:latest`)) !== id) return false;
      back.push(id);
    }
    const served = (await this.deps.engine.servedImages?.(target.compose).catch(() => null)) ?? null;
    return served !== null && served.length > 0 && served.every((id) => back.includes(id));
  }

  private tookOver(jobId: string): boolean {
    return this.deps.journal.hasAction(jobId, 'watchdog.rollback');
  }

  /** The rollback-tag guard: a deploy may move `:rollback` only when no other deploy still needs it. */
  protected guardAllows(targetId: string, jobId: string): boolean {
    const unconfirmed = this.deps.journal.unconfirmedOf(targetId);
    return unconfirmed === null || unconfirmed === jobId;
  }

  /** The fence: the watchdog has polled within half its quiet time. */
  protected fenceOk(): boolean {
    if (this.deps.fence === null) return true;
    return this.now().getTime() - this.lastWatchedAt <= this.deps.fence.quietMs / 2;
  }

  /**
   * The watchdog has been handed this job in a poll. A step that changes what runs waits for it: a watchdog polled just
   * before the job was made has never heard of it, and if this runner then went quiet mid-restart nothing would roll
   * it back (measured on a proof site, 2026-11-24: a runner stopped 7 s into a deploy left the new, unhealthy version
   * serving, the watchdog alerting "gone quiet" with no job to act on).
   */
  protected watchdogSaw(jobId: string): boolean {
    if (this.deps.fence === null) return true;
    return this.watchedJobs.has(jobId);
  }

  protected classify(request: DeployRequest): Classification {
    return classifyDeploy(request.plan);
  }

  protected outOfOfficeAllows(request: DeployRequest, classification: Classification): boolean {
    if (classification.reversible) return true;
    const outOfOffice = request.outOfOffice || this.outOfOffice();
    if (!outOfOffice) return true;
    const override = request.outOfOfficeOverride;
    return override?.snapshotName === plannedSnapshotName(request.targetId, request.acceptance.approvalId);
  }

  /** A not-reversible deploy goes on only when its snapshot command succeeded and wrote a non-empty file. */
  protected snapshotHolds(code: number, size: number): boolean {
    return code === 0 && size > 0;
  }

  /** The build the health gate's version check must read (the verify's mutant takes the check away: null). */
  protected gateExpects(version: string): string | null {
    return version;
  }

  /** When the health gate gives up: from the first time the gate step started, never extended by a restart. */
  protected gateDeadline(startedAt: number, target: TargetConfig): number {
    return startedAt + target.health.timeoutMs;
  }

  /**
   * How a rollback the runner starts by itself goes. A restore only when the job has a snapshot, its target can
   * restore, the new version was started (its migrations may have run) and it never reached `deployed` (no step of
   * the new version was confirmed healthy, so nothing a person relied on is lost). After `deployed`: a person.
   */
  protected restoreRule(job: JobRecord, target: TargetConfig): RestoreRule {
    return restoreRuleOf(this.ruleFacts(job, target));
  }

  /** The authenticator code on a request to a `requireCode` target: each code once, five wrong ones lock 5 minutes. */
  protected codeVerdict(code: string | undefined): CodeVerdict {
    const now = this.now().getTime();
    const tries = this.codeTries();
    if (tries.count >= CODE_MAX_TRIES && tries.until > now) return 'locked';
    if (code === undefined) return 'missing';
    for (const user of this.deps.codeUsers ?? []) {
      const last = this.deps.journal.getValue(codeStepKey(user.name));
      const step = verifyTotp(user.secret, code, now, last === null ? null : Number(last));
      if (step === null) continue;
      this.deps.journal.setValue(codeStepKey(user.name), String(step));
      this.deps.journal.setValue(CODE_TRIES_KEY, JSON.stringify({ count: 0, until: 0 }));
      return 'ok';
    }
    const fresh = tries.until <= now;
    this.deps.journal.setValue(
      CODE_TRIES_KEY,
      JSON.stringify({ count: fresh ? 1 : tries.count + 1, until: now + CODE_LOCK_MS }),
    );
    return 'wrong';
  }

  /**
   * Running an aborted deploy again starts a deploy, so on a `requireCode` target it needs what admission needs: a
   * person (the status page) or a fresh code. Retrying a failed ROLLBACK only brings the old version back: no code.
   */
  protected retryNeedsCode(target: TargetConfig, job: JobRecord, proof: RetryProof): boolean {
    return target.requireCode && job.status === 'aborted' && proof.by === 'hub';
  }

  /** What a `{planFile}` command is handed: the request's own plan, as admitted. */
  protected planFileContent(job: JobRecord, servedVersion: string | null): PlanFile {
    return {
      targetId: job.targetId,
      jobId: job.id,
      version: job.version,
      servedVersion,
      self: job.request.self ?? null,
      plan: job.request.plan,
    };
  }

  private codeTries(): { count: number; until: number } {
    try {
      const parsed = JSON.parse(this.deps.journal.getValue(CODE_TRIES_KEY) ?? '{}') as {
        count?: unknown;
        until?: unknown;
      };
      return {
        count: typeof parsed.count === 'number' ? parsed.count : 0,
        until: typeof parsed.until === 'number' ? parsed.until : 0,
      };
    } catch {
      return { count: 0, until: 0 };
    }
  }

  /** What the shared rule (rollback-rule.ts) is decided from. */
  private ruleFacts(job: JobRecord, target: TargetConfig): RuleFacts {
    return {
      canRestore: target.restore !== null,
      snapshotPath: job.snapshotPath,
      deployedAt: job.deployedAt,
      steps: this.deps.journal.steps(job.id),
    };
  }

  // ---------------------------------------------------------------- state the API reads

  outOfOffice(): boolean {
    return this.deps.journal.getValue(OUT_OF_OFFICE_KEY) === 'on';
  }

  setOutOfOffice(on: boolean, actor: string): void {
    this.deps.journal.setValue(OUT_OF_OFFICE_KEY, on ? 'on' : 'off');
    this.deps.journal.recordAction({
      actor,
      action: on ? 'out-of-office.on' : 'out-of-office.off',
      targetId: null,
      jobId: null,
      detail: '',
    });
  }

  noteWatched(): void {
    const now = this.now().getTime();
    this.lastWatchedAt = now;
    this.deps.journal.setValue(LAST_WATCHED_KEY, String(now));
  }

  watchView(): WatchView {
    const view: WatchView = {
      runnerId: this.deps.runnerId,
      now: this.now().toISOString(),
      jobs: this.deps.journal.jobs({ statuses: ['running', 'rolling_back', 'deployed'], limit: 20 }).map((job) => {
        const target = this.deps.targets.get(job.targetId);
        const canRestore = target !== undefined && target.restore !== null;
        const steps = this.deps.journal.steps(job.id);
        return {
          id: job.id,
          targetId: job.targetId,
          status: job.status,
          createdAt: job.createdAt,
          changedAt: changedAtOf(steps, canRestore),
          rule: rollbackRuleOf({ canRestore, snapshotPath: job.snapshotPath, deployedAt: job.deployedAt, steps }),
        };
      }),
    };
    this.watchedJobs = new Set(view.jobs.map((job) => job.id));
    return view;
  }

  targetViews(): TargetView[] {
    return [...this.deps.targets.values()].map((target) => {
      const last = this.deps.journal.jobs({ targetId: target.id, limit: 1 })[0];
      return {
        id: target.id,
        name: target.name,
        projectId: target.projectId,
        images: target.images,
        lockedBy: this.deps.journal.lockOf(target.id),
        unconfirmedJobId: this.deps.journal.unconfirmedOf(target.id),
        currentVersion: this.deps.journal.currentVersionOf(target.id),
        lastJob: last === undefined ? null : { id: last.id, status: last.status, version: last.version },
      };
    });
  }

  jobs(targetId: string | undefined, limit: number): JobRecord[] {
    return this.deps.journal.jobs({ ...(targetId === undefined ? {} : { targetId }), limit });
  }

  view(jobId: string, logAfter = 0): JobView | null {
    const job = this.deps.journal.job(jobId);
    if (job === null) return null;
    const steps = this.deps.journal.steps(jobId).map(({ data: _data, ...step }) => step);
    const target = this.deps.targets.get(job.targetId);
    const choice =
      target !== undefined &&
      job.snapshotPath !== null &&
      (job.status === 'deployed' || job.status === 'failed') &&
      this.restoreRule(job, target) === 'ask'
        ? {
            snapshotPath: job.snapshotPath,
            snapshotAt: steps.find((s) => s.phase === 'deploy' && s.name === 'snapshot')?.endedAt ?? null,
          }
        : null;
    return { ...job, steps, log: this.deps.journal.logAfter(jobId, logAfter), rollbackChoice: choice };
  }

  // ---------------------------------------------------------------- admission

  private target(id: string): TargetConfig {
    const target = this.deps.targets.get(id);
    if (target === undefined) throw new Refusal('unknown_target', `No deploy target '${id}'.`);
    return target;
  }

  private plannedSteps(target: TargetConfig, classification: Classification): NewStep[] {
    return [
      ...target.preGates.map((gate) => ({ name: `pre-gate:${gate.name}`, phase: 'deploy' as const })),
      { name: 'record-current', phase: 'deploy' },
      ...(classification.reversible ? [] : [{ name: 'snapshot', phase: 'deploy' as const }]),
      { name: 'tag-rollback', phase: 'deploy' },
      { name: 'place-new', phase: 'deploy' },
      { name: 'restart', phase: 'deploy' },
      ...target.postRestart.map((step) => ({ name: `post:${step.name}`, phase: 'deploy' as const })),
      { name: 'health-gate', phase: 'deploy' },
    ];
  }

  /** Admits a deploy or refuses it; the same approval asked twice answers the job it already made. */
  admit(asked: DeployRequest): JobRecord {
    const target = this.target(asked.targetId);
    if (!VERSION.test(asked.version)) throw new Refusal('invalid', `'${asked.version}' is not a version tag.`);
    const existing = this.deps.journal.jobByApproval(asked.acceptance.approvalId);
    if (existing !== null) return existing;
    if (target.requireCode) this.checkCode(target, asked.acceptance);
    // The code is spent here; it is never stored with the job.
    const { code: _code, ...acceptance } = asked.acceptance;
    const request: DeployRequest = { ...asked, acceptance };
    const classification = this.classify(request);
    if (!classification.reversible) {
      if (target.snapshot === null) {
        throw new Refusal(
          'not_reversible_no_snapshot',
          `${target.name} has no snapshot command, so a deploy that cannot be undone is refused.`,
        );
      }
      if (request.unattended) {
        throw new Refusal(
          'not_reversible_unattended',
          'A deploy that cannot be undone automatically is never run unattended.',
        );
      }
      if (!this.outOfOfficeAllows(request, classification)) {
        throw new Refusal(
          'not_reversible_out_of_office',
          `Out-of-office mode: a deploy that cannot be undone needs the owner's confirmation on the card, naming the snapshot ${plannedSnapshotName(target.id, request.acceptance.approvalId)}.`,
        );
      }
    }
    if (!this.fenceOk()) {
      throw new Refusal('watchdog_not_watching', 'The watchdog has not checked in recently, so no deploy starts.');
    }
    const id = randomUUID();
    this.deps.journal.transaction(() => {
      if (!this.guardAllows(target.id, id)) {
        throw new Refusal(
          'rollback_unconfirmed',
          `The last deploy of ${target.name} (${this.deps.journal.unconfirmedOf(target.id) ?? '?'}) is not confirmed yet; deploying now would overwrite its :rollback images.`,
        );
      }
      if (!this.deps.journal.tryLock(target.id, id)) {
        throw new Refusal(
          'locked',
          `${target.name} is being deployed by ${this.deps.journal.lockOf(target.id) ?? '?'}.`,
        );
      }
      this.deps.journal.setUnconfirmed(target.id, id);
      this.deps.journal.insertJob({
        id,
        request,
        classification,
        status: 'running',
        steps: this.plannedSteps(target, classification),
      });
    });
    this.say(
      id,
      target.id,
      'info',
      `deploy ${request.version} accepted by ${request.acceptance.acceptedBy} (approval ${request.acceptance.approvalId}); ${classification.reversible ? 'reversible' : `not reversible: ${classification.reasons.map((r) => r.what).join('; ')}`}`,
    );
    void this.drive(id);
    const job = this.deps.journal.job(id);
    if (job === null) throw new Error('job vanished');
    return job;
  }

  private checkCode(
    target: TargetConfig,
    acceptance: { readonly approvalId: string; readonly acceptedBy: string; readonly code?: string },
  ): void {
    const verdict = this.codeVerdict(acceptance.code);
    if (verdict === 'ok') return;
    if (verdict !== 'missing') {
      this.deps.journal.recordAction({
        actor: acceptance.acceptedBy,
        action: `deploy.code.${verdict}`,
        targetId: target.id,
        jobId: null,
        detail: `approval ${acceptance.approvalId}`,
      });
    }
    if (verdict === 'missing')
      throw new Refusal('code_required', `${target.name} needs the authenticator code typed on the card.`);
    if (verdict === 'locked')
      throw new Refusal('code_locked', 'Too many wrong authenticator codes: deploys of this target wait five minutes.');
    throw new Refusal('code_wrong', 'That authenticator code is wrong, or it was already used.');
  }

  // ---------------------------------------------------------------- driving

  /** Picks up every job a previous run left in flight (at the step it was on), and re-arms confirmations. */
  resume(): void {
    for (const job of this.deps.journal.jobs({ statuses: ACTIVE_STATUSES, limit: 100 })) {
      this.say(
        job.id,
        job.targetId,
        'warn',
        `runner restarted: resuming ${job.status === 'running' ? 'the deploy' : 'the rollback'}`,
      );
      void this.drive(job.id);
    }
    for (const job of this.deps.journal.jobs({ statuses: ['deployed'], limit: 100 })) this.armConfirm(job);
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.confirmTimers.values()) clearTimeout(timer);
    this.confirmTimers.clear();
  }

  /** Resolves when every drive in flight has stopped (tests). */
  async idle(): Promise<void> {
    while (this.drives.size > 0) await Promise.all([...this.drives.values()]);
  }

  drive(jobId: string): Promise<void> {
    const current = this.drives.get(jobId);
    if (current !== undefined) return current;
    const promise = this.loop(jobId)
      .catch((error: unknown) => {
        this.deps.log(
          `job ${jobId}: drive crashed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
      })
      .finally(() => {
        this.drives.delete(jobId);
      });
    this.drives.set(jobId, promise);
    return promise;
  }

  private say(jobId: string, targetId: string, level: 'info' | 'warn' | 'error', line: string): void {
    this.deps.journal.log(jobId, level, line);
    this.deps.shipLog.write(targetId, jobId, line);
    this.deps.log(`${targetId} ${jobId.slice(0, 8)} ${line}`);
  }

  private async loop(jobId: string): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const job = this.deps.journal.job(jobId);
      if (job === null || !ACTIVE_STATUSES.includes(job.status)) return;
      const target = this.target(job.targetId);
      if (job.status === 'running' && job.rollbackRequested) {
        this.beginRollback(job, 'a rollback was asked for');
        continue;
      }
      const steps = this.deps.journal.steps(jobId);
      const next = steps.find((s) => s.status === 'pending' || s.status === 'running');
      if (next === undefined) {
        this.finish(job, target);
        return;
      }
      if (next.phase === 'deploy' && !this.fenceOk()) {
        this.changeOrAbort(job, target, 'lost contact with the watchdog; it may be rolling back, so the deploy stops');
        continue;
      }
      if (next.phase === 'deploy' && changesWhatRuns(next.name) && !this.watchdogSaw(jobId)) {
        const since = this.unseenSince.get(jobId) ?? this.now().getTime();
        this.unseenSince.set(jobId, since);
        if (this.now().getTime() - since > (this.deps.fence?.quietMs ?? 0)) {
          this.changeOrAbort(job, target, 'the watchdog never saw this deploy, so it stops before changing what runs');
          continue;
        }
        await this.sleep(500);
        continue;
      }
      this.unseenSince.delete(jobId);
      if (next.phase === 'rollback' && ROLLBACK_CHANGES.has(next.name)) {
        const done = await this.watchdogRolledBack(job, target, next.name);
        if (this.isStopped()) return;
        if (done !== null) {
          this.deps.journal.endStep(jobId, next.ord, 'done', done);
          this.say(jobId, target.id, 'info', `step ${next.name}: ${done}`);
          continue;
        }
      }
      this.deps.journal.startStep(jobId, next.ord);
      this.say(
        jobId,
        target.id,
        'info',
        `step ${next.name}${next.attempts > 0 ? ` (again, attempt ${String(next.attempts + 1)})` : ''}`,
      );
      try {
        const detail = await this.runStep(job, target, next.ord, next.name);
        if (this.isStopped()) return;
        this.deps.journal.endStep(jobId, next.ord, 'done', detail);
        this.say(jobId, target.id, 'info', `step ${next.name}: ${detail}`);
      } catch (error) {
        if (this.isStopped()) return;
        const message = error instanceof Error ? error.message : String(error);
        this.deps.journal.endStep(jobId, next.ord, 'failed', message);
        this.say(jobId, target.id, 'error', `step ${next.name} failed: ${message}`);
        if (next.phase === 'deploy') {
          this.changeOrAbort(this.deps.journal.job(jobId) ?? job, target, `${next.name} failed: ${message}`);
        } else {
          this.fail(job, target, `the rollback's ${next.name} failed: ${message}`);
          return;
        }
      }
    }
  }

  /**
   * True once anything that changes what runs has started. On a target that restores, a snapshot that was taken
   * counts too: such a snapshot stops the target to copy it cold, so stopping the deploy there must bring the old
   * version back up (a rollback), never leave it stopped (an abort).
   */
  protected changed(jobId: string, target: TargetConfig): boolean {
    return changedFacts(this.deps.journal.steps(jobId), target.restore !== null);
  }

  private changeOrAbort(job: JobRecord, target: TargetConfig, reason: string): void {
    if (this.changed(job.id, target)) {
      this.beginRollback(job, reason);
      return;
    }
    for (const step of this.deps.journal.steps(job.id)) {
      if (step.status === 'pending' || step.status === 'running')
        this.deps.journal.endStep(job.id, step.ord, 'skipped', null);
    }
    this.deps.journal.transaction(() => {
      this.deps.journal.setStatus(job.id, 'aborted', reason);
      this.deps.journal.unlock(target.id, job.id);
      if (this.deps.journal.unconfirmedOf(target.id) === job.id) this.deps.journal.setUnconfirmed(target.id, null);
    });
    this.say(job.id, target.id, 'warn', `stopped before anything changed: ${reason}`);
  }

  /**
   * Starts the rollback: `mode` is a person's choice (the status page); without one the rule decides, and a rule that
   * answers `ask` is never acted on here (see `rollback`). A chosen mode replaces any rollback steps not done yet.
   */
  private beginRollback(job: JobRecord, reason: string, chosen?: RollbackMode): void {
    const target = this.target(job.targetId);
    const rule = chosen ?? this.restoreRule(job, target);
    const mode: RollbackMode = rule === 'restore' ? 'restore' : 'image';
    this.deps.journal.transaction(() => {
      for (const step of this.deps.journal.steps(job.id)) {
        const open = step.status === 'pending' || step.status === 'running';
        if (
          (step.phase === 'deploy' && open) ||
          (chosen !== undefined && step.phase === 'rollback' && (open || step.status === 'failed'))
        ) {
          this.deps.journal.endStep(
            job.id,
            step.ord,
            'skipped',
            step.phase === 'rollback' ? "replaced by a person's choice" : null,
          );
        }
      }
      const steps = this.deps.journal.steps(job.id);
      const pendingRollback = steps.some(
        (s) => s.phase === 'rollback' && (s.status === 'pending' || s.status === 'running'),
      );
      if (!pendingRollback) {
        this.deps.journal.appendSteps(job.id, [
          ...(mode === 'restore'
            ? [
                { name: 'rollback-stop', phase: 'rollback' as const },
                { name: 'rollback-restore', phase: 'rollback' as const },
              ]
            : []),
          { name: 'rollback-retag', phase: 'rollback' },
          { name: 'rollback-restart', phase: 'rollback' },
          { name: 'rollback-health', phase: 'rollback' },
        ]);
      }
      this.deps.journal.setJobFields(job.id, { rollbackRequested: false, confirmAt: null });
      this.deps.journal.setStatus(job.id, 'rolling_back', reason);
    });
    this.cancelConfirm(job.id);
    this.say(
      job.id,
      target.id,
      'warn',
      `rolling back${mode === 'restore' ? ` and restoring the snapshot ${job.snapshotPath ?? ''}` : ''}: ${reason}`,
    );
    this.deps.alerts.raise({
      severity: 'critical',
      title: `Rolling back ${target.name} ${job.version}`,
      body: `The deploy of ${job.version} to ${target.name} is rolling back${chosen === undefined ? ' by itself' : ''}${mode === 'restore' ? ', with its data snapshot put back' : ''}: ${reason}.`,
      source: this.deps.runnerId,
      targetId: target.id,
      jobId: job.id,
    });
  }

  /**
   * A deploy that cannot be undone went live and must now go back: never by itself. The job waits for a person
   * (`failed`, `:rollback` kept, no deploy of the target starts), who chooses on the status page.
   */
  private needPerson(job: JobRecord, target: TargetConfig, reason: string): void {
    this.cancelConfirm(job.id);
    const snapshotAt =
      this.deps.journal.steps(job.id).find((s) => s.phase === 'deploy' && s.name === 'snapshot')?.endedAt ?? null;
    this.deps.journal.transaction(() => {
      this.deps.journal.setJobFields(job.id, { confirmAt: null, rollbackRequested: false });
      this.deps.journal.setStatus(job.id, 'failed', `${reason}; it cannot be undone automatically after it went live`);
    });
    this.say(
      job.id,
      target.id,
      'error',
      `needs a person: ${reason}. ${job.version} went live and cannot be undone by itself; choose on the status page: restore the snapshot ${job.snapshotPath ?? ''} (losing what was written since ${snapshotAt ?? 'it'}) or move the images back only.`,
    );
    this.deps.alerts.raise({
      severity: 'critical',
      title: `${target.name} needs a person`,
      body: `${job.version} on ${target.name} cannot be undone automatically after it went live (${reason}). On the status page: "Roll back and restore the copy from ${snapshotAt ?? 'the snapshot'}" (loses what was written since), or "Roll back the image only" (the old version on the new schema).`,
      source: this.deps.runnerId,
      targetId: target.id,
      jobId: job.id,
    });
  }

  private finish(job: JobRecord, target: TargetConfig): void {
    if (job.status === 'running') {
      const confirmAt = new Date(this.now().getTime() + target.confirmAfterMs).toISOString();
      this.deps.journal.transaction(() => {
        this.deps.journal.setCurrentVersion(target.id, job.version);
        this.deps.journal.setJobFields(job.id, { confirmAt, deployedAt: this.now().toISOString() });
        this.deps.journal.setStatus(job.id, 'deployed');
        this.deps.journal.unlock(target.id, job.id);
      });
      this.say(
        job.id,
        target.id,
        'info',
        `deployed ${job.version}; :rollback is kept until it is confirmed at ${confirmAt}`,
      );
      const deployed = this.deps.journal.job(job.id);
      if (deployed !== null) this.armConfirm(deployed);
      return;
    }
    this.deps.journal.transaction(() => {
      this.deps.journal.setStatus(job.id, 'rolled_back');
      this.deps.journal.setCurrentVersion(target.id, job.previousVersion);
      this.deps.journal.unlock(target.id, job.id);
      if (this.deps.journal.unconfirmedOf(target.id) === job.id) this.deps.journal.setUnconfirmed(target.id, null);
    });
    const restored = this.deps.journal
      .steps(job.id)
      .some((s) => s.phase === 'rollback' && s.name === 'rollback-restore' && s.status === 'done');
    this.say(
      job.id,
      target.id,
      'warn',
      `rolled back to ${job.previousVersion ?? 'the previous images'}${restored ? `, with the snapshot ${job.snapshotPath ?? ''} restored` : ''}`,
    );
    this.deps.alerts.raise({
      severity: 'warning',
      title: `Rolled back ${target.name}`,
      body: `${target.name} is back on ${job.previousVersion ?? 'its previous images'}${restored ? ', with its data snapshot restored,' : ''} after the deploy of ${job.version} failed: ${job.reason ?? 'see the job log'}.`,
      source: this.deps.runnerId,
      targetId: target.id,
      jobId: job.id,
    });
  }

  private fail(job: JobRecord, target: TargetConfig, reason: string): void {
    this.deps.journal.transaction(() => {
      this.deps.journal.setStatus(job.id, 'failed', reason);
      this.deps.journal.unlock(target.id, job.id);
    });
    this.say(
      job.id,
      target.id,
      'error',
      `needs a person: ${reason}. :rollback is kept, and no deploy of this target starts until it is resolved.`,
    );
    this.deps.alerts.raise({
      severity: 'critical',
      title: `${target.name} needs a person`,
      body: `The rollback of ${job.version} on ${target.name} failed: ${reason}. Use the status page: Retry, Roll back or Restart.`,
      source: this.deps.runnerId,
      targetId: target.id,
      jobId: job.id,
    });
  }

  // ---------------------------------------------------------------- the steps (each safe to run again)

  private recorded(jobId: string): Record<string, string | null> {
    const step = this.deps.journal.steps(jobId).find((s) => s.name === 'record-current');
    const data = step?.data;
    if (typeof data !== 'object' || data === null) return {};
    const latest = (data as { latest?: unknown }).latest;
    return typeof latest === 'object' && latest !== null ? (latest as Record<string, string | null>) : {};
  }

  private gateStartedAt(jobId: string, name: string): number | null {
    const data = this.deps.journal.steps(jobId).find((s) => s.name === name)?.data;
    if (typeof data !== 'object' || data === null) return null;
    const startedAt = (data as { startedAt?: unknown }).startedAt;
    return typeof startedAt === 'number' ? startedAt : null;
  }

  private async runStep(job: JobRecord, target: TargetConfig, ord: number, name: string): Promise<string> {
    const { engine, journal } = this.deps;
    const vars: Record<string, string> = {
      version: job.version,
      jobId: job.id,
      targetId: target.id,
      previousVersion: job.previousVersion ?? '',
      snapshotPath:
        job.snapshotPath ?? join(target.snapshotDir, plannedSnapshotName(target.id, job.request.acceptance.approvalId)),
    };
    // A pre-gate changes nothing (it may build a new image, never move a tag), so it never waits for the lock: a long
    // build must not keep the watchdog's rollback waiting. Everything that changes the target takes it.
    const lock = { lock: target.targetLock };
    const logged = async (spec: CommandSpec, locked: boolean): Promise<number> => {
      const result = await engine.run(spec, await this.commandVars(job, target, spec, vars), locked ? lock : {});
      for (const line of result.output.trim().split('\n').slice(-20))
        if (line !== '') journal.log(job.id, 'info', `  ${line}`);
      return result.code;
    };
    const command = async (spec: CommandSpec, locked: boolean): Promise<string> => {
      const code = await logged(spec, locked);
      if (code !== 0) throw new StepFailure(`${spec.name} exited ${String(code)}`);
      return `${spec.name} passed`;
    };
    if (name.startsWith('pre-gate:')) {
      const spec = target.preGates.find((g) => `pre-gate:${g.name}` === name);
      if (spec === undefined) throw new StepFailure(`no pre-gate ${name}`);
      return command(spec, false);
    }
    if (name.startsWith('post:')) {
      const spec = target.postRestart.find((s) => `post:${s.name}` === name);
      if (spec === undefined) throw new StepFailure(`no post-restart step ${name}`);
      return command(spec, true);
    }
    switch (name) {
      case 'record-current': {
        const gate = await checkHealth(target.health.checks, null, this.deps.http);
        const latest: Record<string, string | null> = {};
        for (const repo of target.images) latest[repo] = await engine.imageId(`${repo}:latest`);
        journal.stepData(job.id, ord, { latest });
        journal.setJobFields(job.id, { previousVersion: gate.servedVersion });
        return `serving ${gate.servedVersion ?? 'no version'} (${gate.ok ? 'healthy' : 'not healthy'})`;
      }
      case 'snapshot': {
        if (target.snapshot === null) throw new StepFailure('no snapshot command');
        // The folder is the runner's (0700): the operator's command only writes the one file it is named.
        const snapshotPath = vars['snapshotPath'] ?? '';
        try {
          mkdirSync(dirname(snapshotPath), { recursive: true, mode: 0o700 });
        } catch (error) {
          throw new StepFailure(
            `cannot make the snapshot folder ${dirname(snapshotPath)}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        const code = await logged(target.snapshot, true);
        const size = snapshotSize(vars['snapshotPath'] ?? '');
        // Nothing has changed yet, so a failed snapshot stops the deploy (aborted) rather than rolling anything back.
        if (!this.snapshotHolds(code, size)) {
          throw new StepFailure(
            code !== 0
              ? `${target.snapshot.name} exited ${String(code)}, so the deploy stops before anything changes`
              : `the snapshot ${snapshotPath} is missing or empty, so the deploy stops before anything changes`,
          );
        }
        journal.setJobFields(job.id, { snapshotPath });
        return `snapshot ${snapshotPath} (${String(size)} bytes)`;
      }
      case 'tag-rollback': {
        if (!this.guardAllows(target.id, job.id)) throw new StepFailure('another deploy still needs :rollback');
        const latest = this.recorded(job.id);
        const done: string[] = [];
        for (const repo of target.images) {
          const id = latest[repo] ?? null;
          if (id === null) {
            done.push(`${repo}: no previous image`);
            continue;
          }
          if ((await engine.imageId(`${repo}:rollback`)) !== id) await engine.tag(id, `${repo}:rollback`, lock);
          done.push(`${repo}:rollback = ${id.slice(0, 19)}`);
        }
        return done.join(', ');
      }
      case 'place-new': {
        const done: string[] = [];
        for (const repo of target.images) {
          const id = await engine.imageId(`${repo}:${job.version}`);
          if (id === null) throw new StepFailure(`${repo}:${job.version} is not loaded on this machine`);
          if ((await engine.imageId(`${repo}:latest`)) !== id)
            await engine.tag(`${repo}:${job.version}`, `${repo}:latest`, lock);
          done.push(`${repo}:latest = ${job.version}`);
        }
        return done.join(', ');
      }
      case 'restart':
      case 'rollback-restart':
        await engine.composeUp(target.compose, lock);
        return `compose project ${target.compose.project} up`;
      case 'rollback-stop': {
        if (engine.composeStop === undefined) throw new StepFailure('this engine cannot stop the target');
        await engine.composeStop(target.compose, lock);
        return `compose project ${target.compose.project} stopped`;
      }
      case 'rollback-restore': {
        if (target.restore === null) throw new StepFailure(`${target.name} has no restore command`);
        if (job.snapshotPath === null) throw new StepFailure('the job has no snapshot to restore');
        await command(target.restore, true);
        return `restored ${job.snapshotPath}`;
      }
      case 'health-gate':
        return this.waitHealthy(
          job,
          target,
          ord,
          this.gateExpects(job.version),
          (startedAt) => this.gateDeadline(startedAt, target),
          true,
        );
      case 'rollback-retag': {
        const latest = this.recorded(job.id);
        const done: string[] = [];
        for (const repo of target.images) {
          const id = latest[repo] ?? (await engine.imageId(`${repo}:rollback`));
          if (id === null) {
            done.push(`${repo}: nothing to go back to`);
            continue;
          }
          if ((await engine.imageId(`${repo}:latest`)) !== id) await engine.tag(id, `${repo}:latest`, lock);
          done.push(`${repo}:latest = ${id.slice(0, 19)}`);
        }
        return done.join(', ');
      }
      case 'rollback-health':
        return this.waitHealthy(
          job,
          target,
          ord,
          job.previousVersion,
          (startedAt) => startedAt + target.rollbackHealthTimeoutMs,
          false,
        );
      default:
        throw new StepFailure(`unknown step ${name}`);
    }
  }

  /**
   * The variables a command sees: the job's, `{commit}` (the full commit of the app deploying itself), and what it asks
   * for that costs a look (`{servedVersion}`, `{planFile}`).
   */
  private async commandVars(
    job: JobRecord,
    target: TargetConfig,
    spec: CommandSpec,
    base: Readonly<Record<string, string>>,
  ): Promise<Record<string, string>> {
    const vars: Record<string, string> = { ...base };
    if (uses(spec, 'commit')) {
      // The full commit, never the 12-hex id, which git could resolve to another commit (a branch named like it).
      if (job.request.self === undefined)
        throw new StepFailure('{commit} is only for the app deploying itself: the request carries no commit');
      vars['commit'] = job.request.self.to;
    }
    if (!uses(spec, 'planFile') && !uses(spec, 'servedVersion')) return vars;
    const served = (await checkHealth(target.health.checks, null, this.deps.http)).servedVersion;
    vars['servedVersion'] = served ?? '';
    if (uses(spec, 'planFile')) vars['planFile'] = this.writePlanFile(job, served);
    return vars;
  }

  /** `<jobsDir>/<jobId>/plan.json`, 0600 in 0700 folders, written fresh each time a command needs it. */
  private writePlanFile(job: JobRecord, servedVersion: string | null): string {
    const root = this.deps.jobsDir;
    if (root === undefined) throw new StepFailure('no jobs folder is configured, so {planFile} cannot be written');
    const dir = join(root, job.id);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(root, 0o700);
      chmodSync(dir, 0o700);
      const file = join(dir, 'plan.json');
      writeFileSync(file, `${JSON.stringify(this.planFileContent(job, servedVersion), null, 2)}\n`, { mode: 0o600 });
      chmodSync(file, 0o600);
      return file;
    } catch (error) {
      throw new StepFailure(
        `cannot write the plan file in ${dir}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Polls the gate until it passes or its deadline (kept in the journal, so a restart never extends it) passes. */
  private async waitHealthy(
    job: JobRecord,
    target: TargetConfig,
    ord: number,
    expected: string | null,
    deadlineFrom: (startedAt: number) => number,
    forward: boolean,
  ): Promise<string> {
    const saved = this.gateStartedAt(job.id, forward ? 'health-gate' : 'rollback-health');
    const startedAt = saved ?? this.now().getTime();
    if (saved === null) this.deps.journal.stepData(job.id, ord, { startedAt });
    const deadline = deadlineFrom(startedAt);
    for (;;) {
      if (this.stopped) throw new StepFailure('runner stopping');
      if (forward) {
        if (this.deps.journal.job(job.id)?.rollbackRequested === true)
          throw new StepFailure('a rollback was asked for');
        if (!this.fenceOk()) throw new StepFailure('lost contact with the watchdog');
      }
      const gate = await checkHealth(target.health.checks, expected, this.deps.http);
      const last = describeGate(gate);
      if (gate.ok) return `healthy: ${last}`;
      if (this.now().getTime() >= deadline) {
        throw new StepFailure(`not healthy within ${String(Math.round((deadline - startedAt) / 1000))} s: ${last}`);
      }
      await this.sleep(target.health.intervalMs);
    }
  }

  // ---------------------------------------------------------------- confirmation

  private armConfirm(job: JobRecord): void {
    this.cancelConfirm(job.id);
    const at = job.confirmAt === null ? this.now().getTime() : Date.parse(job.confirmAt);
    const timer = setTimeout(
      () => {
        this.confirmTimers.delete(job.id);
        void this.confirm(job.id, this.deps.runnerId, false);
      },
      Math.max(0, at - this.now().getTime()),
    );
    timer.unref();
    this.confirmTimers.set(job.id, timer);
  }

  private cancelConfirm(jobId: string): void {
    const timer = this.confirmTimers.get(jobId);
    if (timer !== undefined) clearTimeout(timer);
    this.confirmTimers.delete(jobId);
  }

  /** Confirms a deployed job (its `:rollback` released) when the gate still passes; otherwise rolls it back. */
  async confirm(jobId: string, actor: string, byPerson: boolean): Promise<JobRecord> {
    const job = this.deps.journal.job(jobId);
    if (job === null) throw new Refusal('invalid', 'No such job.');
    if (job.status !== 'deployed')
      throw new Refusal('invalid', `The job is ${job.status}, not waiting for confirmation.`);
    const target = this.target(job.targetId);
    const gate = await checkHealth(target.health.checks, job.version, this.deps.http);
    if (byPerson)
      this.deps.journal.recordAction({
        actor,
        action: 'confirm',
        targetId: target.id,
        jobId,
        detail: describeGate(gate),
      });
    if (!gate.ok) {
      this.rollback(jobId, actor, `not healthy at confirmation: ${describeGate(gate)}`);
      return this.deps.journal.job(jobId) ?? job;
    }
    this.cancelConfirm(jobId);
    this.deps.journal.transaction(() => {
      this.deps.journal.setStatus(jobId, 'succeeded');
      if (this.deps.journal.unconfirmedOf(target.id) === jobId) this.deps.journal.setUnconfirmed(target.id, null);
    });
    this.say(jobId, target.id, 'info', `confirmed by ${actor}; :rollback released`);
    return this.deps.journal.job(jobId) ?? job;
  }

  // ---------------------------------------------------------------- what a person, the hub or the watchdog asks

  /**
   * Rolls a job back. `mode` is a person's choice and only the status page passes one; everyone else (the hub, the
   * watchdog, the confirmation) leaves the choice to the rule, and a deploy that cannot be undone and went live
   * then waits for a person instead of rolling back.
   */
  rollback(jobId: string, actor: string, why: string, mode?: RollbackMode): JobRecord {
    const job = this.deps.journal.job(jobId);
    if (job === null) throw new Refusal('invalid', 'No such job.');
    const target = this.target(job.targetId);
    if (mode === 'restore' && (target.restore === null || job.snapshotPath === null)) {
      throw new Refusal('invalid', 'This job has no snapshot this target can restore; roll back the image only.');
    }
    this.deps.journal.recordAction({
      actor,
      action: mode === undefined ? 'rollback' : `rollback.${mode}`,
      targetId: target.id,
      jobId,
      detail: why,
    });
    if (job.status === 'running') {
      this.deps.journal.setJobFields(jobId, { rollbackRequested: true });
      this.say(jobId, target.id, 'warn', `${actor} asked for a rollback: ${why}`);
      void this.drive(jobId);
    } else if (job.status === 'deployed' || job.status === 'failed') {
      const asks = mode === undefined && this.restoreRule(job, target) === 'ask';
      const rollbackSteps = this.deps.journal.steps(jobId).some((s) => s.phase === 'rollback');
      if (asks && job.status === 'deployed') {
        this.needPerson(job, target, `${actor}: ${why}`);
        return this.deps.journal.job(jobId) ?? job;
      }
      if (asks && !rollbackSteps) {
        throw new Refusal(
          'choice_needed',
          'This deploy cannot be undone automatically: choose to restore the snapshot or to roll back the image only.',
        );
      }
      if (!this.deps.journal.tryLock(target.id, jobId)) throw new Refusal('locked', 'Another job holds the target.');
      if (job.status === 'failed' && mode === undefined) {
        for (const step of this.deps.journal.steps(jobId)) {
          if (step.phase === 'rollback' && step.status === 'failed') this.deps.journal.resetStep(jobId, step.ord);
        }
      }
      this.beginRollback(job, `${actor}: ${why}`, mode);
      void this.drive(jobId);
    } else if (job.status !== 'rolling_back') {
      throw new Refusal('invalid', `The job is ${job.status}; there is nothing to roll back.`);
    }
    return this.deps.journal.job(jobId) ?? job;
  }

  /** Retry: a failed rollback runs again; a deploy stopped before any change runs again from its failed step. */
  retry(jobId: string, actor: string, proof: RetryProof = { by: 'hub' }): JobRecord {
    const job = this.deps.journal.job(jobId);
    if (job === null) throw new Refusal('invalid', 'No such job.');
    const target = this.target(job.targetId);
    if (job.status === 'failed') {
      this.rollback(jobId, actor, 'retry the rollback');
      return this.deps.journal.job(jobId) ?? job;
    }
    if (job.status !== 'aborted')
      throw new Refusal('invalid', `A ${job.status} job is not retried; ask for a new deploy.`);
    if (this.retryNeedsCode(target, job, proof)) {
      this.checkCode(target, {
        approvalId: `${job.request.acceptance.approvalId} (retry)`,
        acceptedBy: actor,
        ...(proof.by === 'hub' && proof.code !== undefined ? { code: proof.code } : {}),
      });
    }
    this.deps.journal.transaction(() => {
      if (!this.guardAllows(target.id, jobId))
        throw new Refusal('rollback_unconfirmed', 'Another deploy still needs :rollback.');
      if (!this.deps.journal.tryLock(target.id, jobId)) throw new Refusal('locked', 'Another job holds the target.');
      this.deps.journal.setUnconfirmed(target.id, jobId);
      for (const step of this.deps.journal.steps(jobId)) {
        if (step.status === 'failed' || step.status === 'skipped') this.deps.journal.resetStep(jobId, step.ord);
      }
      this.deps.journal.setStatus(jobId, 'running', `retried by ${actor}`);
      this.deps.journal.recordAction({ actor, action: 'retry', targetId: target.id, jobId, detail: '' });
    });
    this.say(jobId, target.id, 'info', `${actor} retried the deploy`);
    void this.drive(jobId);
    return this.deps.journal.job(jobId) ?? job;
  }

  /** Brings the target's compose project up again with the images it has (the status page's Restart). */
  async restartTarget(targetId: string, actor: string): Promise<string> {
    const target = this.target(targetId);
    const holder = this.deps.journal.lockOf(target.id);
    if (holder !== null)
      throw new Refusal('locked', `${target.name} is being deployed (${holder}); restart it from the job instead.`);
    this.deps.journal.recordAction({ actor, action: 'restart', targetId: target.id, jobId: null, detail: '' });
    await this.deps.engine.composeUp(target.compose, { lock: target.targetLock });
    const gate = await checkHealth(target.health.checks, null, this.deps.http);
    return describeGate(gate);
  }

  /** Stops the target's compose services (a linked deployment's Stop, after the person's approval in the app). */
  async stopTarget(targetId: string, actor: string): Promise<void> {
    const target = this.target(targetId);
    const holder = this.deps.journal.lockOf(target.id);
    if (holder !== null)
      throw new Refusal('locked', `${target.name} is being deployed (${holder}); stop it from the job instead.`);
    const engine = this.deps.engine;
    if (engine.composeStop === undefined) throw new Refusal('invalid', 'This runner’s engine cannot stop a target.');
    this.deps.journal.recordAction({ actor, action: 'stop', targetId: target.id, jobId: null, detail: '' });
    await engine.composeStop(target.compose, { lock: target.targetLock });
  }

  /** The watchdog rolled a job back by itself while the runner was unreachable: stop it, and record what it did. */
  watchdogTookOver(jobId: string, detail: string): void {
    const job = this.deps.journal.job(jobId);
    if (job === null) return;
    this.deps.journal.recordAction({
      actor: 'watchdog',
      action: 'watchdog.rollback',
      targetId: job.targetId,
      jobId,
      detail,
    });
    this.say(jobId, job.targetId, 'warn', `the watchdog rolled this deploy back: ${detail}`);
    if (job.status !== 'running' && job.status !== 'deployed') return;
    try {
      this.rollback(jobId, 'watchdog', detail);
    } catch (error) {
      this.say(
        jobId,
        job.targetId,
        'error',
        `could not start the rollback the watchdog asked for: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** A snapshot's size: a file's bytes, or for a folder (a cold copy) its manifest's, which it writes last. */
export function snapshotSize(path: string): number {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return 0;
  if (!stat.isDirectory()) return stat.size;
  if (!readdirSync(path).includes(SNAPSHOT_MANIFEST)) return 0;
  return statSync(join(path, SNAPSHOT_MANIFEST), { throwIfNoEntry: false })?.size ?? 0;
}
