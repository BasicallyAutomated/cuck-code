/**
 * The public API's scopes: what an API key, an OAuth app or an installed integration may read or do. ONE list, shared
 * by the developers API (keys and OAuth apps, ./developers.ts), the integrations directory (what an integration asks
 * for, ./integrations.ts) and the consent screens that show them. A scope's title and description are copy
 * (`platform.scopes.<key>`).
 *
 * The backend enforces them: every public endpoint names the scope it needs, a token without it is refused
 * `forbidden`. Never widen a scope's meaning after release; add a new one.
 */

export const API_SCOPES = [
  'profile:read',
  'conversations:read',
  'conversations:write',
  'messages:read',
  'messages:write',
  'files:read',
  'files:write',
  'documents:read',
  'documents:write',
  'apps:read',
  'apps:write',
  'webhooks:manage',
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

/** `read` sees, `write` changes; a sensitive scope is called out on consent screens. */
export interface ApiScopeSpec {
  readonly scope: ApiScope;
  /** The copy key's last segment (`platform.scopes.conversationsRead`). */
  readonly key: string;
  /** What it is about (the pickers group by it). */
  readonly resource: 'profile' | 'conversations' | 'messages' | 'files' | 'documents' | 'apps' | 'webhooks';
  readonly access: 'read' | 'write';
  /** Reaches private content or acts for the person: consent screens mark it. */
  readonly sensitive: boolean;
}

export const API_SCOPE_SPECS = [
  { scope: 'profile:read', key: 'profileRead', resource: 'profile', access: 'read', sensitive: false },
  { scope: 'conversations:read', key: 'conversationsRead', resource: 'conversations', access: 'read', sensitive: true },
  {
    scope: 'conversations:write',
    key: 'conversationsWrite',
    resource: 'conversations',
    access: 'write',
    sensitive: true,
  },
  { scope: 'messages:read', key: 'messagesRead', resource: 'messages', access: 'read', sensitive: true },
  { scope: 'messages:write', key: 'messagesWrite', resource: 'messages', access: 'write', sensitive: true },
  { scope: 'files:read', key: 'filesRead', resource: 'files', access: 'read', sensitive: true },
  { scope: 'files:write', key: 'filesWrite', resource: 'files', access: 'write', sensitive: false },
  { scope: 'documents:read', key: 'documentsRead', resource: 'documents', access: 'read', sensitive: true },
  { scope: 'documents:write', key: 'documentsWrite', resource: 'documents', access: 'write', sensitive: false },
  { scope: 'apps:read', key: 'appsRead', resource: 'apps', access: 'read', sensitive: false },
  { scope: 'apps:write', key: 'appsWrite', resource: 'apps', access: 'write', sensitive: false },
  { scope: 'webhooks:manage', key: 'webhooksManage', resource: 'webhooks', access: 'write', sensitive: false },
] as const satisfies readonly ApiScopeSpec[];

const BY_SCOPE: ReadonlyMap<string, ApiScopeSpec> = new Map(API_SCOPE_SPECS.map((entry) => [entry.scope, entry]));

export const isApiScope = (value: unknown): value is ApiScope => typeof value === 'string' && BY_SCOPE.has(value);

/** The spec of a scope (every ApiScope has one: tests/unit/plugins/catalogs.test.ts › every scope and permission). */
export function apiScopeSpec(scope: ApiScope): ApiScopeSpec {
  return BY_SCOPE.get(scope) as ApiScopeSpec;
}
