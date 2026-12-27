/**
 * P.9, the app's half: `builds.publish` (a `request` frame down: the person asked at the hub), and the Publish to
 * AutoHUB action on a linked project (the app asks the hub to open the request first).
 *
 *   1. the project must be one the hub may reach (a hidden project is `not_found`) and open for the local person;
 *   2. it is built (./build.ts) and its site zipped with a relative asset base (./zip.ts);
 *   3. the zip (at most 512 MiB, the plugin's cap) is written to disk entry by entry and sent UP as one chunked
 *      transfer, a piece of at most 8 MiB at a time, resumable (./upload.ts): never whole in memory;
 *   4. `POST /app/builds/:publishId` names the transfer, and the hub answers the build's id, version and link.
 *
 * The op answers at once (a build can take minutes and the hub's wait is its own). What becomes of a publish is a row
 * in the database (./outcomes.ts), phase and pieces included (the Publish action shows them), so a relaunch still
 * answers; a build that fails is reported to the hub (`POST /app/builds/:publishId/failed`) instead of left to expire,
 * and one that a relaunch cut short is failed and reported the next time the app starts (`resumeMoves`).
 *
 * Accounts phase 4b: a publish is its hub's (`PublishRequest.linkId`): built for, sent to, reported to and kept under
 * the link whose hub asked; the person's own Publish to AutoHUB is the primary link's.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  AppLinkError,
  type AppLinkBuildDelivered,
  type AppLinkMoveClient,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { notFound } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { localPrincipal } from '../../auth/local.ts';
import { openForCode } from '../../code/workspace.ts';
import { hubClientOf } from '../hub-reads.ts';
import { assertVisible, refuse } from '../remote.ts';
import { LINK_ROW_ID } from '../repo.ts';
import { BuildRefusal, installEgress, listSite, sandboxOf } from './build.ts';
import { moveClientOf, primaryLinkId } from './client.ts';
import { transferSeams } from './seams.ts';
import {
  beginPublish,
  markFailureReported,
  organizationsOf,
  publishOutcome,
  recordRefusedPublish,
  setPublishDelivered,
  setPublishFailed,
  setPublishPhase,
  type PublishOrganization,
  type PublishState,
} from './outcomes.ts';
import { sendFileTransfer } from './upload.ts';
import { writeZipFile, ZipOverLimit } from './zip.ts';

/**
 * The most the hub takes zipped: the plugin's unpacked cap (512 MiB). The zip is written to disk and sent a piece at a
 * time, so the size is not bounded by memory here or there (the hub stores it in pieces, `host.files.createStreamed`);
 * the organization's storage limit at the hub may still refuse it, by name (`business-storage-limit`).
 */
export const BUILD_MAX_ZIP_BYTES = 512 * 1024 * 1024;
/** The hub's refusal when the organization's ONE storage limit has no room for the build. */
export const STORAGE_LIMIT_CODE = 'business-storage-limit';

export type { PublishState } from './outcomes.ts';

/**
 * What became of a publish of the link `linkId` (none: the primary link's): from the database, so a relaunch still
 * answers (undefined: no such publish).
 */
export async function publishStatus(
  services: AppServices,
  publishId: string,
  linkId?: string,
): Promise<PublishState | undefined> {
  const link = linkId ?? (await primaryLinkId(services));
  return link === null ? undefined : (await publishOutcome(services.db, link, publishId))?.status;
}

export interface PublishRequest {
  /** The link whose hub the publish is for (its publish id is that hub's). */
  readonly linkId: string;
  readonly publishId: string;
  readonly projectId: string;
  readonly title: string;
  readonly maxBytes: number;
  readonly pieceBytes: number;
  /** The person opted into the network for this publish (the app's own action only; the hub cannot ask for it). */
  readonly network?: boolean;
}

/**
 * Where a publish's zip waits while it is sent: on disk beside the app's storage (never a RAM-backed temporary folder),
 * named by a hash of the hub's publish id (whatever the hub sends, it never names a path) and, but for the first
 * link's, its link (two hubs' publishes with one id never share a zip); removed when the publish ends, and at the next
 * launch for one a relaunch cut short.
 */
export const outgoingZipOf = (services: AppServices, publishId: string, linkId: string = LINK_ROW_ID): string =>
  path.join(
    path.resolve(services.config.STORAGE_LOCAL_DIR),
    'app-link-outgoing',
    `${createHash('sha256')
      .update(linkId === LINK_ROW_ID ? publishId : `${linkId}\u0000${publishId}`)
      .digest('hex')
      .slice(0, 40)}.zip`,
  );

const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;

/** Builds, zips, sends and delivers; throws `BuildRefusal` or the hub's `AppLinkError`. */
export async function deliverBuild(services: AppServices, request: PublishRequest): Promise<AppLinkBuildDelivered> {
  return sendBuild(services, request, (moves, transferId) => moves.deliverBuild(request.publishId, transferId));
}

/**
 * Builds, zips and sends the project as one transfer, then names it to the hub with `deliver` (a live publish's
 * `POST /app/builds/:publishId`, or 2.3's staged one: ../hub-tools/stage.ts); throws `BuildRefusal` or the hub's error.
 */
export async function sendBuild<T>(
  services: AppServices,
  request: PublishRequest,
  deliver: (moves: AppLinkMoveClient, transferId: string) => Promise<T>,
): Promise<T> {
  const principal = await localPrincipal(services.db, services.now());
  const project = await openForCode(services.db, services, principal, request.projectId, 'read');
  const phase = (next: Parameters<typeof setPublishPhase>[4], pieces?: { sent: number; total: number }) =>
    setPublishPhase(services.db, request.linkId, request.publishId, services.now(), next, pieces);
  await phase('building');
  const controller = new AbortController();
  const { outDir } = await transferSeams.build({
    dir: project.dir,
    sandbox: await sandboxOf(services),
    signal: controller.signal,
    ...(transferSeams.networkOptIn(request.network === true)
      ? { network: { egress: await installEgress(services, project) } }
      : {}),
  });
  const max = Math.min(request.maxBytes, BUILD_MAX_ZIP_BYTES);
  await phase('zipping');
  // Refused here, before anything is packed or sent, when the files alone are over what the hub takes.
  const sources = await listSite(outDir, { maxBytes: max }, services.config.PROJECT_FOLDER);
  const zipFile = outgoingZipOf(services, request.publishId, request.linkId);
  await mkdir(path.dirname(zipFile), { recursive: true });
  try {
    await writeZipFile(sources, zipFile, services.now(), max).catch((error: unknown) => {
      if (error instanceof ZipOverLimit)
        throw new BuildRefusal(
          'too-large',
          `The zipped site is over ${mib(max)}, the most the hub takes; nothing was sent.`,
        );
      throw error;
    });
    const link = await hubClientOf(services, undefined, undefined, request.linkId);
    const moves = await moveClientOf(services, request.linkId);
    if (link === null || moves === null) throw refuse('failed', 'this app is not linked to a hub');
    const transferId = randomUUID();
    await phase('sending', { sent: 0, total: 0 });
    let latest = Promise.resolve();
    await sendFileTransfer(link, {
      transferId,
      purpose: 'artifact',
      name: `${
        request.title
          .replace(/[^A-Za-z0-9 ._-]+/g, '')
          .trim()
          .slice(0, 80) || 'demo'
      }.zip`,
      file: zipFile,
      pieceBytes: request.pieceBytes,
      onProgress: (held, total) => {
        latest = latest.then(() => phase('sending', { sent: held, total }));
      },
    });
    await latest;
    await phase('delivering');
    return await deliver(moves, transferId).catch((error: unknown) => {
      throw storageRefusal(error) ?? error;
    });
  } finally {
    await rm(zipFile, { force: true });
  }
}

/** The hub's storage-limit refusal, reworded with its numbers (still `business-storage-limit`); null: another error. */
function storageRefusal(error: unknown): AppLinkError | null {
  if (!(error instanceof AppLinkError) || error.code !== STORAGE_LIMIT_CODE) return null;
  const details = error.detail['details'];
  const figure = (key: string): number | null => {
    const value = typeof details === 'object' && details !== null ? (details as Record<string, unknown>)[key] : null;
    const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : Number.NaN;
    return Number.isFinite(n) ? n : null;
  };
  const needed = figure('requestedBytes');
  const free = figure('availableBytes');
  const numbers = needed !== null && free !== null ? ` (it needs ${mib(needed)}; ${mib(free)} are free)` : '';
  return new AppLinkError(
    error.status,
    STORAGE_LIMIT_CODE,
    `The organization's storage limit on the hub has no room for this build${numbers}. Free space in P-Box there, or ask an admin to raise the limit.`,
    error.detail,
  );
}

const codeOf = (error: unknown): string =>
  error instanceof BuildRefusal ? error.code : error instanceof AppLinkError ? error.code : 'failed';

/**
 * Tells the hub of the link `linkId` that a build it requested will not arrive; a hub that is away hears it at the next
 * launch, a link that is gone hears nothing (no other hub is ever told).
 */
export async function reportFailure(
  services: AppServices,
  linkId: string,
  publishId: string,
  failure: { readonly code: string; readonly message: string },
): Promise<void> {
  if (!transferSeams.reportBuildFailure()) return;
  try {
    // Already told, or its link was unpaired (../repo.ts › wipeLink): never sent, to a later hub with the same id.
    if ((await publishOutcome(services.db, linkId, publishId))?.reportedFailure === true) return;
    const moves = await moveClientOf(services, linkId);
    if (moves === null) return;
    await moves.failBuild(publishId, { code: failure.code, message: failure.message.slice(0, 600) });
    await markFailureReported(services.db, linkId, publishId);
  } catch (error) {
    // A hub that answers 4xx will not change its mind (a hub without the route, a request it already closed).
    if (error instanceof AppLinkError && error.status >= 400 && error.status < 500)
      await markFailureReported(services.db, linkId, publishId).catch(() => undefined);
    services.log.warn({ err: error, publishId }, 'app-link: the hub could not be told a build failed');
  }
}

/** A publish row's whole run: building to delivered, or failed with the hub told; rethrows the failure. */
async function runPublish(services: AppServices, request: PublishRequest): Promise<AppLinkBuildDelivered> {
  await beginPublish(services.db, {
    linkId: request.linkId,
    publishId: request.publishId,
    projectId: request.projectId,
    title: request.title,
    at: services.now(),
  });
  try {
    const delivered = await deliverBuild(services, request);
    await setPublishDelivered(services.db, request.linkId, request.publishId, services.now(), delivered);
    return delivered;
  } catch (error) {
    const failure = { code: codeOf(error), message: error instanceof Error ? error.message : 'the publish failed' };
    services.log.warn(
      { err: error, publishId: request.publishId, code: failure.code },
      'app-link: publishing a build failed',
    );
    await setPublishFailed(services.db, request.linkId, request.publishId, services.now(), failure);
    await reportFailure(services, request.linkId, request.publishId, failure);
    throw error;
  }
}

/** The hub's `builds.publish`: checked here and answered at once, the build run in the background. */
export async function startPublish(
  services: AppServices,
  request: PublishRequest,
): Promise<{ readonly publishId: string; readonly accepted: true }> {
  await assertVisible(services, [request.projectId]);
  const principal = await localPrincipal(services.db, services.now());
  await openForCode(services.db, services, principal, request.projectId, 'read').catch(() => {
    throw refuse('not_found', 'no such project');
  });
  // The same publish id asked again by the same hub (retrying, or after a relaunch) answers what is already there.
  if ((await publishOutcome(services.db, request.linkId, request.publishId)) !== undefined)
    return { publishId: request.publishId, accepted: true };
  await beginPublish(services.db, {
    linkId: request.linkId,
    publishId: request.publishId,
    projectId: request.projectId,
    title: request.title,
    at: services.now(),
  });
  void runPublish(services, request).catch(() => undefined);
  return { publishId: request.publishId, accepted: true };
}

export interface PublishedBuild {
  readonly publishId: string;
  readonly buildId: string;
  readonly version: number;
  readonly url: string;
}

/**
 * The hub's refusal of a publish REQUEST (a 4xx before it opened one), as the dialog reads it: the link's codes are
 * fixed (`unauthorized`), so the reason the hub names (`choose-organization`, `not-a-member`, `no-such-project`) is the
 * code, its own words the message, and the organizations it lists the choice. Null for anything else (unreachable, a
 * hub without the route: the route says those).
 */
export function hubRequestRefusal(
  error: unknown,
): { readonly code: string; readonly message: string; readonly organizations?: readonly PublishOrganization[] } | null {
  if (!(error instanceof AppLinkError) || error.status < 400 || error.status >= 500) return null;
  if (error.status === 404 && error.detail['code'] === 'not_found') return null;
  const reason = error.detail['reason'];
  const organizations = organizationsOf(error.detail['organizations']);
  return {
    code: typeof reason === 'string' && reason !== '' ? reason : error.code,
    message: error.message,
    ...(organizations === undefined ? {} : { organizations }),
  };
}

/**
 * The Publish to AutoHUB action: the hub opens the request (its id), the build travels, the hub answers its link.
 * `businessId`: the organization to publish into, when the person picked one (the hub asks when they are in several
 * with Cuck Code on). A request the hub refuses is kept as the project's newest publish, its reason, its words and
 * the organizations it offers with it (./outcomes.ts `recordRefusedPublish`), then thrown on.
 */
export async function publishFromApp(
  services: AppServices,
  projectId: string,
  title: string,
  options: { readonly network?: boolean; readonly businessId?: string } = {},
): Promise<PublishedBuild> {
  const network = options.network === true;
  await assertVisible(services, [projectId]).catch(() => {
    throw notFound('The project');
  });
  // The person's own publish goes to the primary link's hub, and its rows are kept under that link.
  const linkId = await primaryLinkId(services);
  const moves = linkId === null ? null : await moveClientOf(services, linkId);
  if (linkId === null || moves === null) throw refuse('failed', 'this app is not linked to a hub');
  const { publishId } = await moves
    .requestBuild({ projectId, title, ...(options.businessId === undefined ? {} : { businessId: options.businessId }) })
    .catch(async (error: unknown) => {
      const refusal = hubRequestRefusal(error);
      if (refusal !== null)
        await recordRefusedPublish(services.db, { linkId, projectId, title, at: services.now(), ...refusal }).catch(
          (recordError: unknown) => {
            services.log.warn({ err: recordError, projectId }, 'app-link: a refused publish was not kept');
          },
        );
      throw error;
    });
  const delivered = await runPublish(services, {
    linkId,
    publishId,
    projectId,
    title,
    maxBytes: BUILD_MAX_ZIP_BYTES,
    pieceBytes: 8 * 1024 * 1024,
    ...(network ? { network: true } : {}),
  });
  return { publishId, ...delivered };
}
