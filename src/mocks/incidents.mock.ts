/**
 * Stub data for incidents (A4b.9). ALL incidents mock data lives here. `populated` is the sample project's deploy
 * target with three incidents: one an outside alert raised on a deployed, unconfirmed deploy (one-click rollback
 * offered), one a health gate the runner already rolled back by itself, and one a deploy that dropped a column (not
 * reversible: restore its snapshot by hand). `empty` has none.
 */
import type { CodeIncident, CodeIncidentList } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const minutes = (n: number) => new Date(MOCK_EPOCH_MS - n * 60_000).toISOString();

const base = {
  projectId: SAMPLE_PROJECT_ID,
  targetId: 'tiny-math-web',
  targetName: 'Tiny Math (web)',
  severity: 'critical',
  previousVersion: 'v1.4.2',
  reversible: true,
  notReversibleBecause: [],
  snapshotPath: null,
  acceptedBy: 'Ada Lovelace',
} as const;

export const ALERTED_INCIDENT: CodeIncident = {
  ...base,
  id: 'incident-alert',
  jobId: '6c2f0a5e-1d3b-4f7a-9c88-1b2e3f4a5b6c',
  source: 'outside_alert',
  title: 'Tiny Math (web): sign-in page answers 502',
  detail: 'The uptime monitor saw the sign-in page fail three times in a row after the deploy of v1.5.0.',
  status: 'open',
  version: 'v1.5.0',
  jobStatus: 'deployed',
  approvalId: 'approval-deploy-150',
  rollbackBlocked: null,
  openedAt: minutes(12),
  updatedAt: minutes(12),
  trail: [
    { at: minutes(14), actor: 'runner', action: 'opened', detail: 'Deployed v1.5.0; :rollback holds v1.4.2.' },
    { at: minutes(12), actor: 'uptime monitor', action: 'alert', detail: 'Sign-in page: 502 three times.' },
  ],
};

export const GATE_INCIDENT: CodeIncident = {
  ...base,
  id: 'incident-gate',
  jobId: '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0',
  source: 'health_gate',
  severity: 'warning',
  title: 'Tiny Math (web): the health gate failed for v1.4.3',
  detail: 'Not healthy within 300 s: version answered v1.4.2; read: status 500.',
  status: 'rolled_back',
  version: 'v1.4.3',
  previousVersion: 'v1.4.2',
  jobStatus: 'rolled_back',
  approvalId: 'approval-deploy-143',
  rollbackBlocked: 'already_rolled_back',
  openedAt: minutes(60 * 26),
  updatedAt: minutes(60 * 26 - 3),
  trail: [
    { at: minutes(60 * 26), actor: 'runner', action: 'opened', detail: 'The health gate failed; rolling back.' },
    { at: minutes(60 * 26 - 3), actor: 'runner', action: 'runner_update', detail: 'Rolled back to v1.4.2.' },
  ],
};

export const DESTRUCTIVE_INCIDENT: CodeIncident = {
  ...base,
  id: 'incident-destructive',
  jobId: '9a8b7c6d-5e4f-4321-8fed-cba987654321',
  source: 'outside_alert',
  title: 'Tiny Math (web): totals page shows no history',
  detail: 'A person reported the history panel empty after v1.4.0.',
  status: 'open',
  version: 'v1.4.0',
  previousVersion: 'v1.3.9',
  jobStatus: 'deployed',
  reversible: false,
  notReversibleBecause: ['drops a column: ALTER TABLE "Result" DROP COLUMN "legacy"'],
  snapshotPath: '/var/lib/cc-deploy/snapshots/tiny-math-web-approval-deploy-140.snapshot',
  approvalId: 'approval-deploy-140',
  rollbackBlocked: 'not_reversible',
  openedAt: minutes(60 * 72),
  updatedAt: minutes(60 * 72),
  trail: [{ at: minutes(60 * 72), actor: 'Ada Lovelace', action: 'alert', detail: 'History panel empty.' }],
};

export const listCodeIncidentsMock = {
  populated: { incidents: [ALERTED_INCIDENT, GATE_INCIDENT, DESTRUCTIVE_INCIDENT], runnerConfigured: true },
  empty: { incidents: [], runnerConfigured: true },
  error: apiError('unavailable', 'The deploy runner did not answer.', 'mock-req-incidents', true),
  loading: { delayMs: 1_400 },
} satisfies MockVariants<CodeIncidentList>;

export const rollbackCodeIncidentMock = {
  success: { ...ALERTED_INCIDENT, status: 'rolling_back', rollbackBlocked: 'rolling_back' },
  error: apiError('conflict', 'This deploy cannot be undone by going back to the old images.', 'mock-req-rb', false),
} satisfies MockMutationVariants<CodeIncident>;

export const resolveCodeIncidentMock = {
  success: { ...ALERTED_INCIDENT, status: 'resolved' },
  error: apiError('forbidden', 'You can open this project but not change it.', 'mock-req-resolve', false),
} satisfies MockMutationVariants<CodeIncident>;

/** Who the mock's person is in an incident's trail, what a missing incident answers, and a rollback's trail line. */
export const MOCK_INCIDENT_ACTOR = 'You';
export const INCIDENT_NOT_FOUND = apiError('not_found', 'No such incident.', 'mock-req-incident', false);
export const rollbackTrailDetail = (version: string | null): string => `Rolling back to ${version ?? '?'}.`;

export function createIncidentsMocks() {
  return {
    listCodeIncidents: listCodeIncidentsMock,
    rollbackCodeIncident: rollbackCodeIncidentMock,
    resolveCodeIncident: resolveCodeIncidentMock,
    // @gen:mock-variants
  };
}
