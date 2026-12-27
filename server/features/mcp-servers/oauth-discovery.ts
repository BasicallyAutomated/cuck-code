/**
 * Discovery for an MCP server's sign-in (D10, the MCP authorization spec), over an egress-ruled fetch
 * (./oauth-http.ts):
 *
 *  1. the server's 401 carries `WWW-Authenticate: Bearer resource_metadata="…"` (and maybe `scope="…"`); without it,
 *     the protected-resource metadata is looked for at `/.well-known/oauth-protected-resource<path>`, then at the
 *     origin's root (RFC 9728 § 3);
 *  2. that metadata names the authorization server(s) and the resource; its `resource` must be the MCP server's own
 *     origin (a server cannot point the app at another resource's tokens);
 *  3. the authorization server's metadata (RFC 8414): `/.well-known/oauth-authorization-server<path>`, then
 *     `/.well-known/openid-configuration<path>`, then `<path>/.well-known/openid-configuration` (the issuer's path
 *     inserted as the specs say), and its `issuer` must equal the one asked for;
 *  4. with no protected-resource metadata at all, the server's origin is taken as its own authorization server (the
 *     2025-03-26 revision), with `/authorize`, `/token` and `/register` as the endpoints when it has no metadata;
 *  5. PKCE S256 is required: metadata that lists its methods without S256 is refused.
 */
import { headerOf, jsonObject, OAuthHttpError, type OAuthFetch } from './oauth-http.ts';

export interface AuthServer {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint: string | null;
  /** `token_endpoint_auth_methods_supported` (empty: not said). */
  readonly tokenAuthMethods: readonly string[];
}

export interface Discovery {
  /** The RFC 8707 resource: the protected-resource metadata's, or the server's own address. */
  readonly resource: string;
  readonly server: AuthServer;
  /** Scopes the 401 or the metadata asks for (may be empty). */
  readonly scopes: readonly string[];
}

export interface BearerChallenge {
  readonly resourceMetadata: string | null;
  readonly scope: string | null;
  readonly error: string | null;
}

/** The Bearer challenge's parameters (RFC 6750 § 3, RFC 9728 § 5.1), or null when there is none. */
export function parseBearerChallenge(header: string | null): BearerChallenge | null {
  if (header === null) return null;
  const at = header.search(/(^|,\s*)Bearer(\s|$)/i);
  if (at < 0) return null;
  const params = header.slice(at).replace(/^,?\s*Bearer\s*/i, '');
  const read = (name: string): string | null => {
    const match = new RegExp(`(?:^|[\\s,])${name}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^\\s,]+))`, 'i').exec(params);
    if (match === null) return null;
    return (match[1] ?? match[2] ?? '').replace(/\\(.)/g, '$1');
  };
  return { resourceMetadata: read('resource_metadata'), scope: read('scope'), error: read('error') };
}

const stringList = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const stringOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const trimSlash = (value: string): string => value.replace(/\/+$/, '');

function wellKnown(base: URL, suffix: string): string {
  const path = trimSlash(base.pathname);
  return `${base.origin}/.well-known/${suffix}${path}`;
}

async function firstJson(
  fetch: OAuthFetch,
  urls: readonly string[],
  purpose: string,
): Promise<{ readonly url: string; readonly body: Record<string, unknown> } | null> {
  for (const url of [...new Set(urls)]) {
    let body: Record<string, unknown> | null;
    try {
      body = jsonObject(await fetch(url, { method: 'GET', purpose }));
    } catch (error) {
      // An address the rules refuse is an answer, not a miss: say it.
      if (!(error instanceof OAuthHttpError) || error.refused) throw error;
      body = null;
    }
    if (body !== null) return { url, body };
  }
  return null;
}

/** The authorization server's metadata (RFC 8414), or the 2025-03-26 defaults at `legacyOrigin` when it has none. */
export async function authServerMetadata(
  fetch: OAuthFetch,
  issuer: string,
  legacyOrigin: string | null,
): Promise<AuthServer> {
  if (!URL.canParse(issuer)) throw new OAuthHttpError('The sign-in server’s address is not valid.');
  const base = new URL(issuer);
  const path = trimSlash(base.pathname);
  const candidates =
    path === ''
      ? [wellKnown(base, 'oauth-authorization-server'), wellKnown(base, 'openid-configuration')]
      : [
          wellKnown(base, 'oauth-authorization-server'),
          wellKnown(base, 'openid-configuration'),
          `${base.origin}${path}/.well-known/openid-configuration`,
        ];
  const found = await firstJson(fetch, candidates, 'oauth discovery');
  if (found === null) {
    if (legacyOrigin === null || trimSlash(legacyOrigin) !== trimSlash(base.origin))
      throw new OAuthHttpError('The sign-in server publishes no metadata, so the app cannot sign in there.');
    return {
      issuer: base.origin,
      authorizationEndpoint: `${base.origin}/authorize`,
      tokenEndpoint: `${base.origin}/token`,
      registrationEndpoint: `${base.origin}/register`,
      tokenAuthMethods: [],
    };
  }
  const meta = found.body;
  const metaIssuer = stringOf(meta['issuer']);
  if (metaIssuer === null || trimSlash(metaIssuer) !== trimSlash(issuer))
    throw new OAuthHttpError('The sign-in server’s metadata names a different issuer, so it is not trusted.');
  const authorizationEndpoint = stringOf(meta['authorization_endpoint']);
  const tokenEndpoint = stringOf(meta['token_endpoint']);
  if (authorizationEndpoint === null || tokenEndpoint === null)
    throw new OAuthHttpError('The sign-in server’s metadata names no authorization or token endpoint.');
  const methods = meta['code_challenge_methods_supported'];
  if (Array.isArray(methods) && !stringList(methods).includes('S256'))
    throw new OAuthHttpError('The sign-in server does not offer PKCE with S256, which the app requires.');
  return {
    issuer: metaIssuer,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint: stringOf(meta['registration_endpoint']),
    tokenAuthMethods: stringList(meta['token_endpoint_auth_methods_supported']),
  };
}

/**
 * Discovery from the MCP server's address. `challenge` is the 401's WWW-Authenticate (null: the app asks the server
 * once, without a token, to get one).
 */
export async function discover(fetch: OAuthFetch, mcpUrl: string, challenge: string | null): Promise<Discovery> {
  const target = new URL(mcpUrl);
  let header = challenge;
  if (header === null) {
    const probe = await fetch(target.href, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'sign-in probe', version: '1' },
        },
      }),
      purpose: 'oauth probe',
    });
    if (probe.status !== 401)
      throw new OAuthHttpError(
        probe.status < 400
          ? 'This server did not ask for a sign-in: it answered without one.'
          : `The server answered HTTP ${String(probe.status)} instead of asking for a sign-in.`,
      );
    header = headerOf(probe, 'www-authenticate');
  }
  const bearer = parseBearerChallenge(header);
  const metadataUrls = [
    ...(bearer?.resourceMetadata != null ? [bearer.resourceMetadata] : []),
    ...(trimSlash(target.pathname) === '' ? [] : [wellKnown(target, 'oauth-protected-resource')]),
    `${target.origin}/.well-known/oauth-protected-resource`,
  ];
  const prm = await firstJson(fetch, metadataUrls, 'oauth discovery');
  if (prm === null) {
    // 2025-03-26: the server's origin is its own authorization server.
    const server = await authServerMetadata(fetch, target.origin, target.origin);
    return { resource: canonical(target), server, scopes: splitScopes(bearer?.scope ?? null) };
  }
  const resource = stringOf(prm.body['resource']) ?? canonical(target);
  if (!URL.canParse(resource) || new URL(resource).origin !== target.origin)
    throw new OAuthHttpError('The server’s metadata names a different resource, so it is not trusted.');
  const issuer = stringList(prm.body['authorization_servers'])[0];
  if (issuer === undefined) throw new OAuthHttpError('The server’s metadata names no sign-in server.');
  const server = await authServerMetadata(fetch, issuer, null);
  const scopes = splitScopes(bearer?.scope ?? null);
  return { resource, server, scopes: scopes.length > 0 ? scopes : stringList(prm.body['scopes_supported']) };
}

/** The MCP server's address as a resource indicator (RFC 8707): no fragment. */
export function canonical(url: URL): string {
  const copy = new URL(url.href);
  copy.hash = '';
  return copy.href;
}

const splitScopes = (scope: string | null): readonly string[] =>
  scope === null ? [] : scope.split(/\s+/).filter((part) => part !== '');
