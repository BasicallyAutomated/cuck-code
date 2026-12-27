/** The catalog keys of each MCP client and write scope (a new one is one row; typecheck finds a missing one). */
import type { McpClient, McpWriteScope } from '../../api/contract/index.ts';
import type { PlainCopyKey } from '../../copy/index.ts';

export const CLIENT_KEYS: Readonly<Record<McpClient, PlainCopyKey>> = {
  'claude-code': 'mcpConnections.clients.claudeCode',
  'claude-ai': 'mcpConnections.clients.claudeAi',
  other: 'mcpConnections.clients.other',
};

export const SCOPE_KEYS: Readonly<
  Record<McpWriteScope, { readonly label: PlainCopyKey; readonly description: PlainCopyKey }>
> = {
  'code.projects.write': {
    label: 'mcpConnections.scopes.projectsWrite',
    description: 'mcpConnections.scopes.projectsWriteDescription',
  },
  'code.sessions': {
    label: 'mcpConnections.scopes.sessions',
    description: 'mcpConnections.scopes.sessionsDescription',
  },
  'code.machines': {
    label: 'mcpConnections.scopes.machines',
    description: 'mcpConnections.scopes.machinesDescription',
  },
  'code.memory': {
    label: 'mcpConnections.scopes.memory',
    description: 'mcpConnections.scopes.memoryDescription',
  },
};
