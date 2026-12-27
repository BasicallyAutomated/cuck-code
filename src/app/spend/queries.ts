/** The Spending tab's query keys and options (the report, the limits, a session's park, a page of calls). No React. */
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { Cursor, Id, LedgerQuery, SpendReportQuery } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import type { SpendView } from './use-spend.ts';

export const SPEND_REPORT_KEY = ['spend-report'] as const;
export const SPEND_LIMITS_KEY = ['spend-limits'] as const;
export const SPEND_PARKED_KEY = ['spend-parked'] as const;
export const SPEND_CALLS_KEY = ['spend-calls'] as const;
/** Calls per page of the calls table. */
export const SPEND_CALLS_PAGE = 50;

export const spendReportQuery = (api: ApiClient, query: SpendReportQuery) =>
  queryOptions({
    queryKey: [...SPEND_REPORT_KEY, query] as const,
    queryFn: ({ signal }) => api.getSpendReport(query, { signal }),
  });

export const spendLimitsQuery = (api: ApiClient) =>
  queryOptions({ queryKey: SPEND_LIMITS_KEY, queryFn: ({ signal }) => api.listSpendLimits({ signal }) });

export const spendParkedQuery = (api: ApiClient, session: Id) =>
  queryOptions({
    queryKey: [...SPEND_PARKED_KEY, session] as const,
    queryFn: ({ signal }) => api.getSpendParked({ session }, { signal }),
  });

export type SpendCallsQuery = Omit<LedgerQuery, 'limit' | 'before'>;

export const spendCallsQuery = (api: ApiClient, query: SpendCallsQuery) =>
  infiniteQueryOptions({
    queryKey: [...SPEND_CALLS_KEY, query] as const,
    initialPageParam: null as Cursor | null,
    queryFn: ({ signal, pageParam }) =>
      api.listAiLedger(
        { ...query, limit: SPEND_CALLS_PAGE, ...(pageParam === null ? {} : { before: pageParam }) },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor,
  });

/** The calls behind a view: its period and every filter. */
export function callsQueryOf(view: Pick<SpendView, 'filters' | 'resolved'>): SpendCallsQuery {
  const { project, session, system, model, account } = view.filters;
  return {
    from: view.resolved.from,
    to: view.resolved.to,
    ...(project === undefined ? {} : { projectId: project }),
    ...(session === undefined ? {} : { sessionId: session }),
    ...(system === undefined ? {} : { system }),
    ...(model === undefined ? {} : { model }),
    ...(account === undefined ? {} : { accountId: account }),
  };
}

/** The organisation's spend tripwire (the Spending tab's section and the Code tab's supervisor chip share it). */
export const SPEND_TRIPWIRE_KEY = ['spend-tripwire'] as const;

export const spendTripwireQuery = (api: ApiClient) =>
  queryOptions({ queryKey: SPEND_TRIPWIRE_KEY, queryFn: ({ signal }) => api.getSpendTripwire({ signal }) });
