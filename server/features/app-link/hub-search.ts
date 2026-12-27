/**
 * The linked AutoHUB's search as the agent's web search ("AutoHUB (linked hub's search)", Settings › Governance ›
 * Web search). It calls the hub tool `search_internet` (AutoHUB's shared read tool over its SearXNG, gated on the
 * person's Internet module there, following their VPN mode) through the 2.3 hub-tools link, as the person who linked
 * this app. The hub's answer is mapped to results; "not linked", "no Internet module" and "refused" are said plainly,
 * never returned as an empty list. Governance's port (server/features/governance/hub-search.ts) is planted from here.
 */
import { setHubSearchPort } from '../governance/hub-search.ts';
import type { DelegatedAnswer } from '../../core/net/web-search.ts';
import type { AppServices } from '../../core/module.ts';
import { hubClientOf } from './hub-reads.ts';
import { gapOf } from './hub-tools/gaps.ts';
import { hubToolsOffer } from './hub-tools/offer.ts';
import { loadLink } from './repo.ts';
import type { AppLinkHubToolCallAnswer } from '../../../packages/sdk/src/hub/app-link/index.ts';

export const HUB_SEARCH_TOOL = 'search_internet';
export const NOT_GRANTED_SENTENCE = 'AutoHUB search needs the Internet module on your AutoHUB account.';

type Found = Extract<DelegatedAnswer, { ok: true }>['results'];

/** The text of a `search_internet` result (the hub's JSON) as an answer. Exported for the tests. */
export function searchAnswerOf(text: string): DelegatedAnswer {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, code: 'failed', message: 'AutoHUB answered something the search could not read.' };
  }
  if (typeof value !== 'object' || value === null)
    return { ok: false, code: 'failed', message: 'AutoHUB answered something the search could not read.' };
  const body = value as { ok?: unknown; available?: unknown; reason?: unknown; results?: unknown };
  if (body.ok === true && Array.isArray(body.results)) {
    const results: { title: string; url: string; snippet: string }[] = [];
    for (const raw of body.results as readonly unknown[]) {
      const item = raw as { title?: unknown; url?: unknown; snippet?: unknown };
      if (typeof item.url !== 'string' || typeof item.title !== 'string') continue;
      results.push({ title: item.title, url: item.url, snippet: typeof item.snippet === 'string' ? item.snippet : '' });
    }
    const found: Found = results;
    return { ok: true, results: found };
  }
  const reason = typeof body.reason === 'string' ? body.reason : '';
  if (body.available === false && reason === 'module-not-granted')
    return { ok: false, code: 'not_granted', message: NOT_GRANTED_SENTENCE };
  return {
    ok: false,
    code: 'failed',
    message: `AutoHUB could not search${reason === '' ? '' : ` (${reason})`}. This is not an empty result: nothing was searched.`,
  };
}

/** A hub-tools answer as a search answer. Exported for the tests. */
export function searchAnswerOfCall(answer: AppLinkHubToolCallAnswer): DelegatedAnswer {
  switch (answer.state) {
    case 'ran':
      return answer.ok
        ? searchAnswerOf(answer.result)
        : { ok: false, code: 'failed', message: `AutoHUB's search failed: ${answer.result.slice(0, 200)}` };
    case 'refused':
      // The hub's own refusal (the Internet module not granted, AI tools not held, the organisation's switch off).
      if (answer.reason === 'permission') return { ok: false, code: 'not_granted', message: NOT_GRANTED_SENTENCE };
      if (answer.reason === 'unknown-tool')
        return {
          ok: false,
          code: 'failed',
          message: 'The linked AutoHUB does not offer its search tool (an older AutoHUB).',
        };
      return { ok: false, code: 'failed', message: `AutoHUB refused the search: ${answer.message}` };
    default:
      return {
        ok: false,
        code: 'failed',
        message: 'AutoHUB did not run the search (it asked for an approval a search never needs).',
      };
  }
}

export function plantHubSearch(): void {
  setHubSearchPort({
    async hubHost(services: AppServices) {
      const link = await loadLink(services.db);
      return link !== undefined && URL.canParse(link.hub_url) ? new URL(link.hub_url).hostname : null;
    },
    async search(services, query, limit, signal) {
      const client = await hubClientOf(services);
      if (client === null)
        return {
          ok: false,
          code: 'not_linked',
          message: 'AutoHUB search needs this app to be linked to an AutoHUB (Settings › Connections).',
        };
      // The capability check: a hub that agreed no `hubTools` (hub API older than 2.3) has no search to call.
      if (!hubToolsOffer(services).tools)
        return {
          ok: false,
          code: 'failed',
          message: 'The linked AutoHUB does not offer its AI tools to this app (an older AutoHUB).',
        };
      try {
        const answer = await client.callHubTool({ name: HUB_SEARCH_TOOL, input: { query, count: limit } }, signal);
        return searchAnswerOfCall(answer);
      } catch (error) {
        const gap = gapOf(error);
        return { ok: false, code: 'failed', message: `AutoHUB search could not be reached: ${gap.message}` };
      }
    },
  });
}
