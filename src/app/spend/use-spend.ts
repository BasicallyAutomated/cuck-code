/**
 * The Spending tab's hooks: its view state from the URL (and the remembered period), and the limits' mutations,
 * each writing the server's answer into the cache and saying what failed in a toast.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import type {
  Id,
  SpendLimit,
  SpendLimitInput,
  SpendLimitList,
  SpendLimitPatch,
  SpendReportQuery,
} from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import { useMutationErrorToast } from '../mutation-toast.ts';
import { useServices } from '../services.ts';
import { useUpdateSearchParams } from '../url-search.ts';
import { effectivePeriod, readSpendParams, withSpendParams, type SpendParam, type SpendViewState } from './params.ts';
import { resolvePeriod, viewerTimeZone, type ResolvedPeriod, type SpendPeriod } from './period.ts';
import { SPEND_LIMITS_KEY, SPEND_PARKED_KEY } from './queries.ts';
import { rememberedSpendPeriod, rememberSpendPeriod } from './remembered.ts';

export interface SpendView extends SpendViewState {
  readonly periodChoice: SpendPeriod;
  readonly resolved: ResolvedPeriod;
  readonly tz: string;
  /** The report query for a grouping, with the view's period and filters (`omit` drops filters, for a parent level). */
  readonly reportQuery: (
    groupBy: SpendReportQuery['groupBy'],
    omit?: readonly ('project' | 'session' | 'system' | 'model' | 'account')[],
  ) => SpendReportQuery;
  /** Changes params: `push` adds a history entry (a drill-down, a period), else the entry is replaced. */
  readonly set: (changes: Partial<Readonly<Record<SpendParam, string | null>>>, push?: boolean) => void;
  readonly choosePeriod: (period: SpendPeriod, from?: string, to?: string) => void;
}

/** `now` is the clock (a test seam). */
export function useSpendView(now: () => number = Date.now): SpendView {
  const [params] = useSearchParams();
  const update = useUpdateSearchParams();
  const state = useMemo(() => readSpendParams(params), [params]);
  const periodChoice = effectivePeriod(state, state.period === null ? rememberedSpendPeriod() : null);
  // To the minute: the period's instants only move at local midnight, so the report's query key stays put.
  const minute = Math.floor(now() / 60_000) * 60_000;
  const resolved = useMemo(
    () => resolvePeriod(periodChoice, minute, state.from, state.to),
    [periodChoice, minute, state.from, state.to],
  );
  const tz = useMemo(() => viewerTimeZone(), []);
  const set = useCallback<SpendView['set']>(
    (changes, push = false) => {
      update((current) => withSpendParams(current, changes), { replace: !push });
    },
    [update],
  );
  const choosePeriod = useCallback(
    (period: SpendPeriod, from?: string, to?: string) => {
      rememberSpendPeriod(period);
      set(
        { period, from: period === 'custom' ? (from ?? null) : null, to: period === 'custom' ? (to ?? null) : null },
        true,
      );
    },
    [set],
  );
  const reportQuery = useCallback<SpendView['reportQuery']>(
    (groupBy, omit = []) => {
      const kept = (name: (typeof omit)[number]) => !omit.includes(name);
      const { project, session, system, model, account } = state.filters;
      const withProject = project !== undefined && kept('project');
      return {
        from: resolved.from,
        to: resolved.to,
        tz,
        bucket: resolved.bucket,
        groupBy,
        ...(withProject ? { project } : {}),
        ...(withProject && session !== undefined && kept('session') ? { session } : {}),
        ...(system !== undefined && kept('system') ? { system } : {}),
        ...(model !== undefined && kept('model') ? { model } : {}),
        ...(account !== undefined && kept('account') ? { account } : {}),
      };
    },
    [resolved, tz, state.filters],
  );
  return { ...state, periodChoice, resolved, tz, reportQuery, set, choosePeriod };
}

function useLimitsCache() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: SPEND_LIMITS_KEY });
    void client.invalidateQueries({ queryKey: SPEND_PARKED_KEY });
  }, [client]);
}

const replaceLimit = (list: SpendLimitList | undefined, limit: SpendLimit): SpendLimitList | undefined =>
  list === undefined
    ? list
    : { limits: list.limits.map((entry) => (entry.limit.id === limit.id ? { ...entry, limit } : entry)) };

export function useCreateSpendLimit() {
  const { api } = useServices();
  const refresh = useLimitsCache();
  const fail = useMutationErrorToast();
  return useMutation({
    mutationFn: (body: SpendLimitInput) => api.createSpendLimit(body),
    onSuccess: refresh,
    onError: fail(t('spend.limits.saveFailed')),
  });
}

export function useUpdateSpendLimit() {
  const { api } = useServices();
  const client = useQueryClient();
  const refresh = useLimitsCache();
  const fail = useMutationErrorToast();
  return useMutation({
    mutationFn: ({ id, patch }: { readonly id: Id; readonly patch: SpendLimitPatch }) =>
      api.updateSpendLimit(id, patch),
    onSuccess: (limit: SpendLimit) => {
      client.setQueryData<SpendLimitList>(SPEND_LIMITS_KEY, (list) => replaceLimit(list, limit));
      refresh();
    },
    onError: fail(t('spend.limits.saveFailed')),
  });
}

export function useDeleteSpendLimit() {
  const { api } = useServices();
  const client = useQueryClient();
  const refresh = useLimitsCache();
  const fail = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: Id) => api.deleteSpendLimit(id).then(() => id),
    onSuccess: (id: Id) => {
      client.setQueryData<SpendLimitList>(SPEND_LIMITS_KEY, (list) =>
        list === undefined ? list : { limits: list.limits.filter((entry) => entry.limit.id !== id) },
      );
      refresh();
    },
    onError: fail(t('spend.limits.deleteFailed')),
  });
}

export function useResumeSpendLimit() {
  const { api } = useServices();
  const client = useQueryClient();
  const refresh = useLimitsCache();
  const fail = useMutationErrorToast();
  return useMutation({
    mutationFn: (id: Id) => api.resumeSpendLimit(id),
    onSuccess: (limit: SpendLimit) => {
      client.setQueryData<SpendLimitList>(SPEND_LIMITS_KEY, (list) => replaceLimit(list, limit));
      refresh();
    },
    onError: fail(t('spendParked.resumeFailed')),
  });
}
