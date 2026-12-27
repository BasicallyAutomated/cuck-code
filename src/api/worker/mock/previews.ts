/**
 * Previews' mock fragment: serves the variants in src/mocks/previews.mock.ts (it holds no data itself). Changes are
 * kept per project/page for the session, so the pane reads what a dialog just set: a rollback moves the current
 * version, a share changes its mode, a publish adds a version.
 */
import type {
  ChoiceSet,
  LivePreview,
  PreviewShare,
  PreviewsData,
  PublishedPage,
  previewsApi,
} from '../../contract/index.ts';
import { createPreviewsMocks, MOCK_PREVIEW_USER, mockShareLink } from '../../../mocks/previews.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createPreviewsMock: MockFeature<typeof previewsApi> = (mock) => {
  let live: LivePreview | null | undefined;
  let picked: ChoiceSet | undefined;
  const pages = new Map<string, PublishedPage>();
  const read = (data: PreviewsData): PreviewsData => ({
    live: live === undefined ? data.live : live,
    pages: [
      ...data.pages.map((page) => pages.get(page.id) ?? page),
      ...[...pages.values()].filter((p) => !data.pages.some((d) => d.id === p.id)),
    ],
  });
  const pageOf = (pageId: string): PublishedPage => {
    const page = pages.get(pageId) ?? mock.data.endpoints.getPreviews.populated.pages.find((p) => p.id === pageId);
    if (page === undefined) throw new ApiFailure(mock.data.endpoints.setBuildVersion.error.error);
    return page;
  };
  /** An unknown code project answers not_found, like the code module's own routes (null: code is switched off). */
  const projectOf = (projectId: string): void => {
    mock.code?.sessions(projectId);
  };
  return {
    getPreviews: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getPreviews;
      return mock.query('getPreviews', undefined, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? read(variants.empty) : read(variants.populated);
      });
    },
    setLivePreview: ({ path, body }, ctx) =>
      mock.mutation('setLivePreview', null, ctx, mock.data.endpoints.setLivePreview, () => {
        projectOf(path.projectId);
        const base = live ?? mock.data.endpoints.setLivePreview.success;
        const next: LivePreview = {
          ...base,
          projectId: path.projectId,
          port: body.port,
          command: body.command,
          state: 'stopped',
        };
        live = next;
        return next;
      }),
    openFilesPreview: ({ path }, ctx) =>
      mock.mutation('openFilesPreview', null, ctx, mock.data.endpoints.openFilesPreview, () => {
        projectOf(path.projectId);
        return mock.data.endpoints.openFilesPreview.success;
      }),
    openLivePreview: ({ path }, ctx) =>
      mock.mutation('openLivePreview', null, ctx, mock.data.endpoints.openLivePreview, () => {
        projectOf(path.projectId);
        return mock.data.endpoints.openLivePreview.success;
      }),
    stopLivePreview: ({ path }, ctx) =>
      mock.mutation('stopLivePreview', null, ctx, mock.data.endpoints.stopLivePreview, () => {
        projectOf(path.projectId);
        const next: LivePreview = { ...(live ?? mock.data.endpoints.stopLivePreview.success), state: 'stopped' };
        live = next;
        return next;
      }),
    restartLivePreview: ({ path }, ctx) =>
      mock.mutation('restartLivePreview', null, ctx, mock.data.endpoints.restartLivePreview, () => {
        projectOf(path.projectId);
        const next: LivePreview = { ...(live ?? mock.data.endpoints.restartLivePreview.success), state: 'running' };
        live = next;
        return next;
      }),
    checkBuild: ({ path, body }, ctx) =>
      mock.mutation('checkBuild', null, ctx, mock.data.endpoints.checkBuild, () => {
        projectOf(path.projectId);
        return { ...mock.data.endpoints.checkBuild.success, dir: body.dir };
      }),
    publishBuild: ({ path, body }, ctx) =>
      mock.mutation('publishBuild', null, ctx, mock.data.endpoints.publishBuild, () => {
        projectOf(path.projectId);
        const base = body.pageId === null ? null : pageOf(body.pageId);
        const next = (base?.versions[0]?.version ?? 0) + 1;
        const check = mock.data.endpoints.checkBuild.success;
        const page: PublishedPage = {
          ...(base ?? {
            ...mock.data.endpoints.publishBuild.success,
            id: mock.newId(),
            name: body.name,
            multiplayer: null,
            multiplayerState: null,
          }),
          currentVersion: next,
          versions: [
            {
              version: next,
              createdAt: mock.iso(),
              createdBy: MOCK_PREVIEW_USER,
              bytes: check.bytes,
              files: check.files,
              note: body.note,
              verdict: 'page',
            },
            ...(base?.versions ?? []),
          ],
        };
        pages.set(page.id, page);
        return page;
      }),
    setBuildVersion: ({ path, body }, ctx) =>
      mock.mutation('setBuildVersion', null, ctx, mock.data.endpoints.setBuildVersion, () => {
        const page = pageOf(path.pageId);
        if (!page.versions.some((v) => v.version === body.version)) {
          throw new ApiFailure(mock.data.endpoints.setBuildVersion.error.error);
        }
        const next = { ...page, currentVersion: body.version };
        pages.set(next.id, next);
        return next;
      }),
    compareBuilds: ({ path, query }, ctx) => {
      const variants = mock.data.endpoints.compareBuilds;
      return mock.query('compareBuilds', undefined, null, ctx, variants, (mode) => {
        pageOf(path.pageId);
        return mode === 'empty' ? variants.empty : { ...variants.populated, from: query.from, to: query.to };
      });
    },
    setPreviewShare: ({ body }, ctx) =>
      mock.mutation('setPreviewShare', null, ctx, mock.data.endpoints.setPreviewShare, () => {
        const share: PreviewShare = {
          mode: body.mode,
          people:
            body.mode === 'people' ? body.people.map((email) => ({ userId: email, email, displayName: email })) : [],
          hasPassword: body.mode === 'password',
          link:
            body.target.kind === 'page'
              ? mockShareLink('page', body.target.pageId)
              : mockShareLink('live', body.target.projectId),
        };
        if (body.target.kind === 'page') {
          const page = pageOf(body.target.pageId);
          pages.set(page.id, { ...page, share });
        } else if (live !== null) {
          const base = live ?? mock.data.endpoints.getPreviews.populated.live;
          if (base !== null) live = { ...base, share };
        }
        return share;
      }),
    setMultiplayer: ({ path, body }, ctx) =>
      mock.mutation('setMultiplayer', null, ctx, mock.data.endpoints.setMultiplayer, () => {
        const page = pageOf(path.pageId);
        const next: PublishedPage = {
          ...page,
          multiplayer: body.settings,
          multiplayerState:
            body.settings === null
              ? null
              : {
                  running: false,
                  players: 0,
                  startedAt: null,
                  lastEnd: null,
                  maxPlayers: body.settings.maxPlayers,
                  timeLimitSeconds: body.settings.timeLimitSeconds,
                },
        };
        pages.set(next.id, next);
        return next;
      }),
    openBuild: ({ path }, ctx) =>
      mock.mutation('openBuild', null, ctx, mock.data.endpoints.openBuild, () => {
        pageOf(path.pageId);
        return mock.data.endpoints.openBuild.success;
      }),
    getChoices: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getChoices;
      return mock.query('getChoices', undefined, null, ctx, variants, (mode) => {
        // An unknown choice answers not_found, like the server (only the seeded choice exists in the mock).
        if (path.choiceId !== variants.populated.id) throw new ApiFailure(variants.error.error);
        if (mode === 'empty') return variants.empty;
        return picked?.id === path.choiceId ? picked : variants.populated;
      });
    },
    pickChoice: ({ path, body }, ctx) =>
      mock.mutation('pickChoice', null, ctx, mock.data.endpoints.pickChoice, () => {
        const base = mock.data.endpoints.getChoices.populated;
        if (path.choiceId !== base.id) throw new ApiFailure(mock.data.endpoints.getChoices.error.error);
        if (!base.options.some((option) => option.id === body.optionId)) {
          throw new ApiFailure(mock.data.endpoints.pickChoice.error.error);
        }
        picked = { ...base, id: path.choiceId, status: 'picked', pickedOptionId: body.optionId, canPick: false };
        return picked;
      }),
    // @gen:handlers
  };
};

/** Previews' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const previewsMockFragment: MockFragment<typeof previewsApi> = {
  data: createPreviewsMocks,
  handlers: createPreviewsMock,
};
