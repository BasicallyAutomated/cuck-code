/**
 * Outside MCP servers a code session can use (tool tier 3, A5.3; DESIGN § One agent runtime › tier 3): a REGISTRY of
 * known servers at hub, organisation and personal level, an organisation's ALLOWLIST of the ones its projects may
 * use, and each project's ENABLED servers.
 *
 * Rules the server enforces (the client only hides buttons):
 *  - a hub entry is written with `server.manage`, an organisation's with `org.manage`, a personal one by its owner;
 *    another organisation's entries are never listed and can never be enabled;
 *  - an organisation project may enable only a server on its organisation's allowlist (a hub entry or the
 *    organisation's own); a personal project a hub entry or its owner's own; a server project a hub entry only. The
 *    rule is checked again at every tool call, so taking a server off the allowlist stops it at once;
 *  - a stdio server runs inside the project's sandbox, an HTTP server is reached from inside the sandbox through its
 *    egress proxy; neither ever runs in the server's own process. The hosts an entry declares are opened on the
 *    proxy for projects that enable it, and nothing else;
 *  - every tool call goes through the session's permission mode and the reviewer like any other tool; only tools
 *    named in `readOnlyTools` (by whoever registered the server, never the server itself) run without asking;
 *  - an imported project's `.mcp.json` is a SUGGESTION: listed, never connected by itself;
 *  - an entry's CREDENTIALS (secrets mapped to a stdio entry's environment or an HTTP entry's headers) and its OAuth
 *    sign-in are stored encrypted, per entry level (see § credentials and sign-in below); no read shape, log,
 *    transcript or model input ever holds a value.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type McpServerLevel = 'hub' | 'org' | 'personal';
export const MCP_SERVER_LEVELS = ['hub', 'org', 'personal'] as const satisfies readonly McpServerLevel[];

export type McpServerTransport = 'stdio' | 'http';
export const MCP_SERVER_TRANSPORTS = ['stdio', 'http'] as const satisfies readonly McpServerTransport[];

/** A registry name: lower-case letters, digits and hyphens, what a session's tools call the server. */
export const MCP_SERVER_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_MCP_SERVER_NAME = 48;
/** At most this many declared hosts, arguments and read-only tools per entry. */
export const MAX_MCP_SERVER_HOSTS = 32;
export const MAX_MCP_SERVER_ARGS = 32;
export const MAX_MCP_READ_ONLY_TOOLS = 64;

/** Whether `value` is an MCP server address: https, or http (the sandbox's network decides which hosts open). */
export function isMcpServerUrl(value: string): boolean {
  return value.length <= 2_000 && URL.canParse(value) && ['https:', 'http:'].includes(new URL(value).protocol);
}

export interface McpServerEntry {
  readonly id: Id;
  readonly level: McpServerLevel;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly transport: McpServerTransport;
  /** stdio: the program, run in the project's sandbox from the project's root; null for http. */
  readonly command: string | null;
  readonly args: readonly string[];
  /** http: the server's address (https, or http on a named host); null for stdio. */
  readonly url: string | null;
  /** The hosts the server may reach through the egress proxy (`api.example.com`, `*.example.com`). */
  readonly hosts: readonly string[];
  /** Tools that only read, named by whoever registered it: they run without asking. */
  readonly readOnlyTools: readonly string[];
  readonly updatedAt: IsoTimestamp;
  /** Whether the reader may change or delete it. */
  readonly canChange: boolean;
}

export interface McpAllowlist {
  /** The current organisation, or null when none is selected (no allowlist then). */
  readonly orgId: Id | null;
  /** The registry entries its projects may use. */
  readonly serverIds: readonly Id[];
  readonly canChange: boolean;
}

export interface McpRegistry {
  /** Every entry this person sees: the hub's, the current organisation's and their own. */
  readonly entries: readonly McpServerEntry[];
  /** Which levels this person may add entries to. */
  readonly canWrite: Readonly<Record<McpServerLevel, boolean>>;
  readonly allowlist: McpAllowlist;
}

export interface SaveMcpServerRequest {
  readonly level: McpServerLevel;
  readonly name: string;
  readonly title: string;
  readonly description?: string;
  readonly transport: McpServerTransport;
  readonly command?: string | null;
  readonly args?: readonly string[];
  readonly url?: string | null;
  readonly hosts?: readonly string[];
  readonly readOnlyTools?: readonly string[];
}

/** A change to an entry (its level and name stay). */
export interface McpServerPatch {
  readonly title?: string;
  readonly description?: string;
  readonly command?: string | null;
  readonly args?: readonly string[];
  readonly url?: string | null;
  readonly hosts?: readonly string[];
  readonly readOnlyTools?: readonly string[];
}

export interface UpdateMcpAllowlistRequest {
  /** The whole list (a replace): hub entries and the organisation's own only. */
  readonly serverIds: readonly Id[];
}

export interface McpServerGone {
  readonly id: Id;
  readonly deleted: true;
}

/** Why a server cannot be used in a project (null: it can). */
export type McpServerBlockedReason = 'not-allowlisted' | 'not-this-level' | 'network-off';

export interface ProjectMcpServer {
  readonly entry: McpServerEntry;
  readonly enabled: boolean;
  /** Null when sessions may use it; otherwise why not (an enabled one that is no longer allowed is not offered). */
  readonly blocked: McpServerBlockedReason | null;
}

/** A server named in the project's own `.mcp.json` (an imported project's): a suggestion, never connected. */
export interface McpServerSuggestion {
  readonly name: string;
  readonly transport: McpServerTransport;
  readonly command: string | null;
  readonly args: readonly string[];
  readonly url: string | null;
  /** Where it was read (`.mcp.json`). */
  readonly source: string;
  /** A visible registry entry has this name already. */
  readonly registered: boolean;
}

export interface ProjectMcpServers {
  readonly servers: readonly ProjectMcpServer[];
  readonly suggestions: readonly McpServerSuggestion[];
  /** Whether the reader may enable and disable servers here (whoever manages the project). */
  readonly canChange: boolean;
  /** The project's network setting is off: no declared host can be reached (stdio servers still run). */
  readonly networkOff: boolean;
}

export interface SetProjectMcpServerRequest {
  readonly enabled: boolean;
}

// ── credentials and sign-in (D9, D10) ─────────────────────────────────────────────────────────────────────────────
//
// An entry's credentials: SECRETS stored encrypted with the app secret (`code_mcp_secrets`), which a stdio entry gets
// as environment variables (`env`, each a variable name mapped to a secret) and an HTTP entry as request headers
// (`headers`, each a template naming secrets as `{{secret:NAME}}`). A hub entry holds hub secrets (written with
// `server.manage`), an organisation entry its organisation's (`org.manage`), a personal entry its owner's.
//
// A remote (HTTP) entry may also need OAuth (the MCP authorization spec): its server answers 401 with a
// WWW-Authenticate naming its protected-resource metadata (RFC 9728) → the authorization server's metadata (RFC 8414)
// → dynamic client registration (RFC 7591), or the pre-registered client below → PKCE S256 with the `resource`
// parameter (RFC 8707). The flow runs on the app: its redirect URI is MCP_OAUTH_CALLBACK_PATH on the app's own origin.
// Tokens are stored encrypted (`code_mcp_oauth_tokens`) per PERSON for a personal or hub entry (each person signs in
// for themselves) and per ORGANISATION for an organisation entry (one sign-in serves its projects), refreshed before a
// call when they are about to expire and once more on a 401.
//
// No value ever leaves the engine: not in any answer below (names and states only), not to the model, a transcript, a
// log or the UI after saving; a tool result that contains a stored value has it redacted (`[secret:NAME]`).

/** A secret's name: what `env` mappings and header templates name it by (`API_TOKEN`). */
export const MCP_SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
/** At most this many secrets, environment mappings and header templates per entry; a value's largest size. */
export const MAX_MCP_SECRETS = 32;
export const MAX_MCP_SECRET_BYTES = 16 * 1024;
/** An environment variable a stdio entry may be given (not the sandbox's own `CC_` names). */
export const MCP_ENV_NAME_PATTERN = /^(?!CC_)[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** An HTTP header name (RFC 9110 token). */
export const MCP_HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;
/** Headers a template may not set: the transport's own, and the one OAuth sets (an entry uses OAuth or an Authorization template, never both). */
export const MCP_RESERVED_HEADERS = [
  'host',
  'content-length',
  'content-type',
  'transfer-encoding',
  'connection',
  'mcp-session-id',
  'mcp-protocol-version',
] as const;
/** A secret named in a header template: `Bearer {{secret:API_TOKEN}}`. */
export const MCP_SECRET_PLACEHOLDER = /\{\{secret:([A-Z][A-Z0-9_]{0,63})\}\}/g;

/** The secret names a header template uses, in order of first use. */
export function mcpTemplateSecrets(template: string): readonly string[] {
  const names: string[] = [];
  for (const match of template.matchAll(MCP_SECRET_PLACEHOLDER)) {
    const name = match[1] ?? '';
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** Who holds a set of credentials: the hub (server-wide), an organisation, or one person. */
export type McpCredentialOwner = 'hub' | 'org' | 'person';

/** A stored secret: its name and when it was set. Never its value, its length or a hint. */
export interface McpSecretView {
  readonly name: string;
  readonly updatedAt: IsoTimestamp;
}

/** A stdio entry's environment variable, given the value of a secret. */
export interface McpEnvMapping {
  readonly name: string;
  readonly secret: string;
}

/** An HTTP entry's header, its value a template whose `{{secret:NAME}}` parts are replaced at each request. */
export interface McpHeaderTemplate {
  readonly name: string;
  readonly template: string;
}

/** A client registered by hand at the authorization server (when it offers no dynamic registration). */
export interface McpOAuthClientView {
  readonly clientId: string;
  /** A client secret is stored (it is never answered). */
  readonly hasSecret: boolean;
  /** Scopes to ask for (empty: what the server's metadata names). */
  readonly scopes: readonly string[];
}

/** A connection's state: signed in, the token expired and could not be refreshed, never signed in, or failing. */
export const MCP_CONNECTION_STATUSES = ['connected', 'expired', 'needs_sign_in', 'error'] as const;
export type McpConnectionStatus = (typeof MCP_CONNECTION_STATUSES)[number];

/** The OAuth connection of one entry for the reader (theirs for a personal or hub entry, their organisation's otherwise). */
export interface McpOAuthConnection {
  readonly serverId: Id;
  readonly status: McpConnectionStatus;
  /** Whose tokens these are: a person's (personal and hub entries) or the organisation's (organisation entries). */
  readonly owner: 'person' | 'org';
  /** Granted scopes (empty until connected). */
  readonly scopes: readonly string[];
  /** When the access token expires (null: not connected, or the server gave no lifetime). */
  readonly expiresAt: IsoTimestamp | null;
  readonly connectedAt: IsoTimestamp | null;
  /** The authorization server's issuer, once discovered. */
  readonly issuer: string | null;
  /** How the client was registered there: dynamically (RFC 7591) or by hand; null before the first sign-in. */
  readonly registration: 'dynamic' | 'preregistered' | null;
  /** What went wrong (status `error`, or the last refresh), in words; never a token or a secret. */
  readonly error: string | null;
  /** The projects that use the entry and that the reader can see (for "which projects use it"). */
  readonly usedBy: readonly { readonly projectId: Id; readonly name: string }[];
  /** The reader may connect, reconnect and disconnect it (the entry's owner, or `org.manage` for an organisation entry). */
  readonly canChange: boolean;
}

/** What GET /v1/mcp-servers/:serverId/credentials answers: names and states only, never a value. */
export interface McpServerCredentials {
  readonly serverId: Id;
  readonly owner: McpCredentialOwner;
  readonly secrets: readonly McpSecretView[];
  /** stdio entries (empty for http). */
  readonly env: readonly McpEnvMapping[];
  /** http entries (empty for stdio). */
  readonly headers: readonly McpHeaderTemplate[];
  /** http entries: the hand-registered client, or null (dynamic registration). */
  readonly oauthClient: McpOAuthClientView | null;
  /** http entries that have asked for OAuth (or have a client set); null otherwise. */
  readonly oauth: McpOAuthConnection | null;
  /** Secrets a mapping or template names that are not stored (the entry fails to start until they are). */
  readonly missing: readonly string[];
  /** The reader may change them (whoever may change the entry). */
  readonly canChange: boolean;
}

/**
 * PATCH /v1/mcp-servers/:serverId/credentials: the environment mappings (stdio), header templates and hand-registered
 * client (http), each a whole replace when given. A mapping or template may name a secret not stored yet (it is
 * then listed in `missing`). `oauthClient: null` removes the client (and its stored secret).
 */
export interface UpdateMcpServerCredentialsRequest {
  readonly env?: readonly McpEnvMapping[];
  readonly headers?: readonly McpHeaderTemplate[];
  readonly oauthClient?: {
    readonly clientId: string;
    /** Write-only; absent keeps the stored one, `null` removes it. */
    readonly clientSecret?: string | null;
    readonly scopes?: readonly string[];
  } | null;
}

/** POST /v1/mcp-servers/:serverId/secrets: set (create or replace) one secret. The value is never answered back. */
export interface SetMcpServerSecretRequest {
  readonly name: string;
  readonly value: string;
}

/** POST /v1/mcp-servers/:serverId/oauth/start: begin a sign-in for the reader (or their organisation). */
export interface StartMcpOAuthRequest {
  /** An app path to return to when the sign-in ends (a path on the app's own origin, never a full URL). */
  readonly returnTo?: string;
}

/** Where to send the person: the authorization server's page, with PKCE and `state` (10 minutes, one use). */
export interface McpOAuthStart {
  readonly authorizationUrl: string;
  readonly expiresAt: IsoTimestamp;
}

/**
 * The OAuth redirect URI's path on the app's own origin (`<origin>/v1/mcp-servers/oauth/callback`). It is a plain GET
 * route, not one of the JSON endpoints below: the authorization server sends the person's browser there with
 * `McpOAuthCallbackQuery`; the engine checks `state` (its hash names a stored, unexpired flow), exchanges the code with
 * the flow's PKCE verifier and `resource`, stores the tokens, and answers a page that says how it went and returns to
 * the flow's `returnTo`.
 */
export const MCP_OAUTH_CALLBACK_PATH = '/v1/mcp-servers/oauth/callback';

/** The callback's query (RFC 6749 § 4.1.2): `code` and `state`, or `error` (and its description) and `state`. */
export interface McpOAuthCallbackQuery {
  readonly state: string;
  readonly code?: string;
  readonly error?: string;
  readonly error_description?: string;
}

// @gen:types

export const mcpServersApi = defineApi({
  endpoints: {
    getMcpRegistry: endpoint.get('/v1/mcp-servers').returns<McpRegistry>(),
    createMcpServer: endpoint.post('/v1/mcp-servers').body<SaveMcpServerRequest>().returns<McpServerEntry>(),
    updateMcpServer: endpoint.patch('/v1/mcp-servers/:serverId').body<McpServerPatch>().returns<McpServerEntry>(),
    deleteMcpServer: endpoint.delete('/v1/mcp-servers/:serverId').returns<McpServerGone>(),
    updateMcpAllowlist: endpoint
      .post('/v1/mcp-servers/allowlist')
      .body<UpdateMcpAllowlistRequest>()
      .returns<McpAllowlist>(),
    listProjectMcpServers: endpoint.get('/v1/code/projects/:projectId/mcp-servers').returns<ProjectMcpServers>(),
    setProjectMcpServer: endpoint
      .patch('/v1/code/projects/:projectId/mcp-servers/:serverId')
      .body<SetProjectMcpServerRequest>()
      .returns<ProjectMcpServers>(),
    getMcpServerCredentials: endpoint.get('/v1/mcp-servers/:serverId/credentials').returns<McpServerCredentials>(),
    updateMcpServerCredentials: endpoint
      .patch('/v1/mcp-servers/:serverId/credentials')
      .body<UpdateMcpServerCredentialsRequest>()
      .returns<McpServerCredentials>(),
    setMcpServerSecret: endpoint
      .post('/v1/mcp-servers/:serverId/secrets')
      .body<SetMcpServerSecretRequest>()
      .returns<McpServerCredentials>(),
    deleteMcpServerSecret: endpoint
      .delete('/v1/mcp-servers/:serverId/secrets/:secretName')
      .returns<McpServerCredentials>(),
    startMcpOAuth: endpoint
      .post('/v1/mcp-servers/:serverId/oauth/start')
      .body<StartMcpOAuthRequest>()
      .returns<McpOAuthStart>(),
    getMcpConnection: endpoint.get('/v1/mcp-servers/:serverId/connection').returns<McpOAuthConnection>(),
    disconnectMcpServer: endpoint.delete('/v1/mcp-servers/:serverId/connection').returns<McpOAuthConnection>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getMcpRegistry: (options?: RequestOptions) => request('getMcpRegistry', {}, options),
    createMcpServer: (body: SaveMcpServerRequest, options?: RequestOptions) =>
      request('createMcpServer', { body }, options),
    updateMcpServer: (serverId: Id, body: McpServerPatch, options?: RequestOptions) =>
      request('updateMcpServer', { path: { serverId }, body }, options),
    deleteMcpServer: (serverId: Id, options?: RequestOptions) =>
      request('deleteMcpServer', { path: { serverId } }, options),
    updateMcpAllowlist: (body: UpdateMcpAllowlistRequest, options?: RequestOptions) =>
      request('updateMcpAllowlist', { body }, options),
    listProjectMcpServers: (projectId: Id, options?: RequestOptions) =>
      request('listProjectMcpServers', { path: { projectId } }, options),
    setProjectMcpServer: (projectId: Id, serverId: Id, body: SetProjectMcpServerRequest, options?: RequestOptions) =>
      request('setProjectMcpServer', { path: { projectId, serverId }, body }, options),
    getMcpServerCredentials: (serverId: Id, options?: RequestOptions) =>
      request('getMcpServerCredentials', { path: { serverId } }, options),
    updateMcpServerCredentials: (serverId: Id, body: UpdateMcpServerCredentialsRequest, options?: RequestOptions) =>
      request('updateMcpServerCredentials', { path: { serverId }, body }, options),
    setMcpServerSecret: (serverId: Id, body: SetMcpServerSecretRequest, options?: RequestOptions) =>
      request('setMcpServerSecret', { path: { serverId }, body }, options),
    deleteMcpServerSecret: (serverId: Id, secretName: string, options?: RequestOptions) =>
      request('deleteMcpServerSecret', { path: { serverId, secretName } }, options),
    startMcpOAuth: (serverId: Id, body: StartMcpOAuthRequest, options?: RequestOptions) =>
      request('startMcpOAuth', { path: { serverId }, body }, options),
    getMcpConnection: (serverId: Id, options?: RequestOptions) =>
      request('getMcpConnection', { path: { serverId } }, options),
    disconnectMcpServer: (serverId: Id, options?: RequestOptions) =>
      request('disconnectMcpServer', { path: { serverId } }, options),
    // @gen:client
  }),
});
