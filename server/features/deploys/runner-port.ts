/**
 * The self-deploy protocol's runner port (./protocol.ts) over the deploy runner's own HMAC client
 * (deploy-runner/src/client.ts), as the `hub` client: submit a job, read one, and find the job a person's acceptance
 * started. An answer that is not signed, or no answer, is `RunnerDown`; a refusal is `RunnerSaidNo` with the runner's
 * code (locked, rollback_unconfirmed, not_reversible_*).
 */
import { RunnerClient, RunnerRefused, RunnerUnreachable } from '../../../deploy-runner/src/client.ts';
import type { DeployRequest, JobRecord } from '../../../deploy-runner/src/types.ts';
import { RunnerDown, RunnerSaidNo, type SelfDeployRunner } from './protocol.ts';

async function guarded<T>(body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (error) {
    if (error instanceof RunnerUnreachable) throw new RunnerDown(error.message);
    if (error instanceof RunnerRefused) throw new RunnerSaidNo(error.code, error.message);
    throw error;
  }
}

export function runnerPort(options: {
  readonly url: string;
  readonly clientId: string;
  readonly secret: string;
}): SelfDeployRunner {
  const client = new RunnerClient({ baseUrl: options.url, clientId: options.clientId, secret: options.secret });
  return {
    submit: (request: DeployRequest) =>
      guarded(async () => (await client.call('POST', '/v1/jobs', request)) as JobRecord),
    async job(jobId) {
      try {
        return await guarded(async () => (await client.call('GET', `/v1/jobs/${jobId}`)) as JobRecord);
      } catch (error) {
        if (error instanceof RunnerSaidNo && error.code === 'not_found') return 'not_found';
        throw error;
      }
    },
    findByApproval: (approvalId) =>
      guarded(async () => {
        const jobs = (await client.call('GET', '/v1/jobs?limit=100')) as JobRecord[];
        return jobs.find((job) => job.request.acceptance.approvalId === approvalId) ?? null;
      }),
  };
}
