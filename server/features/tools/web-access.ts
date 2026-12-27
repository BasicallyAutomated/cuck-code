/**
 * `WebAccess` for the agent runtime's `web` tools (A2.13), over `core/net/web-search.ts`: the operator's provider, the
 * SSRF-safe fetch, the untrusted envelope and the egress trail. A refusal or a failure is returned as text the tool
 * hands the model (never a thrown error that would end the turn); the trail is written inside `web-search.ts`.
 */
import type { WebAccess } from '@cuckcode/agent-runtime/tools';
import { readWebPage, WebAccessError, webSearch, type WebAccessDeps } from '../../core/net/web-search.ts';

export function createWebAccess(deps: WebAccessDeps): WebAccess {
  return {
    async search(query, options) {
      try {
        const found = await webSearch(deps, query, {
          sessionId: options.sessionId,
          ...(options.limit === undefined ? {} : { limit: options.limit }),
          signal: options.signal,
        });
        return { ok: true, text: found.wrapped, detail: { results: found.results.length } };
      } catch (error) {
        return { ok: false, text: error instanceof WebAccessError ? error.message : 'The search failed.' };
      }
    },
    async read(url, options) {
      try {
        const page = await readWebPage(deps, url, { sessionId: options.sessionId, signal: options.signal });
        return {
          ok: true,
          text: page.wrapped,
          detail: { finalUrl: page.finalUrl, hops: page.hops, truncated: page.truncated },
        };
      } catch (error) {
        return { ok: false, text: error instanceof WebAccessError ? error.message : 'The page could not be read.' };
      }
    },
  };
}
