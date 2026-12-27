/**
 * An organisation's rule for MCP connections (D6): `forbidWrites` takes every write scope away from every connection
 * that reaches it, at once (the endpoint reads it on each request), and refuses new grants. Changing it needs
 * `org.manage`; every member may read it.
 */
import type { Kysely } from 'kysely';
import type { McpPolicy, SetMcpPolicyRequest } from '../../../src/api/contract/index.ts';
import { requirePermission, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { mcpDb } from './repo.ts';

const orgOf = (principal: Principal): string => {
  const orgId = principal.org?.id;
  if (orgId === undefined) throw forbidden('No current organisation.');
  return orgId;
};

/**
 * Whether `orgId` forbids write scopes. System scope: a connection is the person's own and spans their
 * organisations, so the endpoint reads the rule of each one it acts in; the rule is no secret to any member.
 */
export async function forbidsWrites(services: AppServices, orgId: string): Promise<boolean> {
  const row = await mcpDb(services.db)
    .selectFrom('mcp_org_policies')
    .select('forbid_writes')
    .where('org_id', '=', orgId)
    .executeTakeFirst();
  return row?.forbid_writes ?? false;
}

/** The first of `orgIds` that forbids write scopes, or null. System scope, as above. */
export async function forbiddenIn(services: AppServices, orgIds: readonly string[]): Promise<string | null> {
  if (orgIds.length === 0) return null;
  const row = await mcpDb(services.db)
    .selectFrom('mcp_org_policies')
    .select('org_id')
    .where('org_id', 'in', orgIds)
    .where('forbid_writes', '=', true)
    .executeTakeFirst();
  return row?.org_id ?? null;
}

export async function getPolicy(db: Kysely<CoreTables>, principal: Principal): Promise<McpPolicy> {
  const row = await mcpDb(db)
    .selectFrom('mcp_org_policies')
    .select(['forbid_writes', 'updated_at'])
    .where('org_id', '=', orgOf(principal))
    .executeTakeFirst();
  return { forbidWrites: row?.forbid_writes ?? false, updatedAt: row?.updated_at.toISOString() ?? null };
}

export async function setPolicy(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  body: SetMcpPolicyRequest,
  ip: string,
): Promise<McpPolicy> {
  const orgId = orgOf(principal);
  requirePermission(principal, 'org.manage');
  const now = services.now();
  const row = await mcpDb(db)
    .insertInto('mcp_org_policies')
    .values({ org_id: orgId, forbid_writes: body.forbidWrites, updated_by: principal.userId, updated_at: now })
    .onConflict((oc) =>
      oc
        .column('org_id')
        .doUpdateSet({ forbid_writes: body.forbidWrites, updated_by: principal.userId, updated_at: now }),
    )
    .returning(['forbid_writes', 'updated_at'])
    .executeTakeFirstOrThrow();
  await services.hooks.recordAudit(db, {
    orgId,
    action: 'mcpPolicy.updated',
    actorId: principal.userId,
    actorName: principal.displayName,
    targetKind: 'org',
    targetId: orgId,
    targetLabel: 'mcp',
    ipAddress: ip,
    details: { forbidWrites: body.forbidWrites },
  });
  return { forbidWrites: row.forbid_writes, updatedAt: row.updated_at.toISOString() };
}
