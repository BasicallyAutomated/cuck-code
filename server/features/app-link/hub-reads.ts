/**
 * What this app asks its linked hub (hub API 2.1, ../../../packages/sdk/src/hub/app-link/hub-reads.ts), every call
 * signed with the device key the link holds (the hub answers for the install's owner, through P.24's gate):
 *
 *  - P.17: the memory bridge's app → hub read. `recall_memory` in a session reads the owner's AutoHUB notes through
 *    signed `POST /app/memory/read` (../memory/hub-bridge.ts › HubMemoryReader, planted by this module).
 *  - P.5: the Launch Site picker. The jobs the owner may link a project to, the job a project belongs to, linking and
 *    unlinking from this app. The hub's gates decide (the plugin's `linkJob`); this app keeps the job a project
 *    belongs to only once the hub agreed (`app_link_project_jobs`, read by P.8's spend and P.15's insight rows).
 *  - A project deleted here unlinks its job first (`releaseProject`), so the hub's Code tab shows it gone.
 *
 * A hidden project is never linked from here (the hub cannot reach it). Accounts phase 4b: the person's picker acts
 * on the PRIMARY link's hub and its jobs (the first paired; choosing another hub here is Phase 5's UI); a project
 * deleted here lets go of its job on every hub that has one.
 */
import {
  AppLinkError,
  createAppLinkClient,
  signerFromKey,
  type AppLinkClient,
  type AppLinkHubJob,
  type AppLinkJobOfAnswer,
  type AppLinkLinkedJob,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { conflict, HttpError, notFound } from '../../core/errors.ts';
import type { ProjectRelease } from '../../core/events.ts';
import type { AppServices } from '../../core/module.ts';
import { setHubMemoryReader, type HubMemoryNote } from '../memory/hub-bridge.ts';
import { openDeviceKey } from './key.ts';
import { jobLinksOf, linkedJobOf, linkJob, unlinkJob } from './ops/store.ts';
import { hiddenProjects } from './remote.ts';
import { appLinkDb, LINK_ROW_ID, loadLink } from './repo.ts';
import { kickAll } from './runner.ts';
import { appLinkSeams } from './seams.ts';

/**
 * A client of the hub of the link `linkId` (none: the primary link), signing with that link's device key; null when
 * there is no such link. Accounts phase 4b: code acting for a hub (its work, its card, its project's job) names it.
 */
export async function hubClientOf(
  services: AppServices,
  timeoutMs?: number,
  // A request's own transaction (a route asking the hub): the bare handle would wait for it forever on SQLite.
  db: Parameters<typeof loadLink>[0] = services.db,
  linkId?: string,
): Promise<AppLinkClient | null> {
  const link = await loadLink(db, linkId);
  if (link === undefined) return null;
  return createAppLinkClient({
    hubUrl: link.hub_url,
    signer: signerFromKey(link.install_id, openDeviceKey(services, link.install_id, link.private_key_sealed)),
    fetch: (input, init) => appLinkSeams.fetch(input, init),
    now: () => services.now().getTime(),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

/** The read `recall_memory` makes through the link (P.17); it throws when the hub does not answer (→ `failed`). */
export function plantHubMemoryReader(): void {
  setHubMemoryReader({
    async linked(services) {
      return (await loadLink(services.db)) !== undefined;
    },
    async read(services, request, signal): Promise<readonly HubMemoryNote[]> {
      const client = await hubClientOf(services);
      if (client === null) throw new Error('the app is not linked');
      return (await client.readMemory(request, signal)).notes;
    },
  });
}

// ── P.5: the picker ─────────────────────────────────────────────────────────────────────────────────────────

/** The answer of the app's own `/v1/app-link/projects/:id/job` routes. */
export interface ProjectJobView {
  readonly projectId: string;
  /** The job this app keeps for the project (what its spend and insight rows name), or null. */
  readonly linked: AppLinkLinkedJob | null;
  /** The hub's view of it; null when the hub could not be asked (`hubError` says why). */
  readonly hub: AppLinkJobOfAnswer | null;
  readonly hubError: string | null;
  /** This app's project data folder (PROJECT_FOLDER): the file picker never offers it. */
  readonly projectFolder: string;
}

/** The primary link's id (the first link's when none is paired). */
const primaryId = async (services: AppServices): Promise<string> => (await loadLink(services.db))?.id ?? LINK_ROW_ID;

async function linkedClient(services: AppServices, linkId?: string): Promise<AppLinkClient> {
  const client = await hubClientOf(services, undefined, undefined, linkId);
  if (client === null) throw conflict('This app is not linked to a hub.');
  return client;
}

/** A hub refusal as this app's own error (the hub's code kept in the message, the person's copy picks it up). */
function hubFailure(error: unknown, what: string): HttpError {
  if (error instanceof AppLinkError) {
    if (error.status === 404)
      return new HttpError('unavailable', `The hub cannot ${what} yet (it has no route for it).`);
    if (error.status === 401) return new HttpError('forbidden', `The hub refused this app (${error.code}).`);
    if (error.status >= 400 && error.status < 500) return conflict(`The hub refused to ${what} (${error.code}).`);
  }
  return new HttpError('unavailable', 'The hub could not be reached.', { retryable: true });
}

async function visibleProject(services: AppServices, projectId: string): Promise<void> {
  const exists = await appLinkDb(services.db)
    .selectFrom('code_projects')
    .select('id')
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (exists === undefined) throw notFound('The project');
  if ((await hiddenProjects(services)).has(projectId)) throw conflict('The project is hidden from the hub.');
}

export async function listHubJobs(services: AppServices, search: string): Promise<readonly AppLinkHubJob[]> {
  const client = await linkedClient(services);
  try {
    return (await client.listJobs({ search })).jobs;
  } catch (error) {
    throw hubFailure(error, 'list its jobs');
  }
}

export async function projectJob(services: AppServices, projectId: string): Promise<ProjectJobView> {
  const linkId = await primaryId(services);
  const linked = await linkedJobOf(services.db, projectId, linkId);
  const projectFolder = services.config.PROJECT_FOLDER;
  const client = await hubClientOf(services, undefined, undefined, linkId);
  if (client === null) return { projectId, linked, hub: null, hubError: 'not-linked', projectFolder };
  try {
    return { projectId, linked, hub: await client.jobOf(projectId), hubError: null, projectFolder };
  } catch (error) {
    return {
      projectId,
      linked,
      hub: null,
      hubError: error instanceof AppLinkError ? error.code : 'unreachable',
      projectFolder,
    };
  }
}

export async function linkProjectJob(
  services: AppServices,
  projectId: string,
  job: { readonly launchSiteJobId: string; readonly businessId: string },
): Promise<ProjectJobView> {
  await visibleProject(services, projectId);
  const linkId = await primaryId(services);
  const client = await linkedClient(services, linkId);
  let linked;
  try {
    linked = await client.linkJob({ projectId, launchSiteJobId: job.launchSiteJobId, businessId: job.businessId });
  } catch (error) {
    throw hubFailure(error, 'link the project');
  }
  await linkJob(
    services.db,
    { projectId, launchSiteJobId: linked.launchSiteJobId, businessId: linked.businessId },
    'app',
    services.now(),
    linkId,
  );
  kickAll(services, 'projects');
  return projectJob(services, projectId);
}

export async function unlinkProjectJob(services: AppServices, projectId: string): Promise<ProjectJobView> {
  const linkId = await primaryId(services);
  const client = await linkedClient(services, linkId);
  try {
    await client.unlinkJob(projectId);
  } catch (error) {
    throw hubFailure(error, 'unlink the project');
  }
  await unlinkJob(services.db, projectId, linkId);
  kickAll(services, 'projects');
  return {
    projectId,
    linked: null,
    hub: { linked: false },
    hubError: null,
    projectFolder: services.config.PROJECT_FOLDER,
  };
}

/** How long a deleted project waits on the hub to unlink its job before it is reported `failed`. */
const RELEASE_TIMEOUT_MS = 10_000;

/**
 * `releaseProject` (a project deleted here, ../code/projects-delete.ts): the hub unlinks its job first, so the job's
 * Code tab shows the project gone rather than broken. Null when it was not linked; `ok: false` when the hub could not
 * be told (offline, or its gates refused): the delete goes on and says so.
 */
export async function releaseDeletedProject(projectId: string, services: AppServices): Promise<ProjectRelease | null> {
  // Every hub that has a job for it (accounts phase 4b), each asked through its own link.
  const links = await jobLinksOf(services.db, projectId);
  if (links.length === 0) return null;
  let ok = true;
  for (const linkId of links) {
    const client = await hubClientOf(services, RELEASE_TIMEOUT_MS, undefined, linkId);
    if (client === null) {
      ok = false;
      continue;
    }
    try {
      await client.unlinkJob(projectId);
    } catch (error) {
      services.log.warn({ err: error, projectId, linkId }, 'app-link: the hub could not unlink a deleted project');
      ok = false;
      continue;
    }
    await unlinkJob(services.db, projectId, linkId);
  }
  return { kind: 'hub-job', ok };
}
