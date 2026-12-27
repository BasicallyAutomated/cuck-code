/**
 * MCP servers (A5.3, tool tier 3; DESIGN § One agent runtime › tier 3): the registry of outside MCP servers (hub,
 * organisation, personal), an organisation's allowlist, and each project's enabled servers. Sessions reach them
 * through ./access.ts (the `mcp-servers` tool folder); the sandbox's proxy opens their declared hosts (./egress.ts).
 * The rules: ./rules.ts. Both modes (local: the servers start where the agent's commands run, ./access.ts). Not
 * the server's OWN MCP endpoint (that is server/features/mcp).
 *
 *   getMcpRegistry          the hub's, the current organisation's and the caller's own entries, and the allowlist
 *   createMcpServer         a new entry at a level the caller may write
 *   updateMcpServer         an entry the caller may change
 *   deleteMcpServer         the same
 *   updateMcpAllowlist      the current organisation's allowlist (its managers)
 *   listProjectMcpServers   a project's servers (enabled, and why one may not be used) and its .mcp.json suggestions
 *   setProjectMcpServer     enable or disable one in a project (whoever manages it; only an allowed server)
 *
 * Credentials and sign-in (D9, D10; ./credentials.ts, ./oauth.ts): names and states only in every answer.
 *
 *   getMcpServerCredentials / updateMcpServerCredentials   secrets' names, env mappings, header templates, the client
 *   setMcpServerSecret / deleteMcpServerSecret             one secret (write-only)
 *   startMcpOAuth / getMcpConnection / disconnectMcpServer the reader's (or their organisation's) sign-in
 *   GET MCP_OAUTH_CALLBACK_PATH                            the redirect URI: a plain page route outside the JSON table,
 *                                                          its only credential the `state` (no Authorization: it is the
 *                                                          browser coming back from the sign-in server)
 *
 * Proofs: ./verify-mcp-servers.ts (scripts/verify/mcp-servers.ts), each refusal with a caught mutant;
 * ./verify-mcp-auth.test.ts (credentials and sign-in against fixture servers, with its negative controls).
 */
import { MCP_OAUTH_CALLBACK_PATH } from '../../../src/api/contract/index.ts';
import {
  mcpAllowlistSchema,
  mcpOAuthCallbackQuerySchema,
  mcpOAuthConnectionSchema,
  mcpOAuthStartSchema,
  mcpServerCredentialsSchema,
  setMcpServerSecretRequestSchema,
  startMcpOAuthRequestSchema,
  updateMcpServerCredentialsRequestSchema,
  mcpRegistrySchema,
  mcpServerEntrySchema,
  mcpServerGoneSchema,
  mcpServerPatchSchema,
  projectMcpServersSchema,
  saveMcpServerRequestSchema,
  setProjectMcpServerRequestSchema,
  updateMcpAllowlistRequestSchema,
} from '../../../src/api/worker/http/mcp-servers.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import {
  createServer,
  deleteServer,
  getRegistry,
  listProject,
  setProject,
  updateAllowlist,
  updateServer,
} from './service.ts';
import { localRoutes } from '../../core/http/local-routes.ts';
import { callbackPage } from './callback-page.ts';
import { deleteSecret, getCredentials, setSecret, updateCredentials } from './credentials.ts';
import { disconnect, finishOAuth, getConnection, startOAuth } from './oauth.ts';

const writeLimit = { bucket: 'code.mcp-servers.write', limit: 120, windowSeconds: 3600 } as const;

export const mcpServersModule = defineModule({
  id: 'mcp-servers',
  migrations: new URL('./migrations/', import.meta.url),
  http(app, services) {
    app.get(MCP_OAUTH_CALLBACK_PATH, async (request, reply) => {
      reply.header('cache-control', 'no-store');
      reply.header('referrer-policy', 'no-referrer');
      reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'");
      reply.type('text/html; charset=utf-8');
      const query = mcpOAuthCallbackQuerySchema.safeParse(request.query);
      if (!query.success)
        return reply.code(400).send(
          callbackPage(services, {
            ok: false,
            message: 'This is not a sign-in answer the app can read.',
            returnTo: null,
          }),
        );
      try {
        const outcome = await finishOAuth(services, query.data);
        return await reply.code(outcome.ok ? 200 : 400).send(callbackPage(services, outcome));
      } catch (error) {
        services.log.warn({ err: error }, 'mcp-servers: the sign-in callback failed');
        return reply.code(500).send(
          callbackPage(services, {
            ok: false,
            message: 'The sign-in could not be finished. Start it again.',
            returnTo: null,
          }),
        );
      }
    });
  },
  routes(base, services) {
    // Local mode: on the system handle (server/core/http/local-routes.ts).
    const routes = localRoutes(base, services);
    routes.add('getMcpRegistry', { response: mcpRegistrySchema }, ({ ctx }) => getRegistry(ctx.db, signedIn(ctx)));
    routes.add(
      'createMcpServer',
      { body: saveMcpServerRequestSchema, response: mcpServerEntrySchema, rateLimit: writeLimit },
      ({ body, ctx }) => createServer(ctx.db, services, signedIn(ctx), body),
    );
    routes.add(
      'updateMcpServer',
      { body: mcpServerPatchSchema, response: mcpServerEntrySchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => updateServer(ctx.db, services, signedIn(ctx), path.serverId, body),
    );
    routes.add('deleteMcpServer', { response: mcpServerGoneSchema, rateLimit: writeLimit }, ({ path, ctx }) =>
      deleteServer(ctx.db, services, signedIn(ctx), path.serverId),
    );
    routes.add(
      'updateMcpAllowlist',
      { body: updateMcpAllowlistRequestSchema, response: mcpAllowlistSchema, rateLimit: writeLimit },
      ({ body, ctx }) => updateAllowlist(ctx.db, services, signedIn(ctx), body.serverIds),
    );
    routes.add('listProjectMcpServers', { response: projectMcpServersSchema }, ({ path, ctx }) =>
      listProject(ctx.db, services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'setProjectMcpServer',
      { body: setProjectMcpServerRequestSchema, response: projectMcpServersSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => setProject(ctx.db, services, signedIn(ctx), path.projectId, path.serverId, body.enabled),
    );
    routes.add('getMcpServerCredentials', { response: mcpServerCredentialsSchema }, ({ path, ctx }) =>
      getCredentials(ctx.db, services, signedIn(ctx), path.serverId),
    );
    routes.add(
      'updateMcpServerCredentials',
      { body: updateMcpServerCredentialsRequestSchema, response: mcpServerCredentialsSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => updateCredentials(ctx.db, services, signedIn(ctx), path.serverId, body),
    );
    routes.add(
      'setMcpServerSecret',
      { body: setMcpServerSecretRequestSchema, response: mcpServerCredentialsSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) => setSecret(ctx.db, services, signedIn(ctx), path.serverId, body),
    );
    routes.add(
      'deleteMcpServerSecret',
      { response: mcpServerCredentialsSchema, rateLimit: writeLimit },
      ({ path, ctx }) => deleteSecret(ctx.db, services, signedIn(ctx), path.serverId, path.secretName),
    );
    routes.add(
      'startMcpOAuth',
      { body: startMcpOAuthRequestSchema, response: mcpOAuthStartSchema, rateLimit: writeLimit },
      ({ path, body, ctx }) =>
        // The redirect URI is on the app's own origin: PUBLIC_URL, or the address this request came in on (which
        // passed the local guard: a loopback host).
        startOAuth(
          ctx.db,
          services,
          signedIn(ctx),
          path.serverId,
          body,
          services.config.PUBLIC_URL ?? `${ctx.request.protocol}://${ctx.request.host}`,
        ),
    );
    routes.add('getMcpConnection', { response: mcpOAuthConnectionSchema }, ({ path, ctx }) =>
      getConnection(ctx.db, services, signedIn(ctx), path.serverId),
    );
    routes.add('disconnectMcpServer', { response: mcpOAuthConnectionSchema, rateLimit: writeLimit }, ({ path, ctx }) =>
      disconnect(ctx.db, services, signedIn(ctx), path.serverId),
    );
  },
});
