/**
 * Connections › AutoHUB's actions (L.19): the link's status, pairing with a one-time code, unlinking, and which
 * projects the hub may reach. The live stream is the runner's (./runner.ts). Accounts phase 4b: several hubs, one
 * link each: pairing another hub adds a link (never the same hub twice), and each link is read, switched and unlinked
 * by its id; the single-link actions act on the primary link and refuse a change while there are more (`onlyOneLink`).
 */
import { isIP } from 'node:net';
import type { Kysely } from 'kysely';
import {
  AppLinkError,
  createAppLinkClient,
  generateAppLinkKey,
  signerFromKey,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { APP_LINK_API_VERSION } from '../../../packages/sdk/src/hub/app-link/version.ts';
import type { AppLinkStatus, PairAppLinkRequest } from '../../../src/api/contract/app-link.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { conflict, HttpError, notFound, validation } from '../../core/errors.ts';
import { enqueueLinkRow, pendingLinkRows, type NewLinkRow } from '../../core/link/outbox.ts';
import type { AppServices } from '../../core/module.ts';
import { openDeviceKey, sealDeviceKey } from './key.ts';
import { visibleProjects } from './projects.ts';
import { appLinkDb, LINK_ROW_ID, listLinks, loadLink, newLinkId, wipeLink, type StoredLink } from './repo.ts';
import { noteLinkCapabilities } from './hub-tools/offer.ts';
import { hostedUiOn, offeredCapabilities, setHostedUi } from './hosted-ui.ts';
import { APP_LINK_OFFERED, appInfo, dropRunner, forgetLinkHere, handOverPrimary, runnerFor } from './runner.ts';
import { appLinkSeams } from './seams.ts';
import { workCounts } from './work-store.ts';

const UNLINK_TIMEOUT_MS = 5_000;
const toIso = (value: Date | string | null): string | null =>
  value === null ? null : (value instanceof Date ? value : new Date(value)).toISOString();

/** https anywhere; plain http only on this machine (a test hub, a hub on loopback). */
function checkHubUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw validation('The hub address is not a URL.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const loopback =
    host === 'localhost' || host === '127.0.0.1' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw validation('The hub address must use https.');
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw validation('The hub address must be a plain address.');
  }
  return url.toString().replace(/\/+$/, '');
}

/** The Hub connection line for handed-off work (P.6, P.7; ./work.ts). */
async function handedOffWork(db: Kysely<CoreTables>): Promise<AppLinkStatus['handedOffWork']> {
  const counts = await workCounts(db);
  return { running: counts.working + counts.verifying, reporting: counts.reporting, reported: counts.reported };
}

/**
 * The status of the link `linkId`, or of the primary link (what an old client asks: the single link's, the first's
 * when there are more). Unlinked when there is none.
 */
export async function linkStatus(services: AppServices, linkId?: string): Promise<AppLinkStatus> {
  const db = services.db;
  const link = await loadLink(db, linkId);
  if (link === undefined) {
    return {
      linkId: null,
      state: 'unlinked',
      problem: null,
      hub: null,
      pairedAt: null,
      lastContactAt: null,
      capabilities: [],
      pendingRows: 0,
      visibleProjects: 0,
      handedOffWork: await handedOffWork(db),
      apiVersion: APP_LINK_API_VERSION,
      hostedUi: hostedUiOn(services, linkId ?? LINK_ROW_ID),
    };
  }
  return statusOf(services, link);
}

/** A stored link's status. */
async function statusOf(services: AppServices, link: StoredLink): Promise<AppLinkStatus> {
  const db = services.db;
  const runner = runnerFor(services, link.id);
  const contact = runner.lastContact ?? link.last_contact_at;
  return {
    linkId: link.id,
    state: runner.state === 'unlinked' ? 'connecting' : runner.state,
    problem: runner.problem,
    hub: {
      name: link.hub_name,
      url: link.hub_url,
      ownerName: link.owner_name,
      version: link.hub_version,
      apiVersion: link.hub_api_version,
    },
    pairedAt: toIso(link.paired_at),
    lastContactAt: toIso(contact),
    capabilities: APP_LINK_OFFERED.filter((capability) => link.capabilities.includes(capability)),
    pendingRows: await pendingLinkRows(db, link.install_id),
    visibleProjects: (await visibleProjects(db, link.id)).length,
    handedOffWork: await handedOffWork(db),
    apiVersion: APP_LINK_API_VERSION,
    hostedUi: hostedUiOn(services, link.id),
  };
}

/** Every link's status, the primary first (`GET /v1/app-links`). */
export async function linkStatuses(services: AppServices): Promise<readonly AppLinkStatus[]> {
  const statuses: AppLinkStatus[] = [];
  for (const link of await listLinks(services.db)) statuses.push(await statusOf(services, link));
  return statuses;
}

/** The link `linkId`, else 404 (the routes by id). */
export async function existingLink(services: AppServices, linkId: string): Promise<StoredLink> {
  const link = await loadLink(services.db, linkId);
  if (link === undefined) throw notFound('The AutoHUB link');
  return link;
}

/**
 * A single-link change (the routes of before 4b) is refused while this app is linked to more than one hub: which one
 * is the person's choice, by its id. With none or one it goes on.
 */
export async function onlyOneLink(services: AppServices, action: 'unlink' | 'switch'): Promise<void> {
  const links = await listLinks(services.db);
  if (links.length <= 1) return;
  const names = links.map((link) => `${link.hub_name} (${link.id})`).join(', ');
  throw conflict(
    `This app is linked to ${String(links.length)} AutoHUBs: ${names}. Choose which to ${action} by its id: ` +
      (action === 'unlink' ? 'DELETE /v1/app-links/:linkId.' : 'PUT /v1/app-links/:linkId/hosted-ui.'),
  );
}

/**
 * 2.8: "Open this app inside AutoHUB" for the link `linkId` (with none: the primary link, or the first link's own
 * before any is paired). A change while linked reconnects that link, so its next handshake offers (or no longer offers)
 * `hostedUi` and its hub hears it at once; off, every page tunnel of that link has already ended. No other link's.
 */
export async function setAppLinkHostedUi(
  services: AppServices,
  enabled: boolean,
  linkId?: string,
): Promise<AppLinkStatus> {
  const link = await loadLink(services.db, linkId);
  const id = link?.id ?? linkId ?? LINK_ROW_ID;
  const { changed } = await setHostedUi(services, enabled, id);
  if (changed && link !== undefined) {
    const runner = runnerFor(services, link.id);
    await runner.stop();
    runner.start();
  }
  return linkStatus(services, id);
}

const SAME_HUB = 'This app is already linked to that AutoHUB: unlink it first.';

/**
 * Pairs this app with a hub: a new device key, the code redeemed, the key sealed, the link started. Accounts phase
 * 4b: another hub adds a link of its own (the first hub's is 'link'); the same hub address twice is refused.
 */
export async function pairApp(
  services: AppServices,
  body: PairAppLinkRequest,
  linkedByUserId: string | null = null,
): Promise<AppLinkStatus> {
  const hubUrl = checkHubUrl(body.hubUrl);
  const links = await listLinks(services.db);
  if (links.some((link) => link.hub_url === hubUrl)) throw conflict(SAME_HUB);
  const linkId = await newLinkId(services.db);
  const primary = links.length === 0;
  const key = await generateAppLinkKey();
  const client = createAppLinkClient({
    hubUrl,
    fetch: (input, init) => appLinkSeams.fetch(input, init),
    now: () => services.now().getTime(),
  });
  let paired;
  try {
    paired = await client.pair({
      code: body.code.trim(),
      key,
      app: appInfo(body.name),
      capabilities: offeredCapabilities(services, APP_LINK_OFFERED, linkId, primary),
    });
  } catch (error) {
    if (error instanceof AppLinkError) {
      if (error.code === 'code-invalid') throw conflict('That code is unknown, used or expired.');
      if (error.code === 'incompatible') throw conflict(`The hub cannot link this app: ${error.message}`);
      if (error.status >= 400 && error.status < 500) throw conflict(`The hub refused the link (${error.code}).`);
    }
    throw new HttpError('unavailable', 'The hub could not be reached.', { retryable: true });
  }
  await appLinkDb(services.db)
    .insertInto('app_links')
    .values({
      id: linkId,
      install_id: paired.installId,
      hub_url: hubUrl,
      hub_name: paired.hub.name,
      owner_name: paired.hub.ownerName,
      linked_by_user_id: linkedByUserId,
      hub_version: paired.hub.version,
      hub_api_version: paired.hub.apiVersion,
      capabilities: paired.capabilities,
      heartbeat_ms: Math.min(Math.max(paired.heartbeatMs, 100), 600_000),
      public_key: key.publicKey,
      private_key_sealed: sealDeviceKey(services, paired.installId, key.privateKey),
      paired_at: services.now(),
      last_contact_at: services.now(),
    })
    .execute()
    .catch((error: unknown) => {
      // Two pairings with the same hub at once: the table's keys decide, the second is refused.
      if (isUniqueViolation(error)) throw conflict(SAME_HUB);
      throw error;
    });
  services.log.info({ hub: paired.hub.name, linkId }, 'app-link: linked to the hub');
  // 2.3: the `autohub` tools follow what the link agreed (./hub-tools/offer.ts).
  noteLinkCapabilities(services, paired.capabilities, linkId);
  runnerFor(services, linkId).start();
  return linkStatus(services, linkId);
}

/**
 * Unlinks the link `linkId` (with none: the primary link): its stream stops, its hub is told (best effort), its key,
 * waiting rows, hub people and agents are wiped. Every other link keeps running, its rows and people untouched.
 */
export async function unlinkApp(services: AppServices, linkId?: string): Promise<AppLinkStatus> {
  const link = await loadLink(services.db, linkId);
  const id = link?.id ?? linkId ?? LINK_ROW_ID;
  const wasPrimary = (await loadLink(services.db))?.id === id;
  const runner = runnerFor(services, id);
  await runner.stop();
  if (link !== undefined) {
    try {
      await createAppLinkClient({
        hubUrl: link.hub_url,
        signer: signerFromKey(link.install_id, openDeviceKey(services, link.install_id, link.private_key_sealed)),
        fetch: (input, init) => appLinkSeams.fetch(input, init),
        timeoutMs: UNLINK_TIMEOUT_MS,
        now: () => services.now().getTime(),
      }).unlink();
    } catch (error) {
      // The hub is away or already forgot us: the link still goes here, which is what the person asked for.
      services.log.info({ err: error }, 'app-link: the hub was not told about the unlink');
    }
    // Accounts phase 5c: the memberships its directory gave ended with it; those people's access is checked again.
    await services.hooks.accessChanged(services.db, await wipeLink(services.db, link.id));
    // L.20: the hub's agents leave the machine list and their leases end; its tools, game servers and pages too.
    await forgetLinkHere(services, link.id);
    services.log.info({ linkId: link.id }, 'app-link: unlinked; the device key is wiped');
  }
  runner.reset();
  if (id !== LINK_ROW_ID) dropRunner(services, id);
  // The primary link went: the next one takes over at once (./runner.ts); every other link keeps running untouched.
  if (link !== undefined && wasPrimary) await handOverPrimary(services);
  return linkStatus(services, id);
}

/**
 * Keeps a row for the hub (spend, insight, audit, attention), in the caller's transaction; false when the app is
 * not linked (nothing is kept) or the producer's key is already kept. The runner sends it when it can.
 */
export async function enqueueAppLinkRow(
  db: Kysely<CoreTables>,
  row: NewLinkRow & { readonly kind: 'spend' | 'insight' | 'audit' | 'attention' },
): Promise<boolean> {
  const link = await loadLink(db);
  if (link === undefined) return false;
  return enqueueLinkRow(db, link.install_id, row);
}
