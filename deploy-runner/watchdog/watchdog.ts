/**
 * The third-machine watchdog (DESIGN.md § When the owner is away). It runs on neither the hub nor the runner. Every
 * `pollMs` it asks the runner what is in flight (that poll is also the runner's fence: a runner the watchdog cannot see
 * stops moving any deploy forward after half of `quietMs`, so the two never fight). It acts when:
 *
 *   - a job is still not settled `deadlineMs` after its first changing step began (the runner's `changedAt`): it asks
 *     the runner to roll back, and rolls back ITSELF if the job is still unsettled `quietMs` later (a runner that
 *     answers but does not act);
 *   - the runner has gone quiet for `quietMs` while a job was in flight: it rolls back itself (its own command) and,
 *     for a deployed but unconfirmed job, only when the target is not healthy;
 *
 * never against the runner's own rule (`rule`: never `ask` or `nothing`, and a command that answers ROLLBACK_DECLINED
 * is a person, not a rollback). It alerts through its own outside channels in every case, then tells the runner what
 * it did once the runner answers again. What it has seen and done is kept in its own SQLite journal, so a restarted
 * watchdog never rolls a job back twice.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Alert } from '../src/alerts/outbox.ts';
import { RunnerClient } from '../src/client.ts';
import type { CommandResult } from '../src/engine.ts';
import { checkHealth, describeGate, type HttpGet } from '../src/health.ts';
import type { CommandSpec, JobStatus, WatchView } from '../src/types.ts';
import type { WatchdogConfig, WatchedTarget } from './config.ts';

export interface WatchdogDeps {
  readonly config: WatchdogConfig;
  readonly secret: string;
  readonly http: HttpGet;
  /** Runs the target's rollback command with `{targetId}` and `{jobId}` filled. */
  readonly run: (command: CommandSpec, vars: Readonly<Record<string, string>>) => Promise<CommandResult>;
  readonly alerts: { raise(alert: Alert): void };
  readonly log: (line: string) => void;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Tests and the verify substitute the runner client (a mutant that never polls, for instance). */
  readonly client?: Pick<RunnerClient, 'call'>;
}

type Row = Record<string, unknown>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS seen (
  job_id TEXT PRIMARY KEY,
  target_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  settled INTEGER NOT NULL DEFAULT 0,
  asked_at INTEGER,
  rolled_back_at INTEGER,
  rollback_result TEXT,
  reported INTEGER NOT NULL DEFAULT 0,
  changed_at TEXT,
  rule TEXT,
  declined_at INTEGER
);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const IN_FLIGHT: readonly JobStatus[] = ['running', 'rolling_back'];

/** Columns a journal from an older watchdog lacks. */
const ADDED_COLUMNS: readonly (readonly [string, string])[] = [
  ['changed_at', 'TEXT'],
  ['rule', 'TEXT'],
  ['declined_at', 'INTEGER'],
];

/**
 * The exit code a rollback command answers when the runner's own rule (job-facts.ts `rule`) says it must change
 * nothing: `ask` (a person chooses) or `nothing` (nothing changed). The watchdog then alerts that a person is needed
 * and never counts it as rolled back.
 */
export const ROLLBACK_DECLINED = 3;

export class Watchdog {
  readonly db: DatabaseSync;
  protected readonly deps: WatchdogDeps;
  private readonly client: Pick<RunnerClient, 'call'>;
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;

  constructor(deps: WatchdogDeps) {
    if (deps.config.pollMs * 4 > deps.config.quietMs) {
      throw new Error(
        'pollMs must be at most a quarter of quietMs (the runner stops at half of quietMs without a poll)',
      );
    }
    this.deps = deps;
    if (deps.config.journalPath !== ':memory:') mkdirSync(dirname(deps.config.journalPath), { recursive: true });
    this.db = new DatabaseSync(deps.config.journalPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    this.db.exec(SCHEMA);
    const have = new Set((this.db.prepare('PRAGMA table_info(seen)').all() as Row[]).map((c) => String(c['name'])));
    for (const [name, type] of ADDED_COLUMNS) {
      if (!have.has(name)) this.db.exec(`ALTER TABLE seen ADD COLUMN ${name} ${type}`);
    }
    this.client =
      deps.client ??
      new RunnerClient({
        baseUrl: deps.config.runner.url,
        clientId: deps.config.runner.clientId,
        secret: deps.secret,
        timeoutMs: 5000,
      });
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private sleep(ms: number): Promise<void> {
    return this.deps.sleep?.(ms) ?? new Promise((resolve) => setTimeout(resolve, ms));
  }

  private value(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as Row | undefined;
    return row === undefined ? null : String(row['value']);
  }

  private setValue(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  private exec(sql: string, ...params: SQLInputValue[]): void {
    this.db.prepare(sql).run(...params);
  }

  private unsettled(): Row[] {
    return this.db.prepare('SELECT * FROM seen WHERE settled = 0 ORDER BY created_at').all();
  }

  private alert(
    severity: Alert['severity'],
    title: string,
    body: string,
    targetId: string | null,
    jobId: string | null,
  ): void {
    this.deps.alerts.raise({ severity, title, body, source: this.deps.config.watchdogId, targetId, jobId });
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), this.deps.config.pollMs);
    void this.tick();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  close(): void {
    this.stop();
    this.db.close();
  }

  /** The runner's last answer (ms), or null when it never answered. */
  lastSeen(): number | null {
    const v = this.value('runner_seen_at');
    return v === null ? null : Number(v);
  }

  /** What the watchdog did to a job, for the verify and the unit tests. */
  record(jobId: string): {
    readonly rolledBackAt: number | null;
    readonly declinedAt: number | null;
    readonly result: string | null;
    readonly reported: boolean;
  } | null {
    const row = this.db.prepare('SELECT * FROM seen WHERE job_id = ?').get(jobId) as Row | undefined;
    if (row === undefined) return null;
    return {
      rolledBackAt: row['rolled_back_at'] === null ? null : Number(row['rolled_back_at']),
      declinedAt: row['declined_at'] === null ? null : Number(row['declined_at']),
      result: typeof row['rollback_result'] === 'string' ? row['rollback_result'] : null,
      reported: Number(row['reported']) === 1,
    };
  }

  /** One look at the runner; a call while one is running waits for it. */
  tick(): Promise<void> {
    this.ticking ??= this.look().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  /** Resolves when no look is running. */
  idle(): Promise<void> {
    return this.ticking ?? Promise.resolve();
  }

  private async look(): Promise<void> {
    let view: WatchView | null = null;
    try {
      view = (await this.client.call('GET', '/v1/watch')) as WatchView;
    } catch (error) {
      this.deps.log(`runner did not answer: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (view === null) await this.quiet();
    else await this.seen(view);
  }

  private async seen(view: WatchView): Promise<void> {
    const now = this.now();
    this.setValue('runner_seen_at', String(now));
    if (this.value('quiet_alerted') === '1') {
      this.setValue('quiet_alerted', '0');
      this.alert(
        'info',
        `Runner ${view.runnerId} answers again`,
        'The deploy runner answers the watchdog again.',
        null,
        null,
      );
    }
    const listed = new Set<string>();
    for (const job of view.jobs) {
      listed.add(job.id);
      this.exec(
        `INSERT INTO seen (job_id, target_id, status, created_at, changed_at, rule) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (job_id) DO UPDATE SET status = excluded.status, changed_at = excluded.changed_at,
           rule = excluded.rule`,
        job.id,
        job.targetId,
        job.status,
        job.createdAt,
        job.changedAt,
        job.rule,
      );
    }
    for (const row of this.unsettled()) {
      const jobId = String(row['job_id']);
      const target = this.deps.config.targets.get(String(row['target_id']));
      // What we rolled back while the runner was away: tell it, once.
      if (row['rolled_back_at'] !== null && Number(row['reported']) === 0) {
        try {
          await this.client.call('POST', '/v1/watchdog/took-over', {
            jobId,
            detail: typeof row['rollback_result'] === 'string' ? row['rollback_result'] : 'rolled back',
          });
          this.exec('UPDATE seen SET reported = 1 WHERE job_id = ?', jobId);
        } catch (error) {
          this.deps.log(
            `could not tell the runner about ${jobId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (!listed.has(jobId)) {
        if (row['rolled_back_at'] === null || Number(row['reported']) === 1)
          this.exec('UPDATE seen SET settled = 1 WHERE job_id = ?', jobId);
        continue;
      }
      if (target === undefined || row['rolled_back_at'] !== null || row['declined_at'] !== null) continue;
      const status = String(row['status']) as JobStatus;
      if (status !== 'running') continue;
      const from = this.deadlineFrom(row);
      if (from === null) continue;
      const age = now - from;
      if (age <= target.deadlineMs) continue;
      if (row['asked_at'] === null) {
        this.exec('UPDATE seen SET asked_at = ? WHERE job_id = ?', now, jobId);
        this.alert(
          'critical',
          `${target.name}: not healthy in time`,
          `The deploy ${jobId} is still not done ${String(Math.round(age / 1000))} s after it began; the watchdog asked the runner to roll it back.`,
          target.id,
          jobId,
        );
        try {
          await this.client.call('POST', `/v1/jobs/${jobId}/rollback`, {
            actor: this.deps.config.watchdogId,
            why: 'not healthy in time',
          });
        } catch (error) {
          this.deps.log(
            `rollback request for ${jobId} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      } else if (now - Number(row['asked_at']) > this.deps.config.quietMs) {
        await this.rollbackItself(jobId, target, 'the runner answers but did not roll back in time', row);
      }
    }
  }

  /**
   * When a job's deadline starts: the first step that changes what runs (the runner's `changedAt`), never the job's
   * creation, so a long build pre-gate (which changes nothing) cannot run it out. Null: nothing changed yet, no deadline.
   */
  protected deadlineFrom(row: Row): number | null {
    return typeof row['changed_at'] === 'string' ? Date.parse(row['changed_at']) : null;
  }

  /**
   * Whether the watchdog may roll a job back by itself, from the runner's own rule as last seen: never a deploy that
   * went live and cannot be undone (`ask`), never one that changed nothing (`nothing`). An older runner sent no rule.
   */
  protected ruleAllows(row: Row): boolean {
    return row['rule'] !== 'ask' && row['rule'] !== 'nothing';
  }

  /** The rule the verify's mutant weakens: the runner counts as gone after `quietMs` without an answer. */
  protected quietTooLong(seenAt: number, now: number): boolean {
    return now - seenAt > this.deps.config.quietMs;
  }

  private async quiet(): Promise<void> {
    const now = this.now();
    const seenAt = this.lastSeen();
    if (seenAt === null || !this.quietTooLong(seenAt, now)) return;
    const open = this.unsettled().filter((row) => row['rolled_back_at'] === null && row['declined_at'] === null);
    if (this.value('quiet_alerted') !== '1') {
      this.setValue('quiet_alerted', '1');
      this.alert(
        open.length > 0 ? 'critical' : 'warning',
        'The deploy runner has gone quiet',
        `The runner has not answered for ${String(Math.round((now - seenAt) / 1000))} s${open.length > 0 ? ` with ${String(open.length)} deploy(s) in flight; the watchdog is rolling them back` : ''}.`,
        null,
        null,
      );
    }
    for (const row of open) {
      const jobId = String(row['job_id']);
      const target = this.deps.config.targets.get(String(row['target_id']));
      if (target === undefined) continue;
      const status = String(row['status']) as JobStatus;
      if (IN_FLIGHT.includes(status)) {
        // In flight the job may have moved on since the last poll, so the command decides from the runner's journal
        // (job-facts.ts) and answers ROLLBACK_DECLINED when the rule says to change nothing.
        await this.rollbackItself(
          jobId,
          target,
          `the runner went quiet during the ${status === 'running' ? 'deploy' : 'rollback'}`,
          null,
        );
      } else if (status === 'deployed') {
        const gate = await checkHealth(target.health, null, this.deps.http, { skipVersion: true });
        if (!gate.ok)
          await this.rollbackItself(
            jobId,
            target,
            `the runner went quiet and the target is not healthy: ${describeGate(gate)}`,
            row,
          );
      }
    }
  }

  /**
   * `row` is the job as last seen when the decision may rest on it (a deployed job's rule no longer changes; a job the
   * runner answers for is fresh); null leaves the decision to the command alone.
   */
  /** The rule says to change nothing: tell a person, once per job, and never report it to the runner as a rollback. */
  private decline(jobId: string, target: WatchedTarget, outcome: string): void {
    const row = this.db.prepare('SELECT declined_at FROM seen WHERE job_id = ?').get(jobId) as Row | undefined;
    if (row !== undefined && row['declined_at'] !== null) return;
    this.deps.log(`${target.id} ${jobId}: ${outcome}`);
    this.exec('UPDATE seen SET declined_at = ?, rollback_result = ? WHERE job_id = ?', this.now(), outcome, jobId);
    this.alert('critical', `${target.name} needs a person`, outcome, target.id, jobId);
  }

  private async rollbackItself(jobId: string, target: WatchedTarget, why: string, row: Row | null): Promise<void> {
    if (row !== null && !this.ruleAllows(row)) {
      this.decline(
        jobId,
        target,
        `the watchdog did not roll back: ${row['rule'] === 'ask' ? 'the deploy cannot be undone and it went live, so a person chooses on the status page' : 'nothing had changed'} (${why})`,
      );
      return;
    }
    this.deps.log(`${target.id} ${jobId}: rolling back myself: ${why}`);
    // Recorded before it runs, so a watchdog restarted mid-command never runs it twice.
    this.exec(
      'UPDATE seen SET rolled_back_at = ?, rollback_result = ? WHERE job_id = ?',
      this.now(),
      `started: ${why}`,
      jobId,
    );
    const result = await this.deps.run(target.rollback, { targetId: target.id, jobId });
    let healthy = false;
    let last = 'not checked';
    if (result.code === 0) {
      const until = this.now() + Math.min(target.deadlineMs, 5 * 60_000);
      for (;;) {
        const gate = await checkHealth(target.health, null, this.deps.http, { skipVersion: true });
        last = describeGate(gate);
        if (gate.ok) {
          healthy = true;
          break;
        }
        if (this.now() >= until) break;
        await this.sleep(Math.min(2000, this.deps.config.pollMs));
      }
    }
    if (result.code === ROLLBACK_DECLINED) {
      this.exec('UPDATE seen SET rolled_back_at = NULL WHERE job_id = ?', jobId);
      this.decline(
        jobId,
        target,
        `the watchdog did not roll back: the runner's rule says to change nothing (${why}): ${result.output.trim().slice(-300)}`,
      );
      return;
    }
    const outcome =
      result.code !== 0
        ? `the rollback command exited ${String(result.code)}: ${result.output.trim().slice(-300)}`
        : healthy
          ? `rolled back by the watchdog (${why}); ${last}`
          : `rolled back by the watchdog (${why}), but the target is still not healthy: ${last}`;
    this.exec('UPDATE seen SET rollback_result = ? WHERE job_id = ?', outcome, jobId);
    this.alert(
      result.code === 0 && healthy ? 'warning' : 'critical',
      result.code === 0 && healthy ? `${target.name} rolled back by the watchdog` : `${target.name} needs a person`,
      outcome,
      target.id,
      jobId,
    );
  }
}
