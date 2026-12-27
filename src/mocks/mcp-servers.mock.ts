/**
 * Stub data for MCP servers (Settings › MCP servers and the Code tab's MCP servers panel): ALL of its mock data lives
 * here, keyed by endpoint id. The populated registry has an entry at each level: a hub entry (a stdio server that runs
 * in the sandbox), this app's own HTTP server and a personal one; the first two are allowed. The
 * project has the hub server enabled, the app-wide one is not, and its `.mcp.json` suggests one more that is not
 * registered. Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type {
  McpAllowlist,
  McpOAuthConnection,
  McpOAuthStart,
  McpRegistry,
  McpServerEntry,
  McpServerCredentials,
  McpServerGone,
  ProjectMcpServers,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const MCP_FILES: McpServerEntry = {
  id: 'mcp-files',
  level: 'hub',
  name: 'files',
  title: 'Reference files',
  description: 'Reads the team’s reference documents. Runs in the project’s sandbox.',
  transport: 'stdio',
  command: 'node',
  args: ['tools/mcp-files.mjs'],
  url: null,
  hosts: [],
  readOnlyTools: ['search', 'read'],
  updatedAt: at(600),
  canChange: false,
};

export const MCP_TRACKER: McpServerEntry = {
  id: 'mcp-tracker',
  level: 'org',
  name: 'tracker',
  title: 'Issue tracker',
  description: 'Creates and reads issues in your tracker.',
  transport: 'http',
  command: null,
  args: [],
  url: 'https://mcp.tracker.example.com/mcp',
  hosts: ['mcp.tracker.example.com'],
  readOnlyTools: ['list_issues'],
  updatedAt: at(240),
  canChange: true,
};

export const MCP_NOTES: McpServerEntry = {
  id: 'mcp-notes',
  level: 'personal',
  name: 'notes',
  title: 'My notes',
  description: '',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', 'notes-mcp'],
  url: null,
  hosts: ['registry.npmjs.org'],
  readOnlyTools: [],
  updatedAt: at(30),
  canChange: true,
};

/** The tracker's OAuth connection: signed in for the organisation, used by one project. */
export const MCP_TRACKER_CONNECTION: McpOAuthConnection = {
  serverId: MCP_TRACKER.id,
  status: 'connected',
  owner: 'org',
  scopes: ['issues:read', 'issues:write'],
  expiresAt: new Date(MOCK_EPOCH_MS + 50 * 60_000).toISOString(),
  connectedAt: at(10),
  issuer: 'https://auth.tracker.example.com',
  registration: 'dynamic',
  error: null,
  usedBy: [{ projectId: 'proj-tiny-math', name: 'tiny-math' }],
  canChange: true,
};

/** The tracker's credentials: one secret behind a header template (names only: a value is never answered). */
export const MCP_TRACKER_CREDENTIALS: McpServerCredentials = {
  serverId: MCP_TRACKER.id,
  owner: 'org',
  secrets: [{ name: 'TRACKER_WORKSPACE', updatedAt: at(240) }],
  env: [],
  headers: [{ name: 'X-Workspace', template: '{{secret:TRACKER_WORKSPACE}}' }],
  oauthClient: null,
  oauth: MCP_TRACKER_CONNECTION,
  missing: [],
  canChange: true,
};

const ALLOWLIST: McpAllowlist = { orgId: 'org-acme', serverIds: [MCP_FILES.id, MCP_TRACKER.id], canChange: true };

const REGISTRY: McpRegistry = {
  entries: [MCP_FILES, MCP_TRACKER, MCP_NOTES],
  canWrite: { hub: false, org: true, personal: true },
  allowlist: ALLOWLIST,
};

const PROJECT: ProjectMcpServers = {
  servers: [
    { entry: MCP_FILES, enabled: true, blocked: null },
    { entry: MCP_TRACKER, enabled: false, blocked: null },
    { entry: MCP_NOTES, enabled: false, blocked: 'not-this-level' },
  ],
  suggestions: [
    {
      name: 'browser',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@example/browser-mcp'],
      url: null,
      source: '.mcp.json',
      registered: false,
    },
  ],
  canChange: true,
  networkOff: false,
};

const refused = (code: Parameters<typeof apiError>[0], message: string, request: string) =>
  apiError(code, message, request, false);

/** A server id the registry does not hold: the `not_found` the server answers. */
export const MCP_SERVER_NOT_FOUND = refused('not_found', 'No such server.', 'mock-req-mcp-server-not-found');

export function createMcpServersMocks() {
  return {
    getMcpRegistry: {
      populated: REGISTRY,
      empty: {
        entries: [],
        canWrite: { hub: false, org: true, personal: true },
        allowlist: { ...ALLOWLIST, serverIds: [] },
      },
      error: apiError('unavailable', 'The MCP server registry is temporarily unavailable.', 'mock-req-mcp-reg', true),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<McpRegistry>,
    createMcpServer: {
      success: MCP_NOTES,
      error: refused('forbidden', 'Servers at that level can’t be added from here.', 'mock-req-mcp-add'),
    } satisfies MockMutationVariants<McpServerEntry>,
    updateMcpServer: {
      success: MCP_TRACKER,
      error: refused('forbidden', 'You may not change that entry.', 'mock-req-mcp-update'),
    } satisfies MockMutationVariants<McpServerEntry>,
    deleteMcpServer: {
      success: { id: MCP_NOTES.id, deleted: true },
      error: refused('forbidden', 'You may not delete that entry.', 'mock-req-mcp-delete'),
    } satisfies MockMutationVariants<McpServerGone>,
    updateMcpAllowlist: {
      success: ALLOWLIST,
      error: refused('forbidden', 'The allowlist can’t be changed from here.', 'mock-req-mcp-allow'),
    } satisfies MockMutationVariants<McpAllowlist>,
    listProjectMcpServers: {
      populated: PROJECT,
      empty: { servers: [], suggestions: [], canChange: true, networkOff: false },
      error: apiError(
        'unavailable',
        'This project’s MCP servers are temporarily unavailable.',
        'mock-req-mcp-prj',
        true,
      ),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<ProjectMcpServers>,
    setProjectMcpServer: {
      success: PROJECT,
      error: refused('forbidden', 'That server is not on the allowlist.', 'mock-req-mcp-set'),
    } satisfies MockMutationVariants<ProjectMcpServers>,
    getMcpServerCredentials: {
      populated: MCP_TRACKER_CREDENTIALS,
      empty: { ...MCP_TRACKER_CREDENTIALS, secrets: [], headers: [], oauth: null },
      error: apiError('unavailable', 'The server’s credentials can’t be read right now.', 'mock-req-mcp-creds', true),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<McpServerCredentials>,
    updateMcpServerCredentials: {
      success: MCP_TRACKER_CREDENTIALS,
      error: refused('validation', 'That header can’t be set by a template.', 'mock-req-mcp-creds-set'),
    } satisfies MockMutationVariants<McpServerCredentials>,
    setMcpServerSecret: {
      success: MCP_TRACKER_CREDENTIALS,
      error: refused('forbidden', 'You may not change that entry’s secrets.', 'mock-req-mcp-secret-set'),
    } satisfies MockMutationVariants<McpServerCredentials>,
    deleteMcpServerSecret: {
      success: { ...MCP_TRACKER_CREDENTIALS, secrets: [], missing: ['TRACKER_WORKSPACE'] },
      error: refused('not_found', 'No such secret.', 'mock-req-mcp-secret-delete'),
    } satisfies MockMutationVariants<McpServerCredentials>,
    startMcpOAuth: {
      success: {
        authorizationUrl: 'https://auth.tracker.example.com/authorize?response_type=code&client_id=mock',
        expiresAt: new Date(MOCK_EPOCH_MS + 10 * 60_000).toISOString(),
      },
      error: refused('unavailable', 'The server names no authorization server.', 'mock-req-mcp-oauth-start'),
    } satisfies MockMutationVariants<McpOAuthStart>,
    getMcpConnection: {
      populated: MCP_TRACKER_CONNECTION,
      empty: { ...MCP_TRACKER_CONNECTION, status: 'needs_sign_in', scopes: [], expiresAt: null, connectedAt: null },
      error: apiError('unavailable', 'The connection can’t be checked right now.', 'mock-req-mcp-conn', true),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<McpOAuthConnection>,
    disconnectMcpServer: {
      success: { ...MCP_TRACKER_CONNECTION, status: 'needs_sign_in', scopes: [], expiresAt: null, connectedAt: null },
      error: refused('forbidden', 'You may not disconnect that entry.', 'mock-req-mcp-disconnect'),
    } satisfies MockMutationVariants<McpOAuthConnection>,
    // @gen:mock-variants
  };
}
