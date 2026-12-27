/**
 * Who a request on a page tunnel is (accounts phase 4a, 2026-12-04): the page door's `identity`
 * (./page-door.ts › PageIdentity), asked on every request and realtime upgrade, so a hub person linked at the welcome
 * is their person from their next request on, and one disabled meanwhile is refused at once.
 *
 *  - The link speaks 2.11 (its hub said so at the handshake, `hub_api_version`) and the tunnel's open carried a viewer
 *    (packages/sdk/src/hub/app-link/worker-tunnel.ts › AppLinkPageViewer, the hub's word for whom it signed in):
 *     - mapped to a person of this app (./hub-people.ts, on THIS link only) who is enabled: that person;
 *     - mapped to a disabled person: refused (the door answers 401, as the LAN page does for an ended sign-in);
 *     - mapped to nobody: a hub viewer, who reaches the welcome only (./hub-welcome.ts); unless (accounts phase 5c) the
 *       hub at this link's address mapped them before it was paired again: mapped back, as above;
 *  - An older link, or no viewer: as before 2.11, when the hub admitted only the link's owner: the person who paired
 *    the link (`linked_by_user_id`), else the first person (a link made before that column).
 *  - No link (it was unpaired meanwhile): refused.
 *  - Accounts phase 4b: the link is the one the tunnel came through (`tag.linkId`, set by that link's own tunnels,
 *    never by the hub; none: the first link), so a viewer maps only through THAT hub's people, and the owner is that
 *    link's.
 *
 * The press (../../core/auth/person-press.ts) is one key of this process, not a person's: it says, and Approve or Publish on a hub card with it act AT THE HUB as the link's owner. Before 2.11
 * only that owner reached this page, so the page carried it. A different hub person must not inherit it: the press goes
 * with the link's owner only (the person who paired it, else the first person), and with nobody else; a hub viewer
 * never has it. A person who is not the owner presses in the app's window or on the LAN page instead.
 */
import type { Kysely } from 'kysely';
import { HOSTED_VIEWER_LINK_VERSION } from '../../../packages/sdk/src/hub/app-link/hosted-ui.ts';
import { appLinkSpeaks } from '../../../packages/sdk/src/hub/app-link/version.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { TunnelTag } from '../machines/tunnel-door.ts';
import { findHubPerson, restoreHubPerson } from './hub-people.ts';
import type { PageIdentity } from './page-door.ts';
import { LINK_ROW_ID, loadLink } from './repo.ts';

/** How a viewer is looked up (a proof swaps it for a mutant; production never does). */
export interface PageIdentitySeams {
  find: typeof findHubPerson;
}
const realSeams = (): PageIdentitySeams => ({ find: findHubPerson });
export const pageIdentitySeams: PageIdentitySeams = realSeams();
export function resetPageIdentitySeams(): void {
  Object.assign(pageIdentitySeams, realSeams());
}

/** Who a request on the page tunnel `tag` is, now (see the header). */
export async function pageIdentity(db: Kysely<CoreTables>, tag: TunnelTag): Promise<PageIdentity> {
  const link = await loadLink(db, tag.linkId ?? LINK_ROW_ID);
  if (link === undefined) return { kind: 'refused' };
  const owner = link.linked_by_user_id ?? LOCAL_USER_ID;
  const viewer = tag.viewer;
  if (viewer === undefined || !appLinkSpeaks(link.hub_api_version, HOSTED_VIEWER_LINK_VERSION)) {
    return { kind: 'person', userId: owner, press: true };
  }
  // Accounts phase 5c: the same hub paired again knows them again (./hub-people.ts › restoreHubPerson).
  const mapped =
    (await pageIdentitySeams.find(db, link.id, viewer.subject)) ??
    (await restoreHubPerson(db, link.id, viewer.subject, new Date()));
  if (mapped === undefined) return { kind: 'viewer', viewer: { linkId: link.id, ...viewer } };
  if (mapped.disabled) return { kind: 'refused' };
  return { kind: 'person', userId: mapped.userId, press: mapped.userId === owner };
}
