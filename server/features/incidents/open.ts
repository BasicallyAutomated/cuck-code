/**
 * How an incident opens (A4b.9): from an outside alert naming a job (`ingestAlert`), or from a job whose health gate
 * failed (`syncIncidents`, over the runner's recent jobs); one per job, every later alert or change a trail entry.
 * Also the trail's one writer. On the system handle (./service.ts says why).
 */
import type { Alert } from '../../../deploy-runner/src/alerts/outbox.ts';
import type { JobView, TargetView } from '../../../deploy-runner/src/types.ts';
import type { AppServices } from '../../core/module.ts';
import { incidentsDb, type IncidentsDb, type TrailAction } from './repo.ts';
import type { RunnerLink } from './runner.ts';
import { gateFailed, jobColumns, severityOf } from './view.ts';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export async function trail(
  sdb: IncidentsDb,
  incidentId: string,
  at: Date,
  actor: string,
  action: TrailAction,
  detail: string,
) {
  await sdb
    .insertInto('code_incident_trail')
    .values({ incident_id: incidentId, at, actor: clip(actor, 200), action, detail: clip(detail, 4000) })
    .execute();
}

interface Opening {
  readonly source: 'health_gate' | 'outside_alert';
  readonly actor: string;
  readonly action: TrailAction;
  readonly title: string;
  readonly detail: string;
  readonly severity: 'info' | 'warning' | 'critical';
}

/** Opens the job's incident, or refreshes it and adds to its trail; answers the incident's id. */
async function openOrUpdate(
  services: AppServices,
  job: JobView,
  target: TargetView | undefined,
  opening: Opening,
): Promise<string> {
  const sdb = incidentsDb(services.db);
  const now = services.now();
  const columns = jobColumns(job);
  const existing = await sdb
    .selectFrom('code_incidents')
    .select(['id', 'status'])
    .where('job_id', '=', job.id)
    .executeTakeFirst();
  if (existing !== undefined) {
    const status =
      existing.status === 'resolved'
        ? 'resolved'
        : job.status === 'rolled_back'
          ? 'rolled_back'
          : job.status === 'rolling_back'
            ? 'rolling_back'
            : 'open';
    await sdb
      .updateTable('code_incidents')
      .set({ ...columns, status, updated_at: now })
      .where('id', '=', existing.id)
      .execute();
    await trail(sdb, existing.id, now, opening.actor, opening.action, opening.detail);
    return existing.id;
  }
  const projectId =
    target?.projectId !== null && target?.projectId !== undefined && UUID.test(target.projectId)
      ? target.projectId
      : null;
  const known =
    projectId === null
      ? null
      : await sdb.selectFrom('code_projects').select('id').where('id', '=', projectId).executeTakeFirst();
  const created = await sdb
    .insertInto('code_incidents')
    .values({
      job_id: job.id,
      project_id: known?.id ?? null,
      target_id: job.targetId,
      target_name: clip(target?.name ?? job.targetId, 200),
      source: opening.source,
      severity: opening.severity,
      title: clip(opening.title, 300),
      detail: clip(opening.detail, 4000),
      status: job.status === 'rolled_back' ? 'rolled_back' : job.status === 'rolling_back' ? 'rolling_back' : 'open',
      ...columns,
      opened_at: now,
      updated_at: now,
    })
    .onConflict((oc) => oc.column('job_id').doNothing())
    .returning('id')
    .executeTakeFirst();
  const id =
    created?.id ??
    (await sdb.selectFrom('code_incidents').select('id').where('job_id', '=', job.id).executeTakeFirstOrThrow()).id;
  await trail(sdb, id, now, opening.actor, opening.action, opening.detail);
  return id;
}

/** An outside alert about a job: opens (or adds to) its incident. Alerts naming no job open nothing. */
export async function ingestAlert(services: AppServices, link: RunnerLink, alert: Alert): Promise<string | null> {
  if (alert.jobId === null || !UUID.test(alert.jobId)) return null;
  const [job, targets] = await Promise.all([link.runner.job(alert.jobId), link.runner.targets()]);
  const gate = gateFailed(job.steps);
  return openOrUpdate(
    services,
    job,
    targets.find((t) => t.id === job.targetId),
    {
      source: gate === undefined ? 'outside_alert' : 'health_gate',
      actor: alert.source,
      action: 'alert',
      title: alert.title,
      detail: `${alert.title}: ${alert.body}`,
      severity: alert.severity,
    },
  );
}

/** Opens an incident for every recent job whose health gate failed, and refreshes the open ones' job status. */
export async function syncIncidents(services: AppServices, link: RunnerLink): Promise<number> {
  const sdb = incidentsDb(services.db);
  const [jobs, targets] = await Promise.all([link.runner.jobs(50), link.runner.targets()]);
  const tracked = new Map(
    (
      await sdb
        .selectFrom('code_incidents')
        .select(['job_id', 'job_status'])
        .where('status', '!=', 'resolved')
        .execute()
    ).map((r) => [r.job_id, r.job_status]),
  );
  let opened = 0;
  for (const record of jobs) {
    const known = tracked.get(record.id);
    const candidate = ['rolling_back', 'rolled_back', 'failed'].includes(record.status);
    if (known === undefined && !candidate) continue;
    if (known === record.status) continue;
    const job = await link.runner.job(record.id);
    const gate = gateFailed(job.steps);
    if (known === undefined && gate === undefined) continue;
    const target = targets.find((t) => t.id === job.targetId);
    await openOrUpdate(services, job, target, {
      source: 'health_gate',
      actor: 'runner',
      action: known === undefined ? 'opened' : 'runner_update',
      title: `${target?.name ?? job.targetId}: the health gate failed for ${job.version}`,
      detail:
        known === undefined
          ? (gate?.detail ?? job.reason ?? 'the health gate failed')
          : `the runner says the job is ${job.status}${job.reason === null ? '' : `: ${job.reason}`}`,
      severity: severityOf(job),
    });
    if (known === undefined) opened += 1;
  }
  return opened;
}
