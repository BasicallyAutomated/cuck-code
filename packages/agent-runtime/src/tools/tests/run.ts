/**
 * A test job's listing as the model reads it, with runner output on (lane HYGIENE, A5.49; ./output.ts): a finished
 * job whose output is long answers a one-line `summaryLine`, its `ERROR <reason>` lines (`errors`), the head and
 * tail of its output, and `log`, the file with all the output the host kept. Short output, a job still queued or
 * running, the switch off, or a log that could not be kept: the listing as it was.
 */
import type { AgentSession } from '../../types.ts';
import type { RuntimePorts } from '../../ports.ts';
import type { TestJobListing } from './index.ts';
import { errorLines, headAndTail, isLong, runnerOutputOn, saveRunnerLog } from './output.ts';

const FINISHED = new Set(['passed', 'failed', 'error', 'cancelled', 'timed_out']);

/** One line: the status, the counts, the commit. */
export function summaryLineOf(job: TestJobListing): string {
  const counts =
    job.summary === null
      ? 'no counts'
      : `${String(job.summary.failed)} of ${String(job.summary.total)} failed, ${String(job.summary.passed)} passed, ${String(job.summary.skipped)} skipped`;
  const files = job.files === null ? 'all test files' : `${String(job.files.length)} test files`;
  return `${job.status}: ${counts} (${files}, on ${job.snapshot.slice(0, 12)}${job.stale ? ', stale' : ''}${job.cached ? ', cached' : ''})`;
}

/** Pure: the shaped listing, given where the whole output was saved. A passed job has no ERROR lines to show. */
export function shapedTestJob(job: TestJobListing, logPath: string): TestJobListing {
  const output = job.output ?? '';
  return {
    ...job,
    summaryLine: summaryLineOf(job),
    errors: job.status === 'passed' ? [] : errorLines(output),
    output: headAndTail(output, logPath),
    log: logPath,
  };
}

/** The listing to answer: shaped when the session's switch is on and the job finished with long output. */
export async function shapeTestJob(
  ports: RuntimePorts,
  session: AgentSession,
  job: TestJobListing,
): Promise<TestJobListing> {
  if (job.output === null || !FINISHED.has(job.status) || !isLong(job.output)) return job;
  const port = await runnerOutputOn(ports, session);
  if (port === null) return job;
  const log = await saveRunnerLog(ports, port, session, `test-${job.id}`, job.output);
  // No log the session can read: the whole output, never a cut one with no way to the rest.
  return log === null ? job : shapedTestJob(job, log);
}
