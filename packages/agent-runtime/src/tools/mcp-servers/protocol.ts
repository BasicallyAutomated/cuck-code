/**
 * The MCP client's wire shapes (tool tier 3, A5.3): the JSON-RPC 2.0 messages a client sends an MCP server and the
 * checks on what comes back. Pure: no transport, no I/O. Whoever runs the exchange (the server's sandbox bridge) sends
 * `initialize`, then `notifications/initialized`, then the request; these build and read them.
 *
 * Everything a server answers is UNTRUSTED: a tool's name is checked against a strict grammar, its description and
 * schema are kept only as data, and a result's text is handed to the model inside the untrusted envelope by the tool
 * folder (./index.ts). Nothing here ever believes a server's own `readOnlyHint`: whether a tool only reads is decided by
 * the person who registered the server.
 */

export const MCP_PROTOCOL_VERSION = '2025-06-18';

/** A tool name the model may see: what MCP servers use in practice (letters, digits, `_`, `-`, `.`). */
export const MCP_TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

/** Most tools one server may offer a session (a server answering more is cut, and the answer says so). */
export const MAX_MCP_TOOLS = 128;
/** Longest description kept per tool (a longer one is cut). */
export const MAX_MCP_DESCRIPTION = 2_000;
/** Longest result text handed to the model. */
export const MAX_MCP_RESULT = 40_000;

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id: number;
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface JsonRpcNotification {
  readonly jsonrpc: '2.0';
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface McpClientInfo {
  readonly name: string;
  readonly version: string;
}

export const initializeRequest = (id: number, client: McpClientInfo): JsonRpcRequest => ({
  jsonrpc: '2.0',
  id,
  method: 'initialize',
  params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: client },
});

export const INITIALIZED: JsonRpcNotification = { jsonrpc: '2.0', method: 'notifications/initialized' };

export const toolsListRequest = (id: number, cursor?: string): JsonRpcRequest => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/list',
  ...(cursor === undefined ? {} : { params: { cursor } }),
});

export const toolsCallRequest = (
  id: number,
  name: string,
  args: Readonly<Record<string, unknown>>,
): JsonRpcRequest => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

/** One tool as the server describes it (its words, checked for shape, never for truth). */
export interface McpToolInfo {
  readonly name: string;
  readonly title: string | null;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A `tools/list` result as tool infos: malformed entries are dropped and counted, never trusted. */
export function parseToolsList(result: unknown): {
  readonly tools: readonly McpToolInfo[];
  readonly dropped: number;
  readonly nextCursor: string | null;
} {
  if (!isRecord(result) || !Array.isArray(result['tools'])) return { tools: [], dropped: 0, nextCursor: null };
  const tools: McpToolInfo[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const raw of result['tools'] as readonly unknown[]) {
    if (
      !isRecord(raw) ||
      typeof raw['name'] !== 'string' ||
      !MCP_TOOL_NAME.test(raw['name']) ||
      seen.has(raw['name'])
    ) {
      dropped += 1;
      continue;
    }
    if (tools.length >= MAX_MCP_TOOLS) {
      dropped += 1;
      continue;
    }
    seen.add(raw['name']);
    const schema = isRecord(raw['inputSchema']) ? raw['inputSchema'] : { type: 'object' };
    tools.push({
      name: raw['name'],
      title: typeof raw['title'] === 'string' ? raw['title'].slice(0, 200) : null,
      description: typeof raw['description'] === 'string' ? raw['description'].slice(0, MAX_MCP_DESCRIPTION) : '',
      inputSchema: schema,
    });
  }
  const next = result['nextCursor'];
  return { tools, dropped, nextCursor: typeof next === 'string' && next !== '' ? next : null };
}

/** What a `tools/call` answered, as text for the model (images and audio named, never inlined). */
export interface McpCallOutput {
  readonly text: string;
  /** The server said the call failed (`isError`): its text is the error, still untrusted. */
  readonly isError: boolean;
  readonly truncated: boolean;
}

function contentText(item: unknown): string {
  if (!isRecord(item)) return '';
  switch (item['type']) {
    case 'text':
      return typeof item['text'] === 'string' ? item['text'] : '';
    case 'image':
    case 'audio':
      return `[${item['type']}${typeof item['mimeType'] === 'string' ? ` ${item['mimeType']}` : ''} omitted]`;
    case 'resource_link':
      return `[resource ${typeof item['uri'] === 'string' ? item['uri'] : ''}]`;
    case 'resource': {
      const resource = item['resource'];
      if (!isRecord(resource)) return '';
      return typeof resource['text'] === 'string'
        ? resource['text']
        : `[resource ${typeof resource['uri'] === 'string' ? resource['uri'] : ''}]`;
    }
    default:
      return '';
  }
}

export function parseCallResult(result: unknown): McpCallOutput {
  if (!isRecord(result)) return { text: '', isError: true, truncated: false };
  const parts = Array.isArray(result['content']) ? (result['content'] as readonly unknown[]).map(contentText) : [];
  let text = parts.filter((part) => part !== '').join('\n');
  if (text === '' && result['structuredContent'] !== undefined) text = JSON.stringify(result['structuredContent']);
  const truncated = text.length > MAX_MCP_RESULT;
  return { text: truncated ? text.slice(0, MAX_MCP_RESULT) : text, isError: result['isError'] === true, truncated };
}

/** A JSON-RPC error object's message, or null when `response` is not an error. */
export function rpcError(response: unknown): string | null {
  if (!isRecord(response) || !isRecord(response['error'])) return null;
  const error = response['error'];
  const code = typeof error['code'] === 'number' ? ` (${String(error['code'])})` : '';
  return `${typeof error['message'] === 'string' ? error['message'].slice(0, 500) : 'error'}${code}`;
}
