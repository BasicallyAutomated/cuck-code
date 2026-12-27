/**
 * MCP connections (A4e.1, A4e.7): the person's own records, behind the Settings section. Create answers the token ONCE
 * (the server keeps its SHA-256); every write scope starts OFF; WIDENING the scopes needs a fresh step-up
 * (`requireRecentAuth`), is refused for a claude.ai connection, and is refused while any organisation the connection
 * reaches forbids writes. Narrowing never needs anything. Handlers get the request's tenant transaction (row-level
 * security: the person's own connections) and the principal of the web session that asks.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type {
  CreateMcpConnectionRequest,
  McpConnection,
  McpConnectionCreated,
  McpConnectionGone,
  McpConnectionList,
  McpConnectionPatch,
  McpWriteScope,
} from '../../../src/api/contract/index.ts';
import { requireRecentAuth, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { newToken, tokenHash } from '../../core/tokens.ts';
import { checkLocalLimits, LAUNCH_CONNECTION_ID, membershipsFor } from './local.ts';
import { forbidsWrites, forbiddenIn } from './policy.ts';
import { mcpDb, toConnection, writeScopesOf, type ConnectionRow } from './repo.ts';
import type { McpSeams } from './seams.ts';

/** Where the MCP endpoint answers (the person gives this URL to Claude Code). */
export const MCP_PATH = '/mcp';

/** A connection as the MCP endpoint holds it while it serves a request. */
export interface LiveConnection {
  readonly id: string;
  readonly userId: string;
  readonly label: string;
  readonly client: ConnectionRow['client'];
  readonly writeScopes: readonly McpWriteScope[];
  readonly orgIds: readonly string[];
  readonly projectIds: readonly string[];
  /** Local mode's launch token (./local.ts): every project of the person, whatever `projectIds` says. */
  readonly everyProject?: boolean;
}

const connectionNotFound = () => notFound('The connection');

function audit(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  action: 'mcpConnection.created' | 'mcpConnection.updated' | 'mcpConnection.revoked',
  row: ConnectionRow,
  ip: string,
  details: Readonly<Record<string, unknown>> = {},
) {
  const orgId = principal.org?.id;
  if (orgId === undefined) return Promise.resolve();
  return services.hooks.recordAudit(db, {
    orgId,
    action,
    actorId: principal.userId,
    actorName: principal.displayName,
    targetKind: 'mcpConnection',
    targetId: row.id,
    targetLabel: row.label,
    ipAddress: ip,
    details: { client: row.client, ...details },
  });
}

/** Every organisation named must be one of the person's; every project, theirs or in one of those organisations. */
async function checkLimits(
  services: AppServices,
  userId: string,
  orgIds: readonly string[],
  projectIds: readonly string[],
): Promise<void> {
  checkLocalLimits(orgIds, projectIds);
  const mine = new Set((await membershipsFor(services, userId)).map((row) => row.orgId));
  for (const orgId of orgIds) if (!mine.has(orgId)) throw validation('A connection can only reach your organisations.');
  if (new Set(orgIds).size !== orgIds.length) throw validation('An organisation is named twice.');
  if (projectIds.length === 0) return;
  // System scope: the projects may sit in any of the person's organisations, not only the current one; each row is
  // checked against the person below and nothing about a project they cannot reach is answered.
  const rows = await mcpDb(services.db)
    .$extendTables<{ code_projects: { id: string; scope: string; org_id: string | null; owner_id: string | null } }>()
    .selectFrom('code_projects')
    .select(['id', 'scope', 'org_id', 'owner_id'])
    .where('id', 'in', projectIds.filter(isUuid).length === 0 ? [randomUUID()] : projectIds.filter(isUuid))
    .execute();
  for (const projectId of projectIds) {
    const row = rows.find((candidate) => candidate.id === projectId);
    const reachable =
      row !== undefined &&
      ((row.scope === 'personal' && row.owner_id === userId) ||
        (row.scope === 'org' && row.org_id !== null && orgIds.includes(row.org_id)));
    if (!reachable) throw validation('A connection can only name your projects in its organisations.');
  }
}

export async function listConnections(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
): Promise<McpConnectionList> {
  const rows = await mcpDb(db)
    .selectFrom('mcp_connections')
    .selectAll()
    .where('user_id', '=', principal.userId)
    .where('revoked_at', 'is', null)
    // Local mode's own connection (the launch token's) is the app itself, not one the person made.
    .where('id', '<>', LAUNCH_CONNECTION_ID)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const orgId = principal.org?.id;
  return {
    connections: rows.map(toConnection),
    endpointUrl: `${(services.config.PUBLIC_URL ?? `http://localhost:${String(services.config.PORT)}`).replace(/\/+$/, '')}${MCP_PATH}`,
    writesForbidden: orgId === undefined ? false : await forbidsWrites(services, orgId),
  };
}

export async function createConnection(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  body: CreateMcpConnectionRequest,
  ip: string,
): Promise<McpConnectionCreated> {
  const projectIds = body.projectIds ?? [];
  await checkLimits(services, principal.userId, body.orgIds, projectIds);
  const token = newToken();
  const row = await mcpDb(db)
    .insertInto('mcp_connections')
    .values({
      id: randomUUID(),
      user_id: principal.userId,
      label: body.label.trim(),
      client: body.client,
      token_hash: tokenHash(token),
      // Off by default (D6): a new connection reads, and nothing more, until a scope is granted after a step-up.
      write_scopes: [],
      org_ids: [...body.orgIds],
      project_ids: [...projectIds],
      created_at: services.now(),
      last_used_at: null,
      revoked_at: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  await audit(db, services, principal, 'mcpConnection.created', row, ip, {
    orgIds: row.org_ids,
    projectIds: row.project_ids,
  });
  return { connection: toConnection(row), token };
}

async function ownRow(db: Kysely<CoreTables>, principal: Principal, connectionId: string): Promise<ConnectionRow> {
  if (!isUuid(connectionId) || connectionId === LAUNCH_CONNECTION_ID) throw connectionNotFound();
  const row = await mcpDb(db)
    .selectFrom('mcp_connections')
    .selectAll()
    .where('id', '=', connectionId)
    .where('user_id', '=', principal.userId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (row === undefined) throw connectionNotFound();
  return row;
}

export async function updateConnection(
  db: Kysely<CoreTables>,
  services: AppServices,
  seams: McpSeams,
  principal: Principal,
  connectionId: string,
  patch: McpConnectionPatch,
  ip: string,
): Promise<McpConnection> {
  const row = await ownRow(db, principal, connectionId);
  const orgIds = patch.orgIds ?? row.org_ids;
  const projectIds = patch.projectIds ?? row.project_ids;
  if (patch.orgIds !== undefined || patch.projectIds !== undefined) {
    await checkLimits(services, principal.userId, orgIds, projectIds);
  }
  const current = writeScopesOf(row);
  const scopes = patch.writeScopes === undefined ? current : [...new Set(patch.writeScopes)];
  const widened = scopes.filter((scope) => !current.includes(scope));
  const gainsOrgs = orgIds.some((orgId) => !row.org_ids.includes(orgId));
  if (scopes.length > 0 && row.client === 'claude-ai') {
    throw forbidden('A claude.ai connection stays read-only.');
  }
  if (widened.length > 0 || (gainsOrgs && scopes.length > 0)) {
    // Turning writes on is deliberate (D6): a fresh step-up, and no organisation it reaches may forbid them.
    if (seams.mutant !== 'no-step-up') requireRecentAuth(principal, services.now(), services.config.AUTH_REAUTH_WINDOW);
    if (seams.mutant !== 'ignore-forbid' && (await forbiddenIn(services, orgIds)) !== null) {
      throw forbidden('An organisation this connection reaches does not allow write scopes.');
    }
  }
  const updated = await mcpDb(db)
    .updateTable('mcp_connections')
    .set({
      label: patch.label?.trim() ?? row.label,
      write_scopes: scopes,
      org_ids: [...orgIds],
      project_ids: [...projectIds],
    })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  if (seams.mutant === 'grant-all-connections' && widened.length > 0) {
    await mcpDb(db)
      .updateTable('mcp_connections')
      .set({ write_scopes: scopes })
      .where('user_id', '=', principal.userId)
      .where('client', '<>', 'claude-ai')
      .execute();
  }
  await audit(db, services, principal, 'mcpConnection.updated', updated, ip, {
    writeScopes: { from: current, to: scopes },
    orgIds: updated.org_ids,
    projectIds: updated.project_ids,
  });
  return toConnection(updated);
}

export async function revokeConnection(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  connectionId: string,
  ip: string,
): Promise<McpConnectionGone> {
  const row = await ownRow(db, principal, connectionId);
  await mcpDb(db).updateTable('mcp_connections').set({ revoked_at: services.now() }).where('id', '=', row.id).execute();
  await audit(db, services, principal, 'mcpConnection.revoked', row, ip);
  return { id: row.id, revoked: true };
}

/** The connection a bearer token names, or null. System scope: the token is what establishes who is asking. */
export async function connectionOfToken(services: AppServices, token: string): Promise<LiveConnection | null> {
  const db = mcpDb(services.db);
  const row = await db
    .selectFrom('mcp_connections')
    .selectAll()
    .where('token_hash', '=', tokenHash(token))
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (row === undefined) return null;
  const now = services.now();
  if (row.last_used_at === null || now.getTime() - row.last_used_at.getTime() > 60_000) {
    await db.updateTable('mcp_connections').set({ last_used_at: now }).where('id', '=', row.id).execute();
  }
  return {
    id: row.id,
    userId: row.user_id,
    label: row.label,
    client: row.client,
    writeScopes: writeScopesOf(row),
    orgIds: row.org_ids,
    projectIds: row.project_ids,
  };
}
