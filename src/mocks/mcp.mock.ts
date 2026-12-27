/**
 * Stub data for Settings › Claude Code connections: ALL of its mock data lives here, keyed by endpoint id. The
 * populated list is one Claude Code connection that may change projects (granted after a step-up) and one claude.ai
 * connection, read-only for good. Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type {
  McpConnection,
  McpConnectionCreated,
  McpConnectionGone,
  McpConnectionList,
  McpPolicy,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

/** The organisation the person's connections reach in this data set. */
export const MCP_MOCK_ORG = 'org-acme';

export const LAPTOP_CONNECTION: McpConnection = {
  id: 'mcp-laptop',
  label: 'Claude Code on my laptop',
  client: 'claude-code',
  writeScopes: ['code.projects.write'],
  orgIds: [MCP_MOCK_ORG],
  projectIds: [],
  createdAt: at(60 * 24 * 3),
  lastUsedAt: at(4),
};

export const WEB_CONNECTION: McpConnection = {
  id: 'mcp-web',
  label: 'claude.ai',
  client: 'claude-ai',
  writeScopes: [],
  orgIds: [MCP_MOCK_ORG],
  projectIds: ['proj-api-server'],
  createdAt: at(60 * 24 * 10),
  lastUsedAt: null,
};

export const MCP_ENDPOINT_PATH = 'https://code.example.com/mcp';

/** A token the mock answers once, at create (shaped like the server's: 43 base64url characters). */
export const MOCK_MCP_TOKEN = 'mock_connection_token_shown_once_0123456789';

export function createMcpMocks() {
  return {
    listMcpConnections: {
      populated: {
        connections: [LAPTOP_CONNECTION, WEB_CONNECTION],
        endpointUrl: MCP_ENDPOINT_PATH,
        writesForbidden: false,
      },
      // No connection yet: the section explains how to link Claude Code.
      empty: { connections: [], endpointUrl: MCP_ENDPOINT_PATH, writesForbidden: false },
      error: apiError('unavailable', 'Connections are temporarily unavailable.', 'mock-req-list-mcp', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<McpConnectionList>,
    createMcpConnection: {
      success: {
        connection: { ...LAPTOP_CONNECTION, id: 'mcp-new', label: 'New connection', writeScopes: [], lastUsedAt: null },
        token: MOCK_MCP_TOKEN,
      },
      error: apiError('validation', 'A connection can only reach your own projects.', 'mock-req-create-mcp', false),
    } satisfies MockMutationVariants<McpConnectionCreated>,
    updateMcpConnection: {
      success: LAPTOP_CONNECTION,
      error: apiError('forbidden', 'A claude.ai connection stays read-only.', 'mock-req-update-mcp', false),
    } satisfies MockMutationVariants<McpConnection>,
    revokeMcpConnection: {
      success: { id: LAPTOP_CONNECTION.id, revoked: true },
      error: apiError('not_found', 'The connection was not found.', 'mock-req-revoke-mcp', false),
    } satisfies MockMutationVariants<McpConnectionGone>,
    getMcpPolicy: {
      populated: { forbidWrites: false, updatedAt: null },
      empty: { forbidWrites: false, updatedAt: null },
      error: apiError('unavailable', 'The rule is temporarily unavailable.', 'mock-req-mcp-policy', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<McpPolicy>,
    setMcpPolicy: {
      success: { forbidWrites: true, updatedAt: at(0) },
      error: apiError('forbidden', "Missing the 'org.manage' permission.", 'mock-req-set-mcp-policy', false),
    } satisfies MockMutationVariants<McpPolicy>,
  };
}
