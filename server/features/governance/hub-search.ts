/**
 * The linked AutoHUB's search as a web search provider ("AutoHUB (linked hub's search)"). The app-link module plants the
 * port (server/features/app-link/hub-search.ts, like the memory bridge's reader), so governance never imports it.
 * Until it is planted (the module is not running) the provider answers "not linked", plainly.
 */
import type { DelegatedAnswer, DelegatedSearch } from '../../core/net/web-search.ts';
import type { AppServices } from '../../core/module.ts';

export interface HubSearchPort {
  /** The linked hub's hostname (for the data trail), or null when this app is not linked. */
  hubHost(services: AppServices): Promise<string | null>;
  search(services: AppServices, query: string, limit: number, signal?: AbortSignal): Promise<DelegatedAnswer>;
}

let port: HubSearchPort | null = null;

export function setHubSearchPort(next: HubSearchPort | null): void {
  port = next;
}

export async function hubHostOf(services: AppServices): Promise<string | null> {
  return port === null ? null : port.hubHost(services);
}

export const NOT_LINKED_SENTENCE = 'AutoHUB search needs this app to be linked to an AutoHUB (Settings › Connections).';

/** The provider: asks the port on every call, so a link made or removed mid-session is honoured. */
export function autohubProvider(services: AppServices): DelegatedSearch {
  return {
    kind: 'delegated',
    host: 'autohub',
    async search(query, limit, signal) {
      if (port === null) return { ok: false, code: 'not_linked', message: NOT_LINKED_SENTENCE };
      return port.search(services, query, limit, signal);
    },
  };
}
