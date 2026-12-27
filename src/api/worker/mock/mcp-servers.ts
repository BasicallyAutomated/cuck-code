/**
 * MCP servers' mock fragment: serves the variants in src/mocks/mcp-servers.mock.ts and keeps each change, so the
 * settings section and the project panel read their own writes back. It honours the rules the screens show: a level
 * the person may not write is refused, an entry they may not change stays, the allowlist names hub and organisation
 * entries only, and a project enables only a server its organisation allows.
 */
import { codeApi } from '../../contract/code.ts';
import type {
  McpAllowlist,
  McpServerEntry,
  mcpServersApi,
  ProjectMcpServer,
  ProjectMcpServers,
} from '../../contract/index.ts';
import { createMcpServersMocks, MCP_SERVER_NOT_FOUND } from '../../../mocks/mcp-servers.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createMcpServersMock: MockFeature<typeof mcpServersApi> = (mock) => {
  const data = mock.data.endpoints;
  const entries = new Map<string, McpServerEntry>(
    data.getMcpRegistry.populated.entries.map((entry) => [entry.id, entry]),
  );
  let allowlist: McpAllowlist = data.getMcpRegistry.populated.allowlist;
  const enabled = new Set(
    data.listProjectMcpServers.populated.servers.filter((row) => row.enabled).map((row) => row.entry.id),
  );
  const serverOf = (serverId: string): void => {
    if (!entries.has(serverId)) throw new ApiFailure(MCP_SERVER_NOT_FOUND.error);
  };
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  const blockedOf = (entry: McpServerEntry): ProjectMcpServer['blocked'] =>
    entry.level === 'personal' ? 'not-this-level' : allowlist.serverIds.includes(entry.id) ? null : 'not-allowlisted';
  const projectView = (): ProjectMcpServers => ({
    ...data.listProjectMcpServers.populated,
    servers: [...entries.values()].map((entry) => ({
      entry,
      enabled: enabled.has(entry.id),
      blocked: blockedOf(entry),
    })),
  });

  return {
    getMcpRegistry: (_params, ctx) => {
      const variants = data.getMcpRegistry;
      return mock.query('getMcpRegistry', undefined, null, ctx, variants, (mode) =>
        mode === 'empty' ? variants.empty : { ...variants.populated, entries: [...entries.values()], allowlist },
      );
    },
    createMcpServer: ({ body }, ctx) => {
      const variants = data.createMcpServer;
      return mock.mutation('createMcpServer', { level: body.level, name: body.name }, ctx, variants, () => {
        if (!data.getMcpRegistry.populated.canWrite[body.level]) throw new ApiFailure(variants.error.error);
        const entry: McpServerEntry = {
          id: mock.newId(),
          level: body.level,
          name: body.name,
          title: body.title,
          description: body.description ?? '',
          transport: body.transport,
          command: body.transport === 'stdio' ? (body.command ?? null) : null,
          args: body.args ?? [],
          url: body.transport === 'http' ? (body.url ?? null) : null,
          hosts: body.hosts ?? [],
          readOnlyTools: body.readOnlyTools ?? [],
          updatedAt: mock.iso(),
          canChange: true,
        };
        entries.set(entry.id, entry);
        return entry;
      });
    },
    updateMcpServer: ({ path, body }, ctx) => {
      const variants = data.updateMcpServer;
      return mock.mutation('updateMcpServer', null, ctx, variants, () => {
        const held = entries.get(path.serverId);
        if (!held?.canChange) throw new ApiFailure(variants.error.error);
        const next: McpServerEntry = {
          ...held,
          ...(body.title === undefined ? {} : { title: body.title }),
          ...(body.description === undefined ? {} : { description: body.description }),
          ...(body.args === undefined ? {} : { args: body.args }),
          ...(body.hosts === undefined ? {} : { hosts: body.hosts }),
          ...(body.readOnlyTools === undefined ? {} : { readOnlyTools: body.readOnlyTools }),
          updatedAt: mock.iso(),
        };
        entries.set(next.id, next);
        return next;
      });
    },
    deleteMcpServer: ({ path }, ctx) => {
      const variants = data.deleteMcpServer;
      return mock.mutation('deleteMcpServer', null, ctx, variants, () => {
        const held = entries.get(path.serverId);
        if (!held?.canChange) throw new ApiFailure(variants.error.error);
        entries.delete(held.id);
        enabled.delete(held.id);
        allowlist = { ...allowlist, serverIds: allowlist.serverIds.filter((serverId) => serverId !== held.id) };
        return { id: held.id, deleted: true };
      });
    },
    updateMcpAllowlist: ({ body }, ctx) => {
      const variants = data.updateMcpAllowlist;
      return mock.mutation('updateMcpAllowlist', null, ctx, variants, () => {
        if (!allowlist.canChange) throw new ApiFailure(variants.error.error);
        const fits = body.serverIds.every((serverId) => {
          const entry = entries.get(serverId);
          return entry !== undefined && entry.level !== 'personal';
        });
        if (!fits) throw new ApiFailure(variants.error.error);
        allowlist = { ...allowlist, serverIds: [...new Set(body.serverIds)] };
        return allowlist;
      });
    },
    listProjectMcpServers: ({ path }, ctx) => {
      const variants = data.listProjectMcpServers;
      return mock.query('listProjectMcpServers', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? variants.empty : projectView();
      });
    },
    setProjectMcpServer: ({ path, body }, ctx) => {
      const variants = data.setProjectMcpServer;
      return mock.mutation('setProjectMcpServer', null, ctx, variants, () => {
        projectOf(path.projectId);
        const entry = entries.get(path.serverId);
        if (entry === undefined) throw new ApiFailure(variants.error.error);
        if (body.enabled) {
          if (blockedOf(entry) !== null) throw new ApiFailure(variants.error.error);
          enabled.add(entry.id);
        } else enabled.delete(entry.id);
        return projectView();
      });
    },
    // Credentials and sign-in (src/mocks/mcp-servers.mock.ts): names and states only; writes answer their variant.
    getMcpServerCredentials: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getMcpServerCredentials;
      return mock.query('getMcpServerCredentials', path.serverId, null, ctx, variants, (mode) => {
        serverOf(path.serverId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    updateMcpServerCredentials: ({ path }, ctx) => {
      const variants = mock.data.endpoints.updateMcpServerCredentials;
      return mock.mutation('updateMcpServerCredentials', null, ctx, variants, () => {
        serverOf(path.serverId);
        return variants.success;
      });
    },
    setMcpServerSecret: ({ path }, ctx) => {
      const variants = mock.data.endpoints.setMcpServerSecret;
      return mock.mutation('setMcpServerSecret', null, ctx, variants, () => {
        serverOf(path.serverId);
        return variants.success;
      });
    },
    deleteMcpServerSecret: (_params, ctx) => {
      const variants = mock.data.endpoints.deleteMcpServerSecret;
      return mock.mutation('deleteMcpServerSecret', null, ctx, variants, () => variants.success);
    },
    startMcpOAuth: ({ path }, ctx) => {
      const variants = mock.data.endpoints.startMcpOAuth;
      return mock.mutation('startMcpOAuth', null, ctx, variants, () => {
        serverOf(path.serverId);
        return variants.success;
      });
    },
    getMcpConnection: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getMcpConnection;
      return mock.query('getMcpConnection', path.serverId, null, ctx, variants, (mode) => {
        serverOf(path.serverId);
        return mode === 'empty' ? variants.empty : variants.populated;
      });
    },
    disconnectMcpServer: ({ path }, ctx) => {
      const variants = mock.data.endpoints.disconnectMcpServer;
      return mock.mutation('disconnectMcpServer', null, ctx, variants, () => {
        serverOf(path.serverId);
        return variants.success;
      });
    },
    // @gen:handlers
  };
};

/** The fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const mcpServersMockFragment: MockFragment<typeof mcpServersApi> = {
  needs: [codeApi],
  data: createMcpServersMocks,
  handlers: createMcpServersMock,
};
