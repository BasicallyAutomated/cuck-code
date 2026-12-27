/**
 * The server's own MCP server (A4e.1, A4e.2, A4e.7, A4e.10; design § Claude Code and the server talking to each other
 * and § Phases › 4e). A person links Claude Code (or another MCP client) in Settings › Claude Code connections; the
 * client then calls `POST /mcp` with the connection's token and gets the tools its scopes cover, acting as the person.
 *
 *   ./connections.ts  the person's connections (create, widen with a step-up, narrow, revoke) and the token lookup
 *   ./policy.ts       an organisation's forbid switch      ./acting.ts   the principal a connection acts with
 *   ./registry.ts     the catalogue and its boot assertion   ./scopes.ts   which tools a connection is offered
 *   ./protocol.ts     JSON-RPC, sessions, elicitation       ./http.ts     the endpoint and its metadata
 *   ./writes.ts       how writes run: at once, asked inside the client, or after an approval in the app
 *   ./tools/          the catalogue (reads, project writes, ask_human)
 *
 * Proof: ./verify-mcp-write-scopes.test.ts (scripts/verify/mcp-write-scopes.ts), each check with a caught mutant.
 */
import {
  createMcpConnectionRequestSchema,
  mcpConnectionCreatedSchema,
  mcpConnectionGoneSchema,
  mcpConnectionListSchema,
  mcpConnectionPatchSchema,
  mcpConnectionSchema,
  mcpPolicySchema,
  setMcpPolicyRequestSchema,
} from '../../../src/api/worker/http/mcp.ts';
import { localRoutes } from '../../core/http/local-routes.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices, type ServerModule } from '../../core/module.ts';
import * as connections from './connections.ts';
import { registerMcpHttp } from './http.ts';
import { getPolicy, setPolicy } from './policy.ts';
import { McpSessions } from './protocol.ts';
import { McpRegistry, type McpTool } from './registry.ts';
import type { McpSeams } from './seams.ts';
import { MCP_TOOLS } from './catalogue.ts';

/** The catalogue (./catalogue.ts), re-exported where it was always read from. */
export { MCP_TOOLS };

/** Each app's open MCP sessions (tests answer an elicitation as the person through it). */
const SESSIONS = new WeakMap<AppServices, McpSessions>();
export const mcpSessionsOf = (services: AppServices): McpSessions | undefined => SESSIONS.get(services);

/** Connections are written from a settings screen: a few a minute is plenty. */
const writeLimit = { bucket: 'mcp.connections.write', limit: 60, windowSeconds: 3600 } as const;

/** The module; the verifier passes seams (and extra tools) to plant its mutants, the app none. */
export function createMcpModule(seams: McpSeams = {}, tools: readonly McpTool[] = MCP_TOOLS): ServerModule {
  return defineModule({
    id: 'mcp',
    migrations: new URL('./migrations/', import.meta.url),
    routes(base, services) {
      // Local mode: on the system handle (the handlers read the person's projects and the policy on it, which would
      // wait forever on a request transaction holding SQLite's one connection: server/core/http/local-routes.ts).
      const routes = localRoutes(base, services);
      routes.add('listMcpConnections', { response: mcpConnectionListSchema }, ({ ctx }) =>
        connections.listConnections(ctx.db, services, signedIn(ctx)),
      );
      // The answer carries the token (once): never stored for an Idempotency-Key replay.
      routes.add(
        'createMcpConnection',
        {
          body: createMcpConnectionRequestSchema,
          response: mcpConnectionCreatedSchema,
          idempotent: false,
          rateLimit: writeLimit,
        },
        ({ body, ctx }) => connections.createConnection(ctx.db, services, signedIn(ctx), body, ctx.request.ip),
      );
      routes.add(
        'updateMcpConnection',
        { body: mcpConnectionPatchSchema, response: mcpConnectionSchema, rateLimit: writeLimit },
        ({ path, body, ctx }) =>
          connections.updateConnection(ctx.db, services, seams, signedIn(ctx), path.connectionId, body, ctx.request.ip),
      );
      routes.add('revokeMcpConnection', { response: mcpConnectionGoneSchema }, ({ path, ctx }) =>
        connections.revokeConnection(ctx.db, services, signedIn(ctx), path.connectionId, ctx.request.ip),
      );
      routes.add('getMcpPolicy', { response: mcpPolicySchema }, ({ ctx }) => getPolicy(ctx.db, signedIn(ctx)));
      routes.add('setMcpPolicy', { body: setMcpPolicyRequestSchema, response: mcpPolicySchema }, ({ body, ctx }) =>
        setPolicy(ctx.db, services, signedIn(ctx), body, ctx.request.ip),
      );
    },
    http(app, services) {
      const sessions = new McpSessions();
      SESSIONS.set(services, sessions);
      registerMcpHttp(app, { services, seams, registry: new McpRegistry(tools, seams), sessions });
    },
  });
}

export const mcpModule = createMcpModule();
