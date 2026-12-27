/**
 * The fleet's job history made durable (A4b.6, A4b.11; moved here from the archived quotas module's observer, L.11):
 * a READ-ONLY reader of the fleet's running jobs (every machine's admission snapshot), every `intervalMs`. A job seen
 * for the first time gets a `fleet_job_runs` row from its admission time; while it runs its `seen_at` moves; when it
 * is gone its end is its last sighting (so a job's time is never longer than it was seen running, and at most one
 * interval short). The cost report reads it as machine minutes (server/core/fleet-minutes.ts), from its own table
 * (server/features/cost-reports/migrations), so the fleet module records it only where the cost reports run.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { fleetMinutesDb, type FleetMinutesDb } from '../../core/fleet-minutes.ts';
import type { RunningJob } from './admission.ts';

export interface FleetJobsSource {
  /** Every machine's running jobs now. */
  readonly running: () => readonly { readonly machineId: string; readonly jobs: readonly RunningJob[] }[];
}

export interface RunHistoryOptions {
  readonly db: Kysely<CoreTables>;
  readonly now: () => Date;
  readonly source: FleetJobsSource;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type ProjectOrgTables = { code_projects: { id: string; org_id: string | null } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How often the board's history is read (the same minute the quotas observer kept). */
export const RUN_HISTORY_MS = 60_000;

export class FleetRunHistory {
  readonly #db: FleetMinutesDb;
  readonly #projects: Kysely<CoreTables & ProjectOrgTables>;
  readonly #now: () => Date;
  readonly #source: FleetJobsSource;
  #busy: Promise<void> = Promise.resolve();

  constructor(options: RunHistoryOptions) {
    this.#db = fleetMinutesDb(options.db);
    this.#projects = options.db.$extendTables<ProjectOrgTables>();
    this.#now = options.now;
    this.#source = options.source;
  }

  /** One reading (serialised: a slow reading never overlaps the next). */
  observe(): Promise<void> {
    this.#busy = this.#busy.then(() => this.#observe()).catch(() => undefined);
    return this.#busy;
  }

  async #observe(): Promise<void> {
    const now = this.#now();
    const seen = this.#source.running();
    const open = await this.#db.selectFrom('fleet_job_runs').selectAll().where('ended_at', 'is', null).execute();
    const key = (machineId: string, jobId: string, at: Date) => `${machineId}\0${jobId}\0${String(at.getTime())}`;
    const openByKey = new Map(open.map((row) => [key(row.machine_id, row.job_id, row.admitted_at), row]));
    const live = new Set<string>();
    for (const { machineId, jobs } of seen) {
      for (const job of jobs) {
        const k = key(machineId, job.id, job.admittedAt);
        live.add(k);
        const row = openByKey.get(k);
        if (row !== undefined) {
          await this.#db.updateTable('fleet_job_runs').set({ seen_at: now }).where('id', '=', row.id).execute();
          continue;
        }
        const projectId = job.projectId;
        const org = projectId !== null && UUID.test(projectId) ? await this.#orgOf(projectId) : null;
        await this.#db
          .insertInto('fleet_job_runs')
          .values({
            id: randomUUID(),
            machine_id: machineId,
            job_id: job.id,
            org_id: org,
            project_id: projectId,
            session_id: job.sessionId ?? null,
            label: job.label,
            memory_bytes: job.request.memoryBytes,
            cores: job.request.cores,
            admitted_at: job.admittedAt,
            seen_at: now,
          })
          .onConflict((oc) => oc.columns(['machine_id', 'job_id', 'admitted_at']).doUpdateSet({ seen_at: now }))
          .execute();
      }
    }
    for (const row of open) {
      if (live.has(key(row.machine_id, row.job_id, row.admitted_at))) continue;
      await this.#db.updateTable('fleet_job_runs').set({ ended_at: row.seen_at }).where('id', '=', row.id).execute();
    }
  }

  async #orgOf(projectId: string): Promise<string | null> {
    const row = await this.#projects
      .selectFrom('code_projects')
      .select('org_id')
      .where('id', '=', projectId)
      .executeTakeFirst();
    return row?.org_id ?? null;
  }
}
