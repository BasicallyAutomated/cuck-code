/**
 * The MCP server rows, read the same way on a person's handle (row-level security) and on the system handle (the
 * egress contribution, which runs for a sandbox's ensure): every query names the organisation, the person or the
 * project itself, so the system handle never sees more than the rules allow.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { ProjectPlace } from '../storage/root.ts';
import { mcpServersDb, type McpServerRow } from './repo.ts';
import { blockedFor, type McpMutant } from './rules.ts';

/** The entries a person sees: the hub's, their current organisation's, their own. */
export function visibleEntries(
  db: Kysely<CoreTables>,
  who: { readonly userId: string; readonly orgId: string | null },
): Promise<readonly McpServerRow[]> {
  return mcpServersDb(db)
    .selectFrom('code_mcp_servers')
    .selectAll()
    .where((eb) =>
      eb.or([
        eb('level', '=', 'hub'),
        ...(who.orgId === null ? [] : [eb.and([eb('level', '=', 'org'), eb('org_id', '=', who.orgId)])]),
        eb.and([eb('level', '=', 'personal'), eb('owner_id', '=', who.userId)]),
      ]),
    )
    .orderBy('name')
    .execute();
}

export async function allowlistOf(db: Kysely<CoreTables>, orgId: string | null): Promise<ReadonlySet<string>> {
  if (orgId === null) return new Set();
  const rows = await mcpServersDb(db)
    .selectFrom('code_mcp_allowlist')
    .select('server_id')
    .where('org_id', '=', orgId)
    .execute();
  return new Set(rows.map((row) => row.server_id));
}

export async function enabledIds(db: Kysely<CoreTables>, projectId: string): Promise<ReadonlySet<string>> {
  const rows = await mcpServersDb(db)
    .selectFrom('code_mcp_project_servers')
    .select('server_id')
    .where('project_id', '=', projectId)
    .execute();
  return new Set(rows.map((row) => row.server_id));
}

/** The project's enabled entries (whatever level; the rules decide which may be used). */
export function enabledEntries(db: Kysely<CoreTables>, projectId: string): Promise<readonly McpServerRow[]> {
  return mcpServersDb(db)
    .selectFrom('code_mcp_project_servers as ps')
    .innerJoin('code_mcp_servers as s', 's.id', 'ps.server_id')
    .selectAll('s')
    .where('ps.project_id', '=', projectId)
    .orderBy('s.name')
    .execute();
}

/** The servers sessions in a project may use: enabled, and allowed by the rules (the allowlist read here). */
export async function usableEntries(
  db: Kysely<CoreTables>,
  project: { readonly id: string; readonly place: ProjectPlace },
  mutant?: McpMutant,
): Promise<readonly McpServerRow[]> {
  const allowlist = await allowlistOf(db, project.place.scope === 'org' ? project.place.orgId : null);
  const rows = await enabledEntries(db, project.id);
  return rows.filter((row) => blockedFor(row, { place: project.place, allowlist }, mutant) === null);
}
