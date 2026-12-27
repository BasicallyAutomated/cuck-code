/**
 * Previews and published builds (DESIGN.md § Hosting browser projects as Front Pages; ledger A2c.1, A2c.3–A2c.5):
 *
 *  - a project's LIVE preview: its dev server in the sandbox, reached through the hub's preview proxy (WebSockets
 *    too, so hot reload works), signed-in viewers by default, woken on the first visit and stopped when idle;
 *  - PUBLISHED pages: versioned bundles of a build, served at an opaque origin (`/p/<pageId>/`), each publish a
 *    version that can be rolled back or compared; Publish is offered only when the build passes the "works as a
 *    page" check;
 *  - a page's MULTIPLAYER server: the project's own server in its sandbox behind the page's one socket, started by the
 *    first player and stopped by the last, with player and time caps (a public page's are hard caps);
 *  - SHARES: private (people who can see the project), named people, a password, or public.
 *
 * Opening one answers a short-lived capability URL; the page's own requests carry no session.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type PreviewShareMode = 'private' | 'people' | 'password' | 'public';

export interface PreviewShare {
  readonly mode: PreviewShareMode;
  /** The named people (mode `people`). */
  readonly people: readonly { readonly userId: Id; readonly email: string; readonly displayName: string }[];
  readonly hasPassword: boolean;
  /** The link to give out (the hub's own address; who it opens for is the mode). */
  readonly link: string;
}

export type LivePreviewState = 'stopped' | 'starting' | 'running';

export interface LivePreview {
  readonly projectId: Id;
  /** The port the dev server listens on inside the sandbox. */
  readonly port: number;
  /** How the hub starts it when a visit wakes the preview; null: someone starts it in a terminal. */
  readonly command: readonly string[] | null;
  readonly state: LivePreviewState;
  readonly share: PreviewShare;
  /** The last activity through the proxy; null before any. */
  readonly lastActivityAt: IsoTimestamp | null;
}

export type WorksSeverity = 'blocks' | 'warns' | 'notes';

export type WorksCode =
  | 'url-worker'
  | 'shared-array-buffer'
  | 'indexeddb-open'
  | 'root-absolute'
  | 'no-index'
  | 'indexeddb'
  | 'service-worker'
  | 'document-cookie'
  | 'hub-api'
  | 'module-worker'
  | 'local-storage';

export interface WorksFinding {
  readonly code: WorksCode;
  readonly severity: WorksSeverity;
  readonly file: string;
  readonly line: number | null;
}

/** "Works as a page / needs a service" for a build folder. */
export interface BuildCheck {
  readonly dir: string;
  readonly verdict: 'page' | 'service';
  readonly findings: readonly WorksFinding[];
  readonly files: number;
  readonly bytes: number;
  /** Text files read, and files not read (binary, or past the size cap). */
  readonly scanned: number;
  readonly skipped: number;
}

export interface BuildVersion {
  readonly version: number;
  readonly createdAt: IsoTimestamp;
  readonly createdBy: Id;
  readonly bytes: number;
  readonly files: number;
  readonly note: string | null;
  readonly verdict: 'page' | 'service';
}

export interface MultiplayerSettings {
  readonly command: readonly string[];
  readonly port: number;
  readonly maxPlayers: number;
  readonly timeLimitSeconds: number;
  /**
   * Where the game server runs (A2c.4): absent or null = the project's sandbox on the hub; else a sandbox on this
   * paired machine, in the project's folder there. The person who sets it needs Sandbox on that machine, and the
   * server runs as them (their level is checked again at every start).
   */
  readonly machine?: MultiplayerMachine | null | undefined;
}

/** A worker that hosts a page's game server: the machine, and the project's folder on it (an absolute POSIX path). */
export interface MultiplayerMachine {
  readonly machineId: Id;
  readonly folder: string;
}

export type MultiplayerEnd = 'last-leave' | 'time-cap' | 'exited' | 'failed';

export interface MultiplayerState {
  readonly running: boolean;
  readonly players: number;
  readonly startedAt: IsoTimestamp | null;
  readonly lastEnd: MultiplayerEnd | null;
  /** The caps in force (a public page's are lowered to the hard caps). */
  readonly maxPlayers: number;
  readonly timeLimitSeconds: number;
}

export interface PublishedPage {
  readonly id: Id;
  readonly projectId: Id;
  readonly name: string;
  /** The version a new visit gets (null: none published yet). */
  readonly currentVersion: number | null;
  /** Newest first. */
  readonly versions: readonly BuildVersion[];
  readonly share: PreviewShare;
  readonly multiplayer: MultiplayerSettings | null;
  readonly multiplayerState: MultiplayerState | null;
}

export interface PreviewsData {
  readonly live: LivePreview | null;
  readonly pages: readonly PublishedPage[];
}

export interface SetLivePreviewRequest {
  readonly port: number;
  readonly command: readonly string[] | null;
}

/** A capability URL: open it (a new window or the preview pane's frame) before it expires. */
export interface PreviewOpen {
  readonly url: string;
  readonly expiresAt: IsoTimestamp;
}

export interface CheckBuildRequest {
  /** The build folder, relative to the project (`dist`). */
  readonly dir: string;
}

export interface PublishBuildRequest {
  /** A new version of this page; null: a new page. */
  readonly pageId: Id | null;
  readonly dir: string;
  /** The page's name (a new page; ignored for a new version). */
  readonly name: string;
  readonly note: string | null;
}

export interface SetBuildVersionRequest {
  readonly version: number;
}

export interface CompareBuildsQuery {
  readonly from: number;
  readonly to: number;
}

export interface BuildComparison {
  readonly from: number;
  readonly to: number;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
  readonly unchanged: number;
}

export type PreviewShareTarget =
  { readonly kind: 'live'; readonly projectId: Id } | { readonly kind: 'page'; readonly pageId: Id };

export interface SetPreviewShareRequest {
  readonly target: PreviewShareTarget;
  readonly mode: PreviewShareMode;
  /** The named people's addresses (mode `people`); ignored otherwise. */
  readonly people: readonly string[];
  /** A new password (mode `password`); null keeps the current one. */
  readonly password: string | null;
}

export interface SetMultiplayerRequest {
  readonly settings: MultiplayerSettings | null;
}

export type ChoiceStatus = 'open' | 'picked';

/** One option of a choice: a short title, what it means, and optionally a published page of the project to look at. */
export interface ChoiceOption {
  /** `o1`, `o2`, …: stable for the choice. */
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly pageId: Id | null;
}

/** A choice a session put to its person (A2c.6): the options side by side; the pick goes back to the session. */
export interface ChoiceSet {
  readonly id: Id;
  readonly projectId: Id;
  readonly sessionId: Id;
  readonly question: string;
  readonly options: readonly ChoiceOption[];
  readonly status: ChoiceStatus;
  readonly pickedOptionId: string | null;
  readonly pickedAt: IsoTimestamp | null;
  readonly createdAt: IsoTimestamp;
  /** The viewer is the session's own person and the choice is still open. */
  readonly canPick: boolean;
}

export interface PickChoiceRequest {
  readonly optionId: string;
}

// @gen:types

export const previewsApi = defineApi({
  endpoints: {
    getPreviews: endpoint.get('/v1/projects/:projectId/previews').returns<PreviewsData>(),
    setLivePreview: endpoint
      .put('/v1/projects/:projectId/previews/live')
      .body<SetLivePreviewRequest>()
      .returns<LivePreview>(),
    openLivePreview: endpoint.post('/v1/projects/:projectId/previews/live/open').returns<PreviewOpen>(),
    /**
     * Stop the live preview's dev server on purpose (the Previews panel's Stop, the agent's `preview_server` stop):
     * the next visit (`openLivePreview` or a link) wakes it again. Needs the right to change the project.
     */
    stopLivePreview: endpoint.post('/v1/projects/:projectId/previews/live/stop').returns<LivePreview>(),
    /** Stop it and wake it again in one call, so no visit slips between the two. */
    restartLivePreview: endpoint.post('/v1/projects/:projectId/previews/live/restart').returns<LivePreview>(),
    /**
     * The project's own files, live, for the in-app preview tab (2026-11-26): a capability URL for
     * `/pf/<projectId>/c/<cap>/`, served straight from the project folder on the preview origin, never cached; the
     * page reloads (or swaps a stylesheet) as files change. A person who may read the project.
     */
    openFilesPreview: endpoint.post('/v1/projects/:projectId/previews/files/open').returns<PreviewOpen>(),
    checkBuild: endpoint.post('/v1/projects/:projectId/previews/check').body<CheckBuildRequest>().returns<BuildCheck>(),
    publishBuild: endpoint
      .post('/v1/projects/:projectId/previews/builds')
      .body<PublishBuildRequest>()
      .returns<PublishedPage>(),
    setBuildVersion: endpoint
      .put('/v1/previews/pages/:pageId/current')
      .body<SetBuildVersionRequest>()
      .returns<PublishedPage>(),
    compareBuilds: endpoint
      .get('/v1/previews/pages/:pageId/compare')
      .query<CompareBuildsQuery>()
      .returns<BuildComparison>(),
    setPreviewShare: endpoint.put('/v1/previews/shares').body<SetPreviewShareRequest>().returns<PreviewShare>(),
    setMultiplayer: endpoint
      .put('/v1/previews/pages/:pageId/multiplayer')
      .body<SetMultiplayerRequest>()
      .returns<PublishedPage>(),
    openBuild: endpoint.post('/v1/previews/pages/:pageId/open').returns<PreviewOpen>(),
    getChoices: endpoint.get('/v1/previews/choices/:choiceId').returns<ChoiceSet>(),
    pickChoice: endpoint.post('/v1/previews/choices/:choiceId/pick').body<PickChoiceRequest>().returns<ChoiceSet>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getPreviews: (projectId: Id, options?: RequestOptions) => request('getPreviews', { path: { projectId } }, options),
    setLivePreview: (projectId: Id, body: SetLivePreviewRequest, options?: RequestOptions) =>
      request('setLivePreview', { path: { projectId }, body }, options),
    openLivePreview: (projectId: Id, options?: RequestOptions) =>
      request('openLivePreview', { path: { projectId } }, options),
    stopLivePreview: (projectId: Id, options?: RequestOptions) =>
      request('stopLivePreview', { path: { projectId } }, options),
    restartLivePreview: (projectId: Id, options?: RequestOptions) =>
      request('restartLivePreview', { path: { projectId } }, options),
    openFilesPreview: (projectId: Id, options?: RequestOptions) =>
      request('openFilesPreview', { path: { projectId } }, options),
    checkBuild: (projectId: Id, body: CheckBuildRequest, options?: RequestOptions) =>
      request('checkBuild', { path: { projectId }, body }, options),
    publishBuild: (projectId: Id, body: PublishBuildRequest, options?: RequestOptions) =>
      request('publishBuild', { path: { projectId }, body }, options),
    setBuildVersion: (pageId: Id, body: SetBuildVersionRequest, options?: RequestOptions) =>
      request('setBuildVersion', { path: { pageId }, body }, options),
    compareBuilds: (pageId: Id, query: CompareBuildsQuery, options?: RequestOptions) =>
      request('compareBuilds', { path: { pageId }, query }, options),
    setPreviewShare: (body: SetPreviewShareRequest, options?: RequestOptions) =>
      request('setPreviewShare', { body }, options),
    setMultiplayer: (pageId: Id, body: SetMultiplayerRequest, options?: RequestOptions) =>
      request('setMultiplayer', { path: { pageId }, body }, options),
    openBuild: (pageId: Id, options?: RequestOptions) => request('openBuild', { path: { pageId } }, options),
    getChoices: (choiceId: Id, options?: RequestOptions) => request('getChoices', { path: { choiceId } }, options),
    pickChoice: (choiceId: Id, body: PickChoiceRequest, options?: RequestOptions) =>
      request('pickChoice', { path: { choiceId }, body }, options),
    // @gen:client
  }),
});
