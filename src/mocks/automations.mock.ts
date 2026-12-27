/**
 * Stub data for the Code tab's Automations panel: ALL of its mock data lives here, keyed by endpoint id (the `?mock=`
 * grammar picks a variant). The populated project has a nightly schedule that writes a report, a signed webhook that
 * opens a review branch, and a monitor on the staging health check that is failing; one run waits on its budget and
 * one outgoing webhook is being retried. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { CodeAutomations, CodeTrigger, CreatedCodeTrigger, QueuedRun } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();
const PROJECT = SAMPLE_PROJECT_ID;

export const NIGHTLY: CodeTrigger = {
  id: 'trigger-nightly',
  projectId: PROJECT,
  name: 'Nightly dependency check',
  enabled: true,
  source: { kind: 'schedule', cadence: { kind: 'daily', atUtc: '02:00' } },
  action: {
    prompt: 'Check the dependencies for advisories and summarise what needs an upgrade.',
    mode: 'plan',
    outputs: [{ kind: 'report' }, { kind: 'notification' }],
  },
  secretPreview: 'q7Zk',
  healthy: null,
  lastFiredAt: at(420),
  createdAt: at(10_000),
};

export const DEPLOY_HOOK: CodeTrigger = {
  id: 'trigger-deploy-hook',
  projectId: PROJECT,
  name: 'Release tagged',
  enabled: true,
  source: { kind: 'webhook' },
  action: {
    prompt: 'Draft the release notes for the new tag.',
    mode: 'acceptEdits',
    outputs: [{ kind: 'review_branch' }],
  },
  secretPreview: 'M2xp',
  healthy: null,
  lastFiredAt: at(90),
  createdAt: at(5_000),
};

export const STAGING_MONITOR: CodeTrigger = {
  id: 'trigger-staging',
  projectId: PROJECT,
  name: 'Staging health',
  enabled: true,
  source: {
    kind: 'monitor',
    check: { kind: 'url', url: 'https://staging.example.com/health', expectStatus: 200 },
    everySeconds: 60,
    debounce: 3,
  },
  action: {
    prompt: 'Staging stopped answering its health check: find out why.',
    mode: 'ask',
    outputs: [
      { kind: 'task', title: 'Staging is down' },
      { kind: 'webhook', url: 'https://hooks.example.com/ops' },
    ],
  },
  secretPreview: 'a9Pe',
  healthy: false,
  lastFiredAt: at(6),
  createdAt: at(3_000),
};

export const PARKED_RUN: QueuedRun = {
  id: 'run-parked-budget',
  projectId: PROJECT,
  work: { kind: 'turn', sessionId: 'session-mock-nightly' },
  state: 'parked',
  parked: { kind: 'budget', spentUsd: 2.4, capUsd: 2 },
  priority: 0,
  attempts: 1,
  checkpoint: 'turn:started',
  error: null,
  enqueuedAt: at(420),
  updatedAt: at(400),
};

export const RUNNING_RUN: QueuedRun = {
  id: 'run-running-staging',
  projectId: PROJECT,
  work: { kind: 'turn', sessionId: 'session-mock-staging' },
  state: 'running',
  parked: null,
  priority: 0,
  attempts: 1,
  checkpoint: 'turn:started',
  error: null,
  enqueuedAt: at(6),
  updatedAt: at(1),
};

export function generateAutomations(): CodeAutomations {
  return {
    triggers: [NIGHTLY, DEPLOY_HOOK, STAGING_MONITOR],
    runs: [RUNNING_RUN, PARKED_RUN],
    outputs: [
      {
        id: 'output-report',
        triggerId: NIGHTLY.id,
        kind: 'report',
        title: 'Nightly dependency check',
        body: 'Two packages have advisories; both have patched releases.',
        ref: null,
        createdAt: at(1_860),
      },
      {
        id: 'output-branch',
        triggerId: DEPLOY_HOOK.id,
        kind: 'review_branch',
        title: 'Release tagged',
        body: 'Ready for review.',
        ref: 'automation/release-notes-v2',
        createdAt: at(85),
      },
    ],
    deliveries: [
      {
        id: 'delivery-ops',
        triggerId: STAGING_MONITOR.id,
        host: 'hooks.example.com',
        state: 'pending',
        attempts: 2,
        lastStatus: 503,
        nextAttemptAt: at(-1),
        createdAt: at(5),
      },
    ],
  };
}

/** Where a webhook trigger is posted to (the server's address shape). */
export const hookPathOf = (triggerId: string): string => `/v1/hooks/automations/${triggerId}`;

const forbidden = (requestId: string) =>
  apiError('forbidden', 'Only the project’s people may change its automations.', requestId, false);

export function createAutomationsMocks() {
  return {
    getCodeAutomations: {
      populated: generateAutomations(),
      // A project with no automation yet.
      empty: { triggers: [], runs: [], outputs: [], deliveries: [] },
      error: apiError('unavailable', 'Automations are temporarily unavailable.', 'mock-req-automations', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeAutomations>,
    createCodeTrigger: {
      success: {
        trigger: DEPLOY_HOOK,
        secret: 'whsec_bW9ja3NlY3JldG1vY2tzZWNyZXQ=',
        hookUrl: '/v1/hooks/automations/trigger-deploy-hook',
      },
      error: apiError('validation', 'A schedule needs at least five minutes between runs.', 'mock-req-trigger', false),
    } satisfies MockMutationVariants<CreatedCodeTrigger>,
    deleteCodeTrigger: {
      success: null,
      error: forbidden('mock-req-trigger-delete'),
    } satisfies MockMutationVariants<null>,
    resumeQueuedRun: {
      success: { ...PARKED_RUN, state: 'resumed', parked: null },
      error: apiError('conflict', 'That run is not waiting any more.', 'mock-req-resume', false),
    } satisfies MockMutationVariants<QueuedRun>,
    // @gen:mock-variants
  };
}
