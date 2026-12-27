/**
 * AI spend's mock fragment (src/api/contract/spend.ts): the report folded from the sample calls for the asked period,
 * zone, bucket, grouping and filters (src/mocks/spend.mock.ts, the engine's fold), and the limits kept in memory
 * (create, change, remove, resume). A new limit starts with nothing spent in its window.
 */
import {
  defaultActionFor,
  SPEND_LIMIT_DEFAULT_WARN_PCT,
  type SpendLimit,
  type SpendLimitWithProgress,
  type spendApi,
} from '../../contract/index.ts';
import {
  createSpendMocks,
  SPEND_LIMIT_ERRORS,
  SPEND_MOCK_LIMITS,
  SPEND_MOCK_PARK,
  SPEND_MOCK_PARKED_SESSION,
  spendMockReport,
} from '../../../mocks/spend.mock.ts';
import { MOCK_PERSON } from '../../../mocks/person.mock.ts';
import { ApiFailure } from '../../errors.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createSpendMock: MockFeature<typeof spendApi> = (mock) => {
  const data = mock.data.endpoints;
  const limits = new Map<string, SpendLimitWithProgress>(SPEND_MOCK_LIMITS.map((entry) => [entry.limit.id, entry]));
  const entryOr404 = (limitId: string): SpendLimitWithProgress => {
    const entry = limits.get(limitId);
    if (entry === undefined) throw new ApiFailure(SPEND_LIMIT_ERRORS.noLimit.error);
    return entry;
  };
  const now = () => mock.iso();
  return {
    getSpendReport: (params, ctx) =>
      mock.query('getSpendReport', undefined, logParamsOf(params), ctx, data.getSpendReport, (mode) =>
        spendMockReport(params.query, mode === 'empty' ? [] : undefined),
      ),
    listSpendLimits: (params, ctx) =>
      mock.query('listSpendLimits', undefined, logParamsOf(params), ctx, data.listSpendLimits, (mode) =>
        mode === 'empty' ? data.listSpendLimits.empty : { limits: [...limits.values()] },
      ),
    createSpendLimit: ({ body }, ctx) =>
      mock.mutation('createSpendLimit', null, ctx, data.createSpendLimit, () => {
        const at = now();
        const limit: SpendLimit = {
          id: mock.newId(),
          scopeKind: body.scopeKind,
          scopeId: body.scopeId,
          amountUsd: body.amountUsd ?? null,
          amountTokens: body.amountTokens ?? null,
          window: body.window,
          action: body.action ?? defaultActionFor(body.scopeKind, body.scopeId),
          warnPct: body.warnPct ?? SPEND_LIMIT_DEFAULT_WARN_PCT,
          includeEquivalent: body.includeEquivalent ?? false,
          enabled: body.enabled ?? true,
          resumeUntil: null,
          source: 'limit',
          createdBy: MOCK_PERSON.id,
          createdAt: at,
          updatedAt: at,
        };
        limits.set(limit.id, {
          limit,
          progress: {
            spentUsd: 0,
            spentTokens: 0,
            unpricedCalls: 0,
            unpricedTokens: 0,
            pct: 0,
            state: 'ok',
            windowStart: at,
            resetsAt: at,
          },
        });
        return limit;
      }),
    updateSpendLimit: ({ path, body }, ctx) =>
      mock.mutation('updateSpendLimit', null, ctx, data.updateSpendLimit, () => {
        const entry = entryOr404(path.limitId);
        const limit: SpendLimit = {
          ...entry.limit,
          ...(body.amountUsd === undefined ? {} : { amountUsd: body.amountUsd }),
          ...(body.amountTokens === undefined ? {} : { amountTokens: body.amountTokens }),
          ...(body.amountUsd === undefined || body.amountUsd === null ? {} : { amountTokens: null }),
          ...(body.amountTokens === undefined || body.amountTokens === null ? {} : { amountUsd: null }),
          ...(body.window === undefined ? {} : { window: body.window }),
          ...(body.action === undefined ? {} : { action: body.action }),
          ...(body.warnPct === undefined ? {} : { warnPct: body.warnPct }),
          ...(body.includeEquivalent === undefined ? {} : { includeEquivalent: body.includeEquivalent }),
          ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
          updatedAt: now(),
        };
        limits.set(limit.id, { ...entry, limit });
        return limit;
      }),
    deleteSpendLimit: ({ path }, ctx) =>
      mock.mutation('deleteSpendLimit', null, ctx, data.deleteSpendLimit, () => {
        entryOr404(path.limitId);
        limits.delete(path.limitId);
        return { ok: true } as const;
      }),
    resumeSpendLimit: ({ path }, ctx) =>
      mock.mutation('resumeSpendLimit', null, ctx, data.resumeSpendLimit, () => {
        const entry = entryOr404(path.limitId);
        const limit: SpendLimit = { ...entry.limit, resumeUntil: entry.progress.resetsAt, updatedAt: now() };
        limits.set(limit.id, { limit, progress: { ...entry.progress, state: 'resumed' } });
        return limit;
      }),
    getSpendParked: (params, ctx) =>
      mock.query('getSpendParked', params.query.session, logParamsOf(params), ctx, data.getSpendParked, (mode) => {
        if (mode === 'empty' || params.query.session !== SPEND_MOCK_PARKED_SESSION) return null;
        return limits.get(SPEND_MOCK_PARK.limitId)?.progress.state === 'reached' ? SPEND_MOCK_PARK : null;
      }),
    // @gen:handlers
  };
};

/** Spend's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const spendMockFragment: MockFragment<typeof spendApi> = {
  data: createSpendMocks,
  handlers: createSpendMock,
};
