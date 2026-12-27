/**
 * Claude Code connections' mock fragment: the connections kept in memory, so the section reads its own changes back.
 * It honours the contract's rules that a screen shows: a new connection is read-only, a claude.ai connection never
 * takes a write scope, nothing is granted while the organisation forbids writes, and the token is answered once.
 */
import type { McpConnection, McpPolicy, mcpApi } from '../../contract/index.ts';
import { createMcpMocks, MOCK_MCP_TOKEN } from '../../../mocks/mcp.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createMcpMock: MockFeature<typeof mcpApi> = (mock) => {
  const data = mock.data.endpoints;
  const connections = new Map<string, McpConnection>(
    data.listMcpConnections.populated.connections.map((connection) => [connection.id, connection]),
  );
  let policy: McpPolicy = data.getMcpPolicy.populated;
  const refuse = (variant: { readonly error: { readonly error: ConstructorParameters<typeof ApiFailure>[0] } }) => {
    throw new ApiFailure(variant.error.error);
  };

  return {
    listMcpConnections: (_params, ctx) => {
      const variants = data.listMcpConnections;
      return mock.query('listMcpConnections', undefined, null, ctx, variants, (mode) =>
        mode === 'empty'
          ? variants.empty
          : { ...variants.populated, connections: [...connections.values()], writesForbidden: policy.forbidWrites },
      );
    },
    // The label and client are logged; the token never is.
    createMcpConnection: ({ body }, ctx) => {
      const variants = data.createMcpConnection;
      return mock.mutation('createMcpConnection', { client: body.client }, ctx, variants, () => {
        if (body.label.trim() === '' || body.orgIds.length === 0) return refuse(variants);
        const connection: McpConnection = {
          id: mock.newId(),
          label: body.label.trim(),
          client: body.client,
          writeScopes: [],
          orgIds: body.orgIds,
          projectIds: body.projectIds ?? [],
          createdAt: mock.iso(),
          lastUsedAt: null,
        };
        connections.set(connection.id, connection);
        return { connection, token: MOCK_MCP_TOKEN };
      });
    },
    updateMcpConnection: ({ path, body }, ctx) => {
      const variants = data.updateMcpConnection;
      return mock.mutation('updateMcpConnection', { writeScopes: body.writeScopes ?? null }, ctx, variants, () => {
        const current = connections.get(path.connectionId);
        if (current === undefined) return refuse(data.revokeMcpConnection);
        const scopes = body.writeScopes ?? current.writeScopes;
        const widened = scopes.some((scope) => !current.writeScopes.includes(scope));
        if (scopes.length > 0 && current.client === 'claude-ai') return refuse(variants);
        if (widened && policy.forbidWrites) return refuse(variants);
        const updated: McpConnection = {
          ...current,
          label: body.label?.trim() ?? current.label,
          writeScopes: scopes,
          orgIds: body.orgIds ?? current.orgIds,
          projectIds: body.projectIds ?? current.projectIds,
        };
        connections.set(updated.id, updated);
        return updated;
      });
    },
    revokeMcpConnection: ({ path }, ctx) => {
      const variants = data.revokeMcpConnection;
      return mock.mutation('revokeMcpConnection', null, ctx, variants, () => {
        if (!connections.delete(path.connectionId)) return refuse(variants);
        return { id: path.connectionId, revoked: true as const };
      });
    },
    getMcpPolicy: (_params, ctx) => {
      const variants = data.getMcpPolicy;
      return mock.query('getMcpPolicy', undefined, null, ctx, variants, () => policy);
    },
    setMcpPolicy: ({ body }, ctx) => {
      const variants = data.setMcpPolicy;
      return mock.mutation('setMcpPolicy', body, ctx, variants, () => {
        policy = { forbidWrites: body.forbidWrites, updatedAt: mock.iso() };
        return policy;
      });
    },
    // @gen:handlers
  };
};

/** The connections' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const mcpMockFragment: MockFragment<typeof mcpApi> = {
  data: createMcpMocks,
  handlers: createMcpMock,
};
