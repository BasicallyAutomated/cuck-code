/**
 * What verify-self-deploy's legs share: the check shape, one throwaway site per leg with its children cleaned up,
 * a stand-in hub's client, and polling a job until it settles.
 */
import { RunnerClient } from '../../../deploy-runner/src/client.ts';
import type { DeployRequest, JobView } from '../../../deploy-runner/src/types.ts';
import {
  makeSite,
  poll,
  removeSite,
  startChild,
  waitFor,
  type Child,
  type Run,
  type RunnerFiles,
  type Site,
} from './self-deploy-fixture.ts';

export interface CheckResult {
  readonly ok: boolean;
  readonly evidence: string;
}

export interface Check {
  readonly id: string;
  readonly claim: string;
  readonly mutant: string;
  /** More mutants of the same claim, each of which must be caught too. */
  readonly moreMutants?: readonly string[];
  /** Which process the mutants go into. */
  readonly mutantIn: 'runner' | 'watchdog';
  run(run: Run, mutant: string): Promise<CheckResult>;
}

let approvals = 0;
export function deployRequest(version: string, extra: Partial<DeployRequest> = {}): DeployRequest {
  approvals += 1;
  return {
    targetId: 'app',
    version,
    plan: {},
    acceptance: {
      approvalId: `verify-${String(process.pid)}-${String(approvals)}`,
      acceptedBy: 'verify',
      acceptedAt: new Date().toISOString(),
    },
    unattended: false,
    outOfOffice: false,
    ...extra,
  };
}

export const hub = (files: RunnerFiles): RunnerClient =>
  new RunnerClient({ baseUrl: files.apiUrl, clientId: 'hub', secret: files.hubSecret });

export async function job(client: RunnerClient, id: string): Promise<JobView> {
  return (await client.call('GET', `/v1/jobs/${id}`)) as JobView;
}

export async function settled(client: RunnerClient, id: string, ms: number): Promise<JobView> {
  return (
    await poll(
      () => job(client, id),
      (view) => !['running', 'rolling_back'].includes(view.status),
      ms,
    )
  ).value;
}

export async function stepRunning(client: RunnerClient, id: string, name: string, ms: number): Promise<void> {
  await waitFor(
    async () => (await job(client, id)).steps.some((s) => s.name === name && s.status === 'running'),
    ms,
    `step ${name} running`,
  );
}

/** Starts a runner child and waits until it listens. */
export async function runnerChild(files: RunnerFiles, mutant: string): Promise<Child> {
  const child = startChild('runner', files.configPath, mutant);
  await child.waitLine(/^READY$/, 30_000);
  return child;
}

export async function withSite<T>(
  run: Run,
  name: string,
  body: (site: Site, children: Child[]) => Promise<T>,
): Promise<T> {
  const site = await makeSite(run, name);
  const children: Child[] = [];
  try {
    return await body(site, children);
  } finally {
    for (const child of children) {
      child.process.kill('SIGCONT');
      await child.kill('SIGKILL');
    }
    await removeSite(site);
  }
}

export const describeJob = (view: JobView): string =>
  `${view.status}${view.reason === null ? '' : ` (${view.reason})`}; steps ${view.steps.map((s) => `${s.name}:${s.status}${s.attempts > 1 ? `x${String(s.attempts)}` : ''}`).join(', ')}`;
