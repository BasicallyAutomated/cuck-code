/**
 * The web search provider setting (org-wide, `org.manage`): which service the agent's `web_search` asks.
 *
 *   none        no web search.
 *   searxng     a SearXNG instance (its JSON API); off until an address is saved.
 *   brave       Brave Search; the API key is sealed in the table (AES-256-GCM, AAD `<org>/web-search/brave`) and only
 *               its hint is ever read back.
 *   autohub     the linked AutoHUB's own `search_internet` over the hub-tools link (./hub-search.ts).
 *
 * Resolution (`resolveSearchProvider`): a saved row wins; with no row the operator's environment
 * (`WEB_SEARCH_SEARXNG_URL` / `WEB_SEARCH_BRAVE_KEY`) decides, so an install that never saved a setting behaves as before.
 * Page reads are not part of this: they always use the app's own safe fetch.
 */
import type { Kysely } from 'kysely';
import type {
  UpdateWebSearchSettingRequest,
  WebSearchProviderKind,
  WebSearchSettingView,
  WebSearchTestResult,
} from '../../../src/api/contract/index.ts';
import { can, requirePermission, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { WebAccessError, webSearch, type SearchProvider } from '../../core/net/web-search.ts';
import { open, seal } from '../../core/secrets/index.ts';
import { MANAGE_PERMISSION, sealingKey } from '../accounts/context.ts';
import { autohubProvider, hubHostOf } from './hub-search.ts';
import { governanceDb } from './repo.ts';
import { governedWebPorts } from './web-ports.ts';
import { searchProviderFromEnv } from './web-env.ts';

const aad = (orgId: string): string => `${orgId}/web-search/brave`;

interface Stored {
  readonly provider: WebSearchProviderKind;
  readonly searxngUrl: string | null;
  readonly braveSealed: string | null;
  readonly braveHint: string | null;
  readonly updatedAt: Date;
}

async function loadStored(db: Kysely<CoreTables>, orgId: string | null): Promise<Stored | null> {
  if (orgId === null || !isUuid(orgId)) return null;
  const row = await governanceDb(db)
    .selectFrom('web_search_settings')
    .selectAll()
    .where('org_id', '=', orgId)
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        provider: row.provider,
        searxngUrl: row.searxng_url,
        braveSealed: row.brave_sealed,
        braveHint: row.brave_hint,
        updatedAt: row.updated_at,
      };
}

function envKind(env: NodeJS.ProcessEnv): WebSearchProviderKind {
  return searchProviderFromEnv(env)?.kind === 'searxng'
    ? 'searxng'
    : searchProviderFromEnv(env) === null
      ? 'none'
      : 'brave';
}

/** The provider in force for an organisation (null: no web search). Never throws on a bad stored value. */
export async function resolveSearchProvider(
  services: AppServices,
  orgId: string | null,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SearchProvider | null> {
  const stored = await loadStored(services.db, orgId);
  if (stored === null) return searchProviderFromEnv(env);
  switch (stored.provider) {
    case 'none':
      return null;
    case 'searxng':
      return stored.searxngUrl === null ? null : { kind: 'searxng', url: stored.searxngUrl };
    case 'brave': {
      if (stored.braveSealed === null || orgId === null) return null;
      try {
        return { kind: 'brave', apiKey: open(sealingKey(services), aad(orgId), stored.braveSealed) };
      } catch {
        return null;
      }
    }
    case 'autohub':
      return autohubProvider(services);
  }
}

export async function webSearchView(
  services: AppServices,
  principal: Principal,
  env: NodeJS.ProcessEnv = process.env,
): Promise<WebSearchSettingView> {
  const orgId = principal.org?.id ?? null;
  const stored = await loadStored(services.db, orgId);
  const hubLinked = (await hubHostOf(services)) !== null;
  const canChange = can(principal, MANAGE_PERMISSION);
  if (stored === null) {
    const fromEnv = searchProviderFromEnv(env);
    return {
      provider: envKind(env),
      source: fromEnv === null ? 'default' : 'environment',
      searxngUrl: fromEnv?.kind === 'searxng' ? fromEnv.url : null,
      braveKeyHint: null,
      hubLinked,
      updatedAt: null,
      canChange,
    };
  }
  return {
    provider: stored.provider,
    source: 'saved',
    searxngUrl: stored.searxngUrl,
    braveKeyHint: stored.braveHint,
    hubLinked,
    updatedAt: stored.updatedAt.toISOString(),
    canChange,
  };
}

function checkedUrl(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const value = raw.trim();
  if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol))
    throw validation('The SearXNG address must be an http or https address.');
  return value.replace(/\/+$/, '');
}

export async function setWebSearch(
  services: AppServices,
  principal: Principal,
  request: UpdateWebSearchSettingRequest,
  now: Date,
): Promise<WebSearchSettingView> {
  requirePermission(principal, MANAGE_PERMISSION);
  const orgId = principal.org?.id;
  if (orgId === undefined) throw validation('Pick an organisation first.');
  const before = await loadStored(services.db, orgId);
  const searxngUrl = request.searxngUrl === undefined ? (before?.searxngUrl ?? null) : checkedUrl(request.searxngUrl);
  if (request.provider === 'searxng' && searxngUrl === null) throw validation('Enter the SearXNG address first.');
  let braveSealed = before?.braveSealed ?? null;
  let braveHint = before?.braveHint ?? null;
  if (request.braveKey === null) {
    braveSealed = null;
    braveHint = null;
  } else if (request.braveKey !== undefined) {
    const key = request.braveKey.trim();
    braveSealed = seal(sealingKey(services), aad(orgId), key);
    braveHint = `…${key.slice(-4)}`;
  }
  if (request.provider === 'brave' && braveSealed === null) throw validation('Enter the Brave Search API key first.');
  const values = {
    provider: request.provider,
    searxng_url: searxngUrl,
    brave_sealed: braveSealed,
    brave_hint: braveHint,
    updated_by: principal.userId,
    updated_at: now,
  };
  await governanceDb(services.db)
    .insertInto('web_search_settings')
    .values({ org_id: orgId, ...values })
    .onConflict((oc) => oc.column('org_id').doUpdateSet(values))
    .execute();
  return webSearchView(services, principal);
}

/** One real search ("test") through the provider in force, under the same blocks and trail as the agent's. */
export async function testWebSearch(
  services: AppServices,
  principal: Principal,
  now: Date,
): Promise<WebSearchTestResult> {
  requirePermission(principal, MANAGE_PERMISSION);
  const provider = await resolveSearchProvider(services, principal.org?.id ?? null);
  if (provider === null) return { outcome: 'none', results: 0 };
  const ports = governedWebPorts(services, principal);
  try {
    const found = await webSearch(
      { provider, trail: ports.trail, blocks: ports.blocks, hubHosts: [], now: () => now.getTime() },
      'test',
      { sessionId: null, limit: 5 },
    );
    return { outcome: 'ok', results: found.results.length };
  } catch (error) {
    if (!(error instanceof WebAccessError)) return { outcome: 'failed', results: 0 };
    switch (error.code) {
      case 'blocked':
        return { outcome: 'blocked', results: 0 };
      case 'not_linked':
        return { outcome: 'not-linked', results: 0 };
      case 'not_granted':
        return { outcome: 'not-granted', results: 0 };
      case 'no_provider':
        return { outcome: 'none', results: 0 };
      default:
        return {
          outcome:
            provider.kind === 'delegated' ? 'failed' : /answered \d/.test(error.message) ? 'failed' : 'unreachable',
          results: 0,
        };
    }
  }
}
