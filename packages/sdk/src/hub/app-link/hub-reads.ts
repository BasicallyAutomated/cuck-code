/**
 * What the app asks the hub (hub API 2.1, signed like every app call; the hub answers for the install's OWNER, never
 * a person named in the body: a device acts for exactly one person, P.24's gate decides whether they still may):
 *
 *   memory read  POST APP_LINK_PATHS.memoryRead  { query, limit? }  the owner's AutoHUB notes they may see (P.17; the
 *                                                                  connector's `memory.read` scope, C4e.1)
 *   jobs         POST APP_LINK_PATHS.jobs        { search? }        the Launch Site jobs the owner may link a project
 *                                                                  to, across the organizations with the app's plugin (P.5)
 *   link a job   POST APP_LINK_PATHS.jobsLink    { projectId, launchSiteJobId, businessId }   from the app's picker
 *   job of       POST APP_LINK_PATHS.jobsOf      { projectId }      the job a project belongs to, as the hub sees it
 *   unlink       POST APP_LINK_PATHS.jobsUnlink  { projectId }      the app's project leaves its job
 *   job file     POST APP_LINK_PATHS.jobsFiles   { projectId, transferId, mimeType }   a finished `file` transfer (sent
 *                                                                  first, `purpose: 'file'`) placed in the linked job's
 *                                                                  files; refused `files-not-permitted` without the job's
 *                                                                  `files.upload` (403)
 *
 * And the hub's op the other way round: `projects.unlinkJob` (./remote.ts), the hub unlinking a job from its side.
 * Every answer is the hub's: the app shows it and keeps the job a project belongs to (`app_link_project_jobs`).
 */

/** One note of the owner's AutoHUB memory (already filtered by the hub to what they may see). */
export interface AppLinkHubNote {
  readonly id: string;
  readonly text: string;
  readonly kind: string;
  /** The hub's category name, for display only: the hub has already applied its permission keys. */
  readonly category: string | null;
}

export interface AppLinkMemoryReadRequest {
  readonly query: string;
  readonly limit?: number;
}

export interface AppLinkMemoryReadAnswer {
  readonly notes: readonly AppLinkHubNote[];
  /** What was searched, so the app's model can tell "nothing visible" from "nothing there". */
  readonly searched: string;
}

/** A Launch Site job (a hub project) as the picker shows it. */
export interface AppLinkHubJob {
  readonly id: string;
  readonly businessId: string;
  readonly businessName: string;
  readonly title: string;
  /** The job's code (`SW-0007`). */
  readonly code: string;
  readonly phase: string;
  readonly status: string;
  readonly archived: boolean;
  readonly projectManager: { readonly id: string; readonly displayName: string } | null;
}

export interface AppLinkJobsRequest {
  readonly search?: string;
}

export interface AppLinkJobsAnswer {
  readonly jobs: readonly AppLinkHubJob[];
}

export interface AppLinkJobLinkRequest {
  readonly projectId: string;
  readonly launchSiteJobId: string;
  readonly businessId: string;
}

export interface AppLinkJobLinked {
  readonly projectId: string;
  readonly launchSiteJobId: string;
  readonly businessId: string;
  readonly linkedAt: string;
}

/**
 * The job a project belongs to, as the hub sees it: not linked; linked but the owner can no longer open the job
 * (`withheld` names the key); or linked, with the job (`frozen` once the job was archived: the link no longer moves).
 */
export type AppLinkJobOfAnswer =
  | { readonly linked: false }
  | { readonly linked: true; readonly withheld: string }
  | { readonly linked: true; readonly frozen: boolean; readonly job: AppLinkHubJob };

export interface AppLinkJobUnlinked {
  readonly projectId: string;
  /** False when the project was not linked at the hub (unlinking it again is not an error). */
  readonly unlinked: boolean;
}

export interface AppLinkJobFileRequest {
  readonly projectId: string;
  readonly transferId: string;
  readonly mimeType: string;
  /**
   * True: the person may not add files to the job directly, so ask the job's file manager instead. The hub files a
   * request (`placement: 'offered'`, with its `offerId`) rather than refusing `files-not-permitted`; omitted, it
   * places the file or refuses as before.
   */
  readonly offer?: boolean;
}

/** The hub's `placed` answer: the one P-Box file, and whether it is in the job's files now or only offered. */
export interface AppLinkJobFilePlaced {
  readonly fileId: string;
  readonly launchSiteJobId: string;
  readonly placement: 'placed' | 'offered';
  /** The hub's request for the job's file manager, when `placement` is `offered`. */
  readonly offerId?: string;
}

/** The refusals of the job routes (an `error.code`), besides the link's own (`unauthorized`, …). */
export const APP_LINK_JOB_REFUSALS = [
  'job-not-permitted',
  'job-archived',
  'link-frozen',
  'plugin-off',
  'app-project-not-found',
  'no-such-app',
  // The job's files (`POST jobsFiles`):
  'not-linked',
  'files-not-permitted',
  'no-such-transfer',
  'file-refused',
  // One transfer asked to be placed twice at once (the hub is still working on the first):
  'transfer-in-flight',
] as const;
export type AppLinkJobRefusal = (typeof APP_LINK_JOB_REFUSALS)[number];

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const text = (value: unknown, max = 300): string => (typeof value === 'string' ? value.slice(0, max) : '');

/** A job as the hub answered it, kept to what the picker shows; null when it is not a job. */
export function hubJobOf(value: unknown): AppLinkHubJob | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Readonly<Record<string, unknown>>;
  if (typeof v['id'] !== 'string' || !ID.test(v['id'])) return null;
  if (typeof v['businessId'] !== 'string' || !ID.test(v['businessId'])) return null;
  const pm = v['projectManager'] as { id?: unknown; displayName?: unknown } | null | undefined;
  return {
    id: v['id'],
    businessId: v['businessId'],
    businessName: text(v['businessName'], 200),
    title: text(v['title']),
    code: text(v['code'], 40),
    phase: text(v['phase'], 80),
    status: text(v['status'], 40),
    archived: v['archived'] === true,
    projectManager:
      typeof pm?.id === 'string' && typeof pm.displayName === 'string'
        ? { id: pm.id.slice(0, 100), displayName: pm.displayName.slice(0, 200) }
        : null,
  };
}

/** The hub's `jobs` answer, kept to jobs (anything else is dropped). */
export function hubJobsOf(value: unknown): readonly AppLinkHubJob[] {
  const list = (value as { jobs?: unknown } | null)?.jobs;
  if (!Array.isArray(list)) return [];
  return (list as unknown[])
    .map(hubJobOf)
    .filter((job): job is AppLinkHubJob => job !== null)
    .slice(0, 50);
}

/** The hub's `job of` answer, read strictly (anything unexpected reads as not linked). */
export function hubJobOfAnswer(value: unknown): AppLinkJobOfAnswer {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Readonly<Record<string, unknown>>;
  if (v['linked'] !== true) return { linked: false };
  if (typeof v['withheld'] === 'string') return { linked: true, withheld: v['withheld'].slice(0, 100) };
  const job = hubJobOf(v['job']);
  return job === null ? { linked: false } : { linked: true, frozen: v['frozen'] === true, job };
}
