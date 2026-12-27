/**
 * Stub data for Connections › AutoHUB (L.19; GET /v1/app-link and its actions). ALL app-link mock data lives here.
 * `populated`: this app linked to "Northwind Hub" (the primary, connected) and to "Harbor Works Hub" (reconnecting),
 * two of three projects visible; `empty`: never linked. The two other states of one hub (connecting, unreachable) are
 * variants the gallery and the view's tests use.
 */
import type {
  AppLinkHubJob,
  AppLinkJobFileSent,
  AppLinkJobs,
  AppLinkProjectJob,
  AppLinkPluginPackages,
  AppLinkPluginStaged,
  AppLinkPublished,
  AppLinkPublishState,
  AppLinkProjects,
  AppLinks,
  AppLinkStatus,
} from '../api/contract/index.ts';
import { brand } from '#brand';
import { projectFolderOf } from '../lib/kebab.ts';
import { APP_LINK_API_VERSION } from '../../packages/sdk/src/hub/app-link/version.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import { createHubCardMocks } from './hub-cards.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const minutes = (n: number) => new Date(MOCK_EPOCH_MS - n * 60_000).toISOString();

/** The code the mock accepts (anything else is refused like an expired one). */
export const MOCK_APP_LINK_CODE = 'NWND-4821';

export const UNLINKED_APP_LINK: AppLinkStatus = {
  linkId: null,
  state: 'unlinked',
  problem: null,
  hub: null,
  pairedAt: null,
  lastContactAt: null,
  capabilities: [],
  pendingRows: 0,
  visibleProjects: 0,
  handedOffWork: { running: 0, reporting: 0, reported: 0 },
  apiVersion: APP_LINK_API_VERSION,
  hostedUi: true,
};

export const CONNECTED_APP_LINK: AppLinkStatus = {
  linkId: 'link',
  state: 'connected',
  problem: null,
  hub: {
    name: 'Northwind Hub',
    url: 'https://hub.example.com/api/plugins/acme',
    ownerName: 'Ada Lovelace',
    version: '0.2.0',
    apiVersion: APP_LINK_API_VERSION,
  },
  pairedAt: minutes(60 * 24 * 3),
  lastContactAt: minutes(0.2),
  capabilities: ['projects', 'rows', 'transfers'],
  pendingRows: 0,
  visibleProjects: 2,
  handedOffWork: { running: 1, reporting: 0, reported: 4 },
  apiVersion: APP_LINK_API_VERSION,
  hostedUi: true,
};

export const CONNECTING_APP_LINK: AppLinkStatus = { ...CONNECTED_APP_LINK, state: 'connecting', lastContactAt: null };

export const UNREACHABLE_APP_LINK: AppLinkStatus = {
  ...CONNECTED_APP_LINK,
  state: 'unreachable',
  problem: 'network',
  lastContactAt: minutes(42),
  pendingRows: 7,
  handedOffWork: { running: 0, reporting: 2, reported: 4 },
};

/**
 * Accounts phase 4b: a second hub paired with this app (after Northwind Hub, so not the primary), reconnecting after a
 * drop: last heard from a few minutes ago, three updates waiting for it, "Open this app inside" turned off there.
 */
export const SECOND_APP_LINK: AppLinkStatus = {
  linkId: '6f1c2a8e-3b4d-4e5f-9a10-b2c3d4e5f601',
  state: 'connecting',
  problem: null,
  hub: {
    name: 'Harbor Works Hub',
    url: 'https://hub.harborworks.example/api/plugins/acme',
    ownerName: 'Grace Hopper',
    version: '0.1.9',
    apiVersion: APP_LINK_API_VERSION,
  },
  pairedAt: minutes(60 * 24),
  lastContactAt: minutes(4),
  capabilities: ['projects', 'rows'],
  pendingRows: 3,
  visibleProjects: 2,
  handedOffWork: { running: 0, reporting: 0, reported: 0 },
  apiVersion: APP_LINK_API_VERSION,
  hostedUi: false,
};

export const getAppLinkMock = {
  populated: CONNECTED_APP_LINK,
  empty: UNLINKED_APP_LINK,
  error: apiError('unavailable', 'The app could not read its link.', 'mock-req-app-link', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<AppLinkStatus>;

/**
 * Accounts phase 4b: pairing a hub this app is already linked to is refused (409), as the engine does: the mock checks
 * the address before the code.
 */
export const APP_LINK_SAME_HUB_ERROR = apiError(
  'conflict',
  'This app is already linked to that AutoHUB: unlink it first.',
  'mock-req-app-link-pair-same-hub',
  false,
);

/** A single-link route's change while two or more hubs are paired (409: each is changed by its id). */
export const APP_LINK_MANY_ERROR = apiError(
  'conflict',
  'This app is linked to more than one AutoHUB: choose which by its id (/v1/app-links/:linkId).',
  'mock-req-app-link-many',
  false,
);

/** What a hub just paired says: connected, nothing sent or handed off yet (the mock fills in its address and time). */
export const PAIRED_APP_LINK: AppLinkStatus = {
  ...CONNECTED_APP_LINK,
  pendingRows: 0,
  handedOffWork: { running: 0, reporting: 0, reported: 0 },
};

/**
 * Accounts phase 4b: every paired hub's link, the primary first. The mock keeps one list (seeded empty when
 * `listAppLinks` or `getAppLink` is asked for its empty variant) that every link route reads and changes.
 */
export const listAppLinksMock = {
  populated: { links: [CONNECTED_APP_LINK, SECOND_APP_LINK] },
  empty: { links: [] },
  error: apiError('unavailable', 'The app could not read its links.', 'mock-req-app-links', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<AppLinks>;

export const listAppLinkProjectsMock = {
  populated: {
    projects: [
      { projectId: SAMPLE_PROJECT_ID, name: 'Tiny math', visible: true },
      { projectId: 'proj-site-survey', name: 'Site survey', visible: true },
      { projectId: 'proj-personal-notes', name: 'Personal notes', visible: false },
    ],
  },
  empty: { projects: [] },
  error: apiError('unavailable', 'The projects could not be listed.', 'mock-req-app-link-projects', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<AppLinkProjects>;

/** P.5: the Launch Site jobs the hub's owner may link a project to (two organizations). */
export const MOCK_HUB_JOBS: readonly AppLinkHubJob[] = [
  {
    id: 'job-sw-7',
    businessId: 'biz-northwind',
    businessName: 'Northwind Builders',
    title: 'Customer portal rebuild',
    code: 'SW-0007',
    phase: 'Build',
    status: 'ACTIVE',
    archived: false,
    projectManager: { id: 'p-ada', displayName: 'Ada Lovelace' },
  },
  {
    id: 'job-sw-9',
    businessId: 'biz-northwind',
    businessName: 'Northwind Builders',
    title: 'Field app',
    code: 'SW-0009',
    phase: 'Plan',
    status: 'ACTIVE',
    archived: false,
    projectManager: null,
  },
  {
    id: 'job-ops-3',
    businessId: 'biz-harbor',
    businessName: 'Harbor Works',
    title: 'Survey tooling',
    code: 'OPS-0003',
    phase: 'Build',
    status: 'ON_HOLD',
    archived: false,
    projectManager: { id: 'p-grace', displayName: 'Grace Hopper' },
  },
];

export const listAppLinkJobsMock = {
  populated: { jobs: MOCK_HUB_JOBS },
  empty: { jobs: [] },
  error: apiError('unavailable', 'The hub could not be reached.', 'mock-req-app-link-jobs', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<AppLinkJobs>;

/** The mock install's project data folder (the brand's default). */
export const MOCK_PROJECT_FOLDER = projectFolderOf(brand.app);

const SAMPLE_JOB = MOCK_HUB_JOBS[0] as AppLinkHubJob;

/** The sample project, linked to the first job. */
export const LINKED_PROJECT_JOB: AppLinkProjectJob = {
  projectId: SAMPLE_PROJECT_ID,
  linked: {
    projectId: SAMPLE_PROJECT_ID,
    launchSiteJobId: SAMPLE_JOB.id,
    businessId: SAMPLE_JOB.businessId,
    linkedAt: minutes(60 * 5),
  },
  hub: { linked: true, frozen: false, job: SAMPLE_JOB },
  hubError: null,
  projectFolder: MOCK_PROJECT_FOLDER,
};

export const UNLINKED_PROJECT_JOB: AppLinkProjectJob = {
  projectId: SAMPLE_PROJECT_ID,
  linked: null,
  hub: { linked: false },
  hubError: null,
  projectFolder: MOCK_PROJECT_FOLDER,
};

export const getAppLinkProjectJobMock = {
  populated: LINKED_PROJECT_JOB,
  empty: UNLINKED_PROJECT_JOB,
  error: apiError('unavailable', 'The project’s job could not be read.', 'mock-req-app-link-job', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<AppLinkProjectJob>;

export const getAppLinkPublishMock = {
  populated: {
    publish: {
      projectId: SAMPLE_PROJECT_ID,
      publishId: 'mock-publish',
      state: 'building',
      phase: 'sending',
      piecesSent: 2,
      piecesTotal: 5,
      code: null,
      message: null,
    },
  },
  empty: { publish: null },
  error: apiError('unavailable', 'The publish could not be read.', 'mock-req-app-link-publish-state', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<AppLinkPublishState>;

export const listAppLinkPluginPackagesMock = {
  populated: {
    projectId: SAMPLE_PROJECT_ID,
    packages: [
      {
        path: 'demoplug/dist-packages/demoplug-0.1.0.ahplugin',
        bytes: 48_213,
        modifiedAt: '2026-11-18T10:00:00.000Z',
        stageable: true,
      },
    ],
  },
  empty: { projectId: SAMPLE_PROJECT_ID, packages: [] },
  error: apiError('unavailable', 'The project’s packages could not be read.', 'mock-req-app-link-packages', true),
  loading: { delayMs: 1_200 },
} satisfies MockVariants<AppLinkPluginPackages>;

export function createAppLinkMocks() {
  return {
    getAppLink: getAppLinkMock,
    pairAppLink: {
      success: PAIRED_APP_LINK,
      error: apiError('conflict', 'That code is unknown, used or expired.', 'mock-req-app-link-pair', false),
    } satisfies MockMutationVariants<AppLinkStatus>,
    unlinkApp: {
      success: UNLINKED_APP_LINK,
      error: apiError('unavailable', 'The link could not be removed.', 'mock-req-app-link-unlink', true),
    } satisfies MockMutationVariants<AppLinkStatus>,
    setAppLinkHostedUi: {
      success: CONNECTED_APP_LINK,
      error: apiError('unavailable', 'The setting could not be saved.', 'mock-req-app-link-hosted-ui', true),
    } satisfies MockMutationVariants<AppLinkStatus>,
    listAppLinkProjects: listAppLinkProjectsMock,
    setAppLinkProject: {
      success: listAppLinkProjectsMock.populated,
      error: apiError('not_found', 'The project could not be found.', 'mock-req-app-link-project', false),
    } satisfies MockMutationVariants<AppLinkProjects>,
    listAppLinkJobs: listAppLinkJobsMock,
    getAppLinkProjectJob: getAppLinkProjectJobMock,
    linkAppLinkProjectJob: {
      success: LINKED_PROJECT_JOB,
      error: apiError(
        'conflict',
        'The hub refused to link the project (job-archived).',
        'mock-req-app-link-link',
        false,
      ),
    } satisfies MockMutationVariants<AppLinkProjectJob>,
    unlinkAppLinkProjectJob: {
      success: UNLINKED_PROJECT_JOB,
      error: apiError('unavailable', 'The hub could not be reached.', 'mock-req-app-link-unlink-job', true),
    } satisfies MockMutationVariants<AppLinkProjectJob>,
    publishAppLinkProject: {
      success: {
        projectId: SAMPLE_PROJECT_ID,
        publishId: 'mock-publish',
        buildId: 'mock-build',
        version: 1,
        url: '/api/plugins/cuck/p/mock-build',
      },
      error: apiError('unavailable', 'The hub could not publish the build.', 'mock-req-app-link-publish', true),
    } satisfies MockMutationVariants<AppLinkPublished>,
    sendAppLinkProjectFile: {
      success: {
        projectId: SAMPLE_PROJECT_ID,
        path: 'docs/spec.pdf',
        sent: true,
        fileId: 'mock-file',
        launchSiteJobId: 'ls-job-1',
        placement: 'placed',
      },
      error: apiError('unavailable', 'The hub could not be reached.', 'mock-req-app-link-send-file', true),
    } satisfies MockMutationVariants<AppLinkJobFileSent>,
    getAppLinkPublish: getAppLinkPublishMock,
    listAppLinkPluginPackages: listAppLinkPluginPackagesMock,
    stageAppLinkPlugin: {
      success: {
        state: 'staged',
        projectId: SAMPLE_PROJECT_ID,
        path: 'demoplug/dist-packages/demoplug-0.1.0.ahplugin',
        pluginId: 'demoplug',
        version: '0.1.0',
        action: 'install',
        warnings: [],
        next: 'Staged, not applied. A platform admin reviews it in Admin › Platform › Plugins and presses Apply & restart; nothing changes for anyone until then.',
      },
      error: apiError('unavailable', 'The hub could not be reached.', 'mock-req-app-link-stage-plugin', true),
    } satisfies MockMutationVariants<AppLinkPluginStaged>,
    ...createHubCardMocks(),
    listAppLinks: listAppLinksMock,
    unlinkAppLinkById: {
      success: UNLINKED_APP_LINK,
      error: apiError('not_found', 'No such AutoHUB link.', 'mock-req-app-link-unlink-by-id', false),
    } satisfies MockMutationVariants<AppLinkStatus>,
    setAppLinkHostedUiById: {
      success: CONNECTED_APP_LINK,
      error: apiError('not_found', 'No such AutoHUB link.', 'mock-req-app-link-hosted-ui-by-id', false),
    } satisfies MockMutationVariants<AppLinkStatus>,
    // @gen:mock-variants
  };
}
