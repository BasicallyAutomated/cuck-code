/**
 * The signed clients of a linked hub for the two moves (the link's device key opened from the vault). Accounts phase
 * 4b: a move a hub asked for is answered to THAT hub (its link named); with no link named, the primary link's (the
 * person's own Publish to AutoHUB, the plugin builder).
 */
import {
  createAppLinkMoveClient,
  signerFromKey,
  type AppLinkMoveClient,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { openDeviceKey } from '../key.ts';
import { loadLink } from '../repo.ts';
import { appLinkSeams } from '../seams.ts';

/** The move client of the link `linkId` (none: the primary link); null when there is no such link. */
export async function moveClientOf(
  services: AppServices,
  linkId?: string,
  timeoutMs?: number,
): Promise<AppLinkMoveClient | null> {
  const link = await loadLink(services.db, linkId);
  if (link === undefined) return null;
  return createAppLinkMoveClient({
    hubUrl: link.hub_url,
    signer: signerFromKey(link.install_id, openDeviceKey(services, link.install_id, link.private_key_sealed)),
    fetch: (input, init) => appLinkSeams.fetch(input, init),
    now: () => services.now().getTime(),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

/** The primary link's id (what the person's own moves act on), or null when this app is not linked. */
export async function primaryLinkId(services: AppServices): Promise<string | null> {
  return (await loadLink(services.db))?.id ?? null;
}
