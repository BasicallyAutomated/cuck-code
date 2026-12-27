/**
 * Whether this app's links agreed hub API 2.3's `hubTools` and `stagedPublish` (what the `autohub` tool set is made
 * from, synchronously, when a session's runtime is built). Kept per app instance and per link, updated where a link
 * changes: at every handshake (../runner.ts), at pairing and unlinking (../service.ts), and once at start from the
 * stored links (../module.ts). A link that drops mid-session keeps its tools; a call then answers `app-offline`.
 * Accounts phase 4b: a session's tool set is made from any link's offer; each call checks the offer of the link it
 * acts for (./access.ts).
 */
import type { AutohubOffer } from '@cuckcode/agent-runtime/tools';
import type { AppServices } from '../../../core/module.ts';
import { LINK_ROW_ID, listLinks } from '../repo.ts';

const NONE: AutohubOffer = { tools: false, stage: false };
const OFFERS = new WeakMap<AppServices, Map<string, AutohubOffer>>();

/** The link's agreed capabilities changed (null: that link is gone). */
export function noteLinkCapabilities(
  services: AppServices,
  capabilities: readonly string[] | null,
  linkId: string = LINK_ROW_ID,
): void {
  let offers = OFFERS.get(services);
  if (offers === undefined) {
    offers = new Map();
    OFFERS.set(services, offers);
  }
  if (capabilities === null) offers.delete(linkId);
  else offers.set(linkId, { tools: capabilities.includes('hubTools'), stage: capabilities.includes('stagedPublish') });
}

/** What the link `linkId` offers now; with no link, what any link offers (a session's tool set is made from it). */
export function hubToolsOffer(services: AppServices, linkId?: string): AutohubOffer {
  const offers = OFFERS.get(services);
  if (linkId !== undefined) return offers?.get(linkId) ?? NONE;
  const all = [...(offers?.values() ?? [])];
  return { tools: all.some((offer) => offer.tools), stage: all.some((offer) => offer.stage) };
}

/** Reads the stored links once (at start, before the first handshake). */
export async function loadHubToolsOffer(services: AppServices): Promise<void> {
  for (const link of await listLinks(services.db)) noteLinkCapabilities(services, link.capabilities, link.id);
}
