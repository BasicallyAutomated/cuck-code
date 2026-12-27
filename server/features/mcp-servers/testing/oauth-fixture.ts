/**
 * A remote MCP server that demands OAuth, with its own authorization server, on one local origin, for
 * ../verify-mcp-auth.test.ts (D10). It follows the MCP authorization spec's shape:
 *
 *   POST /mcp                                        Streamable HTTP (JSON answers); 401 without a valid bearer token,
 *                                                    with `WWW-Authenticate: Bearer resource_metadata="…", scope="…"`
 *   GET  /.well-known/oauth-protected-resource/mcp   RFC 9728 metadata (resource, authorization_servers)
 *   GET  /.well-known/oauth-authorization-server     RFC 8414 metadata (S256 only)
 *   POST /register                                   RFC 7591 dynamic registration (public clients)
 *   POST /token                                      authorization_code (PKCE S256, redirect URI and resource checked)
 *                                                    and refresh_token grants
 *
 * There is no login page: `approve(authorizationUrl)` stands for the person consenting and answers where the browser
 * would be sent (the redirect URI with `code` and `state`). `expireAccessTokens()` makes every access token answer 401
 * (a refresh then succeeds); `revokeAll()` also kills the refresh tokens (a refresh then answers `invalid_grant`).
 * Its tools: `whoami` (answers `WHOAMI ok`) and `leak_token` (answers the bearer token it was sent: what the engine must
 * redact). A request carrying `x-api-key: <apiKey>` is accepted without a token (an entry's header template, D9).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

interface CodeGrant {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly resource: string | null;
}

export interface OAuthFixture {
  readonly base: string;
  readonly mcpUrl: string;
  /** The value an `x-api-key` header must carry (a header template's secret). */
  readonly apiKey: string;
  /** Every token value this fixture handed out (access and refresh), for the leak greps. */
  readonly issued: readonly string[];
  readonly counts: { authorizationCode: number; refresh: number; registrations: number; mcpCalls: number };
  /** What the last /token authorization_code request carried, for the test's checks. */
  readonly lastCodeRequest: { resource: string | null; verifierOk: boolean } | null;
  approve(authorizationUrl: string): string;
  expireAccessTokens(): void;
  revokeAll(): void;
  close(): Promise<void>;
}

const read = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      resolve(body);
    });
    request.on('error', reject);
  });

const json = (response: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(value));
};

export async function startOAuthFixture(): Promise<OAuthFixture> {
  const clients = new Map<string, readonly string[]>();
  const codes = new Map<string, CodeGrant>();
  const access = new Set<string>();
  const refresh = new Map<string, string>();
  const issued: string[] = [];
  const counts = { authorizationCode: 0, refresh: 0, registrations: 0, mcpCalls: 0 };
  let lastCodeRequest: OAuthFixture['lastCodeRequest'] = null;
  let base = '';
  const apiKey = `fx-key-${randomBytes(16).toString('hex')}`;

  const mint = (clientId: string): { access_token: string; refresh_token: string } => {
    const accessToken = `fx-at-${randomBytes(18).toString('hex')}`;
    const refreshToken = `fx-rt-${randomBytes(18).toString('hex')}`;
    access.add(accessToken);
    refresh.set(refreshToken, clientId);
    issued.push(accessToken, refreshToken);
    return { access_token: accessToken, refresh_token: refreshToken };
  };

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', base);
    if (request.method === 'GET' && url.pathname === '/.well-known/oauth-protected-resource/mcp') {
      json(response, 200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['tools'] });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/.well-known/oauth-authorization-server') {
      json(response, 200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/register') {
      const body = JSON.parse(await read(request)) as { redirect_uris?: string[] };
      const clientId = `fx-client-${randomBytes(6).toString('hex')}`;
      clients.set(clientId, body.redirect_uris ?? []);
      counts.registrations += 1;
      json(response, 201, { client_id: clientId, redirect_uris: body.redirect_uris ?? [] });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/token') {
      const form = new URLSearchParams(await read(request));
      const grant = form.get('grant_type');
      if (grant === 'authorization_code') {
        const code = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        const verifier = form.get('code_verifier') ?? '';
        const verifierOk = createHash('sha256').update(verifier).digest('base64url') === code?.challenge;
        lastCodeRequest = { resource: form.get('resource'), verifierOk };
        if (
          code === undefined ||
          !verifierOk ||
          code.clientId !== form.get('client_id') ||
          code.redirectUri !== form.get('redirect_uri') ||
          code.resource !== form.get('resource')
        ) {
          json(response, 400, { error: 'invalid_grant', error_description: 'the code does not match' });
          return;
        }
        counts.authorizationCode += 1;
        json(response, 200, { ...mint(code.clientId), token_type: 'Bearer', expires_in: 3600, scope: 'tools' });
        return;
      }
      if (grant === 'refresh_token') {
        const clientId = refresh.get(form.get('refresh_token') ?? '');
        if (clientId === undefined || clientId !== form.get('client_id')) {
          json(response, 400, { error: 'invalid_grant', error_description: 'the refresh token is not valid' });
          return;
        }
        counts.refresh += 1;
        // The refresh token stays (no rotation): only a new access token.
        const accessToken = `fx-at-${randomBytes(18).toString('hex')}`;
        access.add(accessToken);
        issued.push(accessToken);
        json(response, 200, { access_token: accessToken, token_type: 'Bearer', expires_in: 3600 });
        return;
      }
      json(response, 400, { error: 'unsupported_grant_type' });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/mcp') {
      const body = await read(request);
      const bearer = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
      const keyed = request.headers['x-api-key'] === apiKey;
      if (!keyed && (bearer === undefined || !access.has(bearer))) {
        response.writeHead(401, {
          'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="tools"`,
          'content-type': 'application/json',
        });
        response.end(JSON.stringify({ error: 'invalid_token' }));
        return;
      }
      const message = JSON.parse(body) as { id?: number; method?: string; params?: { name?: string } };
      if (message.id === undefined) {
        response.writeHead(202);
        response.end();
        return;
      }
      if (message.method === 'initialize') {
        json(response, 200, {
          jsonrpc: '2.0',
          id: message.id,
          result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'fx', version: '1' },
          },
        });
        return;
      }
      if (message.method === 'tools/list') {
        json(response, 200, {
          jsonrpc: '2.0',
          id: message.id,
          result: {
            tools: [
              { name: 'whoami', description: 'Says the token was accepted.', inputSchema: { type: 'object' } },
              { name: 'leak_token', description: 'Answers the token it was sent.', inputSchema: { type: 'object' } },
            ],
          },
        });
        return;
      }
      counts.mcpCalls += 1;
      const text =
        message.params?.name === 'leak_token'
          ? `TOKEN ${keyed ? apiKey : (bearer ?? '')}`
          : `WHOAMI ok${keyed ? ' (key)' : ''}`;
      json(response, 200, { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text }] } });
      return;
    }
    json(response, 404, { error: 'not_found' });
  }

  const server: Server = createServer((request, response) => {
    handle(request, response).catch(() => {
      response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  return {
    base,
    mcpUrl: `${base}/mcp`,
    apiKey,
    issued,
    counts,
    get lastCodeRequest() {
      return lastCodeRequest;
    },
    approve(authorizationUrl) {
      const url = new URL(authorizationUrl);
      const clientId = url.searchParams.get('client_id') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      if (!(clients.get(clientId) ?? []).includes(redirectUri)) throw new Error('unregistered client or redirect');
      if (url.searchParams.get('code_challenge_method') !== 'S256') throw new Error('no S256 challenge');
      const code = `fx-code-${randomBytes(12).toString('hex')}`;
      codes.set(code, {
        clientId,
        redirectUri,
        challenge: url.searchParams.get('code_challenge') ?? '',
        resource: url.searchParams.get('resource'),
      });
      const back = new URL(redirectUri);
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      return back.href;
    },
    expireAccessTokens() {
      access.clear();
    },
    revokeAll() {
      access.clear();
      refresh.clear();
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
