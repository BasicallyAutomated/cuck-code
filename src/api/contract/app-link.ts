/**
 * Connections › AutoHUB (ledger L.19, the app's half of P.1; server/features/app-link): this app linked to a hub's
 * app plugin by a one-time code and a device key (hub API 2.0, `@cuckcode/sdk/hub`'s app link). The person
 * makes the code at the hub ("Connect an app"), types the hub's address and the code here, and the app
 * makes its Ed25519 key, keeps the private half sealed under the app secret (L.2) and dials out. From then on the
 * hub reaches this app's projects, every one but those the person hides here; the people the hub permits decide
 * the rest at the hub (2026-11-17, Q1 and Q10). Unlinking stops the stream and wipes the key.
 *
 * Secret values never cross the link: a project secret travels as its reference only.
 *
 * Accounts phase 4b: several hubs may be paired at once, one link each (`linkId`; the first keeps 'link'). The single-
 * link routes answer for the primary link (the first paired) and refuse a change (409) while there are more than
 * one; `listAppLinks` and the routes by `:linkId` say and change each.
 */
import type { AppLinkApiVersionString, AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/wire.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type {
  DecideHubApprovalRequest,
  DecideHubPublishRequest,
  HubApprovalPart,
  HubCard,
  HubPublishPart,
} from './hub-cards.ts';

export type { AppLinkApiVersionString, AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/wire.ts';
import type { AppLinkHubJob, AppLinkJobOfAnswer } from '../../../packages/sdk/src/hub/app-link/hub-reads.ts';
import type { AppLinkLinkedJob } from '../../../packages/sdk/src/hub/app-link/remote.ts';
export type { AppLinkHubJob, AppLinkJobOfAnswer } from '../../../packages/sdk/src/hub/app-link/hub-reads.ts';
export type { AppLinkLinkedJob } from '../../../packages/sdk/src/hub/app-link/remote.ts';

/**
 * The link's four states (the view's four):
 *  - unlinked     nothing paired (or unlinked again);
 *  - connecting   paired, the stream is being opened (or reopened after a drop);
 *  - connected    the stream is open and its heartbeats arrive;
 *  - unreachable  paired, but the hub cannot be reached or refused us (`problem` says which); it keeps retrying,
 *                 backing off, unless the problem is one only the person can fix (`incompatible`, `revoked`).
 */
export const APP_LINK_STATES = ['unlinked', 'connecting', 'connected', 'unreachable'] as const;
export type AppLinkState = (typeof APP_LINK_STATES)[number];

export const APP_LINK_PROBLEMS = ['network', 'refused', 'incompatible', 'revoked'] as const;
export type AppLinkProblem = (typeof APP_LINK_PROBLEMS)[number];

export interface AppLinkHubSummary {
  readonly name: string;
  /** The plugin base URL the person entered. */
  readonly url: string;
  /** The hub person who made the code (the link's owner there). */
  readonly ownerName: string;
  readonly version: string;
  readonly apiVersion: string;
}

export interface AppLinkHandedOffWork {
  readonly running: number;
  readonly reporting: number;
  readonly reported: number;
}

export interface AppLinkStatus {
  /** Accounts phase 4b: which link this is ('link' for the first hub paired); null when unlinked. */
  readonly linkId: string | null;
  readonly state: AppLinkState;
  readonly problem: AppLinkProblem | null;
  readonly hub: AppLinkHubSummary | null;
  readonly pairedAt: IsoTimestamp | null;
  readonly lastContactAt: IsoTimestamp | null;
  /** What the link uses (both sides offer it). */
  readonly capabilities: readonly AppLinkCapability[];
  /** Rows waiting for the hub (spend, insights, audit, attention). */
  readonly pendingRows: number;
  /** Projects the hub can reach (all but the hidden ones). */
  readonly visibleProjects: number;
  /**
   * Hub tasks handed off to this app (P.6, P.7): `running` are being worked on or checked by the verifier,
   * `reporting` are decided and wait for the hub to acknowledge the report, `reported` the hub has.
   */
  readonly handedOffWork: AppLinkHandedOffWork;
  /** The hub API this app speaks. */
  readonly apiVersion: AppLinkApiVersionString;
  /**
   * 2.8: the person's "Open this app inside AutoHUB" (on by default). On, this app offers the hub `hostedUi`: the hub's
   * plugin shows this app's own UI and the UI's calls reach this app through the link, as the owner (Approve and
   * Publish work there). Kept across unlinking.
   */
  readonly hostedUi: boolean;
}

/** Accounts phase 4b: every paired hub's link, the primary first. */
export interface AppLinks {
  readonly links: readonly AppLinkStatus[];
}

/** 2.8: Settings › Hub connection › "Open this app inside AutoHUB". */
export interface SetAppLinkHostedUiRequest {
  readonly enabled: boolean;
}

export interface PairAppLinkRequest {
  /** The hub's app plugin address (`https://hub.example/api/plugins/acme`). */
  readonly hubUrl: string;
  /** The one-time code the hub showed. */
  readonly code: string;
  /** What the hub calls this computer (default: the machine's name). */
  readonly name?: string;
}

export interface AppLinkProjectEntry {
  readonly projectId: Id;
  readonly name: string;
  /** False when the person hid it from the hub. */
  readonly visible: boolean;
}

export interface AppLinkProjects {
  readonly projects: readonly AppLinkProjectEntry[];
}

export interface SetAppLinkProjectRequest {
  readonly visible: boolean;
}

/**
 * P.5, the app's own picker: the Launch Site jobs the hub's owner may link a project to (the hub decides which, across
 * the organizations with the app's plugin), the job a project belongs to, and linking or unlinking it from here.
 */
export interface AppLinkJobsQuery {
  readonly search?: string;
}

export interface AppLinkJobs {
  readonly jobs: readonly AppLinkHubJob[];
}

export interface AppLinkProjectJob {
  readonly projectId: Id;
  /** The job this app keeps for the project (its spend and insight rows name it), or null. */
  readonly linked: AppLinkLinkedJob | null;
  /** The hub's view of it; null when the hub could not be asked (`hubError` says why). */
  readonly hub: AppLinkJobOfAnswer | null;
  readonly hubError: string | null;
  /**
   * This app's project data folder (`.acme-code`): the one "Send a file…" never offers. Configured per install
   * (PROJECT_FOLDER), so the picker reads it here instead of assuming the brand's default.
   */
  readonly projectFolder: string;
}

export interface LinkAppLinkProjectJobRequest {
  readonly launchSiteJobId: string;
  readonly businessId: string;
}

/**
 * P.5, "Send to the job's files": one file of a linked project (a path inside the project) goes up as a chunked
 * transfer to the linked job's files. Nothing leaves without the hub's gates: a refusal (the job's `files.upload`
 * not held, an archived job, a frozen link, a file type the hub's upload rules refuse) comes back as `sent: false`
 * with the hub's own code, never as an error the screen has to guess at.
 */
export interface SendAppLinkProjectFileRequest {
  /** The file's path inside the project (forward slashes, never outside it). */
  readonly path: string;
  /**
   * True after the hub refused a direct add (`files-not-permitted`): ask the job's file manager instead (the hub files
   * a request, `placement: 'offered'`). Omitted: the file is placed in the job's files or refused.
   */
  readonly offer?: boolean;
}

export type AppLinkJobFileSent =
  | {
      readonly projectId: Id;
      readonly path: string;
      readonly sent: true;
      /** The one P-Box file at the hub. */
      readonly fileId: string;
      readonly launchSiteJobId: string;
      /** `placed`: it is in the job's files now; `offered`: waiting for the job's file manager. */
      readonly placement: 'placed' | 'offered';
      /** The hub's request for the job's file manager, when `placement` is `offered`. */
      readonly offerId?: string;
    }
  | {
      readonly projectId: Id;
      readonly path: string;
      readonly sent: false;
      /** The hub's refusal code (`files-not-permitted`, `job-archived`, `link-frozen`, `not-linked`, …). */
      readonly refusal: string;
    };

/** P.9: Publish to AutoHUB for one project (its demo build as a Front Page build at the hub). */
export interface PublishAppLinkProjectRequest {
  readonly title: string;
  /**
   * Opt in, for this publish only, to the network a build that needs `npm install` has to have: the install runs in the
   * sandbox with egress to the package registries alone (the project's own blocks still win). Omitted: no network.
   */
  readonly network?: boolean;
  /**
   * The organization at the hub to publish into, when the person picked one: the hub asks (`choose-organization`)
   * when they are in several with Cuck Code on, and offers them in the failed publish's `organizations`.
   */
  readonly businessId?: string;
}

export interface AppLinkPublished {
  readonly projectId: Id;
  /** The hub's id for the publish request. */
  readonly publishId: string;
  readonly buildId: string;
  readonly version: number;
  /** The private link, relative to the hub (its plugin route that opens the build). */
  readonly url: string;
}

/** P.9: how the newest publish of a project is going (what the Publish action shows while it runs, and after). */
export const APP_LINK_PUBLISH_PHASES = ['building', 'zipping', 'sending', 'delivering', 'done'] as const;
export type AppLinkPublishPhase = (typeof APP_LINK_PUBLISH_PHASES)[number];

export interface AppLinkPublishProgress {
  readonly projectId: Id;
  readonly publishId: string;
  readonly state: 'building' | 'delivered' | 'failed';
  readonly phase: AppLinkPublishPhase;
  /** While sending: the pieces of the zip the hub holds, of all of them (0 of 0 before it is cut). */
  readonly piecesSent: number;
  readonly piecesTotal: number;
  /** A failed publish: the reason's code and its words (a build that needs `npm install` says so). */
  readonly code: string | null;
  readonly message: string | null;
  /** A request the hub refused with `choose-organization`: the organizations the person may publish into. */
  readonly organizations?: readonly { readonly id: string; readonly name: string }[];
}

export interface AppLinkPublishState {
  /** The project's newest publish; null when it has none. */
  readonly publish: AppLinkPublishProgress | null;
}

/**
 * P.12: "Stage in AutoHUB" for a plugin the project's session built (`autohub-plugin validate . --strict`, then `pack`
 * makes an `.ahplugin`). STAGED only: a platform admin reviews it at the hub and presses Apply & restart there; nothing
 * is installed by this.
 */
export interface AppLinkPluginPackage {
  /** Relative to the project's folder, `/`-separated. */
  readonly path: string;
  readonly bytes: number;
  /** When the package was made (ISO). */
  readonly modifiedAt: string;
  /** False when it is over the 8 MiB the hub takes in one request (it goes through Admin › Platform › Plugins). */
  readonly stageable: boolean;
}

export interface AppLinkPluginPackages {
  readonly projectId: Id;
  readonly packages: readonly AppLinkPluginPackage[];
}

export interface StageAppLinkPluginRequest {
  /** One of the project's packages, from `listAppLinkPluginPackages`. */
  readonly path: string;
}

/** What the hub (or its absence) answered: staged, refused with its reason by code, or the app is offline. */
export type AppLinkPluginStaged =
  | {
      readonly state: 'staged';
      readonly projectId: Id;
      readonly path: string;
      readonly pluginId: string;
      readonly version: string;
      readonly action: string;
      readonly warnings: readonly string[];
      /** The hub's own words: staged, not applied. */
      readonly next: string;
    }
  | {
      readonly state: 'refused';
      readonly projectId: Id;
      readonly path: string;
      /** The hub's gap (`not-permitted`, `impersonating`, `too-large`, `not-a-package`, `refused`, `unavailable`) or its refusal code. */
      readonly code: string;
      readonly why: string;
      /** The hub's own validation errors, verbatim. */
      readonly errors: readonly string[];
    }
  | { readonly state: 'app-offline'; readonly projectId: Id; readonly path: string; readonly why: string };

export const appLinkApi = defineApi({
  endpoints: {
    getAppLink: endpoint.get('/v1/app-link').returns<AppLinkStatus>(),
    pairAppLink: endpoint.post('/v1/app-link/pair').body<PairAppLinkRequest>().returns<AppLinkStatus>(),
    unlinkApp: endpoint.delete('/v1/app-link').returns<AppLinkStatus>(),
    // Hub API 2.8: "Open this app inside AutoHUB" (offers `hostedUi`; the link reconnects so the hub hears it).
    setAppLinkHostedUi: endpoint
      .put('/v1/app-link/hosted-ui')
      .body<SetAppLinkHostedUiRequest>()
      .returns<AppLinkStatus>(),
    listAppLinkProjects: endpoint.get('/v1/app-link/projects').returns<AppLinkProjects>(),
    setAppLinkProject: endpoint
      .patch('/v1/app-link/projects/:projectId')
      .body<SetAppLinkProjectRequest>()
      .returns<AppLinkProjects>(),
    listAppLinkJobs: endpoint.get('/v1/app-link/jobs').query<AppLinkJobsQuery>().returns<AppLinkJobs>(),
    getAppLinkProjectJob: endpoint.get('/v1/app-link/projects/:projectId/job').returns<AppLinkProjectJob>(),
    linkAppLinkProjectJob: endpoint
      .put('/v1/app-link/projects/:projectId/job')
      .body<LinkAppLinkProjectJobRequest>()
      .returns<AppLinkProjectJob>(),
    unlinkAppLinkProjectJob: endpoint.delete('/v1/app-link/projects/:projectId/job').returns<AppLinkProjectJob>(),
    publishAppLinkProject: endpoint
      .post('/v1/app-link/projects/:projectId/publish')
      .body<PublishAppLinkProjectRequest>()
      .returns<AppLinkPublished>(),
    sendAppLinkProjectFile: endpoint
      .post('/v1/app-link/projects/:projectId/job/files')
      .body<SendAppLinkProjectFileRequest>()
      .returns<AppLinkJobFileSent>(),
    getAppLinkPublish: endpoint.get('/v1/app-link/projects/:projectId/publish').returns<AppLinkPublishState>(),
    listAppLinkPluginPackages: endpoint
      .get('/v1/app-link/projects/:projectId/plugin-packages')
      .returns<AppLinkPluginPackages>(),
    stageAppLinkPlugin: endpoint
      .post('/v1/app-link/projects/:projectId/plugin-stage')
      .body<StageAppLinkPluginRequest>()
      .returns<AppLinkPluginStaged>(),
    // Hub API 2.3 (./hub-cards.ts): the person's own presses on a session's hub cards, and a card as it stands now.
    decideHubApproval: endpoint
      .post('/v1/app-link/hub-cards/approvals/:approvalId/decide')
      .body<DecideHubApprovalRequest>()
      .returns<HubApprovalPart>(),
    decideHubPublish: endpoint
      .post('/v1/app-link/hub-cards/publishes/:publishId/decide')
      .body<DecideHubPublishRequest>()
      .returns<HubPublishPart>(),
    getHubCard: endpoint.get('/v1/app-link/hub-cards/:cardId').returns<HubCard>(),
    // Accounts phase 4b: several hubs, each link by its id (this app's admins change them, as the single-link routes).
    listAppLinks: endpoint.get('/v1/app-links').returns<AppLinks>(),
    unlinkAppLinkById: endpoint.delete('/v1/app-links/:linkId').returns<AppLinkStatus>(),
    setAppLinkHostedUiById: endpoint
      .put('/v1/app-links/:linkId/hosted-ui')
      .body<SetAppLinkHostedUiRequest>()
      .returns<AppLinkStatus>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getAppLink: (options?: RequestOptions) => request('getAppLink', {}, options),
    pairAppLink: (body: PairAppLinkRequest, options?: RequestOptions) => request('pairAppLink', { body }, options),
    unlinkApp: (options?: RequestOptions) => request('unlinkApp', {}, options),
    setAppLinkHostedUi: (body: SetAppLinkHostedUiRequest, options?: RequestOptions) =>
      request('setAppLinkHostedUi', { body }, options),
    listAppLinkProjects: (options?: RequestOptions) => request('listAppLinkProjects', {}, options),
    setAppLinkProject: (projectId: Id, body: SetAppLinkProjectRequest, options?: RequestOptions) =>
      request('setAppLinkProject', { path: { projectId }, body }, options),
    listAppLinkJobs: (query: AppLinkJobsQuery = {}, options?: RequestOptions) =>
      request('listAppLinkJobs', { query }, options),
    getAppLinkProjectJob: (projectId: Id, options?: RequestOptions) =>
      request('getAppLinkProjectJob', { path: { projectId } }, options),
    linkAppLinkProjectJob: (projectId: Id, body: LinkAppLinkProjectJobRequest, options?: RequestOptions) =>
      request('linkAppLinkProjectJob', { path: { projectId }, body }, options),
    unlinkAppLinkProjectJob: (projectId: Id, options?: RequestOptions) =>
      request('unlinkAppLinkProjectJob', { path: { projectId } }, options),
    publishAppLinkProject: (projectId: Id, body: PublishAppLinkProjectRequest, options?: RequestOptions) =>
      request('publishAppLinkProject', { path: { projectId }, body }, options),
    sendAppLinkProjectFile: (projectId: Id, body: SendAppLinkProjectFileRequest, options?: RequestOptions) =>
      request('sendAppLinkProjectFile', { path: { projectId }, body }, options),
    getAppLinkPublish: (projectId: Id, options?: RequestOptions) =>
      request('getAppLinkPublish', { path: { projectId } }, options),
    listAppLinkPluginPackages: (projectId: Id, options?: RequestOptions) =>
      request('listAppLinkPluginPackages', { path: { projectId } }, options),
    stageAppLinkPlugin: (projectId: Id, body: StageAppLinkPluginRequest, options?: RequestOptions) =>
      request('stageAppLinkPlugin', { path: { projectId }, body }, options),
    decideHubApproval: (approvalId: string, body: DecideHubApprovalRequest, options?: RequestOptions) =>
      request('decideHubApproval', { path: { approvalId }, body }, options),
    decideHubPublish: (publishId: string, body: DecideHubPublishRequest, options?: RequestOptions) =>
      request('decideHubPublish', { path: { publishId }, body }, options),
    getHubCard: (cardId: Id, options?: RequestOptions) => request('getHubCard', { path: { cardId } }, options),
    listAppLinks: (options?: RequestOptions) => request('listAppLinks', {}, options),
    unlinkAppLinkById: (linkId: string, options?: RequestOptions) =>
      request('unlinkAppLinkById', { path: { linkId } }, options),
    setAppLinkHostedUiById: (linkId: string, body: SetAppLinkHostedUiRequest, options?: RequestOptions) =>
      request('setAppLinkHostedUiById', { path: { linkId }, body }, options),
    // @gen:client
  }),
});
