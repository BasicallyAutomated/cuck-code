/**
 * The runner's journal: SQLite in WAL mode on local disk (node:sqlite, no dependency). Every job, step, log line,
 * lock and status-page action is written here before it is acted on, so a runner that restarts resumes each job at
 * the step it was on. One lock row per target; the rollback-tag guard is `target_state.unconfirmed_job_id`.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Classification } from './classify.ts';
import type { DeployRequest, JobRecord, JobStatus, LogEntry, StepPhase, StepRecord, StepStatus } from './types.ts';

type Row = Record<string, unknown>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  target_id TEXT NOT NULL,
  version TEXT NOT NULL,
  approval_id TEXT NOT NULL UNIQUE,
  request TEXT NOT NULL,
  classification TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  previous_version TEXT,
  snapshot_path TEXT,
  confirm_at TEXT,
  rollback_requested INTEGER NOT NULL DEFAULT 0,
  deployed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_target ON jobs (target_id, created_at);
CREATE TABLE IF NOT EXISTS steps (
  job_id TEXT NOT NULL,
  ord INTEGER NOT NULL,
  name TEXT NOT NULL,
  phase TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  ended_at TEXT,
  detail TEXT,
  data TEXT,
  PRIMARY KEY (job_id, ord)
);
CREATE TABLE IF NOT EXISTS log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  at TEXT NOT NULL,
  level TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS log_job ON log (job_id, seq);
CREATE TABLE IF NOT EXISTS locks (
  target_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  taken_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS target_state (
  target_id TEXT PRIMARY KEY,
  unconfirmed_job_id TEXT,
  current_version TEXT
);
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT,
  job_id TEXT,
  detail TEXT NOT NULL,
  copied_at TEXT
);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export interface NewStep {
  readonly name: string;
  readonly phase: StepPhase;
}

export interface ActionRecord {
  readonly id: number;
  readonly at: string;
  readonly actor: string;
  readonly action: string;
  readonly targetId: string | null;
  readonly jobId: string | null;
  readonly detail: string;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'bigint' ? String(value) : null;

export class Journal {
  readonly db: DatabaseSync;
  private readonly now: () => Date;

  constructor(path: string, now: () => Date = () => new Date()) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
    // A journal made before `deployed_at` existed gains the column, filled from what the steps already say: a job
    // whose health gate passed reached `deployed` then. (Left empty it would read "never deployed", the one answer
    // that lets a rollback restore its snapshot by itself.)
    const columns = this.all('PRAGMA table_info(jobs)').map((row) => String(row['name']));
    if (!columns.includes('deployed_at')) {
      this.db.exec(`ALTER TABLE jobs ADD COLUMN deployed_at TEXT;
        UPDATE jobs SET deployed_at = (SELECT COALESCE(ended_at, started_at, jobs.updated_at) FROM steps
          WHERE steps.job_id = jobs.id AND steps.name = 'health-gate' AND steps.status = 'done')
        WHERE deployed_at IS NULL;`);
    }
    this.now = now;
  }

  close(): void {
    this.db.close();
  }

  private iso(): string {
    return this.now().toISOString();
  }

  /** Runs `fn` inside BEGIN IMMEDIATE … COMMIT (rolled back when it throws). */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private run(sql: string, ...params: SQLInputValue[]): void {
    this.db.prepare(sql).run(...params);
  }

  private get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params);
  }

  private all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...params);
  }

  // ---- jobs ----

  insertJob(job: {
    id: string;
    request: DeployRequest;
    classification: Classification;
    status: JobStatus;
    steps: readonly NewStep[];
  }): void {
    const at = this.iso();
    this.run(
      `INSERT INTO jobs (id, target_id, version, approval_id, request, classification, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      job.id,
      job.request.targetId,
      job.request.version,
      job.request.acceptance.approvalId,
      JSON.stringify(job.request),
      JSON.stringify(job.classification),
      job.status,
      at,
      at,
    );
    this.appendSteps(job.id, job.steps);
  }

  private toJob(row: Row): JobRecord {
    return {
      id: String(row['id']),
      targetId: String(row['target_id']),
      version: String(row['version']),
      status: String(row['status']) as JobStatus,
      request: JSON.parse(String(row['request'])) as DeployRequest,
      classification: JSON.parse(String(row['classification'])) as Classification,
      createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at']),
      previousVersion: text(row['previous_version']),
      snapshotPath: text(row['snapshot_path']),
      reason: text(row['reason']),
      confirmAt: text(row['confirm_at']),
      rollbackRequested: Number(row['rollback_requested']) === 1,
      deployedAt: text(row['deployed_at']),
    };
  }

  job(id: string): JobRecord | null {
    const row = this.get('SELECT * FROM jobs WHERE id = ?', id);
    return row ? this.toJob(row) : null;
  }

  jobByApproval(approvalId: string): JobRecord | null {
    const row = this.get('SELECT * FROM jobs WHERE approval_id = ?', approvalId);
    return row ? this.toJob(row) : null;
  }

  jobs(filter: { targetId?: string; statuses?: readonly JobStatus[]; limit?: number } = {}): JobRecord[] {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter.targetId !== undefined) {
      where.push('target_id = ?');
      params.push(filter.targetId);
    }
    if (filter.statuses !== undefined) {
      where.push(`status IN (${filter.statuses.map(() => '?').join(', ')})`);
      params.push(...filter.statuses);
    }
    const clause = where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`;
    return this.all(
      `SELECT * FROM jobs ${clause} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      ...params,
      filter.limit ?? 50,
    ).map((row) => this.toJob(row));
  }

  setStatus(id: string, status: JobStatus, reason: string | null = null): void {
    this.run(
      'UPDATE jobs SET status = ?, reason = COALESCE(?, reason), updated_at = ? WHERE id = ?',
      status,
      reason,
      this.iso(),
      id,
    );
  }

  setJobFields(
    id: string,
    fields: {
      previousVersion?: string | null;
      snapshotPath?: string;
      confirmAt?: string | null;
      rollbackRequested?: boolean;
      deployedAt?: string;
    },
  ): void {
    if (fields.deployedAt !== undefined)
      this.run('UPDATE jobs SET deployed_at = COALESCE(deployed_at, ?) WHERE id = ?', fields.deployedAt, id);
    if (fields.previousVersion !== undefined)
      this.run('UPDATE jobs SET previous_version = ? WHERE id = ?', fields.previousVersion, id);
    if (fields.snapshotPath !== undefined)
      this.run('UPDATE jobs SET snapshot_path = ? WHERE id = ?', fields.snapshotPath, id);
    if (fields.confirmAt !== undefined) this.run('UPDATE jobs SET confirm_at = ? WHERE id = ?', fields.confirmAt, id);
    if (fields.rollbackRequested !== undefined) {
      this.run('UPDATE jobs SET rollback_requested = ? WHERE id = ?', fields.rollbackRequested ? 1 : 0, id);
    }
    this.run('UPDATE jobs SET updated_at = ? WHERE id = ?', this.iso(), id);
  }

  // ---- steps ----

  appendSteps(jobId: string, steps: readonly NewStep[]): void {
    const row = this.get('SELECT COALESCE(MAX(ord), -1) AS m FROM steps WHERE job_id = ?', jobId);
    let ord = Number(row?.['m'] ?? -1) + 1;
    for (const step of steps) {
      this.run(
        'INSERT INTO steps (job_id, ord, name, phase, status) VALUES (?, ?, ?, ?, ?)',
        jobId,
        ord,
        step.name,
        step.phase,
        'pending',
      );
      ord += 1;
    }
  }

  steps(jobId: string): (StepRecord & { readonly data: unknown })[] {
    return this.all('SELECT * FROM steps WHERE job_id = ? ORDER BY ord', jobId).map((row) => ({
      ord: Number(row['ord']),
      name: String(row['name']),
      phase: String(row['phase']) as StepPhase,
      status: String(row['status']) as StepStatus,
      attempts: Number(row['attempts']),
      startedAt: text(row['started_at']),
      endedAt: text(row['ended_at']),
      detail: text(row['detail']),
      data: typeof row['data'] === 'string' ? (JSON.parse(row['data']) as unknown) : null,
    }));
  }

  startStep(jobId: string, ord: number): void {
    this.run(
      'UPDATE steps SET status = ?, attempts = attempts + 1, started_at = COALESCE(started_at, ?) WHERE job_id = ? AND ord = ?',
      'running',
      this.iso(),
      jobId,
      ord,
    );
  }

  /** Saves data a step needs if it is run again (an image id it recorded), before the step finishes. */
  stepData(jobId: string, ord: number, data: unknown): void {
    this.run('UPDATE steps SET data = ? WHERE job_id = ? AND ord = ?', JSON.stringify(data), jobId, ord);
  }

  endStep(jobId: string, ord: number, status: StepStatus, detail: string | null): void {
    this.run(
      'UPDATE steps SET status = ?, ended_at = ?, detail = ? WHERE job_id = ? AND ord = ?',
      status,
      this.iso(),
      detail,
      jobId,
      ord,
    );
  }

  /** A step that is run again (Retry): back to pending, its attempts kept. */
  resetStep(jobId: string, ord: number): void {
    this.run("UPDATE steps SET status = 'pending', ended_at = NULL WHERE job_id = ? AND ord = ?", jobId, ord);
  }

  // ---- log ----

  log(jobId: string, level: LogEntry['level'], line: string): LogEntry {
    const at = this.iso();
    this.run('INSERT INTO log (job_id, at, level, text) VALUES (?, ?, ?, ?)', jobId, at, level, line);
    const row = this.get('SELECT last_insert_rowid() AS seq');
    return { seq: Number(row?.['seq'] ?? 0), at, level, text: line };
  }

  logAfter(jobId: string, after: number, limit = 2000): LogEntry[] {
    return this.all(
      'SELECT seq, at, level, text FROM log WHERE job_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      jobId,
      after,
      limit,
    ).map((row) => ({
      seq: Number(row['seq']),
      at: String(row['at']),
      level: String(row['level']) as LogEntry['level'],
      text: String(row['text']),
    }));
  }

  // ---- locks and the rollback-tag guard ----

  /** Takes the target's lock for the job; false when another job holds it. */
  tryLock(targetId: string, jobId: string): boolean {
    const holder = this.lockOf(targetId);
    if (holder === jobId) return true;
    if (holder !== null) return false;
    this.run('INSERT INTO locks (target_id, job_id, taken_at) VALUES (?, ?, ?)', targetId, jobId, this.iso());
    return true;
  }

  unlock(targetId: string, jobId: string): void {
    this.run('DELETE FROM locks WHERE target_id = ? AND job_id = ?', targetId, jobId);
  }

  lockOf(targetId: string): string | null {
    return text(this.get('SELECT job_id FROM locks WHERE target_id = ?', targetId)?.['job_id']);
  }

  unconfirmedOf(targetId: string): string | null {
    return text(
      this.get('SELECT unconfirmed_job_id FROM target_state WHERE target_id = ?', targetId)?.['unconfirmed_job_id'],
    );
  }

  setUnconfirmed(targetId: string, jobId: string | null): void {
    this.run(
      `INSERT INTO target_state (target_id, unconfirmed_job_id) VALUES (?, ?)
       ON CONFLICT (target_id) DO UPDATE SET unconfirmed_job_id = excluded.unconfirmed_job_id`,
      targetId,
      jobId,
    );
  }

  currentVersionOf(targetId: string): string | null {
    return text(
      this.get('SELECT current_version FROM target_state WHERE target_id = ?', targetId)?.['current_version'],
    );
  }

  setCurrentVersion(targetId: string, version: string | null): void {
    this.run(
      `INSERT INTO target_state (target_id, current_version) VALUES (?, ?)
       ON CONFLICT (target_id) DO UPDATE SET current_version = excluded.current_version`,
      targetId,
      version,
    );
  }

  // ---- actions (the status page and API, for the audit copy) ----

  recordAction(action: {
    actor: string;
    action: string;
    targetId: string | null;
    jobId: string | null;
    detail: string;
  }): ActionRecord {
    const at = this.iso();
    this.run(
      'INSERT INTO actions (at, actor, action, target_id, job_id, detail) VALUES (?, ?, ?, ?, ?, ?)',
      at,
      action.actor,
      action.action,
      action.targetId,
      action.jobId,
      action.detail,
    );
    const id = Number(this.get('SELECT last_insert_rowid() AS id')?.['id'] ?? 0);
    return { id, at, ...action };
  }

  uncopiedActions(limit = 100): ActionRecord[] {
    return this.all('SELECT * FROM actions WHERE copied_at IS NULL ORDER BY id LIMIT ?', limit).map((row) => ({
      id: Number(row['id']),
      at: String(row['at']),
      actor: String(row['actor']),
      action: String(row['action']),
      targetId: text(row['target_id']),
      jobId: text(row['job_id']),
      detail: String(row['detail']),
    }));
  }

  /** Whether an action of this kind was recorded for the job. */
  hasAction(jobId: string, action: string): boolean {
    return (
      this.get('SELECT 1 AS one FROM actions WHERE job_id = ? AND action = ? LIMIT 1', jobId, action) !== undefined
    );
  }

  recentActions(limit = 50): ActionRecord[] {
    return this.all('SELECT * FROM actions ORDER BY id DESC LIMIT ?', limit).map((row) => ({
      id: Number(row['id']),
      at: String(row['at']),
      actor: String(row['actor']),
      action: String(row['action']),
      targetId: text(row['target_id']),
      jobId: text(row['job_id']),
      detail: String(row['detail']),
    }));
  }

  markCopied(ids: readonly number[]): void {
    const at = this.iso();
    for (const id of ids) this.run('UPDATE actions SET copied_at = ? WHERE id = ?', at, id);
  }

  // ---- small values ----

  getValue(key: string): string | null {
    return text(this.get('SELECT value FROM kv WHERE key = ?', key)?.['value']);
  }

  setValue(key: string, value: string): void {
    this.run(
      'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }
}
