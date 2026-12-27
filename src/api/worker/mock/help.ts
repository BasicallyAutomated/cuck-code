/**
 * Help's mock fragment, playing a CMS and a feedback inbox: the sample articles (src/mocks/help.mock.ts), one by id
 * (404 for an unknown id), feedback receipts with a fresh id and time, the release notes, and the person's What's new
 * record in memory (each field keeps the newer version, as the engine does).
 */
import type { helpApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { newerVersion } from '../../../lib/help-content.ts';
import { logParamsOf } from '../backend.ts';
import { createHelpMocks } from '../../../mocks/help.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createHelpMock: MockFeature<typeof helpApi> = (mock) => {
  const { listHelpArticles, getHelpArticle, sendFeedback, getChangelog, getWhatsNewSettings, updateWhatsNewSettings } =
    mock.data.endpoints;
  let whatsNew = getWhatsNewSettings.populated;
  return {
    listHelpArticles: (params, ctx) =>
      mock.query('listHelpArticles', undefined, logParamsOf(params), ctx, listHelpArticles, (mode) =>
        mode === 'empty' ? listHelpArticles.empty : listHelpArticles.populated,
      ),
    getHelpArticle: (params, ctx) =>
      mock.query('getHelpArticle', undefined, logParamsOf(params), ctx, getHelpArticle, () => {
        const article = getHelpArticle.articles.find((candidate) => candidate.id === params.path.articleId);
        if (article === undefined) throw new ApiFailure(getHelpArticle.error.error);
        return article;
      }),
    // The message and diagnostics are never logged: only their shape.
    sendFeedback: ({ body }, ctx) =>
      mock.mutation(
        'sendFeedback',
        { category: body.category, attachments: body.attachmentIds.length, diagnostics: body.diagnostics !== null },
        ctx,
        sendFeedback,
        () => ({ id: mock.newId(), receivedAt: mock.iso() }),
      ),
    getChangelog: (params, ctx) =>
      mock.query('getChangelog', undefined, logParamsOf(params), ctx, getChangelog, (mode) =>
        mode === 'empty' ? getChangelog.empty : getChangelog.populated,
      ),
    getWhatsNewSettings: (_params, ctx) =>
      mock.query('getWhatsNewSettings', undefined, null, ctx, getWhatsNewSettings, (mode) =>
        mode === 'empty' ? getWhatsNewSettings.empty : whatsNew,
      ),
    updateWhatsNewSettings: ({ body }, ctx) =>
      mock.mutation('updateWhatsNewSettings', { fields: Object.keys(body) }, ctx, updateWhatsNewSettings, () => {
        whatsNew = {
          seenVersion: newerVersion(whatsNew.seenVersion, body.seenVersion),
          autoOpenedVersion: newerVersion(whatsNew.autoOpenedVersion, body.autoOpenedVersion),
        };
        return whatsNew;
      }),
  };
};

/** Help's fragment for the mock backend's table (./fragments.ts): loaded on the first help request. */
export const helpMockFragment: MockFragment<typeof helpApi> = { data: createHelpMocks, handlers: createHelpMock };
