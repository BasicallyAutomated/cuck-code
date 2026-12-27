/**
 * THE sandbox egress log (A4b.3): the only writer of `sandbox_egress_log` and `sandbox_egress_drops`.
 *
 *   record(services, runnerId, frame)   a runner's batch of log lines, on the system handle (a link frame carries no
 *                                       person); a line naming no project id the server could know is still kept
 *   projectEgress(db, …, projectId)     a project's setting and its newest 200 lines, for whoever can see the project
 *                                       (row-level security plus openForCode's `read`)
 *
 * Rows older than RETENTION_DAYS are pruned by the writer, at most once an hour per process.
 */
import { sql, type Kysely } from 'kysely';
import type { CodeEgressRequest, CodeProjectEgress } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { mayManage } from '../code/projects-service.ts';
import { openForCode } from '../code/workspace.ts';
import type { EgressFrame } from '../sandboxes/egress-frame.ts';
import { egressDb } from './repo.ts';
import { REGISTRY_HOSTS } from '../../../runner/src/egress/registries.ts';
import { recordTrail } from '../governance/store.ts';

/** A refusal that is a failure on the way out, not a decision to keep the request in. */
const FAILED = new Set(['dns_failed', 'connect_failed', 'bad_request']);
const REGISTRY = new Set(REGISTRY_HOSTS);

export const RETENTION_DAYS = 30;
export const PAGE = 200;
const PRUNE_EVERY_MS = 60 * 60_000;
const lastPrune = new WeakMap<AppServices, number>();

export async function record(services: AppServices, runnerId: string, frame: EgressFrame): Promise<number> {
  // System scope, on purpose: a runner's frame names no person, and the row's project decides who may read it.
  const db = egressDb(services.db);
  const now = services.now();
  const kept = frame.entries.filter((entry) => isUuid(entry.projectId));
  const rows = kept.map((entry) => ({
    project_id: entry.projectId,
    runner_id: runnerId,
    sandbox_id: entry.sandboxId,
    request_id: entry.requestId,
    method: entry.method,
    host: entry.host,
    port: entry.port,
    route: entry.route,
    decision: entry.decision,
    reason: entry.reason,
    status: entry.status,
    bytes_up: entry.bytesUp,
    bytes_down: entry.bytesDown,
    canary: entry.canary,
    started_at: new Date(entry.startedAt),
    duration_ms: entry.durationMs,
    received_at: now,
  }));
  if (rows.length > 0) await db.insertInto('sandbox_egress_log').values(rows).execute();
  // The data trail's sandbox half (A4b.2): each request is also a trail row of its project, a registry download as
  // `package-registry`, anything else as `sandbox-egress`; a refusal by the policy or a block is `blocked`. A line a
  // preview's dev server asked for is the preview's own row (../previews/processes.ts names it to the proxy). Local
  // mode writes it once the trail's table is there (governance on SQLite, L.7).
  if (rows.length > 0 && (await trailPresent(services.db)))
    await recordTrail(
      services.db,
      rows.map((row, index) => ({
        orgId: null,
        userId: null,
        projectId: row.project_id,
        surface: kept[index]?.client === 'preview' ? ('preview' as const) : ('sandbox' as const),
        surfaceId: row.sandbox_id,
        destinationKind: REGISTRY.has(row.host) ? ('package-registry' as const) : ('sandbox-egress' as const),
        destination: row.host,
        outcome:
          row.decision === 'allowed'
            ? ('sent' as const)
            : FAILED.has(row.reason)
              ? ('failed' as const)
              : ('blocked' as const),
        detail: row.decision === 'allowed' ? null : row.reason,
        bytes: row.bytes_up + row.bytes_down,
        at: row.started_at,
      })),
      (error) => {
        services.log.warn({ err: error, runnerId }, 'sandbox egress: the data trail could not be written');
      },
    );
  if (frame.dropped > 0) {
    await db
      .insertInto('sandbox_egress_drops')
      .values({ runner_id: runnerId, dropped: frame.dropped, received_at: now })
      .execute();
  }
  if (now.getTime() - (lastPrune.get(services) ?? 0) >= PRUNE_EVERY_MS) {
    lastPrune.set(services, now.getTime());
    const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86_400_000);
    await db.deleteFrom('sandbox_egress_log').where('received_at', '<', cutoff).execute();
    await db.deleteFrom('sandbox_egress_drops').where('received_at', '<', cutoff).execute();
  }
  return rows.length;
}

/** Whether governance's tables (the data trail's among them) are there (once governance runs, L.7). */
export async function trailPresent(db: Kysely<CoreTables>): Promise<boolean> {
  const found = await sql<{
    present: number;
  }>`select count(*) as present from sqlite_master where type = 'table' and name = 'data_trail'`.execute(db);
  return (found.rows[0]?.present ?? 0) > 0;
}

export async function projectEgress(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeProjectEgress> {
  const project = await openForCode(base, services, principal, projectId, 'read');
  const db = egressDb(base);
  const rows = await db
    .selectFrom('sandbox_egress_log')
    .selectAll()
    .where('project_id', '=', project.id)
    .orderBy('started_at', 'desc')
    .orderBy('id', 'desc')
    .limit(PAGE)
    .execute();
  const runners = [...new Set(rows.map((row) => row.runner_id))];
  const oldest = rows.at(-1)?.received_at;
  const drops =
    runners.length === 0 || oldest === undefined
      ? []
      : await db
          .selectFrom('sandbox_egress_drops')
          .select('dropped')
          .where('runner_id', 'in', runners)
          .where('received_at', '>=', oldest)
          .execute();
  return {
    network: project.settings.network,
    canChange: mayManage(principal, project.place),
    enforcement: 'local',
    items: rows.map((row): CodeEgressRequest => ({
      id: row.id,
      method: row.method,
      host: row.host,
      port: row.port,
      route: row.route,
      decision: row.decision,
      reason: row.reason as CodeEgressRequest['reason'],
      status: row.status,
      bytesUp: Number(row.bytes_up),
      bytesDown: Number(row.bytes_down),
      canary: row.canary as CodeEgressRequest['canary'],
      startedAt: row.started_at.toISOString(),
      durationMs: row.duration_ms,
    })),
    dropped: drops.reduce((sum, row) => sum + row.dropped, 0),
  };
}
