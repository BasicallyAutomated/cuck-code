/**
 * The MCP protocol, as this server speaks it (JSON-RPC 2.0; spec revisions 2025-06-18 and 2025-03-26): `initialize`,
 * `ping`, `tools/list`, `tools/call`, and the one request the SERVER sends, `elicitation/create` (the client answers
 * with a JSON-RPC response on a later POST of the same session). Transport is ./http.ts; this file holds the
 * sessions and the dispatch, with no Fastify in it.
 */
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { actAs } from './acting.ts';
import type { LiveConnection } from './connections.ts';
import { forbiddenIn } from './policy.ts';
import type { ElicitRequest, ElicitResult, McpRegistry, ToolContext } from './registry.ts';
import { effectiveScopes } from './scopes.ts';
import type { McpSeams } from './seams.ts';
import { runWrite } from './writes.ts';
import { mcpGate } from '../governance/gates.ts';

export const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26'] as const;
const LATEST = PROTOCOL_VERSIONS[0];
/** How long the server waits for the person to answer an elicitation before it gives up (nothing is done). */
export const ELICIT_TIMEOUT_MS = 10 * 60_000;
const SESSION_IDLE_MS = 60 * 60_000;
const MAX_SESSIONS = 2_000;

export type JsonRpcId = string | number;
export interface JsonRpcMessage {
  readonly jsonrpc: '2.0';
  readonly id?: JsonRpcId;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: unknown;
}

export const jsonRpcSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string().max(200), z.number().int()]).optional(),
  method: z.string().max(200).optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});

export interface McpSession {
  readonly id: string;
  readonly connectionId: string;
  readonly protocolVersion: string;
  readonly clientName: string | null;
  readonly elicitation: boolean;
  readonly pending: Map<JsonRpcId, (result: ElicitResult) => void>;
  nextRequest: number;
  lastSeen: number;
}

/** One process's MCP sessions (in memory: a session that outlives a restart is re-initialized by its client). */
export class McpSessions {
  private readonly sessions = new Map<string, McpSession>();

  open(connectionId: string, protocolVersion: string, clientName: string | null, elicitation: boolean): McpSession {
    this.sweep();
    const session: McpSession = {
      id: randomUUID(),
      connectionId,
      protocolVersion,
      clientName,
      elicitation,
      pending: new Map(),
      nextRequest: 1,
      lastSeen: Date.now(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  /** The session `id` of THIS connection, or undefined (another connection's session is not this one's). */
  get(id: string | undefined, connectionId: string): McpSession | undefined {
    const session = id === undefined ? undefined : this.sessions.get(id);
    if (session?.connectionId !== connectionId) return undefined;
    session.lastSeen = Date.now();
    return session;
  }

  close(id: string): void {
    const session = this.sessions.get(id);
    for (const resolve of session?.pending.values() ?? []) resolve({ action: 'cancel' });
    this.sessions.delete(id);
  }

  /** Every elicitation waiting for an answer, by session (tests read it to answer as the person would). */
  waiting(): readonly { readonly sessionId: string; readonly requestId: JsonRpcId }[] {
    return [...this.sessions.values()].flatMap((session) =>
      [...session.pending.keys()].map((requestId) => ({ sessionId: session.id, requestId })),
    );
  }

  private sweep(): void {
    const cutoff = Date.now() - SESSION_IDLE_MS;
    for (const [id, session] of this.sessions) if (session.lastSeen < cutoff) this.close(id);
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.close(oldest);
    }
  }
}

export class RpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}

const initializeParams = z.object({
  protocolVersion: z.string().max(40),
  capabilities: z
    .object({ elicitation: z.object({}).loose().optional() })
    .loose()
    .optional(),
  clientInfo: z
    .object({ name: z.string().max(200) })
    .loose()
    .optional(),
});

export function initializeResult(services: AppServices, params: unknown) {
  const parsed = initializeParams.safeParse(params);
  if (!parsed.success) throw new RpcError(-32602, 'Invalid initialize parameters.');
  const asked = parsed.data.protocolVersion;
  const version = (PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST;
  return {
    version,
    clientName: parsed.data.clientInfo?.name ?? null,
    elicitation: parsed.data.capabilities?.elicitation !== undefined,
    result: {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: services.config.APP_NAME, version: '1' },
      instructions:
        'Tools act as the person who made this connection, within the projects it names. Writes need a scope the person granted; some ask the person before they run.',
    },
  };
}

export interface CallInput {
  readonly services: AppServices;
  readonly seams: McpSeams;
  readonly registry: McpRegistry;
  readonly connection: LiveConnection;
  readonly session: McpSession;
  readonly ip: string;
  /** Sends a server request to the client on the open stream; null in JSON mode (no elicitation then). */
  readonly send: ((message: JsonRpcMessage) => void) | null;
  /**
   * The project (and its folder) the client works in, from the request's headers (`<command> mcp --project <id>`):
   * the default where a tool takes a project. Only a uuid is taken; the tools still check the person reaches it.
   */
  readonly place?: { readonly projectId: string; readonly focusPath: string | null };
}

/** The scopes this connection holds on this request (the org rule and the client's name can only narrow them). */
async function scopesOf(input: CallInput) {
  const forbidding =
    input.seams.mutant === 'ignore-forbid' ? null : await forbiddenIn(input.services, input.connection.orgIds);
  return effectiveScopes({
    granted: input.connection.writeScopes,
    client: input.connection.client,
    clientName: input.session.clientName,
    orgForbidsWrites: forbidding !== null,
  });
}

export async function listTools(input: CallInput) {
  const scopes = await scopesOf(input);
  return {
    tools: input.registry.offered(scopes, input.seams).map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.input, { io: 'input' }),
      annotations: { readOnlyHint: tool.kind !== 'write', destructiveHint: false, openWorldHint: false },
    })),
  };
}

function elicitorOf(input: CallInput): ToolContext['elicit'] {
  const send = input.send;
  if (send === null || !input.session.elicitation) return null;
  return (request: ElicitRequest) =>
    new Promise<ElicitResult>((resolve) => {
      const id = `elicit-${String(input.session.nextRequest++)}`;
      const timer = setTimeout(() => {
        input.session.pending.delete(id);
        resolve({ action: 'cancel' });
      }, ELICIT_TIMEOUT_MS);
      input.session.pending.set(id, (result) => {
        clearTimeout(timer);
        input.session.pending.delete(id);
        resolve(result);
      });
      send({ jsonrpc: '2.0', id, method: 'elicitation/create', params: request });
    });
}

const callParams = z.object({ name: z.string().max(100), arguments: z.record(z.string(), z.unknown()).optional() });

/** `tools/call`. A tool the connection is not offered is "unknown", never "forbidden". */
export async function callTool(input: CallInput, params: unknown) {
  const parsed = callParams.safeParse(params);
  if (!parsed.success) throw new RpcError(-32602, 'Invalid tools/call parameters.');
  const tool = input.registry.find(parsed.data.name, await scopesOf(input), input.seams);
  if (tool === undefined) throw new RpcError(-32602, `Unknown tool: ${parsed.data.name}`);
  const args = tool.input.safeParse(parsed.data.arguments ?? {});
  if (!args.success) return toolError(`Invalid arguments: ${z.prettifyError(args.error)}`);
  const ctx: ToolContext = {
    connection: input.connection,
    services: input.services,
    seams: input.seams,
    ip: input.ip,
    as: (orgId, fn) => actAs(input.services, input.seams, input.connection, orgId, fn),
    elicit: elicitorOf(input),
    ...(input.place === undefined ? {} : { projectId: input.place.projectId, focusPath: input.place.focusPath }),
  };
  try {
    // A4b.4 / A4b.2: a project (or org) blocking the connector refuses the call; every call is on the data trail.
    const projectId = (args.data as { readonly projectId?: unknown }).projectId ?? input.place?.projectId;
    const governed = await mcpGate(
      input.services.db,
      { orgId: input.connection.orgIds[0] ?? null, userId: input.connection.userId },
      {
        projectId: typeof projectId === 'string' ? projectId : null,
        connectionId: input.connection.id,
        tool: tool.name,
      },
      input.services.now,
    );
    const result =
      tool.kind === 'write'
        ? await runWrite(ctx, tool, args.data as Readonly<Record<string, unknown>>)
        : await tool.run(ctx, args.data);
    await governed.done();
    const structured = (result ?? {}) as Readonly<Record<string, unknown>>;
    return {
      content: [{ type: 'text', text: JSON.stringify(structured) }],
      structuredContent: structured,
      isError: false,
    };
  } catch (error) {
    // A refusal (the person's permissions, not found, a conflict) is the tool's answer, not a protocol failure.
    if (error instanceof HttpError) return toolError(`${error.code}: ${error.message}`);
    throw error;
  }
}

export const toolError = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

/** Whether this call may ask the person (and so should be answered on a stream). */
export function mayElicit(registry: McpRegistry, params: unknown): boolean {
  const name = callParams.safeParse(params).data?.name;
  const tool = registry.tools.find((candidate) => candidate.name === name);
  return tool !== undefined && (tool.kind === 'ask' || tool.approval === 'required');
}

export const elicitAnswerSchema = z.object({
  action: z.enum(['accept', 'decline', 'cancel']),
  content: z.record(z.string(), z.union([z.string().max(4_000), z.number(), z.boolean()])).exactOptional(),
});
