/**
 * The server's own MCP server, as its settings see it (A4e.1, A4e.7; design § Claude Code and the server talking to
 * each other, 1 and 1b). A CONNECTION is one Claude Code (or other MCP client) a person linked to the server: a
 * label, which client it is, the organisations and projects it may reach, and the write scopes it was granted.
 *
 * Rules the server enforces (the client only hides buttons):
 *  - reads are always on; every write scope is OFF when a connection is made, and granting one needs a fresh step-up
 *    (`reauth_required` otherwise);
 *  - a `claude-ai` connection is read-only for good (a personal Claude account must not change the work);
 *  - an organisation can forbid write scopes altogether (`McpPolicy.forbidWrites`, `org.manage` to change it);
 *  - the connection's token is answered ONCE, at create; the server keeps only its hash;
 *  - a connection limited to organisations or projects sees nothing outside them.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** Which client the person says this is. The server cannot verify it, so it only ever NARROWS what is offered. */
export type McpClient = 'claude-code' | 'claude-ai' | 'other';

/** The write scopes, each its own opt-in. The riskiest (sessions, machines) are kept apart from project writes. */
export const MCP_WRITE_SCOPES = ['code.projects.write', 'code.sessions', 'code.machines', 'code.memory'] as const;
export type McpWriteScope = (typeof MCP_WRITE_SCOPES)[number];

export interface McpConnection {
  readonly id: Id;
  readonly label: string;
  readonly client: McpClient;
  /** Granted write scopes; empty: read-only (the default). */
  readonly writeScopes: readonly McpWriteScope[];
  /** The organisations it may act in (at least one). */
  readonly orgIds: readonly Id[];
  /** Empty: every project of those organisations. Otherwise only these (a personal project only when named). */
  readonly projectIds: readonly Id[];
  readonly createdAt: IsoTimestamp;
  readonly lastUsedAt: IsoTimestamp | null;
}

export interface McpConnectionList {
  readonly connections: readonly McpConnection[];
  /** The MCP endpoint's address (`https://…/mcp`): what the person gives Claude Code. */
  readonly endpointUrl: string;
  /** Write scopes are forbidden in the current organisation (McpPolicy). */
  readonly writesForbidden: boolean;
}

export interface CreateMcpConnectionRequest {
  readonly label: string;
  readonly client: McpClient;
  readonly orgIds: readonly Id[];
  readonly projectIds?: readonly Id[];
}

/** The answer to a create: the connection and its token, shown once. */
export interface McpConnectionCreated {
  readonly connection: McpConnection;
  readonly token: string;
}

/** Widening `writeScopes` needs a recent sign-in; narrowing never does. */
export interface McpConnectionPatch {
  readonly label?: string;
  readonly writeScopes?: readonly McpWriteScope[];
  readonly orgIds?: readonly Id[];
  readonly projectIds?: readonly Id[];
}

export interface McpConnectionGone {
  readonly id: Id;
  readonly revoked: true;
}

/** The current organisation's rule for connections. */
export interface McpPolicy {
  readonly forbidWrites: boolean;
  readonly updatedAt: IsoTimestamp | null;
}

export interface SetMcpPolicyRequest {
  readonly forbidWrites: boolean;
}

export const mcpApi = defineApi({
  endpoints: {
    listMcpConnections: endpoint.get('/v1/mcp/connections').returns<McpConnectionList>(),
    createMcpConnection: endpoint
      .post('/v1/mcp/connections')
      .body<CreateMcpConnectionRequest>()
      .returns<McpConnectionCreated>(),
    updateMcpConnection: endpoint
      .patch('/v1/mcp/connections/:connectionId')
      .body<McpConnectionPatch>()
      .returns<McpConnection>(),
    revokeMcpConnection: endpoint.delete('/v1/mcp/connections/:connectionId').returns<McpConnectionGone>(),
    getMcpPolicy: endpoint.get('/v1/mcp/policy').returns<McpPolicy>(),
    setMcpPolicy: endpoint.put('/v1/mcp/policy').body<SetMcpPolicyRequest>().returns<McpPolicy>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listMcpConnections: (options?: RequestOptions) => request('listMcpConnections', {}, options),
    createMcpConnection: (body: CreateMcpConnectionRequest, options?: RequestOptions) =>
      request('createMcpConnection', { body }, options),
    updateMcpConnection: (connectionId: Id, body: McpConnectionPatch, options?: RequestOptions) =>
      request('updateMcpConnection', { path: { connectionId }, body }, options),
    revokeMcpConnection: (connectionId: Id, options?: RequestOptions) =>
      request('revokeMcpConnection', { path: { connectionId } }, options),
    getMcpPolicy: (options?: RequestOptions) => request('getMcpPolicy', {}, options),
    setMcpPolicy: (body: SetMcpPolicyRequest, options?: RequestOptions) => request('setMcpPolicy', { body }, options),
    // @gen:client
  }),
});
