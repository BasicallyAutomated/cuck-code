/**
 * The MCP server tables (./migrations/0001_code_mcp_servers.sql, 0002_mcp_credentials.sql) and the handle the service
 * queries them through. Every sealed column (`sealed`, `access_token`, `refresh_token`, `client_secret`,
 * `oauth_client_secret`, `code_verifier`) is read only by ./credentials.ts and ./oauth.ts, never answered.
 */
import type { ColumnType, Generated, Kysely, Selectable } from 'kysely';
import type { McpServerLevel, McpServerTransport } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

type JsonList = ColumnType<readonly string[], string, string>;
type Json<T> = ColumnType<T, string, string>;

/** A stdio entry's environment mapping and an HTTP entry's header template, as stored. */
export interface StoredEnv {
  readonly name: string;
  readonly secret: string;
}
export interface StoredHeader {
  readonly name: string;
  readonly template: string;
}
export interface StoredOAuthClient {
  readonly clientId: string;
  readonly scopes: readonly string[];
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type McpServerTables = {
  code_mcp_servers: {
    id: Generated<string>;
    level: McpServerLevel;
    org_id: string | null;
    owner_id: string | null;
    name: string;
    title: string;
    description: Generated<string>;
    transport: McpServerTransport;
    command: string | null;
    args: JsonList;
    url: string | null;
    hosts: JsonList;
    read_only_tools: JsonList;
    created_by: string | null;
    created_at: Date;
    updated_at: Date;
    env: ColumnType<readonly StoredEnv[], string | undefined, string>;
    headers: ColumnType<readonly StoredHeader[], string | undefined, string>;
    oauth_client: ColumnType<StoredOAuthClient | null, string | null | undefined, string | null>;
    oauth_client_secret: ColumnType<string | null, string | null | undefined, string | null>;
  };
  code_mcp_secrets: {
    id: Generated<string>;
    server_id: string;
    name: string;
    sealed: string;
    created_by: string | null;
    updated_by: string | null;
    created_at: Date;
    updated_at: Date;
  };
  code_mcp_oauth_tokens: {
    id: Generated<string>;
    server_id: string;
    owner_kind: 'person' | 'org';
    user_id: string | null;
    org_id: string | null;
    status: 'connected' | 'expired' | 'needs_sign_in' | 'error';
    access_token: string | null;
    refresh_token: string | null;
    token_type: string | null;
    scopes: Json<readonly string[]>;
    expires_at: Date | null;
    issuer: string | null;
    resource: string | null;
    registration: 'dynamic' | 'preregistered' | null;
    client_id: string | null;
    client_secret: string | null;
    error: string | null;
    connected_at: Date | null;
    updated_at: Date;
  };
  code_mcp_oauth_flows: {
    state_hash: string;
    server_id: string;
    owner_kind: 'person' | 'org';
    user_id: string;
    org_id: string | null;
    code_verifier: string;
    redirect_uri: string;
    resource: string | null;
    issuer: string | null;
    client_id: string | null;
    return_to: string | null;
    created_at: Date;
    expires_at: Date;
  };
  code_mcp_allowlist: {
    org_id: string;
    server_id: string;
    added_by: string | null;
    added_at: Date;
  };
  code_mcp_project_servers: {
    project_id: string;
    server_id: string;
    enabled_by: string | null;
    enabled_at: Date;
  };
};

export type McpServersDb = Kysely<CoreTables & McpServerTables>;
export const mcpServersDb = (db: Kysely<CoreTables>): McpServersDb => db.$extendTables<McpServerTables>();
export type McpServerRow = Selectable<McpServerTables['code_mcp_servers']>;
export type McpTokenRow = Selectable<McpServerTables['code_mcp_oauth_tokens']>;
