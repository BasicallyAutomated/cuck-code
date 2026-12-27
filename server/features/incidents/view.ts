/** An incident row and its trail as the contract's `CodeIncident`, and the runner job facts a row keeps. */
import type { Selectable } from 'kysely';
import type { CodeIncident, CodeIncidentSeverity } from '../../../src/api/contract/index.ts';
import type { JobView, StepRecord } from '../../../deploy-runner/src/types.ts';
import { rollbackGuard } from './guard.ts';
import type { IncidentTables } from './repo.ts';

export type IncidentRow = Selectable<IncidentTables['code_incidents']>;
export type TrailRow = Pick<Selectable<IncidentTables['code_incident_trail']>, 'at' | 'actor' | 'action' | 'detail'>;

const reasonsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

export function incidentView(row: IncidentRow, trail: readonly TrailRow[]): CodeIncident {
  const reversible = row.reversible;
  const block = rollbackGuard()({
    status: row.job_status as JobView['status'],
    previousVersion: row.previous_version,
    classification: { reversible },
  });
  return {
    id: row.id,
    projectId: row.project_id,
    targetId: row.target_id,
    targetName: row.target_name,
    jobId: row.job_id,
    source: row.source,
    severity: row.severity,
    title: row.title,
    detail: row.detail,
    status: row.status,
    version: row.version,
    previousVersion: row.previous_version,
    jobStatus: row.job_status,
    reversible,
    notReversibleBecause: reasonsOf(row.not_reversible_because),
    snapshotPath: row.snapshot_path,
    approvalId: row.approval_id,
    acceptedBy: row.accepted_by,
    rollbackBlocked: block,
    openedAt: row.opened_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    trail: trail.map((entry) => ({
      at: entry.at.toISOString(),
      actor: entry.actor,
      action: entry.action,
      detail: entry.detail,
    })),
  };
}

/** The gate step failed: what the incident's source and severity are when the runner's job is what opened it. */
export const gateFailed = (steps: readonly StepRecord[]): StepRecord | undefined =>
  steps.find((step) => step.name === 'health-gate' && step.status === 'failed');

export function severityOf(job: Pick<JobView, 'status'>): CodeIncidentSeverity {
  return job.status === 'rolled_back' ? 'warning' : 'critical';
}

/** The columns a row takes from the runner's job (on open, and refreshed at every sync and attempt). */
export function jobColumns(job: JobView): {
  readonly version: string;
  readonly previous_version: string | null;
  readonly job_status: string;
  readonly reversible: boolean;
  readonly not_reversible_because: string;
  readonly snapshot_path: string | null;
  readonly approval_id: string;
  readonly accepted_by: string;
} {
  return {
    version: job.version,
    previous_version: job.previousVersion,
    job_status: job.status,
    reversible: job.classification.reversible,
    not_reversible_because: JSON.stringify(
      job.classification.reasons.map((reason) => `${reason.kind}: ${reason.what}`),
    ),
    snapshot_path: job.snapshotPath,
    approval_id: job.request.acceptance.approvalId,
    accepted_by: job.request.acceptance.acceptedBy,
  };
}
