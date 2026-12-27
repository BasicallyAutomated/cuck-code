/** The operator's web search provider from the environment (the default until a setting is saved). */
import type { SearchProvider } from '../../core/net/web-search.ts';

export function searchProviderFromEnv(env: NodeJS.ProcessEnv = process.env): SearchProvider | null {
  const searxng = env['WEB_SEARCH_SEARXNG_URL'] ?? '';
  if (searxng !== '') return { kind: 'searxng', url: searxng };
  const brave = env['WEB_SEARCH_BRAVE_KEY'] ?? '';
  return brave === '' ? null : { kind: 'brave', apiKey: brave };
}
