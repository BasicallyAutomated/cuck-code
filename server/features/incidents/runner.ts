/**
 * The server's link to the deploy runner (deploy-runner/, docs/deploy-runner.md), for incidents: the runner's own
 * HMAC client as the `hub`, and the token the runner's (and the watchdog's) HTTP alert channel sends.
 *
 *   DEPLOY_RUNNER_URL          the runner's API (`http://<build machine>:7421`); unset: no runner, no incidents
 *   DEPLOY_RUNNER_CLIENT_ID    the runner's client id for this server (default `hub`)
 *   DEPLOY_RUNNER_SECRET_FILE  that client's secret (a 0600 file, as the runner's own)
 *   DEPLOY_ALERT_TOKEN_FILE    the bearer token the alert channels send (`authHeader` in their config); unset: alerts
 *                              are refused and incidents open from the sync alone
 *
 * Read from the environment here rather than the core config because the runner is optional infrastructure only
 * this module uses (INTAKE: fold the four keys into server/core/config.ts with their docs). Local mode (L.9) reads the
 * runner from the app's deploy settings instead (../deploys/local.ts), the same one the deploy desk uses.
 */
import { readSecretFile } from '../../../deploy-runner/src/config.ts';
import { RunnerClient } from '../../../deploy-runner/src/client.ts';
import type { JobRecord, JobView, TargetView } from '../../../deploy-runner/src/types.ts';

export interface RunnerPort {
  targets(): Promise<readonly TargetView[]>;
  jobs(limit: number): Promise<readonly JobRecord[]>;
  job(jobId: string): Promise<JobView>;
  rollback(jobId: string, actor: string, why: string): Promise<JobRecord>;
}

export interface RunnerLink {
  readonly runner: RunnerPort;
  /** The alert channels' bearer token, or null (alerts refused). */
  readonly alertToken: string | null;
}

export function httpRunner(options: {
  readonly url: string;
  readonly clientId: string;
  readonly secret: string;
}): RunnerPort {
  const client = new RunnerClient({ baseUrl: options.url, clientId: options.clientId, secret: options.secret });
  return {
    targets: async () => (await client.call('GET', '/v1/targets')) as TargetView[],
    jobs: async (limit) => (await client.call('GET', `/v1/jobs?limit=${String(limit)}`)) as JobRecord[],
    job: async (jobId) => (await client.call('GET', `/v1/jobs/${jobId}`)) as JobView,
    rollback: async (jobId, actor, why) =>
      (await client.call('POST', `/v1/jobs/${jobId}/rollback`, { actor, why })) as JobRecord,
  };
}

/** The link from the environment, or null when no runner is configured. A misconfigured one throws at start. */
export function runnerLinkFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): RunnerLink | null {
  const url = env['DEPLOY_RUNNER_URL'];
  if (url === undefined || url === '') return null;
  if (!/^https?:\/\/\S+$/.test(url)) throw new Error('DEPLOY_RUNNER_URL must be an http(s) URL');
  const secretFile = env['DEPLOY_RUNNER_SECRET_FILE'];
  if (secretFile === undefined || secretFile === '')
    throw new Error('DEPLOY_RUNNER_URL needs DEPLOY_RUNNER_SECRET_FILE');
  return {
    runner: httpRunner({ url, clientId: env['DEPLOY_RUNNER_CLIENT_ID'] ?? 'hub', secret: readSecretFile(secretFile) }),
    alertToken: alertTokenFromEnv(env),
  };
}

/** The alert channels' bearer token (DEPLOY_ALERT_TOKEN_FILE), or null: alerts refused. */
export function alertTokenFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const tokenFile = env['DEPLOY_ALERT_TOKEN_FILE'];
  return tokenFile === undefined || tokenFile === '' ? null : readSecretFile(tokenFile);
}
