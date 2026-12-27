/**
 * The verifier from the tests a task ran (A2.29 with A2.22): the background test jobs the turn started with
 * `run_tests` (the host's test-job service, attached as `TESTS`), read again at the task's end. A failed or errored
 * job is a failed check; a queued, running or cancelled one is a skipped check with why; a stale one (the tree moved
 * past the commit it tested) is skipped too. The changed files count as covered only when a job that PASSED is not
 * stale; otherwise each changed file is untested. No job at all is a skipped check: "no tests ran in this task".
 */
import type { Step } from '../types.ts';
import type { TestJobListing, TestsToolPort } from '../tools/tests/index.ts';
import type { VerifierReport } from './index.ts';

export const RUN_TESTS = 'run_tests';

/** The job ids the turn's `run_tests` calls answered, in order. */
export function testJobsInTurn(steps: readonly Step[]): readonly string[] {
  const ids: string[] = [];
  for (const step of steps) {
    if (step.kind !== 'tool' || step.call.name !== RUN_TESTS || !step.outcome.ok) continue;
    const value = step.outcome.value as Partial<TestJobListing> | null;
    if (typeof value?.id === 'string') ids.push(value.id);
  }
  return ids;
}

export async function testJobVerifier(
  port: TestsToolPort,
  input: { readonly sessionId: string; readonly steps: readonly Step[]; readonly changedPaths: readonly string[] },
): Promise<VerifierReport> {
  const ids = testJobsInTurn(input.steps);
  if (ids.length === 0) {
    return {
      checksRun: [],
      checksSkipped: [{ name: 'tests', reason: 'no tests ran in this task' }],
      changedPaths: input.changedPaths,
      coveredPaths: [],
    };
  }
  const checksRun: { name: string; ok: boolean }[] = [];
  const checksSkipped: { name: string; reason: string }[] = [];
  let covering = false;
  for (const id of ids) {
    const job = await port.get(input.sessionId, id);
    const name = `tests ${id}`;
    if (job === null) {
      checksSkipped.push({ name, reason: 'the job is gone' });
      continue;
    }
    if (job.stale) {
      checksSkipped.push({ name, reason: `it tested ${job.snapshot}, which the work has moved past` });
      continue;
    }
    if (job.status === 'passed') {
      checksRun.push({ name, ok: true });
      covering = true;
    } else if (job.status === 'failed' || job.status === 'error') {
      const counts = job.summary === null ? '' : ` (${String(job.summary.failed)} of ${String(job.summary.total)})`;
      checksRun.push({ name: `${name}${counts}`, ok: false });
    } else checksSkipped.push({ name, reason: `it was still ${job.status} when the task ended` });
  }
  return {
    checksRun,
    checksSkipped,
    changedPaths: input.changedPaths,
    coveredPaths: covering ? input.changedPaths : [],
  };
}
