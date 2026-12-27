/**
 * cc-deploy job-facts: what the runner's journal says about one job, read-only, for a tool outside the runner that
 * must apply the same rollback rule (the watchdog's forced-command rollback on the deploy machine). One JSON line:
 *
 *   { "id", "targetId", "status", "deployedAt", "snapshotPath", "restarted", "changed", "imagesMoved", "rule",
 *     "restoreAllowed" }
 *
 * `rule` is the runner's own rule, from the one shared function (src/rollback-rule.ts `rollbackRuleOf`), and the only
 * field a tool should act on:
 *
 *   restore  stop the target, put the snapshot back, move `:rollback` to `:latest`, start it
 *   image    move `:rollback` to `:latest`, start it
 *   start    start the target with the images it has: a cold snapshot stopped it but no image was moved, and moving
 *            `:rollback` now would put back the version from the deploy BEFORE the running one
 *   ask      change nothing, alert: the deploy cannot be undone and it went live, a person chooses on the status page
 *   nothing  change nothing, alert: nothing that changes what runs has started
 *
 * `--restores` says the target has a restore command (the journal does not hold the target's configuration); without
 * it `restore` is never answered. `restoreAllowed` is `rule === 'restore'`, kept for older callers.
 *
 *   node deploy-runner/job-facts.ts [--restores] <journal.db> <jobId>      exit 0: found; 1: no such job; 2: usage
 */
import { DatabaseSync } from 'node:sqlite';
import {
  changedFacts,
  imagesMoved,
  newVersionStarted,
  rollbackRuleOf,
  type RollbackRule,
  type StepFact,
} from './src/rollback-rule.ts';
import type { StepPhase, StepStatus } from './src/types.ts';

const JOB_ID = /^[0-9a-f-]{36}$/;

export interface JobFacts {
  readonly id: string;
  readonly targetId: string;
  readonly status: string;
  readonly deployedAt: string | null;
  readonly snapshotPath: string | null;
  readonly restarted: boolean;
  /** Anything that changes what runs has started. */
  readonly changed: boolean;
  /** `:latest` may have moved (place-new was attempted). */
  readonly imagesMoved: boolean;
  readonly rule: RollbackRule;
  readonly restoreAllowed: boolean;
}

export function jobFacts(journalPath: string, jobId: string, options: { readonly restores: boolean }): JobFacts | null {
  const db = new DatabaseSync(journalPath, { readOnly: true });
  try {
    const row = db
      .prepare('SELECT id, target_id, status, deployed_at, snapshot_path, updated_at FROM jobs WHERE id = ?')
      .get(jobId) as Record<string, unknown> | undefined;
    if (row === undefined) return null;
    const rows = db.prepare('SELECT name, phase, status, attempts FROM steps WHERE job_id = ?').all(jobId) as Record<
      string,
      unknown
    >[];
    const steps: StepFact[] = rows.map((s) => ({
      name: String(s['name']),
      phase: String(s['phase']) as StepPhase,
      status: String(s['status']) as StepStatus,
      attempts: Number(s['attempts'] ?? 0),
    }));
    const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
    // The column is the runner's record; a passed forward health gate (or a status past it) counts too, so a journal
    // whose column was never filled can never read as "not yet deployed" and allow an automatic restore.
    const gatePassed = steps.some((s) => s.phase === 'deploy' && s.name === 'health-gate' && s.status === 'done');
    const pastGate = row['status'] === 'deployed' || row['status'] === 'succeeded';
    const deployedAt =
      text(row['deployed_at']) ?? (gatePassed || pastGate ? (text(row['updated_at']) ?? 'unknown') : null);
    const snapshotPath = text(row['snapshot_path']);
    const rule = rollbackRuleOf({ canRestore: options.restores, snapshotPath, deployedAt, steps });
    return {
      id: String(row['id']),
      targetId: String(row['target_id']),
      status: String(row['status']),
      deployedAt,
      snapshotPath,
      restarted: newVersionStarted(steps),
      changed: changedFacts(steps, options.restores),
      imagesMoved: imagesMoved(steps),
      rule,
      restoreAllowed: rule === 'restore',
    };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const restores = args[0] === '--restores';
  const [journalPath, jobId, extra] = restores ? args.slice(1) : args;
  if (journalPath === undefined || jobId === undefined || extra !== undefined || !JOB_ID.test(jobId)) {
    process.stderr.write('usage: job-facts.ts [--restores] <journal.db> <jobId>\n');
    process.exit(2);
  }
  const facts = jobFacts(journalPath, jobId, { restores });
  if (facts === null) {
    process.stdout.write('{"found":false}\n');
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(facts)}\n`);
}
