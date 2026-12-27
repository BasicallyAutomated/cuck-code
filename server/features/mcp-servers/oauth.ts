/**
 * OAuth sign-in for remote MCP servers (D10, the MCP authorization spec). The flow runs on the app:
 *
 *  START (`startOAuth`, POST …/oauth/start): discovery (./oauth-discovery.ts: the server's 401 → protected-resource
 *  metadata → authorization-server metadata, with the .well-known fallbacks), then the client: the entry's
 *  hand-registered one, or a dynamic registration (RFC 7591) made for this sign-in (the redirect URI can change between
 *  launches, so a client is registered per sign-in). PKCE S256, a 256-bit `state` whose SHA-256 names the stored flow
 *  (bound to the person and the entry, its verifier sealed, ten minutes, one use) and the RFC 8707 `resource`.
 *
 *  CALLBACK (`finishOAuth`, GET MCP_OAUTH_CALLBACK_PATH on the app's own origin): the state's hash must name a stored,
 *  unexpired flow, which is deleted either way; the code is exchanged with the flow's verifier, redirect URI and
 *  resource; the tokens are sealed into the owner's row.
 *
 *  USE (`bearerFor`, `afterUnauthorized`, called by ./access.ts): the access token for one exchange, refreshed first
 *  when it ends within a minute; on a 401, refreshed ONCE more and retried; a refresh the server refuses
 *  (`invalid_grant`: revoked or run out) leaves the connection `needs_sign_in`.
 *
 * Whose tokens: a PERSON's for a personal or hub entry (each person signs in for themselves), the ORGANISATION's for an
 * organisation entry (connected by its managers, used by its projects). Every HTTP request goes through
 * ./oauth-http.ts (the app's outbound rules, the blocks, the data trail). No token, verifier, code or client secret is
 * answered, logged or given to a model: errors carry the server's error CODE and words, scrubbed.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  MCP_OAUTH_CALLBACK_PATH,
  type McpOAuthCallbackQuery,
  type McpOAuthConnection,
  type McpOAuthStart,
  type StartMcpOAuthRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { HELD_SECRETS, scrubShapes, secretMarker } from '../../core/secrets/index.ts';
import { authServerMetadata, discover, type AuthServer } from './oauth-discovery.ts';
import { jsonObject, OAuthHttpError, oauthFetchFor, type OAuthFetch } from './oauth-http.ts';
import { mcpServersDb, type McpServerRow, type McpTokenRow } from './repo.ts';
import type { WriteRights } from './rules.ts';
import { clientSecretAad, flowAad, openValue, sealValue, tokenAad } from './sealing.ts';
import { rightsOf } from './service.ts';
import { visibleEntries } from './store.ts';

const FLOW_MS = 10 * 60_000;
/** A token ending within this is refreshed before it is used. */
const REFRESH_AHEAD_MS = 60_000;
const TOKEN_MARKER = secretMarker('OAUTH_TOKEN');

export type TokenOwner =
  { readonly kind: 'person'; readonly userId: string } | { readonly kind: 'org'; readonly orgId: string };

export interface Who {
  readonly userId: string;
  readonly orgId: string | null;
}

const whoOf = (principal: Principal): Who => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

export function ownerFor(row: McpServerRow, who: Who): TokenOwner {
  return row.level === 'org' && row.org_id !== null
    ? { kind: 'org', orgId: row.org_id }
    : { kind: 'person', userId: who.userId };
}

/** Who may connect, reconnect and disconnect: a personal entry's owner, anyone (for themselves) on a hub entry, an organisation's managers. */
export function mayConnect(rights: WriteRights, row: McpServerRow): boolean {
  switch (row.level) {
    case 'personal':
      return row.owner_id === rights.userId;
    case 'hub':
      return true;
    case 'org':
      return rights.orgManage && rights.orgId !== null && rights.orgId === row.org_id;
  }
}

const rightsOfWho = (principal: Principal): WriteRights => rightsOf(principal);

const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');
const words = (value: string): string => scrubShapes(HELD_SECRETS.scrub(value)).slice(0, 500);
const usesAuthorizationTemplate = (row: McpServerRow): boolean =>
  row.headers.some((header) => header.name.toLowerCase() === 'authorization');

// ── the token row ─────────────────────────────────────────────────────────────────────────────────────────────────

async function tokenRow(db: Kysely<CoreTables>, serverId: string, owner: TokenOwner): Promise<McpTokenRow | undefined> {
  const query = mcpServersDb(db)
    .selectFrom('code_mcp_oauth_tokens')
    .selectAll()
    .where('server_id', '=', serverId)
    .where('owner_kind', '=', owner.kind);
  return owner.kind === 'person'
    ? query.where('user_id', '=', owner.userId).executeTakeFirst()
    : query.where('org_id', '=', owner.orgId).executeTakeFirst();
}

async function ensureTokenRow(
  db: Kysely<CoreTables>,
  services: AppServices,
  serverId: string,
  owner: TokenOwner,
): Promise<McpTokenRow> {
  const existing = await tokenRow(db, serverId, owner);
  if (existing !== undefined) return existing;
  try {
    return await mcpServersDb(db)
      .insertInto('code_mcp_oauth_tokens')
      .values({
        server_id: serverId,
        owner_kind: owner.kind,
        user_id: owner.kind === 'person' ? owner.userId : null,
        org_id: owner.kind === 'org' ? owner.orgId : null,
        status: 'needs_sign_in',
        scopes: '[]',
        updated_at: services.now(),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const raced = await tokenRow(db, serverId, owner);
    if (raced === undefined) throw error;
    return raced;
  }
}

type TokenPatch = Partial<{
  status: McpTokenRow['status'];
  access_token: string | null;
  refresh_token: string | null;
  token_type: string | null;
  scopes: string;
  expires_at: Date | null;
  issuer: string | null;
  resource: string | null;
  registration: McpTokenRow['registration'];
  client_id: string | null;
  client_secret: string | null;
  error: string | null;
  connected_at: Date | null;
}>;

async function patchToken(db: Kysely<CoreTables>, services: AppServices, id: string, patch: TokenPatch): Promise<void> {
  await mcpServersDb(db)
    .updateTable('code_mcp_oauth_tokens')
    .set({ ...patch, updated_at: services.now() })
    .where('id', '=', id)
    .execute();
}

/** Signed out: the tokens dropped, the state and its reason kept for the screen. */
async function signedOut(
  db: Kysely<CoreTables>,
  services: AppServices,
  id: string,
  status: 'needs_sign_in' | 'expired' | 'error',
  error: string | null,
): Promise<void> {
  await patchToken(db, services, id, {
    status,
    error,
    ...(status === 'error' ? {} : { access_token: null, refresh_token: null, expires_at: null }),
  });
}

// ── clients and the token endpoint ────────────────────────────────────────────────────────────────────────────────

interface Client {
  readonly clientId: string;
  readonly secret: string | null;
  readonly registration: 'dynamic' | 'preregistered';
}

function preregistered(services: AppServices, row: McpServerRow): (Client & { scopes: readonly string[] }) | null {
  if (row.oauth_client === null) return null;
  return {
    clientId: row.oauth_client.clientId,
    secret: openValue(services, clientSecretAad(row.id), row.oauth_client_secret),
    registration: 'preregistered',
    scopes: row.oauth_client.scopes,
  };
}

/** The client a token row was made with (the entry's own, or the dynamic one stored on the row). */
function clientOf(services: AppServices, row: McpServerRow, token: McpTokenRow): Client | null {
  const own = preregistered(services, row);
  if (token.registration === 'preregistered') return own;
  if (token.client_id === null) return null;
  return {
    clientId: token.client_id,
    secret: openValue(services, tokenAad(token.id, 'client'), token.client_secret),
    registration: 'dynamic',
  };
}

async function register(
  fetch: OAuthFetch,
  services: AppServices,
  server: AuthServer,
  redirectUri: string,
  scopes: readonly string[],
): Promise<Client> {
  if (server.registrationEndpoint === null)
    throw new OAuthHttpError(
      'This sign-in server offers no automatic registration: set a client id for this server in its sign-in settings first.',
    );
  const answer = await fetch(server.registrationEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: services.config.APP_NAME,
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      ...(scopes.length === 0 ? {} : { scope: scopes.join(' ') }),
    }),
    purpose: 'oauth registration',
  });
  const body = jsonObject(answer);
  const clientId = body?.['client_id'];
  if (typeof clientId !== 'string' || clientId === '')
    throw new OAuthHttpError(`The sign-in server refused to register the app (HTTP ${String(answer.status)}).`);
  const secret = typeof body?.['client_secret'] === 'string' ? body['client_secret'] : null;
  if (secret !== null) HELD_SECRETS.add(secret, secretMarker('OAUTH_CLIENT_SECRET'));
  return { clientId, secret, registration: 'dynamic' };
}

interface Tokens {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly tokenType: string;
  readonly expiresIn: number | null;
  readonly scopes: readonly string[] | null;
}

type TokenAnswer =
  | { readonly ok: true; readonly tokens: Tokens }
  | { readonly ok: false; readonly error: string; readonly message: string };

async function tokenRequest(
  fetch: OAuthFetch,
  server: AuthServer,
  client: Client,
  params: Readonly<Record<string, string>>,
): Promise<TokenAnswer> {
  const form = new URLSearchParams({ ...params, client_id: client.clientId });
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (client.secret !== null) {
    const methods = server.tokenAuthMethods;
    if (methods.includes('client_secret_post') && !methods.includes('client_secret_basic'))
      form.set('client_secret', client.secret);
    else
      headers['authorization'] =
        `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.secret)}`).toString('base64')}`;
  }
  const answer = await fetch(server.tokenEndpoint, {
    method: 'POST',
    headers,
    body: form.toString(),
    purpose: 'oauth token',
  });
  let body: Record<string, unknown> | null;
  try {
    const parsed = JSON.parse(answer.body) as unknown;
    body = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    body = null;
  }
  const access = body?.['access_token'];
  if (answer.status >= 200 && answer.status < 300 && typeof access === 'string' && access !== '') {
    const type = typeof body?.['token_type'] === 'string' ? body['token_type'] : 'Bearer';
    if (type.toLowerCase() !== 'bearer')
      return {
        ok: false,
        error: 'unsupported_token_type',
        message: 'The sign-in server gave a token the app cannot use.',
      };
    const refresh = body?.['refresh_token'];
    const expiresIn = body?.['expires_in'];
    const scope = body?.['scope'];
    HELD_SECRETS.add(access, TOKEN_MARKER);
    if (typeof refresh === 'string') HELD_SECRETS.add(refresh, TOKEN_MARKER);
    return {
      ok: true,
      tokens: {
        accessToken: access,
        refreshToken: typeof refresh === 'string' && refresh !== '' ? refresh : null,
        tokenType: 'Bearer',
        expiresIn: typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : null,
        scopes: typeof scope === 'string' ? scope.split(/\s+/).filter((part) => part !== '') : null,
      },
    };
  }
  const code = typeof body?.['error'] === 'string' ? body['error'] : `http_${String(answer.status)}`;
  const description = typeof body?.['error_description'] === 'string' ? `: ${body['error_description']}` : '';
  return { ok: false, error: code, message: words(`The sign-in server answered ${code}${description}`) };
}

/** Stores a token answer on the row (sealed), connected. */
async function storeTokens(
  db: Kysely<CoreTables>,
  services: AppServices,
  token: McpTokenRow,
  tokens: Tokens,
  keepRefresh: boolean,
): Promise<string> {
  const now = services.now();
  await patchToken(db, services, token.id, {
    status: 'connected',
    error: null,
    access_token: sealValue(services, tokenAad(token.id, 'access'), tokens.accessToken),
    ...(tokens.refreshToken !== null
      ? { refresh_token: sealValue(services, tokenAad(token.id, 'refresh'), tokens.refreshToken) }
      : keepRefresh
        ? {}
        : { refresh_token: null }),
    token_type: tokens.tokenType,
    expires_at: tokens.expiresIn === null ? null : new Date(now.getTime() + tokens.expiresIn * 1000),
    ...(tokens.scopes === null ? {} : { scopes: JSON.stringify(tokens.scopes) }),
  });
  return tokens.accessToken;
}

const serverCache = new WeakMap<AppServices, Map<string, { readonly server: AuthServer; readonly at: number }>>();

async function authServerFor(
  services: AppServices,
  fetch: OAuthFetch,
  issuer: string,
  entryUrl: string,
): Promise<AuthServer> {
  let cache = serverCache.get(services);
  if (cache === undefined) {
    cache = new Map();
    serverCache.set(services, cache);
  }
  const hit = cache.get(issuer);
  if (hit !== undefined && Date.now() - hit.at < FLOW_MS) return hit.server;
  const server = await authServerMetadata(fetch, issuer, new URL(entryUrl).origin);
  cache.set(issuer, { server, at: Date.now() });
  return server;
}

function remember(services: AppServices, server: AuthServer): void {
  let cache = serverCache.get(services);
  if (cache === undefined) {
    cache = new Map();
    serverCache.set(services, cache);
  }
  cache.set(server.issuer, { server, at: Date.now() });
}

const fetchFor = (services: AppServices, row: McpServerRow, orgId: string | null, userId: string | null) =>
  oauthFetchFor(services, { orgId, userId, entryUrl: row.url ?? '' });

// ── the screens' view ─────────────────────────────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type ProjectNames = {
  code_projects: {
    id: string;
    name: string;
    scope: 'server' | 'org' | 'personal';
    org_id: string | null;
    owner_id: string | null;
  };
};

async function usedBy(
  db: Kysely<CoreTables>,
  serverId: string,
  who: Who,
): Promise<readonly { readonly projectId: string; readonly name: string }[]> {
  const rows = await mcpServersDb(db)
    .$extendTables<ProjectNames>()
    .selectFrom('code_mcp_project_servers as ps')
    .innerJoin('code_projects as p', 'p.id', 'ps.project_id')
    .select(['p.id', 'p.name', 'p.scope', 'p.org_id', 'p.owner_id'])
    .where('ps.server_id', '=', serverId)
    .orderBy('p.name')
    .execute();
  return rows
    .filter(
      (project) =>
        project.scope === 'server' ||
        (project.scope === 'org' && project.org_id === who.orgId) ||
        (project.scope === 'personal' && project.owner_id === who.userId),
    )
    .map((project) => ({ projectId: project.id, name: project.name }));
}

/**
 * The reader's connection of an HTTP entry (theirs, or their organisation's). Null for a stdio entry, and for an HTTP
 * entry that never asked for a sign-in and has no client set, unless `always`.
 */
export async function connectionView(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  row: McpServerRow,
  always: boolean,
): Promise<McpOAuthConnection | null> {
  if (row.transport !== 'http') return null;
  const who = whoOf(principal);
  const owner = ownerFor(row, who);
  const token = await tokenRow(db, row.id, owner);
  if (token === undefined && row.oauth_client === null && !always) return null;
  let status = token?.status ?? 'needs_sign_in';
  if (
    status === 'connected' &&
    token?.refresh_token === null &&
    token.expires_at !== null &&
    token.expires_at.getTime() <= services.now().getTime()
  )
    status = 'expired';
  return {
    serverId: row.id,
    status,
    owner: owner.kind,
    scopes: token === undefined ? [] : [...token.scopes],
    expiresAt: token?.expires_at?.toISOString() ?? null,
    connectedAt: token?.connected_at?.toISOString() ?? null,
    issuer: token?.issuer ?? null,
    registration: token?.registration ?? null,
    error: token?.error ?? null,
    usedBy: await usedBy(db, row.id, who),
    canChange: mayConnect(rightsOfWho(principal), row),
  };
}

async function httpEntry(db: Kysely<CoreTables>, principal: Principal, serverId: string): Promise<McpServerRow> {
  if (!isUuid(serverId)) throw notFound('The MCP server');
  const row = (await visibleEntries(db, whoOf(principal))).find((entry) => entry.id === serverId);
  if (row === undefined) throw notFound('The MCP server');
  if (row.transport !== 'http' || row.url === null) throw validation('Only an HTTP server signs in.');
  return row;
}

export async function getConnection(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
): Promise<McpOAuthConnection> {
  const row = await httpEntry(db, principal, serverId);
  const view = await connectionView(db, services, principal, row, true);
  if (view === null) throw validation('Only an HTTP server signs in.');
  return view;
}

export async function disconnect(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
): Promise<McpOAuthConnection> {
  const row = await httpEntry(db, principal, serverId);
  if (!mayConnect(rightsOfWho(principal), row)) throw forbidden('You may not disconnect this MCP server.');
  const owner = ownerFor(row, whoOf(principal));
  const mdb = mcpServersDb(db);
  const tokens = mdb
    .deleteFrom('code_mcp_oauth_tokens')
    .where('server_id', '=', row.id)
    .where('owner_kind', '=', owner.kind);
  await (
    owner.kind === 'person' ? tokens.where('user_id', '=', owner.userId) : tokens.where('org_id', '=', owner.orgId)
  ).execute();
  const flows = mdb
    .deleteFrom('code_mcp_oauth_flows')
    .where('server_id', '=', row.id)
    .where('owner_kind', '=', owner.kind);
  await (
    owner.kind === 'person' ? flows.where('user_id', '=', owner.userId) : flows.where('org_id', '=', owner.orgId)
  ).execute();
  return getConnection(db, services, principal, serverId);
}

// ── start and callback ────────────────────────────────────────────────────────────────────────────────────────────

export async function startOAuth(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
  body: StartMcpOAuthRequest,
  origin: string,
): Promise<McpOAuthStart> {
  const row = await httpEntry(db, principal, serverId);
  if (!mayConnect(rightsOfWho(principal), row)) throw forbidden('You may not connect this MCP server.');
  if (usesAuthorizationTemplate(row))
    throw validation('This server sends its own Authorization header: remove that header to sign in with OAuth.');
  const who = whoOf(principal);
  const owner = ownerFor(row, who);
  const blocksOrg = owner.kind === 'org' ? owner.orgId : who.orgId;
  const fetch = fetchFor(services, row, blocksOrg, who.userId);
  const token = await ensureTokenRow(db, services, row.id, owner);
  const redirectUri = `${origin.replace(/\/+$/, '')}${MCP_OAUTH_CALLBACK_PATH}`;
  let client: Client;
  let scopes: readonly string[];
  let found: Awaited<ReturnType<typeof discover>>;
  try {
    found = await discover(fetch, row.url ?? '', null);
    remember(services, found.server);
    const own = preregistered(services, row);
    scopes = own !== null && own.scopes.length > 0 ? own.scopes : found.scopes;
    client = own ?? (await register(fetch, services, found.server, redirectUri, scopes));
  } catch (error) {
    if (!(error instanceof OAuthHttpError)) throw error;
    await patchToken(db, services, token.id, { status: 'error', error: words(error.message) });
    throw validation(words(error.message));
  }
  const authorization = new URL(found.server.authorizationEndpoint);
  const entryHost = new URL(row.url ?? '').hostname;
  if (
    !['https:', 'http:'].includes(authorization.protocol) ||
    (authorization.protocol === 'http:' && authorization.hostname !== entryHost)
  )
    throw validation('The sign-in server’s page is not on https, so the app will not send you there.');
  await patchToken(db, services, token.id, {
    issuer: found.server.issuer,
    resource: found.resource,
    registration: client.registration,
    client_id: client.registration === 'dynamic' ? client.clientId : null,
    client_secret:
      client.registration === 'dynamic' && client.secret !== null
        ? sealValue(services, tokenAad(token.id, 'client'), client.secret)
        : null,
  });
  const state = randomBytes(32).toString('base64url');
  const stateHash = sha256Hex(state);
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const now = services.now();
  const expiresAt = new Date(now.getTime() + FLOW_MS);
  const mdb = mcpServersDb(db);
  await mdb.deleteFrom('code_mcp_oauth_flows').where('expires_at', '<', now).execute();
  await mdb
    .insertInto('code_mcp_oauth_flows')
    .values({
      state_hash: stateHash,
      server_id: row.id,
      owner_kind: owner.kind,
      user_id: who.userId,
      org_id: blocksOrg,
      code_verifier: sealValue(services, flowAad(stateHash), verifier),
      redirect_uri: redirectUri,
      resource: found.resource,
      issuer: found.server.issuer,
      client_id: client.clientId,
      return_to: body.returnTo ?? null,
      created_at: now,
      expires_at: expiresAt,
    })
    .execute();
  authorization.searchParams.set('response_type', 'code');
  authorization.searchParams.set('client_id', client.clientId);
  authorization.searchParams.set('redirect_uri', redirectUri);
  authorization.searchParams.set('state', state);
  authorization.searchParams.set('code_challenge', challenge);
  authorization.searchParams.set('code_challenge_method', 'S256');
  authorization.searchParams.set('resource', found.resource);
  if (scopes.length > 0) authorization.searchParams.set('scope', scopes.join(' '));
  return { authorizationUrl: authorization.href, expiresAt: expiresAt.toISOString() };
}

export interface CallbackOutcome {
  readonly ok: boolean;
  /** In words, for the page the person's browser lands on (never a token, a code or the state). */
  readonly message: string;
  readonly returnTo: string | null;
}

/** Proofs only: skip the state check (a forged callback is then accepted). Never set by the app. */
export type OAuthMutant = 'no-state-check';
const mutants = new WeakMap<AppServices, OAuthMutant>();
export function setOAuthMutant(services: AppServices, mutant: OAuthMutant | null): void {
  if (mutant === null) mutants.delete(services);
  else mutants.set(services, mutant);
}

const INVALID: CallbackOutcome = {
  ok: false,
  message:
    'This sign-in link is not valid any more (it was used, it expired, or it was not made by this app). Start the sign-in again from Settings › MCP servers.',
  returnTo: null,
};

export async function finishOAuth(services: AppServices, query: McpOAuthCallbackQuery): Promise<CallbackOutcome> {
  const db = services.db;
  const mdb = mcpServersDb(db);
  const stateHash = sha256Hex(query.state);
  let flow = await mdb
    .selectFrom('code_mcp_oauth_flows')
    .selectAll()
    .where('state_hash', '=', stateHash)
    .executeTakeFirst();
  if (flow === undefined && mutants.get(services) === 'no-state-check') {
    // MUTANT: any stored flow answers any state.
    flow = await mdb.selectFrom('code_mcp_oauth_flows').selectAll().orderBy('created_at', 'desc').executeTakeFirst();
  }
  if (flow === undefined) return INVALID;
  // One use, whatever happens next.
  await mdb.deleteFrom('code_mcp_oauth_flows').where('state_hash', '=', flow.state_hash).execute();
  const now = services.now();
  if (flow.expires_at.getTime() <= now.getTime()) return INVALID;
  const returnTo = flow.return_to;
  const row = await mdb.selectFrom('code_mcp_servers').selectAll().where('id', '=', flow.server_id).executeTakeFirst();
  if (row?.url == null) return { ...INVALID, returnTo };
  const owner: TokenOwner =
    flow.owner_kind === 'org' && flow.org_id !== null
      ? { kind: 'org', orgId: flow.org_id }
      : { kind: 'person', userId: flow.user_id };
  // Still the same entry and owner the flow was made for.
  if (
    (row.level === 'org') !== (owner.kind === 'org') ||
    (owner.kind === 'org' && row.org_id !== owner.orgId) ||
    (row.level === 'personal' && row.owner_id !== flow.user_id)
  )
    return { ...INVALID, returnTo };
  const token = await ensureTokenRow(db, services, row.id, owner);
  if (query.error !== undefined) {
    const message = words(
      `The sign-in server refused: ${query.error}${query.error_description === undefined ? '' : ` (${query.error_description})`}`,
    );
    await patchToken(db, services, token.id, { status: 'error', error: message });
    return { ok: false, message, returnTo };
  }
  if (query.code === undefined) return { ...INVALID, returnTo };
  const verifier = openValue(services, flowAad(flow.state_hash), flow.code_verifier);
  const client = clientOf(services, row, token);
  if (verifier === null || client?.clientId !== flow.client_id || flow.issuer === null)
    return {
      ok: false,
      message: 'A newer sign-in was started for this server: finish that one, or start again.',
      returnTo,
    };
  const fetch = fetchFor(services, row, flow.org_id, flow.user_id);
  try {
    const server = await authServerFor(services, fetch, flow.issuer, row.url);
    const answer = await tokenRequest(fetch, server, client, {
      grant_type: 'authorization_code',
      code: query.code,
      redirect_uri: flow.redirect_uri,
      code_verifier: verifier,
      ...(flow.resource === null ? {} : { resource: flow.resource }),
    });
    if (!answer.ok) {
      await patchToken(db, services, token.id, { status: 'error', error: answer.message });
      return { ok: false, message: answer.message, returnTo };
    }
    await storeTokens(db, services, token, answer.tokens, false);
    await patchToken(db, services, token.id, { connected_at: now });
    return { ok: true, message: `Signed in to ${row.title}. You can close this window.`, returnTo };
  } catch (error) {
    if (!(error instanceof OAuthHttpError)) throw error;
    const message = words(error.message);
    await patchToken(db, services, token.id, { status: 'error', error: message });
    return { ok: false, message, returnTo };
  }
}

// ── use by a session's exchange ───────────────────────────────────────────────────────────────────────────────────

export type Bearer =
  | { readonly kind: 'none' }
  | { readonly kind: 'token'; readonly token: string; readonly refreshed: boolean }
  | { readonly kind: 'refused'; readonly message: string };

const SIGN_IN_AGAIN = (title: string) =>
  `${title} needs you to sign in again: open Settings › MCP servers and choose Connect.`;
const SIGN_IN = (title: string) => `${title} needs a sign-in: open Settings › MCP servers and choose Connect.`;

const refreshing = new Map<string, Promise<Bearer>>();

/** One refresh per token row at a time; its outcome stored on the row. */
function refreshOnce(services: AppServices, row: McpServerRow, token: McpTokenRow, who: Who): Promise<Bearer> {
  let running = refreshing.get(token.id);
  if (running === undefined) {
    running = refresh(services, row, token, who).finally(() => refreshing.delete(token.id));
    refreshing.set(token.id, running);
  }
  return running;
}

async function refresh(services: AppServices, row: McpServerRow, token: McpTokenRow, who: Who): Promise<Bearer> {
  const db = services.db;
  const refreshToken = openValue(services, tokenAad(token.id, 'refresh'), token.refresh_token);
  const client = clientOf(services, row, token);
  if (refreshToken === null || client === null || token.issuer === null) {
    await signedOut(db, services, token.id, token.refresh_token === null ? 'expired' : 'needs_sign_in', null);
    return { kind: 'refused', message: SIGN_IN_AGAIN(row.title) };
  }
  HELD_SECRETS.add(refreshToken, TOKEN_MARKER);
  const fetch = fetchFor(services, row, token.owner_kind === 'org' ? token.org_id : who.orgId, who.userId);
  try {
    const server = await authServerFor(services, fetch, token.issuer, row.url ?? '');
    const answer = await tokenRequest(fetch, server, client, {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      ...(token.resource === null ? {} : { resource: token.resource }),
    });
    if (answer.ok) {
      return { kind: 'token', token: await storeTokens(db, services, token, answer.tokens, true), refreshed: true };
    }
    if (['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(answer.error)) {
      await signedOut(db, services, token.id, 'needs_sign_in', 'The sign-in was revoked or ran out: connect again.');
      return { kind: 'refused', message: SIGN_IN_AGAIN(row.title) };
    }
    await signedOut(db, services, token.id, 'error', answer.message);
    return { kind: 'refused', message: `${row.title}: ${answer.message}` };
  } catch (error) {
    if (!(error instanceof OAuthHttpError)) throw error;
    await signedOut(db, services, token.id, 'error', words(error.message));
    return { kind: 'refused', message: `${row.title}: ${words(error.message)}` };
  }
}

/** Whether a stored sign-in was made for the entry's CURRENT address (the resource's origin is the entry's). */
export function boundToEntry(token: Pick<McpTokenRow, 'resource'>, row: Pick<McpServerRow, 'url'>): boolean {
  if (token.resource === null || row.url === null || !URL.canParse(token.resource) || !URL.canParse(row.url))
    return false;
  return new URL(token.resource).origin === new URL(row.url).origin;
}

/** The bearer token for one exchange with an HTTP entry: none (no sign-in in play), a token, or why not. */
export async function bearerFor(services: AppServices, row: McpServerRow, who: Who): Promise<Bearer> {
  if (row.transport !== 'http' || usesAuthorizationTemplate(row)) return { kind: 'none' };
  const token = await tokenRow(services.db, row.id, ownerFor(row, who));
  if (token === undefined || (token.access_token === null && token.refresh_token === null)) return { kind: 'none' };
  // A token goes only to the resource it was minted for (RFC 8707): an entry whose address moved to another origin
  // since the sign-in needs a new one, never the old token sent to the new host.
  if (!boundToEntry(token, row)) {
    await signedOut(services.db, services, token.id, 'needs_sign_in', 'The server’s address changed: connect again.');
    return { kind: 'refused', message: SIGN_IN_AGAIN(row.title) };
  }
  const access = openValue(services, tokenAad(token.id, 'access'), token.access_token);
  const ending = token.expires_at !== null && token.expires_at.getTime() - services.now().getTime() <= REFRESH_AHEAD_MS;
  if (access !== null && !ending) {
    HELD_SECRETS.add(access, TOKEN_MARKER);
    return { kind: 'token', token: access, refreshed: false };
  }
  if (token.refresh_token !== null) return refreshOnce(services, row, token, who);
  await signedOut(
    services.db,
    services,
    token.id,
    'expired',
    'The sign-in ran out and cannot be renewed: connect again.',
  );
  return { kind: 'refused', message: SIGN_IN_AGAIN(row.title) };
}

/**
 * The server answered 401. With a token that was not just refreshed: refreshed once (the caller retries with it).
 * Otherwise: the connection needs a sign-in (recorded, so the screens offer Connect) and the call is refused.
 */
export async function afterUnauthorized(
  services: AppServices,
  row: McpServerRow,
  who: Who,
  sent: Bearer,
): Promise<Bearer> {
  const owner = ownerFor(row, who);
  if (sent.kind === 'token' && !sent.refreshed) {
    const token = await tokenRow(services.db, row.id, owner);
    if (token?.refresh_token != null) return refreshOnce(services, row, token, who);
  }
  const token = await ensureTokenRow(services.db, services, row.id, owner);
  await signedOut(
    services.db,
    services,
    token.id,
    'needs_sign_in',
    sent.kind === 'token' ? 'The server refused the sign-in: connect again.' : null,
  );
  return { kind: 'refused', message: sent.kind === 'token' ? SIGN_IN_AGAIN(row.title) : SIGN_IN(row.title) };
}
