/** The MCP module's tables (./migrations) and the view of a connection row. */
import type { Generated, Kysely, Selectable } from 'kysely';
import type { McpClient, McpConnection, McpWriteScope } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { IdentityTables } from '../../core/db/identity.ts';
import { isWriteScope } from './scopes.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type McpTables = {
  mcp_connections: {
    id: string;
    user_id: string;
    label: string;
    client: McpClient;
    token_hash: string;
    write_scopes: Generated<string[]>;
    org_ids: string[];
    project_ids: Generated<string[]>;
    created_at: Date;
    last_used_at: Date | null;
    revoked_at: Date | null;
  };
  mcp_org_policies: {
    org_id: string;
    forbid_writes: boolean;
    updated_by: string | null;
    updated_at: Date;
  };
  mcp_pending_writes: {
    approval_id: string;
    connection_id: string;
    user_id: string;
    org_id: string;
    tool: string;
    token_sealed: string;
    created_at: Date;
    done_at: Date | null;
  };
};

export type McpDb = Kysely<CoreTables & IdentityTables & McpTables>;
export const mcpDb = (db: Kysely<CoreTables>): McpDb => db.$extendTables<IdentityTables & McpTables>();

export type ConnectionRow = Selectable<McpTables['mcp_connections']>;

/** Only the scopes the catalogue knows: a stored scope a later version dropped is never answered or honoured. */
export const writeScopesOf = (row: Pick<ConnectionRow, 'write_scopes'>): McpWriteScope[] =>
  row.write_scopes.filter(isWriteScope);

export function toConnection(row: ConnectionRow): McpConnection {
  return {
    id: row.id,
    label: row.label,
    client: row.client,
    writeScopes: writeScopesOf(row),
    orgIds: row.org_ids,
    projectIds: row.project_ids,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at === null ? null : row.last_used_at.toISOString(),
  };
}
