/**
 * The MCP server in local mode (L.5; A4e.1, A4e.3, A4e.7, A4e.10 on the local app). There is no organisations
 * module, so the server's membership reads are answered by the people tables instead (`org_members`, accounts 2b):
 *
 *  - over loopback, a client that presents the LAUNCH TOKEN (the app's own `LOCAL_TOKEN`, which `cuck mcp` forwards
 *    from stdio) acts as the local person through THIS APP's connection (migrations/0002_local_mcp.sql): every
 *    project of theirs, every write scope; an approval-needing write still asks (inside the client, or as a card in
 *    the app): in local mode the step-up is that local confirmation;
 *  - a connection a person made in Settings acts as that person, keeps its own token and scopes, reaches only the
 *    projects it NAMES (no organisation-wide reach: it names this app's one organisation), and still answers only on
 *    a loopback Host;
 *  - `whoami` answers the connection's person.
 */
import type { FastifyRequest } from 'fastify';
import { MCP_WRITE_SCOPES } from '../../../src/api/contract/index.ts';
import { principalFor } from '../../core/auth/person.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { notFound, unauthorized, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localRequestAllowed } from '../auth/local.ts';
import type { LiveConnection } from './connections.ts';
import { mcpDb } from './repo.ts';

/** This app's own connection row (migrations/0002_local_mcp.sql). */
export const LAUNCH_CONNECTION_ID = '00000000-0000-4000-8000-0000000000a1';

/** The connection a launch-token request acts through: the local person, every project, every write scope. */
export const launchConnection: LiveConnection = {
  id: LAUNCH_CONNECTION_ID,
  userId: LOCAL_USER_ID,
  label: 'This app',
  client: 'other',
  writeScopes: [...MCP_WRITE_SCOPES],
  orgIds: [LOCAL_ORG_ID],
  projectIds: [],
  everyProject: true,
};

/** Whether a local-mode request presents the launch token over loopback (never true without one). */
export function presentsLaunchToken(services: AppServices, request: FastifyRequest): boolean {
  const token = services.config.LOCAL_TOKEN;
  return token !== undefined && localRequestAllowed(request.headers, token);
}

/** A local-mode request comes from this machine (the guard's Host check: DNS rebinding is refused). */
export const fromLoopback = (request: FastifyRequest): boolean =>
  localRequestAllowed({ host: request.headers.host }, undefined);

export interface Membership {
  readonly orgId: string;
  readonly name: string;
  readonly roleId: string;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type MemberTables = {
  org_members: { org_id: string; user_id: string; role_id: string; created_at: Date };
  users: { disabled_at: Date | null };
};

/**
 * The person's organisations (accounts phase 2b: `org_members`), in the order they joined, with their fixed role in
 * each (the first person: the one organisation this machine was seeded with, as its owner); none for a disabled
 * person. System scope.
 */
export async function membershipsFor(services: AppServices, userId: string): Promise<readonly Membership[]> {
  return mcpDb(services.db)
    .$extendTables<MemberTables>()
    .selectFrom('org_members')
    .innerJoin('orgs', 'orgs.id', 'org_members.org_id')
    .innerJoin('users', 'users.id', 'org_members.user_id')
    .select(['orgs.id as orgId', 'orgs.name as name', 'org_members.role_id as roleId'])
    .where('org_members.user_id', '=', userId)
    .where('users.disabled_at', 'is', null)
    .orderBy('org_members.created_at', 'asc')
    .orderBy('org_members.org_id', 'asc')
    .execute();
}

/**
 * The connection's own person acting through it (accounts phase 2b: built from their row, never the first person's
 * principal for someone else's connection), in the organisation it names: the connection stands where a session
 * would, and it never counts as a recent sign-in. Refused when the person is gone or disabled, or no longer a member
 * of that organisation.
 */
export async function localPrincipalFor(services: AppServices, connection: LiveConnection): Promise<Principal> {
  const orgId = connection.orgIds[0] ?? null;
  const principal = await principalFor(services.db, connection.userId, services.now(), {
    orgId,
    sessionId: connection.id,
    reauthAt: new Date(0),
  });
  if (principal === null) throw unauthorized('The person this connection is for can no longer act.');
  if (orgId !== null && principal.org?.id !== orgId) throw notFound('The organisation');
  return principal;
}

/** A local connection reaches named projects only (one organisation, so no organisation-wide reach). */
export function checkLocalLimits(orgIds: readonly string[], projectIds: readonly string[]): void {
  if (orgIds.length !== 1 || orgIds[0] !== LOCAL_ORG_ID) throw validation('A connection reaches this app only.');
  if (projectIds.length === 0) throw validation('Name the projects this connection may reach.');
}
