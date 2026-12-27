/**
 * The MCP endpoint over Streamable HTTP (`POST /mcp`; GET answers 405: the server opens no stream of its own), behind
 * a bearer token: a connection's token (RFC 6750). Without one it answers 401 with `WWW-Authenticate` naming the
 * protected-resource metadata (RFC 9728), which says where the token comes from: the person's Settings › Claude Code
 * connections. A tools/call that may ask the person (ask_human, an approval-needing write) is answered as an event
 * stream when the client accepts one and offered elicitation, so the server can send `elicitation/create` first.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { normalizeAreaPath } from '@cuckcode/agent-runtime/areas';
import { HttpError } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { consume } from '../../core/http/rate-limit.ts';
import type { AppServices } from '../../core/module.ts';
import { connectionOfToken, MCP_PATH, type LiveConnection } from './connections.ts';
import { fromLoopback, launchConnection, presentsLaunchToken } from './local.ts';
import {
  callTool,
  elicitAnswerSchema,
  initializeResult,
  jsonRpcSchema,
  listTools,
  mayElicit,
  RpcError,
  type CallInput,
  type JsonRpcId,
  type JsonRpcMessage,
  type McpSessions,
} from './protocol.ts';
import type { McpRegistry } from './registry.ts';
import { READ_SCOPE } from './scopes.ts';
import type { McpSeams } from './seams.ts';
import { MCP_WRITE_SCOPES } from '../../../src/api/contract/index.ts';

const BEARER = /^Bearer ([A-Za-z0-9_-]{20,200})$/;
const METADATA_PATH = '/.well-known/oauth-protected-resource';
/** Calls per connection per minute: an agent loop is fast, never this fast. */
const CALL_LIMIT = { bucket: 'mcp.calls', limit: 600, windowSeconds: 60 } as const;

const baseUrlOf = (services: AppServices, request: FastifyRequest): string =>
  (services.config.PUBLIC_URL ?? `${request.protocol}://${request.host}`).replace(/\/+$/, '');

function unauthorized(services: AppServices, request: FastifyRequest, reply: FastifyReply) {
  return reply
    .code(401)
    .header('www-authenticate', `Bearer resource_metadata="${baseUrlOf(services, request)}${METADATA_PATH}${MCP_PATH}"`)
    .send({
      error: {
        code: 'unauthorized',
        message: 'A connection token is required.',
        retryable: false,
        requestId: request.id,
      },
    });
}

const rpcResult = (id: JsonRpcId, result: unknown): JsonRpcMessage => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: JsonRpcId | null, code: number, message: string) => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});

/** DNS-rebinding guard (the MCP transport's rule): a browser origin must be one this server trusts. */
function originAllowed(services: AppServices, request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  const own = services.config.PUBLIC_URL === undefined ? null : new URL(services.config.PUBLIC_URL).origin;
  return origin === own || services.config.CORS_ORIGINS.includes(origin);
}

export interface McpHttpDeps {
  readonly services: AppServices;
  readonly seams: McpSeams;
  readonly registry: McpRegistry;
  readonly sessions: McpSessions;
}

export function registerMcpHttp(app: FastifyInstance, deps: McpHttpDeps): void {
  const { services, sessions } = deps;
  const metadata = (request: FastifyRequest) => ({
    resource: `${baseUrlOf(services, request)}${MCP_PATH}`,
    resource_name: services.config.APP_NAME,
    bearer_methods_supported: ['header'],
    scopes_supported: [READ_SCOPE, ...MCP_WRITE_SCOPES],
    authorization_servers: [],
  });
  app.get(METADATA_PATH, (request, reply) => reply.send(metadata(request)));
  app.get(`${METADATA_PATH}${MCP_PATH}`, (request, reply) => reply.send(metadata(request)));
  app.get(MCP_PATH, async (_request, reply) => reply.code(405).header('allow', 'POST, DELETE').send());

  const authenticate = async (request: FastifyRequest): Promise<LiveConnection | null> => {
    // Loopback only (./local.ts); the launch token is this app's own connection, as the local person.
    if (presentsLaunchToken(services, request)) return launchConnection;
    if (!fromLoopback(request)) return null;
    const match = BEARER.exec(request.headers.authorization ?? '');
    return match?.[1] === undefined ? null : connectionOfToken(services, match[1]);
  };
  const sessionHeader = (request: FastifyRequest): string | undefined => {
    const value = request.headers['mcp-session-id'];
    return typeof value === 'string' ? value : undefined;
  };

  app.delete(MCP_PATH, async (request, reply) => {
    const connection = await authenticate(request);
    if (connection === null) return unauthorized(services, request, reply);
    const session = sessions.get(sessionHeader(request), connection.id);
    if (session === undefined) return reply.code(404).send();
    sessions.close(session.id);
    return reply.code(204).send();
  });

  app.post(MCP_PATH, async (request, reply) => {
    if (!originAllowed(services, request)) return reply.code(403).send();
    const connection = await authenticate(request);
    if (connection === null) return unauthorized(services, request, reply);
    await consume(services.db, CALL_LIMIT, connection.id, services.now());
    const parsed = jsonRpcSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send(rpcError(null, -32700, 'Not a JSON-RPC 2.0 message.'));
    const message = parsed.data;
    const id = message.id;

    if (message.method === 'initialize' && id !== undefined) {
      let init: ReturnType<typeof initializeResult>;
      try {
        init = initializeResult(services, message.params);
      } catch (error) {
        if (error instanceof RpcError) return reply.send(rpcError(id, error.code, error.message));
        throw error;
      }
      const session = sessions.open(connection.id, init.version, init.clientName, init.elicitation);
      return reply.header('mcp-session-id', session.id).send(rpcResult(id, init.result));
    }
    const session = sessions.get(sessionHeader(request), connection.id);
    if (session === undefined)
      return reply.code(404).send(rpcError(id ?? null, -32001, 'Unknown session: initialize first.'));

    // The client answering one of our requests (an elicitation).
    if (message.method === undefined && id !== undefined) {
      const resolve = session.pending.get(id);
      const answer = elicitAnswerSchema.safeParse(message.result);
      resolve?.(answer.success ? answer.data : { action: 'cancel' });
      return reply.code(202).send();
    }
    if (id === undefined) return reply.code(202).send(); // a notification (initialized, cancelled)

    const place = placeOfHeaders(request);
    const input: Omit<CallInput, 'send'> = {
      ...deps,
      connection,
      session,
      ip: request.ip,
      ...(place === null ? {} : { place }),
    };
    const accepts = (request.headers.accept ?? '').includes('text/event-stream');
    if (message.method === 'tools/call' && accepts && session.elicitation && mayElicit(deps.registry, message.params)) {
      return streamCall(reply, input, id, message.params, session.id);
    }
    let answer: JsonRpcMessage | ReturnType<typeof rpcError>;
    try {
      answer = rpcResult(id, await dispatch({ ...input, send: null }, message.method ?? '', message.params));
    } catch (error) {
      if (error instanceof RpcError) answer = rpcError(id, error.code, error.message);
      else if (error instanceof HttpError && error.code !== 'rate_limited') {
        answer = rpcError(id, -32603, `${error.code}: ${error.message}`);
      } else throw error;
    }
    return reply.send(answer);
  });
}

/** The header naming the project a stdio bridge works in (`<command> mcp --project <id>`). */
export const MCP_PROJECT_HEADER = 'x-code-project';
/** The header naming the folder of it (root-relative POSIX; absent: the root). */
export const MCP_FOCUS_HEADER = 'x-code-focus';

/** The project and folder a request says it works in, or null (no header, or not a project id). */
function placeOfHeaders(request: FastifyRequest): { projectId: string; focusPath: string | null } | null {
  const project = request.headers[MCP_PROJECT_HEADER];
  if (typeof project !== 'string' || !isUuid(project)) return null;
  const focus = request.headers[MCP_FOCUS_HEADER];
  let focusPath: string | null = null;
  if (typeof focus === 'string' && focus !== '') {
    try {
      focusPath = normalizeAreaPath(decodeURIComponent(focus));
    } catch {
      focusPath = null;
    }
  }
  return { projectId: project, focusPath };
}

async function dispatch(input: CallInput, method: string, params: unknown): Promise<unknown> {
  switch (method) {
    case 'ping':
      return {};
    case 'tools/list':
      return listTools(input);
    case 'tools/call':
      return callTool(input, params);
    default:
      throw new RpcError(-32601, `Method not found: ${method}`);
  }
}

/** Answers a tools/call as an event stream: any elicitation first, then the result. */
async function streamCall(
  reply: FastifyReply,
  input: Omit<CallInput, 'send'>,
  id: JsonRpcId,
  params: unknown,
  sessionId: string,
): Promise<void> {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'mcp-session-id': sessionId });
  const send = (message: unknown) => {
    if (!raw.writableEnded) raw.write(`event: message\ndata: ${JSON.stringify(message)}\n\n`);
  };
  try {
    send(rpcResult(id, await callTool({ ...input, send }, params)));
  } catch (error) {
    const text = error instanceof RpcError || error instanceof HttpError ? error.message : 'The call failed.';
    if (!(error instanceof RpcError || error instanceof HttpError))
      input.services.log.error({ err: error }, 'mcp call failed');
    send(rpcError(id, error instanceof RpcError ? error.code : -32603, text));
  } finally {
    raw.end();
  }
}
