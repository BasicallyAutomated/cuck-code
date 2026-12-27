/**
 * Connections › AutoHUB's mock fragment: serves src/mocks/app-link.mock.ts and keeps each change, so the view reads
 * it back. Accounts phase 4b: one list of paired hubs (the primary first; seeded empty when `listAppLinks` or
 * `getAppLink` asks for its empty variant) that every link route reads and changes, as the engine's do: pairing with
 * MOCK_APP_LINK_CODE adds a link (the first is the dataset's hub, a further one is named by its address and gets a fresh
 * id; a hub already paired is refused, before the code is looked at; any other code is refused), each link is unlinked
 * and switched by its id (404 for one that is not there), and the single-link routes answer for the primary and refuse
 * a change (409) while two or more are paired. Hiding a project flips it in the list and in every link's visible count
 * (hiding is the app's). P.5's picker: the jobs filter by the search, and a project's job is kept per project (linking
 * one of MOCK_HUB_JOBS, unlinking it), so the picker reads it back.
 */
import type { AppLinkProjectJob, AppLinkProjects, AppLinkStatus, appLinkApi, HubCard } from '../../contract/index.ts';
import {
  APP_LINK_MANY_ERROR,
  APP_LINK_SAME_HUB_ERROR,
  createAppLinkMocks,
  MOCK_APP_LINK_CODE,
  MOCK_HUB_JOBS,
  MOCK_PROJECT_FOLDER,
} from '../../../mocks/app-link.mock.ts';
import { plainHubUrl, sameHubUrl } from '../../../lib/hub-url.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** A further hub's name in the mock: its address's host (a real hub says its own name). */
const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export const createAppLinkMock: MockFeature<typeof appLinkApi> = (mock) => {
  const data = mock.data.endpoints;
  /** Every paired hub's link, the primary first; null until first read or changed (then seeded from the dataset). */
  let kept: readonly AppLinkStatus[] | null = null;
  let projects: AppLinkProjects | null = null;
  const links = (): readonly AppLinkStatus[] => {
    kept ??=
      mock.scenario.seedsEmpty('listAppLinks') || mock.scenario.seedsEmpty('getAppLink')
        ? data.listAppLinks.empty.links
        : data.listAppLinks.populated.links;
    return kept;
  };
  /** The primary link, or the unlinked status when none is paired. */
  const primary = (): AppLinkStatus => links()[0] ?? data.unlinkApp.success;
  /** The link `linkId`, or 404 (`notFound`: the by-id route's own error). */
  const linkOf = (linkId: string, notFound: { readonly error: ApiFailure['body'] }): AppLinkStatus => {
    const link = links().find((entry) => entry.linkId === linkId);
    if (link === undefined) throw new ApiFailure(notFound.error);
    return link;
  };
  const replace = (next: AppLinkStatus): AppLinkStatus => {
    kept = links().map((entry) => (entry.linkId === next.linkId ? next : entry));
    return next;
  };
  /** The single-link routes change the primary only while it is the only link (409 with more). */
  const onlyOneLink = (): void => {
    if (links().length > 1) throw new ApiFailure(APP_LINK_MANY_ERROR.error);
  };
  const currentProjects = (mode: 'serve' | 'empty'): AppLinkProjects =>
    projects ?? (mode === 'empty' ? data.listAppLinkProjects.empty : data.listAppLinkProjects.populated);
  /** A project the app link does not list answers 404, as the real server does. */
  const requireListed = (projectId: string): void => {
    if (!currentProjects('serve').projects.some((entry) => entry.projectId === projectId)) {
      throw new ApiFailure(data.setAppLinkProject.error.error);
    }
  };
  const jobs = new Map<string, AppLinkProjectJob>();
  const cards = new Map<string, HubCard>();
  const jobOf = (projectId: string, mode: 'serve' | 'empty'): AppLinkProjectJob => {
    const kept = jobs.get(projectId);
    if (kept !== undefined) return kept;
    const base = mode === 'empty' ? data.getAppLinkProjectJob.empty : data.getAppLinkProjectJob.populated;
    return base.projectId === projectId ? base : { ...data.getAppLinkProjectJob.empty, projectId };
  };
  return {
    getAppLink: (_params, ctx) => mock.query('getAppLink', undefined, null, ctx, data.getAppLink, primary),
    pairAppLink: ({ body }, ctx) =>
      mock.mutation('pairAppLink', null, ctx, data.pairAppLink, () => {
        const hubUrl = plainHubUrl(body.hubUrl);
        const all = links();
        if (all.some((link) => link.hub !== null && sameHubUrl(link.hub.url, hubUrl))) {
          throw new ApiFailure(APP_LINK_SAME_HUB_ERROR.error);
        }
        if (body.code.trim().toUpperCase() !== MOCK_APP_LINK_CODE) throw new ApiFailure(data.pairAppLink.error.error);
        const base = data.pairAppLink.success;
        const first = all.length === 0;
        const hub =
          base.hub === null ? null : { ...base.hub, url: hubUrl, name: first ? base.hub.name : hostOf(hubUrl) };
        const linked: AppLinkStatus = {
          ...base,
          linkId: first ? base.linkId : mock.newId(),
          hub,
          pairedAt: mock.iso(),
          lastContactAt: mock.iso(),
        };
        kept = [...all, linked];
        return linked;
      }),
    unlinkApp: (_params, ctx) =>
      mock.mutation('unlinkApp', null, ctx, data.unlinkApp, () => {
        onlyOneLink();
        kept = [];
        return data.unlinkApp.success;
      }),
    setAppLinkHostedUi: ({ body }, ctx) =>
      mock.mutation('setAppLinkHostedUi', null, ctx, data.setAppLinkHostedUi, () => {
        onlyOneLink();
        const link = links()[0];
        return link === undefined
          ? { ...data.unlinkApp.success, hostedUi: body.enabled }
          : replace({ ...link, hostedUi: body.enabled });
      }),
    listAppLinkProjects: (_params, ctx) =>
      mock.query('listAppLinkProjects', undefined, null, ctx, data.listAppLinkProjects, currentProjects),
    setAppLinkProject: ({ path, body }, ctx) =>
      mock.mutation('setAppLinkProject', null, ctx, data.setAppLinkProject, () => {
        const before = currentProjects('serve');
        if (!before.projects.some((entry) => entry.projectId === path.projectId)) {
          throw new ApiFailure(data.setAppLinkProject.error.error);
        }
        projects = {
          projects: before.projects.map((entry) =>
            entry.projectId === path.projectId ? { ...entry, visible: body.visible } : entry,
          ),
        };
        const visible = projects.projects.filter((entry) => entry.visible).length;
        kept = links().map((link) => ({ ...link, visibleProjects: visible }));
        return projects;
      }),
    listAppLinkJobs: ({ query }, ctx) =>
      mock.query('listAppLinkJobs', undefined, null, ctx, data.listAppLinkJobs, (mode) => {
        const all = mode === 'empty' ? data.listAppLinkJobs.empty : data.listAppLinkJobs.populated;
        const search = (query.search ?? '').trim().toLowerCase();
        if (search === '') return all;
        return {
          jobs: all.jobs.filter((job) => `${job.code} ${job.title} ${job.businessName}`.toLowerCase().includes(search)),
        };
      }),
    getAppLinkProjectJob: ({ path }, ctx) =>
      mock.query('getAppLinkProjectJob', undefined, null, ctx, data.getAppLinkProjectJob, (mode) => {
        requireListed(path.projectId);
        return jobOf(path.projectId, mode);
      }),
    linkAppLinkProjectJob: ({ path, body }, ctx) =>
      mock.mutation('linkAppLinkProjectJob', null, ctx, data.linkAppLinkProjectJob, () => {
        const job = MOCK_HUB_JOBS.find(
          (entry) => entry.id === body.launchSiteJobId && entry.businessId === body.businessId,
        );
        if (job === undefined || job.archived) throw new ApiFailure(data.linkAppLinkProjectJob.error.error);
        const linked: AppLinkProjectJob = {
          projectId: path.projectId,
          linked: {
            projectId: path.projectId,
            launchSiteJobId: job.id,
            businessId: job.businessId,
            linkedAt: mock.iso(),
          },
          hub: { linked: true, frozen: false, job },
          hubError: null,
          projectFolder: MOCK_PROJECT_FOLDER,
        };
        jobs.set(path.projectId, linked);
        return linked;
      }),
    unlinkAppLinkProjectJob: ({ path }, ctx) =>
      mock.mutation('unlinkAppLinkProjectJob', null, ctx, data.unlinkAppLinkProjectJob, () => {
        const unlinked: AppLinkProjectJob = {
          projectId: path.projectId,
          linked: null,
          hub: { linked: false },
          hubError: null,
          projectFolder: MOCK_PROJECT_FOLDER,
        };
        jobs.set(path.projectId, unlinked);
        return unlinked;
      }),
    publishAppLinkProject: ({ path }, ctx) =>
      mock.mutation('publishAppLinkProject', null, ctx, data.publishAppLinkProject, () => {
        requireListed(path.projectId);
        return {
          ...data.publishAppLinkProject.success,
          projectId: path.projectId,
          publishId: mock.newId(),
          buildId: mock.newId(),
        };
      }),
    sendAppLinkProjectFile: ({ path, body }, ctx) =>
      mock.mutation('sendAppLinkProjectFile', null, ctx, data.sendAppLinkProjectFile, () => {
        requireListed(path.projectId);
        return {
          ...data.sendAppLinkProjectFile.success,
          projectId: path.projectId,
          path: body.path,
          fileId: mock.newId(),
        };
      }),
    getAppLinkPublish: ({ path }, ctx) =>
      mock.query('getAppLinkPublish', undefined, null, ctx, data.getAppLinkPublish, (mode) => {
        requireListed(path.projectId);
        return mode === 'empty' ? data.getAppLinkPublish.empty : data.getAppLinkPublish.populated;
      }),
    listAppLinkPluginPackages: ({ path }, ctx) =>
      mock.query('listAppLinkPluginPackages', undefined, null, ctx, data.listAppLinkPluginPackages, (mode) => {
        requireListed(path.projectId);
        return mode === 'empty' ? data.listAppLinkPluginPackages.empty : data.listAppLinkPluginPackages.populated;
      }),
    stageAppLinkPlugin: ({ path, body }, ctx) =>
      mock.mutation('stageAppLinkPlugin', null, ctx, data.stageAppLinkPlugin, () => {
        requireListed(path.projectId);
        return { ...data.stageAppLinkPlugin.success, projectId: path.projectId, path: body.path };
      }),
    // Hub API 2.3: a card's presses answer the decided card; a card reads back what was decided.
    decideHubApproval: ({ path }, ctx) =>
      mock.mutation('decideHubApproval', null, ctx, data.decideHubApproval, () => {
        // The sample's own proposal is the only one parked here.
        if (path.approvalId !== data.getHubCard.populated.approvalId) throw new ApiFailure(data.getHubCard.error.error);
        const card = { ...data.decideHubApproval.success, approvalId: path.approvalId };
        cards.set(card.id, card);
        return card;
      }),
    decideHubPublish: ({ path }, ctx) =>
      mock.mutation('decideHubPublish', null, ctx, data.decideHubPublish, () => {
        if (path.publishId !== data.getHubCard.empty.publishId) throw new ApiFailure(data.getHubCard.error.error);
        const card = { ...data.decideHubPublish.success, publishId: path.publishId };
        cards.set(card.id, card);
        return card;
      }),
    getHubCard: ({ path }, ctx) =>
      mock.query('getHubCard', undefined, null, ctx, data.getHubCard, (mode) => {
        const kept = cards.get(path.cardId);
        if (kept !== undefined) return kept;
        const card = mode === 'empty' ? data.getHubCard.empty : data.getHubCard.populated;
        if (card.id !== path.cardId) throw new ApiFailure(data.getHubCard.error.error);
        return card;
      }),
    listAppLinks: (_params, ctx) =>
      mock.query('listAppLinks', undefined, null, ctx, data.listAppLinks, () => ({ links: links() })),
    unlinkAppLinkById: ({ path }, ctx) =>
      mock.mutation('unlinkAppLinkById', null, ctx, data.unlinkAppLinkById, () => {
        linkOf(path.linkId, data.unlinkAppLinkById.error);
        // The next link becomes the primary (it is first now).
        kept = links().filter((entry) => entry.linkId !== path.linkId);
        return data.unlinkAppLinkById.success;
      }),
    setAppLinkHostedUiById: ({ path, body }, ctx) =>
      mock.mutation('setAppLinkHostedUiById', null, ctx, data.setAppLinkHostedUiById, () =>
        replace({ ...linkOf(path.linkId, data.setAppLinkHostedUiById.error), hostedUi: body.enabled }),
      ),
    // @gen:handlers
  };
};

/** The app link's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const appLinkMockFragment: MockFragment<typeof appLinkApi> = {
  data: createAppLinkMocks,
  handlers: createAppLinkMock,
};
