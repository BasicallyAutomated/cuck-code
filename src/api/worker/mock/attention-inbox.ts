/**
 * The attention inbox's and the morning brief's mock fragment (src/mocks/attention-inbox.mock.ts), kept in memory for
 * the session with the server's rules in miniature: an item is read once and stays open until it is dismissed, a
 * question is answered once, and an answer that picks another option than the assumed one is marked as overturning.
 */
import type {
  AttentionInboxItem,
  BriefPreferences,
  QuestionBatchPart,
  attentionInboxApi,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { logParamsOf } from '../backend.ts';
import {
  answeredBatch,
  createAttentionInboxMocks,
  isKnownTimeZone,
  readItems,
  SAMPLE_BATCH,
  SAMPLE_ITEMS,
  SAMPLE_PREFERENCES,
} from '../../../mocks/attention-inbox.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createAttentionInboxMock: MockFeature<typeof attentionInboxApi> = (mock) => {
  const data = mock.data.endpoints;
  let items: readonly AttentionInboxItem[] = SAMPLE_ITEMS;
  let batch: QuestionBatchPart = SAMPLE_BATCH;
  let preferences: BriefPreferences = SAMPLE_PREFERENCES;
  const badge = () => ({
    open: items.filter((item) => item.status === 'open').length,
    unread: items.filter((item) => item.status === 'open' && !item.read).length,
  });
  return {
    getAttention: ({ query }, ctx) =>
      mock.query('getAttention', undefined, logParamsOf({ query }), ctx, data.getAttention, (mode) => {
        if (mode === 'empty') return data.getAttention.empty;
        const shown = items.filter(
          (item) =>
            (query.state === 'all' || item.status === 'open') && (query.kind === undefined || item.kind === query.kind),
        );
        return { items: shown, badge: badge() };
      }),
    getAttentionBadge: (_params, ctx) =>
      mock.query('getAttentionBadge', undefined, {}, ctx, data.getAttentionBadge, (mode) =>
        mode === 'empty' ? data.getAttentionBadge.empty : badge(),
      ),
    markAttentionRead: ({ body }, ctx) =>
      mock.mutation('markAttentionRead', {}, ctx, data.markAttentionRead, () => {
        items = readItems(items, body);
        return badge();
      }),
    dismissAttention: ({ path }, ctx) =>
      mock.mutation('dismissAttention', { itemId: path.itemId }, ctx, data.dismissAttention, () => {
        if (!items.some((item) => item.id === path.itemId)) throw new ApiFailure(data.dismissAttention.error.error);
        items = items.map((item) =>
          item.id === path.itemId ? { ...item, status: 'dismissed', read: true, resolvedAt: mock.iso() } : item,
        );
        return badge();
      }),
    getAttentionBatch: ({ path }, ctx) =>
      mock.query('getAttentionBatch', path.batchId, logParamsOf({ path }), ctx, data.getAttentionBatch, () => {
        if (path.batchId !== batch.id) throw new ApiFailure(data.getAttentionBatch.error.error);
        return batch;
      }),
    answerAttentionQuestion: ({ path, body }, ctx) =>
      mock.mutation(
        'answerAttentionQuestion',
        { batchId: path.batchId, questionId: path.questionId },
        ctx,
        data.answerAttentionQuestion,
        () => {
          const answered = path.batchId === batch.id ? answeredBatch(batch, path.questionId, body) : null;
          if (answered === null) throw new ApiFailure(data.answerAttentionQuestion.error.error);
          batch = answered;
          return batch;
        },
      ),
    getMorningBrief: (_params, ctx) =>
      mock.query('getMorningBrief', undefined, {}, ctx, data.getMorningBrief, (mode) =>
        mode === 'empty'
          ? { ...data.getMorningBrief.empty, preferences }
          : { ...data.getMorningBrief.populated, preferences },
      ),
    updateBriefPreferences: ({ body }, ctx) =>
      mock.mutation('updateBriefPreferences', body, ctx, data.updateBriefPreferences, () => {
        if (!isKnownTimeZone(body.timeZone)) throw new ApiFailure(data.updateBriefPreferences.error.error);
        preferences = body;
        return preferences;
      }),
  };
};

export const attentionInboxMockFragment: MockFragment<typeof attentionInboxApi> = {
  data: createAttentionInboxMocks,
  handlers: createAttentionInboxMock,
};
