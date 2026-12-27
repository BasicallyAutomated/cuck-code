/**
 * Web search and page reads for a person's sessions under the blocks and on the data trail (A2.13's remains,
 * A4b.2, A4b.4): the `WebAccessDeps` of server/core/net/web-search.ts with
 *
 *   trail   every search and every hop of a read, whatever its outcome, as a `data_trail` row of the session's
 *           project (surface `session`, or `subagent` for a subagent's session), in the person's own transaction;
 *   blocks  the project's and its organisation's: a `web-search` block refuses every search, a `domain` block every
 *           page (and redirect hop) on that domain. A refused request is never sent.
 *
 * The provider is the organisation's saved setting (./web-search-setting.ts: none, SearXNG, Brave Search, or the linked
 * AutoHUB's search); with none saved, the operator's `WEB_SEARCH_SEARXNG_URL` or `WEB_SEARCH_BRAVE_KEY`. Neither: a
 * search answers that no provider is chosen (the tools are always offered; the provider is asked per call).
 */
import { createWebToolSet, type ToolSet } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { SearchProvider, WebAccessDeps } from '../../core/net/web-search.ts';
import { createWebAccess } from '../tools/web-access.ts';
import { searchProviderFromEnv } from './web-env.ts';
import { governedWebPorts, hubHostsOf } from './web-ports.ts';
import { resolveSearchProvider } from './web-search-setting.ts';

export { searchProviderFromEnv, governedWebPorts, hubHostsOf };

/**
 * The deps for a person's web access. The provider is asked on EVERY call (`resolveSearchProvider`: the saved setting,
 * else the environment), so a change in Settings reaches a running session; pass `provider` to fix it (tests).
 */
export function governedWebAccessDeps(
  services: AppServices,
  principal: Principal,
  provider?: SearchProvider | null,
): WebAccessDeps {
  const ports = governedWebPorts(services, principal);
  const orgId = principal.org?.id ?? null;
  return {
    provider: provider === undefined ? () => resolveSearchProvider(services, orgId) : provider,
    trail: ports.trail,
    blocks: ports.blocks,
    hubHosts: hubHostsOf(services),
    now: () => services.now().getTime(),
  };
}

/** The web tools of a person's session. Always offered: with no provider chosen a search says so, plainly. */
export function governedWebToolSets(services: AppServices, principal: Principal): readonly ToolSet[] {
  return [createWebToolSet(createWebAccess(governedWebAccessDeps(services, principal)))];
}
