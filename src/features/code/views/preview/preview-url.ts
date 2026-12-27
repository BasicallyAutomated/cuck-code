/**
 * Where a preview the server opened (`PreviewOpen`: a capability path such as `/pf/<project>/c/<cap>/`) is framed or
 * opened from this page, and until when.
 *
 *  - On the app's own page (the LAN page, a desktop window): the path on this origin, which the page's server sends on
 *    to its preview origin (server/core/lan/gateway.ts); its page policy names both (config/csp.ts `previewFrameSrc`).
 *  - Inside AutoHUB (the hub build, hub API 2.10): the same path under the hub's preview door
 *    (`/api/plugins/cuck/ui/preview/<door>`, asked of the hub's page: `Platform.hub.previewDoor`), which the plugin
 *    serves under the hub's sandbox policy. The earlier of the two expiries is when it must be asked again.
 */
import type { PreviewOpen } from '../../../../api/contract/index.ts';
import type { HubPreviewRefusal, Platform } from '../../../../platform/types.ts';

/** The hub gave no preview door; `reason` says why (the person's app or the plugin too old, the gate, no answer). */
export class HubPreviewUnavailable extends Error {
  readonly reason: HubPreviewRefusal;
  constructor(reason: HubPreviewRefusal) {
    super(`hub preview door: ${reason}`);
    this.name = 'HubPreviewUnavailable';
    this.reason = reason;
  }
}

export interface PreviewTarget {
  /** The absolute URL to frame or open. */
  readonly url: string;
  /** When it stops opening (ms since the epoch). */
  readonly expiresAt: number;
}

/** Where `opened` is reached from this page. Throws HubPreviewUnavailable when the hub gives no door. */
export async function previewTarget(
  platform: Pick<Platform, 'hub'>,
  opened: PreviewOpen,
  baseUri: string = document.baseURI,
): Promise<PreviewTarget> {
  const appEnds = Date.parse(opened.expiresAt);
  const hub = platform.hub;
  if (hub === undefined) return { url: new URL(opened.url, baseUri).href, expiresAt: appEnds };
  const door = await hub.previewDoor();
  if (!door.ok) throw new HubPreviewUnavailable(door.reason);
  // The door is a path on the hub's origin; the capability path starts with `/`.
  const url = new URL(`${door.base}${opened.url}`, baseUri).href;
  return { url, expiresAt: Number.isFinite(appEnds) ? Math.min(appEnds, door.expiresAt) : door.expiresAt };
}
