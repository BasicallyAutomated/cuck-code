/**
 * Hub API 2.8, capability `hostedUi` (the wire: packages/sdk/src/hub/app-link/hosted-ui.ts): this app's own web UI
 * inside AutoHUB. The hub opens PAGE tunnels (`workerTunnel.*`, `kind: 'page'`); they are served by a second
 * `HubTunnels` (../machines/hub-tunnel.ts) with its own pool, into the page door (./page-door.ts).
 *
 * Rules, each silent when broken:
 *  - The person's "Open this app inside AutoHUB" (Settings › Hub connection; on by default, ./repo.ts) decides
 *    whether this app OFFERS `hostedUi` at pairing and at every handshake (`offeredCapabilities`). Switching it off
 *    closes every page tunnel (`not-accepting`) and reconnects the link at once, so the hub learns it is gone;
 *    meanwhile any page `open` is refused `not-accepting`.
 *  - A page tunnel is served only when the open stream agreed `hostedUi`. Without it the frame goes to the worker
 *    tunnels, which refuse a page kind `no-route` when they are agreed and stay silent when they are not (a 2.3 hub's
 *    rule), so a page never reaches the tunnel door and a worker never the page door (`tunnelsFor`).
 *  - Every other `workerTunnel.*` frame goes to whichever instance holds its tunnel id.
 *  - Accounts phase 4b: PER LINK. Each paired hub's pages ride its own link's page tunnels (their tags name the link,
 *    so the door asks who a page is among that hub's people only), and each link has its own switch (a link that
 *    never set one is on). Off for one hub closes that hub's pages only. The page door is the app's one.
 *  - What only the PRIMARY link (./repo.ts: the first hub) offers is `appLinkSeams.primaryOnly()` (./seams.ts): another
 *    link never offers it (`offeredCapabilities`), and its ops from another hub are refused.
 */
import { APP_LINK_PAGE_TUNNEL_MAX_PER_LINK } from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import type { AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/wire.ts';
import type { AppServices } from '../../core/module.ts';
import { HubTunnels } from '../machines/hub-tunnel.ts';
import { createPageDoor, type PageDoor } from './page-door.ts';
import { pageIdentity } from './page-identity.ts';
import { listenAddressOf } from './remote.ts';
import { LINK_ROW_ID, listLinks, loadHostedUiSetting, storeHostedUiSetting } from './repo.ts';
import { appLinkSeams } from './seams.ts';

interface HostedUi {
  /** "Open this app inside AutoHUB", per link (none kept: on). */
  readonly enabled: Map<string, boolean>;
  readonly door: PageDoor;
  /** Each link's page tunnels. */
  readonly tunnels: Map<string, HubTunnels>;
}

const STATES = new WeakMap<AppServices, HostedUi>();

function stateOf(services: AppServices): HostedUi {
  let state = STATES.get(services);
  if (state === undefined) {
    const door = createPageDoor({
      engineUrl: () => listenAddressOf(services),
      engineToken: services.config.LOCAL_TOKEN ?? '',
      // Accounts phase 4a: who each page request is (the link's owner before 2.11; the hub's viewer from it).
      identity: (tag) => pageIdentity(services.db, tag),
      log: services.log,
    });
    state = { enabled: new Map(), door, tunnels: new Map() };
    STATES.set(services, state);
  }
  return state;
}

/** The page tunnels of the link `linkId` (the first link's by default, as before accounts phase 4b). */
export function pageTunnelsFor(services: AppServices, linkId: string = LINK_ROW_ID): HubTunnels {
  const state = stateOf(services);
  let tunnels = state.tunnels.get(linkId);
  if (tunnels === undefined) {
    const door = state.door;
    tunnels = new HubTunnels({
      kinds: 'page',
      linkId,
      limits: { perLink: APP_LINK_PAGE_TUNNEL_MAX_PER_LINK, perAgent: null },
      accepting: () => hostedUiOn(services, linkId),
      door: () => (listenAddressOf(services) === null ? null : door),
      log: services.log,
    });
    state.tunnels.set(linkId, tunnels);
  }
  return tunnels;
}

/** Whether "Open this app inside AutoHUB" is on for the link `linkId` (as last loaded or set; never set: on). */
export const hostedUiOn = (services: AppServices, linkId: string = LINK_ROW_ID): boolean =>
  stateOf(services).enabled.get(linkId) ?? true;

/** Reads every link's stored switch (at start, before the links dial), the first link's even while it is unpaired. */
export async function loadHostedUi(services: AppServices): Promise<void> {
  const ids = new Set([LINK_ROW_ID, ...(await listLinks(services.db)).map((link) => link.id)]);
  for (const id of ids) stateOf(services).enabled.set(id, await loadHostedUiSetting(services.db, id));
}

/**
 * Stores the link's switch. Off: every page tunnel of that link ends (`not-accepting`), no other link's. Either way
 * `changed` says whether the link must reconnect so its hub hears the new offer.
 */
export async function setHostedUi(
  services: AppServices,
  enabled: boolean,
  linkId: string = LINK_ROW_ID,
): Promise<{ readonly changed: boolean }> {
  const state = stateOf(services);
  await storeHostedUiSetting(services.db, enabled, linkId);
  const changed = hostedUiOn(services, linkId) !== enabled;
  state.enabled.set(linkId, enabled);
  if (!enabled) {
    state.tunnels.get(linkId)?.closeAll('not-accepting');
    state.door.closeAll(linkId);
  }
  return { changed };
}

/** The link was unlinked: its page tunnels and pages end, and (but for the first link's) its switch is forgotten. */
export function dropHostedUi(services: AppServices, linkId: string): void {
  const state = STATES.get(services);
  state?.tunnels.get(linkId)?.closeAll('link');
  state?.tunnels.delete(linkId);
  state?.door.closeAll(linkId);
  if (linkId !== LINK_ROW_ID) state?.enabled.delete(linkId);
}

/** The capabilities that ride the page tunnels: offered only while the person's switch is on. */
const PAGE_CAPABILITIES: ReadonlySet<AppLinkCapability> = new Set<AppLinkCapability>(['hostedUi', 'hostedPreviews']);
/**
 * What this app offers the hub of the link `linkId` now: `offered`, without `hostedUi` (and 2.10's `hostedPreviews`)
 * while that link's switch is off, and without the hub-linked workers unless it is the primary link.
 */
export function offeredCapabilities(
  services: AppServices,
  offered: readonly AppLinkCapability[],
  linkId: string = LINK_ROW_ID,
  primary = true,
): readonly AppLinkCapability[] {
  const pages = hostedUiOn(services, linkId);
  // What only the primary link offers (./seams.ts; ./ops/index.ts refuses those ops from another link too).
  const primaryOnly = appLinkSeams.primaryOnly();
  return offered.filter(
    (capability) => (pages || !PAGE_CAPABILITIES.has(capability)) && (primary || !primaryOnly.has(capability)),
  );
}

/** The instance that takes a `workerTunnel.*` frame (see the rules above). */
export function tunnelsFor<T extends Pick<HubTunnels, 'agreed' | 'has'>>(frame: unknown, workers: T, pages: T): T {
  const record = typeof frame === 'object' && frame !== null ? (frame as Record<string, unknown>) : {};
  if (record['type'] === 'workerTunnel.open') return record['kind'] === 'page' && pages.agreed ? pages : workers;
  return pages.has(record['tunnelId']) ? pages : workers;
}

/** Every page tunnel and connection ends (the app is stopping). */
export function closeHostedUi(services: AppServices): void {
  const state = STATES.get(services);
  for (const tunnels of state?.tunnels.values() ?? []) tunnels.closeAll('shutdown');
  state?.door.closeAll();
}
