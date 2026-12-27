/**
 * The machines a person reaches, for machine-anchored notes (cc/memlane): the machines the `machines` tools list for
 * them (their own, and any they hold a level above none on; accounts phase 5: never one not assigned to them, nor a
 * revoked one). One definition of "may use a machine": the memory screens, the fixed block and the learner agree with
 * `list_machines` on whose notes are whose.
 *
 * It answers none when the machines module does not run (a build without it): machine notes then stay admin-only.
 */
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { machinesOf } from '../machines/module.ts';
import type { MachinesDb } from '../machines/repo.ts';
import { actorFor } from '../machines/service.ts';

export interface ReachedMachine {
  readonly id: string;
  readonly name: string;
}

export async function machinesReachedBy(
  services: AppServices,
  principal: Principal,
  /** A request's or a job's transaction (on SQLite the system handle would wait for it). */
  within?: Kysely<CoreTables>,
): Promise<readonly ReachedMachine[]> {
  const service = machinesOf(services);
  if (service === undefined) return [];
  try {
    const rows = await service.listWithLevels(actorFor(principal), within as unknown as MachinesDb | undefined);
    return rows
      .filter(
        ({ machine, level }) =>
          machine.revokedAt === null &&
          level.reason !== 'unassigned' &&
          (machine.ownerId === principal.userId || level.level !== 'none'),
      )
      .map(({ machine }) => ({ id: machine.id, name: machine.name }))
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    services.log.warn({ err: error }, 'machines for memory could not be read; machine notes stay admin-only');
    return [];
  }
}
