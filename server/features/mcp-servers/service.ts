/**
 * MCP servers' endpoints (A5.3): the registry (hub, organisation, personal), an organisation's allowlist, and a
 * project's enabled servers. The decisions are ./rules.ts; the rows ./store.ts.
 *
 *  - reads run on the person's handle (row-level security): another organisation's entries are not even readable;
 *  - a hub entry is written on the SYSTEM handle after `server.manage` (a tenant can never write one);
 *  - enabling a server in a project needs the project's manage right AND the rules' yes now; the session resolver
 *    asks again on every call, so a later allowlist change applies at once;
 *  - a project's `.mcp.json` is listed as suggestions only (./suggestions.ts).
 *
 * After an enable or a disable (written on the system handle once the checks passed, so it is committed first) the
 * project's running sandbox is re-ensured, so the proxy opens or closes the server's
 * declared hosts (./egress.ts).
 */
import type { Kysely } from 'kysely';
import type {
  McpAllowlist,
  McpRegistry,
  McpServerEntry,
  McpServerGone,
  McpServerLevel,
  McpServerPatch,
  ProjectMcpServers,
  SaveMcpServerRequest,
} from '../../../src/api/contract/index.ts';
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { workspacesOf } from '../code/workspace.ts';
import { EXTENSION_RIGHTS } from '../skills/rights.ts';
import { mcpServersDb, type McpServerRow } from './repo.ts';
import { allowlistMayName, blockedFor, mayChange, mayWriteLevel, type WriteRights } from './rules.ts';
import { allowlistOf, enabledIds, visibleEntries } from './store.ts';
import { projectSuggestions } from './suggestions.ts';
import { systemFor } from '../../core/db/portable.ts';

export const rightsOf = (principal: Principal): WriteRights => ({
  userId: principal.userId,
  orgId: principal.org?.id ?? null,
  serverManage: isServerAdmin(principal),
  orgManage: can(principal, 'org.manage'),
});

export function entryView(row: McpServerRow, rights: WriteRights): McpServerEntry {
  return {
    id: row.id,
    level: row.level,
    name: row.name,
    title: row.title,
    description: row.description,
    transport: row.transport,
    command: row.command,
    args: [...row.args],
    url: row.url,
    hosts: [...row.hosts],
    readOnlyTools: [...row.read_only_tools],
    updatedAt: row.updated_at.toISOString(),
    canChange: mayChange(rights, row),
  };
}

const levelsFor = (rights: WriteRights): Readonly<Record<McpServerLevel, boolean>> => ({
  hub: mayWriteLevel(rights, 'hub'),
  org: mayWriteLevel(rights, 'org'),
  personal: mayWriteLevel(rights, 'personal'),
});

async function allowlistView(db: Kysely<CoreTables>, rights: WriteRights): Promise<McpAllowlist> {
  return {
    orgId: rights.orgId,
    serverIds: [...(await allowlistOf(db, rights.orgId))],
    canChange: rights.orgId !== null && rights.orgManage,
  };
}

export async function getRegistry(db: Kysely<CoreTables>, principal: Principal): Promise<McpRegistry> {
  const rights = rightsOf(principal);
  const rows = await visibleEntries(db, rights);
  return {
    entries: rows.map((row) => entryView(row, rights)),
    canWrite: levelsFor(rights),
    allowlist: await allowlistView(db, rights),
  };
}

/** The transport's fields must match it: a stdio entry names a program, an http one a URL. */
function transportFields(body: {
  readonly transport: 'stdio' | 'http';
  readonly command?: string | null | undefined;
  readonly url?: string | null | undefined;
  readonly args?: readonly string[] | undefined;
}): { readonly command: string | null; readonly url: string | null; readonly args: readonly string[] } {
  if (body.transport === 'stdio') {
    if (body.command == null) throw validation('A stdio server names the program to run.');
    if (body.url != null) throw validation('A stdio server has no URL.');
    return { command: body.command, url: null, args: body.args ?? [] };
  }
  if (body.url == null) throw validation('An HTTP server names its URL.');
  if (body.command != null || (body.args ?? []).length > 0) throw validation('An HTTP server has no program.');
  return { command: null, url: body.url, args: [] };
}

const json = (list: readonly string[]): string => JSON.stringify([...new Set(list)]);

export async function createServer(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  body: SaveMcpServerRequest,
): Promise<McpServerEntry> {
  const rights = rightsOf(principal);
  if (!mayWriteLevel(rights, body.level)) throw forbidden(`You may not add ${body.level} MCP servers.`);
  const fields = transportFields(body);
  const now = services.now();
  // A hub entry was written on the system handle (row-level security, gone since L.12): it is the caller's handle
  // now, which holds the one SQLite connection when it is a transaction (../../core/db/connection-guard.ts).
  const handle = body.level === 'hub' ? systemFor(services.db, db) : db;
  try {
    const row = await mcpServersDb(handle)
      .insertInto('code_mcp_servers')
      .values({
        level: body.level,
        org_id: body.level === 'org' ? rights.orgId : null,
        owner_id: body.level === 'personal' ? principal.userId : null,
        name: body.name,
        title: body.title,
        description: body.description ?? '',
        transport: body.transport,
        command: fields.command,
        args: json(fields.args),
        url: fields.url,
        hosts: json(body.hosts ?? []),
        read_only_tools: json(body.readOnlyTools ?? []),
        created_by: principal.userId,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return entryView(row, rights);
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict(`An MCP server named ${body.name} exists at that level already.`);
    throw error;
  }
}

/** A visible entry the person may change, or the refusal. */
async function changeable(db: Kysely<CoreTables>, principal: Principal, serverId: string): Promise<McpServerRow> {
  if (!isUuid(serverId)) throw notFound('The MCP server');
  const rights = rightsOf(principal);
  const row = (await visibleEntries(db, rights)).find((entry) => entry.id === serverId);
  if (row === undefined) throw notFound('The MCP server');
  if (!mayChange(rights, row)) throw forbidden('You may not change this MCP server.');
  return row;
}

export async function updateServer(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
  patch: McpServerPatch,
): Promise<McpServerEntry> {
  const row = await changeable(db, principal, serverId);
  const fields = transportFields({
    transport: row.transport,
    command: patch.command === undefined ? row.command : patch.command,
    url: patch.url === undefined ? row.url : patch.url,
    args: patch.args ?? row.args,
  });
  const handle = row.level === 'hub' ? systemFor(services.db, db) : db;
  const updated = await mcpServersDb(handle)
    .updateTable('code_mcp_servers')
    .set({
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.description === undefined ? {} : { description: patch.description }),
      command: fields.command,
      url: fields.url,
      args: json(fields.args),
      ...(patch.hosts === undefined ? {} : { hosts: json(patch.hosts) }),
      ...(patch.readOnlyTools === undefined ? {} : { read_only_tools: json(patch.readOnlyTools) }),
      updated_at: services.now(),
    })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  // Its sign-ins were made for the old address: moved to another origin, every one is dropped (the screens offer
  // Connect again), and `bearerFor` refuses any token not bound to the current one besides.
  if (originOf(row.url) !== originOf(updated.url))
    await mcpServersDb(handle).deleteFrom('code_mcp_oauth_tokens').where('server_id', '=', row.id).execute();
  return entryView(updated, rightsOf(principal));
}

const originOf = (url: string | null): string | null =>
  url !== null && URL.canParse(url) ? new URL(url).origin : null;

export async function deleteServer(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
): Promise<McpServerGone> {
  const row = await changeable(db, principal, serverId);
  const handle = row.level === 'hub' ? systemFor(services.db, db) : db;
  await mcpServersDb(handle).deleteFrom('code_mcp_servers').where('id', '=', row.id).execute();
  return { id: row.id, deleted: true };
}

export async function updateAllowlist(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverIds: readonly string[],
): Promise<McpAllowlist> {
  const rights = rightsOf(principal);
  const orgId = rights.orgId;
  if (orgId === null || !rights.orgManage) throw forbidden('Only an organisation’s managers change its allowlist.');
  const visible = new Map((await visibleEntries(db, rights)).map((row) => [row.id, row]));
  const wanted = [...new Set(serverIds)];
  for (const serverId of wanted) {
    const row = visible.get(serverId);
    if (row === undefined) throw notFound('The MCP server');
    if (!allowlistMayName(row, orgId))
      throw validation(`${row.name} is a personal server: an allowlist names hub and organisation servers only.`);
  }
  const mdb = mcpServersDb(db);
  await mdb.deleteFrom('code_mcp_allowlist').where('org_id', '=', orgId).execute();
  if (wanted.length > 0) {
    const now = services.now();
    await mdb
      .insertInto('code_mcp_allowlist')
      .values(
        wanted.map((serverId) => ({ org_id: orgId, server_id: serverId, added_by: principal.userId, added_at: now })),
      )
      .execute();
  }
  return allowlistView(db, rights);
}

export async function listProject(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<ProjectMcpServers> {
  const rights = await EXTENSION_RIGHTS.of(db, services, principal, projectId);
  const project = rights.project;
  const writer = rightsOf(principal);
  const rows = await visibleEntries(db, writer);
  const allowlist = await allowlistOf(db, project.place.scope === 'org' ? project.place.orgId : null);
  const enabled = await enabledIds(db, project.id);
  const networkOff = project.settings.network === 'off';
  const names = new Set(rows.map((row) => row.name));
  const suggestions = await projectSuggestions(project.dir);
  return {
    servers: rows.map((row) => {
      const blocked = blockedFor(row, { place: project.place, allowlist });
      return {
        entry: entryView(row, writer),
        enabled: enabled.has(row.id),
        blocked: blocked ?? (networkOff && row.transport === 'http' ? 'network-off' : null),
      };
    }),
    suggestions: suggestions.map((suggestion) => ({ ...suggestion, registered: names.has(suggestion.name) })),
    canChange: rights.manageProject,
    networkOff,
  };
}

export async function setProject(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  serverId: string,
  enabled: boolean,
): Promise<ProjectMcpServers> {
  const rights = await EXTENSION_RIGHTS.of(db, services, principal, projectId);
  if (!rights.manageProject) throw forbidden('Only whoever manages this project enables its MCP servers.');
  if (!isUuid(serverId)) throw notFound('The MCP server');
  const project = rights.project;
  const row = (await visibleEntries(db, rightsOf(principal))).find((entry) => entry.id === serverId);
  if (row === undefined) throw notFound('The MCP server');
  // Written once the person's rights and the rules said yes (as a block is), on the caller's handle (the routes run on
  // the system handle, so it is committed before the sandbox's ensure below reads it there).
  const mdb = mcpServersDb(systemFor(services.db, db));
  if (enabled) {
    const allowlist = await allowlistOf(db, project.place.scope === 'org' ? project.place.orgId : null);
    const blocked = blockedFor(row, { place: project.place, allowlist });
    if (blocked !== null)
      throw forbidden(
        blocked === 'not-allowlisted'
          ? `${row.name} is not on the organisation’s MCP allowlist.`
          : `${row.name} cannot be used in a ${project.place.scope} project.`,
      );
    await mdb
      .insertInto('code_mcp_project_servers')
      .values({ project_id: project.id, server_id: row.id, enabled_by: principal.userId, enabled_at: services.now() })
      .onConflict((oc) => oc.columns(['project_id', 'server_id']).doNothing())
      .execute();
  } else {
    await mdb
      .deleteFrom('code_mcp_project_servers')
      .where('project_id', '=', project.id)
      .where('server_id', '=', row.id)
      .execute();
  }
  // The proxy opens (or closes) the server's declared hosts for a sandbox this process holds.
  await workspacesOf(services)
    .networkChanged(project)
    .catch((error: unknown) => {
      services.log.warn({ err: error, projectId: project.id }, 'mcp-servers: could not re-apply the egress policy');
    });
  return listProject(db, services, principal, projectId);
}
