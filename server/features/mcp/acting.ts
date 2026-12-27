/**
 * Acting as the person behind a connection: the app's one person (./local.ts), with three deliberate limits:
 *
 *  - only an organisation the connection names (A4e.7), so a connection limited to one organisation cannot act in
 *    another even when the person belongs to it;
 *  - NO server-level rights: a connection is never a server admin and never holds `code.mode.*`, so nothing an
 *    operator or a server admin may do is reachable through MCP;
 *  - `reauthAt` is the epoch: a connection never counts as a recent sign-in, so every step-up-guarded action (and
 *    approving a high-risk request) is refused through MCP.
 */
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { LiveConnection } from './connections.ts';
import { localPrincipalFor } from './local.ts';
import type { McpSeams } from './seams.ts';

const orgNotFound = () => notFound('The organisation');

/**
 * The person's principal in `orgId` (null: the connection's first organisation). System scope: these are the
 * person's own membership facts, read to establish who is asking, exactly as `enrichPrincipal` reads them.
 */
export async function principalFor(
  services: AppServices,
  seams: McpSeams,
  connection: LiveConnection,
  orgId: string | null,
): Promise<Principal> {
  const chosen = orgId ?? connection.orgIds[0] ?? null;
  if (chosen === null || (seams.mutant !== 'ignore-limits' && !connection.orgIds.includes(chosen))) {
    throw orgNotFound();
  }
  // The one person of this machine in its one organisation (./local.ts; the orgs module is archived, L.11).
  return localPrincipalFor(services, connection);
}

/** Runs `fn` as the person in `orgId`, in their row-level-security transaction. */
export async function actAs<T>(
  services: AppServices,
  seams: McpSeams,
  connection: LiveConnection,
  orgId: string | null,
  fn: (db: Kysely<CoreTables>, principal: Principal) => Promise<T>,
): Promise<T> {
  const principal = await principalFor(services, seams, connection, orgId);
  return withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (trx) =>
    fn(trx, principal),
  );
}

/** A project row's place, as the limits read it. */
export interface ProjectPlaceRow {
  readonly id: string;
  readonly scope: string;
  readonly org_id: string | null;
}

/**
 * Whether a connection's limits reach a project: named projects only, when it names any; otherwise the
 * organisation projects of its organisations (a personal or server-wide project only when named).
 */
export function withinLimits(connection: LiveConnection, seams: McpSeams, row: ProjectPlaceRow): boolean {
  if (seams.mutant === 'ignore-limits' || connection.everyProject === true) return true;
  if (connection.projectIds.length > 0) return connection.projectIds.includes(row.id);
  return row.scope === 'org' && row.org_id !== null && connection.orgIds.includes(row.org_id);
}
