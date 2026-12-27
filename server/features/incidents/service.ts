/**
 * Incidents (A4b.9): opened by ./open.ts from a failed health gate (`syncIncidents`) or an outside
 * alert (`ingestAlert`, the alert channels' push), one per runner job; read per project; rolled back in one click
 * through the runner, behind ./guard.ts; resolved by a person. Every write is on the system handle, and every open,
 * alert, rollback, refusal and resolve is appended to the incident's trail, a refusal included (it commits on its own
 * even though the request then fails).
 */
import type { Kysely } from 'kysely';
import type { CodeIncident, CodeIncidentList, CodeIncidentQuery } from '../../../src/api/contract/index.ts';
import type { JobView } from '../../../deploy-runner/src/types.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, HttpError, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { rollbackGuard } from './guard.ts';
import { trail, UUID } from './open.ts';
import { incidentsDb } from './repo.ts';
import type { RunnerLink } from './runner.ts';
import { incidentView, jobColumns, type IncidentRow } from './view.ts';
import { systemFor } from '../../core/db/portable.ts';

/** Who acts on a target with no project: an admin of this app (`isServerAdmin`; the targets are the app's). */
const ownsTargets = (_services: AppServices, principal: Principal): boolean => isServerAdmin(principal);

async function rowsWithTrail(db: Kysely<CoreTables>, rows: readonly IncidentRow[]): Promise<CodeIncident[]> {
  if (rows.length === 0) return [];
  const entries = await incidentsDb(db)
    .selectFrom('code_incident_trail')
    .select(['incident_id', 'at', 'actor', 'action', 'detail'])
    .where(
      'incident_id',
      'in',
      rows.map((r) => r.id),
    )
    .orderBy('id')
    .execute();
  return rows.map((row) =>
    incidentView(
      row,
      entries.filter((entry) => entry.incident_id === row.id),
    ),
  );
}

export async function listIncidents(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  query: CodeIncidentQuery,
  link: RunnerLink | null,
): Promise<CodeIncidentList> {
  if (query.projectId !== undefined) await openForCode(db, services, principal, query.projectId, 'read');
  else if (!ownsTargets(services, principal)) throw forbidden('Name a project, or be a server admin.');
  let select = incidentsDb(db).selectFrom('code_incidents').selectAll().orderBy('opened_at', 'desc').limit(100);
  if (query.projectId !== undefined) select = select.where('project_id', '=', query.projectId);
  if (query.open === true) select = select.where('status', '!=', 'resolved');
  return { incidents: await rowsWithTrail(db, await select.execute()), runnerConfigured: link !== null };
}

/** Whoever may work in the target's project may act on its incident; a target with no project is a server admin's. */
async function authorize(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  incidentId: string,
): Promise<IncidentRow> {
  if (!UUID.test(incidentId)) throw notFound('The incident');
  const row = await incidentsDb(db)
    .selectFrom('code_incidents')
    .selectAll()
    .where('id', '=', incidentId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The incident');
  if (row.project_id === null) {
    if (!ownsTargets(services, principal)) throw forbidden('Only a server admin acts on a deploy with no project.');
  } else {
    await openForCode(db, services, principal, row.project_id, 'work');
  }
  return row;
}

const view = async (db: Kysely<CoreTables>, id: string): Promise<CodeIncident> => {
  const row = await incidentsDb(db)
    .selectFrom('code_incidents')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  const [incident] = await rowsWithTrail(db, [row]);
  if (incident === undefined) throw notFound('The incident');
  return incident;
};

/** One-click rollback: asks the runner again, applies the guard, then asks the runner to roll the job back. */
export async function rollbackIncident(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  incidentId: string,
  link: RunnerLink | null,
): Promise<CodeIncident> {
  const row = await authorize(db, services, principal, incidentId);
  // The caller's handle: the system one on the routes (./module.ts), so a refusal's trail commits on its own.
  const sdb = incidentsDb(systemFor(services.db, db));
  const actor = principal.displayName;
  const refuse = async (detail: string, error: HttpError): Promise<never> => {
    await trail(sdb, row.id, services.now(), actor, 'rollback_refused', detail);
    throw error;
  };
  if (link === null)
    return refuse(
      'runner_unreachable: no deploy runner is configured',
      new HttpError('unavailable', 'No deploy runner is configured.'),
    );
  let job: JobView;
  try {
    job = await link.runner.job(row.job_id);
  } catch (error) {
    return refuse(
      `runner_unreachable: ${error instanceof Error ? error.message : String(error)}`,
      new HttpError('unavailable', 'The deploy runner did not answer.'),
    );
  }
  await sdb
    .updateTable('code_incidents')
    .set({ ...jobColumns(job), updated_at: services.now() })
    .where('id', '=', row.id)
    .execute();
  const block = rollbackGuard()(job);
  if (block !== null) {
    const why =
      block === 'not_reversible'
        ? `not_reversible: ${job.classification.reasons.map((r) => r.what).join('; ') || 'the deploy changed data'}; restore ${job.snapshotPath ?? 'its snapshot'} by hand`
        : `${block}: the runner says the job is ${job.status}`;
    return refuse(why, conflict(`The rollback is refused (${block}).`));
  }
  await link.runner.rollback(row.job_id, actor, `incident ${row.id}`);
  const now = services.now();
  await sdb
    .updateTable('code_incidents')
    .set({ status: 'rolling_back', job_status: 'rolling_back', updated_at: now })
    .where('id', '=', row.id)
    .execute();
  await trail(sdb, row.id, now, actor, 'rollback', `rolling back to ${job.previousVersion ?? 'the :rollback images'}`);
  return view(sdb, row.id);
}

export async function resolveIncident(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  incidentId: string,
  note: string,
): Promise<CodeIncident> {
  const row = await authorize(db, services, principal, incidentId);
  const now = services.now();
  // The caller's handle: the system one on the routes (./module.ts), so a refusal's trail commits on its own.
  const sdb = incidentsDb(systemFor(services.db, db));
  await sdb
    .updateTable('code_incidents')
    .set({ status: 'resolved', updated_at: now })
    .where('id', '=', row.id)
    .execute();
  await trail(sdb, row.id, now, principal.displayName, 'resolved', note === '' ? 'resolved' : note);
  return view(sdb, row.id);
}
