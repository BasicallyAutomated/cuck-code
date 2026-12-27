/**
 * What the watchdog's rollback (packaging/self-update/bin/watchdog-rollback) needs to know about one job, read from
 * the runner's journal READ-ONLY. The rule is NOT decided here: it is the runner's own (deploy-runner/job-facts.ts over
 * deploy-runner/src/rollback-rule.ts, the same function the executor and the watchdog's poll read), so a tool outside
 * the runner can never decide differently from the runner. Added here only: whether `tag-rollback` finished (so
 * `:rollback` is this job's previous image and not an older one's).
 *
 *   node journal-query.ts --journal <journal.db> --job <id>
 *
 * Prints one line, `target=<id> status=<s> rule=<restore|image|ask|start|nothing> tagged=<0|1> snapshot=<path>` (the
 * path may be empty and is last, so it may hold spaces), and exits 0; exits 3 when there is no such job, 2 when the
 * journal cannot be read. The self target always has a restore command (bin/restore), so the rule is read as for one.
 */
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { jobFacts } from '../../../deploy-runner/job-facts.ts';

/** `tag-rollback` (deploy phase) is done: `:rollback` holds this job's previous image. */
export function rollbackTagged(journal: string, jobId: string): boolean {
  const db = new DatabaseSync(journal, { readOnly: true });
  try {
    const row = db
      .prepare("SELECT status FROM steps WHERE job_id = ? AND phase = 'deploy' AND name = 'tag-rollback'")
      .get(jobId) as { status: string } | undefined;
    return row?.status === 'done';
  } finally {
    db.close();
  }
}

function main(): number {
  const { values } = parseArgs({ options: { journal: { type: 'string' }, job: { type: 'string' } } });
  if (!values.journal || !values.job || !/^[0-9a-f-]{36}$/.test(values.job)) {
    process.stderr.write('journal-query: --journal and --job <uuid> are required\n');
    return 2;
  }
  try {
    const facts = jobFacts(values.journal, values.job, { restores: true });
    if (facts === null) {
      process.stderr.write('journal-query: no such job\n');
      return 3;
    }
    const tagged = rollbackTagged(values.journal, values.job);
    process.stdout.write(
      `target=${facts.targetId} status=${facts.status} rule=${facts.rule} tagged=${tagged ? '1' : '0'} ` +
        `snapshot=${facts.snapshotPath ?? ''}\n`,
    );
    return 0;
  } catch {
    process.stderr.write('journal-query: the journal cannot be read\n');
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = main();
}
