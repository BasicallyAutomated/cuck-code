/**
 * What a multi-machine run sends to ANOTHER machine, on the data trail (A4b.2; DESIGN § Where information went: "other
 * machines a run sends files to"). A worker role gets no copy of the project's files: what leaves for the machine is
 * the role's command and its environment (the run's addresses among them), handed over when the role starts. Each
 * start is one row of the project's trail: surface `run` (the run's id), destination `machine` (the machine's name),
 * the role's name, the bytes handed over, `sent` or `failed`. A role on the server host's own sandbox sends nothing
 * to another machine and writes no row.
 *
 * Written through the one writer (../governance/store.ts › recordTrail), on the system handle after the run's own
 * right check (a run outlives the request that started it); it never fails the run it describes.
 */
import { sql } from 'kysely';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { recordTrail } from '../governance/store.ts';

export interface RoleSend {
  readonly runId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly sessionId: string | null;
  readonly role: string;
  readonly machineName: string;
  /** The command's and the environment's bytes. */
  readonly bytes: number;
  readonly outcome: 'sent' | 'failed';
}

export type RunSendTrail = (send: RoleSend) => Promise<void>;

/** The bytes a role's start hands to its machine: its command and its environment. */
export const sentBytes = (command: string, env: Readonly<Record<string, string>>): number =>
  Buffer.byteLength(command) +
  Object.entries(env).reduce((sum, [name, value]) => sum + Buffer.byteLength(name) + Buffer.byteLength(value) + 2, 0);

/**
 * Whether the data trail's table is there (governance runs: L.7); without it a run writes no trail row, rather than
 * a warning at every role it starts.
 */
async function trailPresent(app: AppServices): Promise<boolean> {
  const found = await sql<{
    present: number;
  }>`select count(*) as present from sqlite_master where type = 'table' and name = 'data_trail'`.execute(app.db);
  return (found.rows[0]?.present ?? 0) > 0;
}

export function runSendTrail(app: AppServices): RunSendTrail {
  return async (send) => {
    try {
      if (!(await trailPresent(app)) || !isUuid(send.projectId)) return;
      const project = await app.db
        .$extendTables<{ code_projects: { id: string; org_id: string | null } }>()
        .selectFrom('code_projects')
        .select('org_id')
        .where('id', '=', send.projectId)
        .executeTakeFirst();
      await recordTrail(
        app.db,
        [
          {
            orgId: project?.org_id ?? null,
            userId: send.userId,
            projectId: send.projectId,
            surface: 'run',
            surfaceId: send.runId,
            sessionId: send.sessionId,
            destinationKind: 'machine',
            destination: send.machineName,
            outcome: send.outcome,
            detail: send.role,
            bytes: send.bytes,
            at: app.now(),
          },
        ],
        (error) => {
          app.log.warn({ err: error, runId: send.runId }, 'runs: the data trail could not be written');
        },
      );
    } catch (error) {
      app.log.warn({ err: error, runId: send.runId }, 'runs: the data trail could not be written');
    }
  };
}
