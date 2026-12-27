/**
 * P.14, the app's half: `imports.fromHub` (a `request` frame down: the person chose a Network Drive folder at the
 * hub). The op checks the request and starts an import in the imports module with the `hub` source (../../imports/
 * hub-source.ts fetches the manifest and the pieces when the job runs), answers at once, and a watcher reports the
 * outcome to the hub with `POST /app/imports/:id/done` once the files are in (or the import failed), so the hub can
 * drop its staged copies.
 *
 * What became of each import is a row in the database (./outcomes.ts): the same import id asked again answers the same
 * local import, and after a relaunch `resumeMoves` (./resume.ts) watches an import that was still being fetched again
 * and tells the hub about one that ended while it was not told.
 *
 * Accounts phase 4b: an import is its hub's (`HubImportRequest.linkId`): its files are fetched from, its outcome told
 * to and its row kept under the link whose hub staged it (the `hub` source names that link).
 */
import { AppLinkError } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { localPrincipal } from '../../auth/local.ts';
import { DEFAULT_IMPORT_DEPS } from '../../imports/module.ts';
import { createImport, getImport } from '../../imports/service.ts';
import { kickAll } from '../runner.ts';
import { refuse } from '../remote.ts';
import { transferSeams } from './seams.ts';
import { moveClientOf } from './client.ts';
import { beginHubImport, endHubImport, hubImportOutcome, markImportReported, type HubImportState } from './outcomes.ts';

export interface HubImportRequest {
  /** The link whose hub staged the import (its import id is that hub's). */
  readonly linkId: string;
  readonly importId: string;
  readonly name: string;
  readonly files: number;
  readonly bytes: number;
}

export type { HubImportState } from './outcomes.ts';

/** What became of an import this app fetched from a hub (from the database; the person sees the import itself). */
export async function hubImportState(
  services: AppServices,
  linkId: string,
  importId: string,
): Promise<HubImportState | undefined> {
  return (await hubImportOutcome(services.db, linkId, importId))?.status;
}

const WATCH_EVERY_MS = 400;
const WATCH_FOR_MS = 60 * 60_000;
/** The phases after the files are copied into the project: from here the hub's staged copies are not needed. */
const COPIED = new Set(['secrets', 'history', 'inventory', 'analysis', 'done']);

/** Imports this process is already watching, by link and import id (a relaunch picks up the rest). */
const WATCHING = new WeakMap<AppServices, Set<string>>();

/** Tells the hub of the link `linkId` how its import ended; one that is away hears it at the next launch. */
export async function reportImport(
  services: AppServices,
  linkId: string,
  importId: string,
  outcome: Exclude<HubImportState, { state: 'fetching' }>,
): Promise<void> {
  try {
    // Already told, or its link was unpaired (../repo.ts › wipeLink): never sent, to a later hub with the same id.
    if ((await hubImportOutcome(services.db, linkId, importId))?.reported === true) return;
    const moves = await moveClientOf(services, linkId);
    if (moves === null) return;
    await moves.done(
      importId,
      outcome.state === 'imported'
        ? { ok: true, ...(outcome.projectId === null ? {} : { appProjectId: outcome.projectId }) }
        : { ok: false, reason: outcome.reason.slice(0, 300) },
    );
    await markImportReported(services.db, linkId, importId);
  } catch (error) {
    // A hub that answers 4xx will not change its mind (an import it already closed or reaped).
    if (error instanceof AppLinkError && error.status >= 400 && error.status < 500)
      await markImportReported(services.db, linkId, importId).catch(() => undefined);
    services.log.warn(
      { err: error, importId, code: error instanceof AppLinkError ? error.code : undefined },
      'app-link: the hub could not be told how its import ended',
    );
  }
}

/** Follows the local import to the end of its copy, keeps the outcome, then tells the hub. */
export async function watchImport(
  services: AppServices,
  linkId: string,
  importId: string,
  localImportId: string,
): Promise<void> {
  const watching = WATCHING.get(services) ?? new Set<string>();
  WATCHING.set(services, watching);
  const key = `${linkId}\u0000${importId}`;
  if (watching.has(key)) return;
  watching.add(key);
  try {
    const principal = await localPrincipal(services.db, services.now());
    const end = Date.now() + WATCH_FOR_MS;
    let outcome: Exclude<HubImportState, { state: 'fetching' }> = {
      state: 'failed',
      localImportId,
      reason: 'the import did not finish in time',
    };
    while (Date.now() < end) {
      const job = await getImport(services.db, principal, localImportId).catch(() => null);
      const item = job?.items[0];
      if (item?.phase === 'failed' || job?.status === 'failed') {
        outcome = { state: 'failed', localImportId, reason: item?.error?.message ?? 'the import failed' };
        break;
      }
      if (item !== undefined && COPIED.has(item.phase)) {
        outcome = { state: 'imported', localImportId, projectId: item.projectId };
        break;
      }
      await new Promise((done) => setTimeout(done, WATCH_EVERY_MS));
    }
    await endHubImport(services.db, linkId, importId, services.now(), outcome);
    // The project this import made is not in the set the hub holds: send the set now, before the hub hears its id.
    if (outcome.state === 'imported' && transferSeams.kickOnImport()) kickAll(services, 'projects');
    await reportImport(services, linkId, importId, outcome);
  } finally {
    watching.delete(key);
  }
}

/** The hub's `imports.fromHub`: the import is started and answered at once; the outcome goes up when it is known. */
export async function startHubImport(
  services: AppServices,
  request: HubImportRequest,
): Promise<{ readonly importId: string; readonly localImportId: string; readonly accepted: true }> {
  const principal = await localPrincipal(services.db, services.now());
  const existing = await hubImportState(services, request.linkId, request.importId);
  if (existing !== undefined)
    return { importId: request.importId, localImportId: existing.localImportId, accepted: true };
  const job = await createImport(services.db, services, DEFAULT_IMPORT_DEPS, principal, {
    projects: [{ name: request.name, source: { kind: 'hub', importId: request.importId, linkId: request.linkId } }],
  }).catch((error: unknown) => {
    throw refuse('failed', error instanceof Error ? error.message : 'the import could not start');
  });
  await beginHubImport(services.db, {
    linkId: request.linkId,
    importId: request.importId,
    localImportId: job.id,
    name: request.name,
    at: services.now(),
  });
  void watchImport(services, request.linkId, request.importId, job.id).catch((error: unknown) => {
    services.log.warn({ err: error, importId: request.importId }, 'app-link: watching a hub import failed');
  });
  return { importId: request.importId, localImportId: job.id, accepted: true };
}
