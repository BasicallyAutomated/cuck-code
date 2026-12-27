/**
 * The Spending tab (workbench module `spend`, placed in config/workbench.ts): where the AI's money and tokens go —
 * the period's totals (billed cost apart from a subscription's equivalent, unpriced calls counted, never $0), cost
 * or tokens over time by system, and the breakdowns by system, project (then a project's sessions), model and AI
 * account, as charts or tables; the calls behind the view; the spend tripwire; and the limits on any of it.
 *
 * Drill-down lives in the URL (./params.ts): All › a project › a session, plus a system, a model or an account
 * filter, all combined in every report and in the calls. Each fetched section shows its four states.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import {
  SPEND_NONE_KEY,
  type SpendGroup,
  type SpendGroupBy,
  type SpendLimitScopeKind,
  type SpendReport,
} from '../../api/contract/index.ts';
import { DashboardGrid, Stack, StateView, Text, type AsyncState } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/index.ts';
import type { WorkbenchPanelProps } from '../workbench/module.ts';
import { Breakdown } from './Breakdown.tsx';
import { SPEND_FILE_NAMES } from './csv.ts';
import { groupRows, systemKeyOf, type SpendRow } from './chart-data.ts';
import { groupLabel } from './labels.ts';
import type { ScopeOption, ScopeOptions, Unpriced } from './LimitDialog.tsx';
import { spendReportQuery } from './queries.ts';
import { SpendCalls } from './SpendCalls.tsx';
import { SpendControls } from './SpendControls.tsx';
import { SpendLimits } from './SpendLimits.tsx';
import { SpendTotalsRow } from './SpendTotalsRow.tsx';
import { SpendTripwire } from './SpendTripwire.tsx';
import { SpendTrail, type SpendNames } from './SpendTrail.tsx';
import { Timeline } from './Timeline.tsx';
import { useSpendView, type SpendView } from './use-spend.ts';

export interface SpendPanelProps extends Partial<WorkbenchPanelProps> {
  /** The clock (a test seam; default `Date.now`). */
  readonly now?: () => number;
}

function useReport(
  view: SpendView,
  groupBy: SpendGroupBy,
  omit: Parameters<SpendView['reportQuery']>[1] = [],
  enabled = true,
) {
  const { api } = useServices();
  const query = useQuery({ ...spendReportQuery(api, view.reportQuery(groupBy, omit)), enabled });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return { state, data: query.data };
}

/** The report's groups as rows (`AsyncState` kept, so the tile shows loading and error too). */
function rowsState(
  state: AsyncState<SpendReport>,
  groupBy: SpendGroupBy,
  view: SpendView,
): AsyncState<readonly SpendRow[]> {
  if (state.status !== 'success') return state;
  return { status: 'success', data: groupRows(state.data.groups, (group) => groupLabel(groupBy, group), view.metric) };
}

const namesFrom = (report: SpendReport | undefined): Map<string, string> =>
  new Map((report?.groups ?? []).map((group) => [group.key, group.label]));

const optionsFrom = (report: SpendReport | undefined): ScopeOption[] =>
  (report?.groups ?? [])
    .filter((group) => group.key !== SPEND_NONE_KEY)
    .map((group) => ({ id: group.key, label: group.label }));

const unpricedOf = (group: SpendGroup | undefined): Unpriced => ({
  calls: group?.totals.unpricedCalls ?? 0,
  tokens: group?.totals.unpricedTokens ?? 0,
});

export function SpendPanel({ now }: SpendPanelProps = {}) {
  const t = useCopy();
  const view = useSpendView(now);
  const { project, session } = view.filters;
  const systems = useReport(view, 'system');
  const projects = useReport(view, 'project', ['project', 'session']);
  const sessions = useReport(view, 'session', ['session'], project !== undefined);
  const models = useReport(view, 'model');
  const accounts = useReport(view, 'account');

  const names = useMemo((): SpendNames => {
    const projectNames = namesFrom(projects.data);
    const sessionNames = namesFrom(sessions.data);
    const modelNames = namesFrom(models.data);
    const accountNames = namesFrom(accounts.data);
    const pick = (map: Map<string, string>, groupBy: SpendGroupBy) => (id: string) =>
      id === SPEND_NONE_KEY ? t(`spend.none.${groupBy}`) : (map.get(id) ?? id);
    return {
      project: pick(projectNames, 'project'),
      session: pick(sessionNames, 'session'),
      model: pick(modelNames, 'model'),
      account: pick(accountNames, 'account'),
    };
  }, [projects.data, sessions.data, models.data, accounts.data, t]);

  const options: ScopeOptions = useMemo(
    () => ({
      project: optionsFrom(projects.data),
      model: optionsFrom(models.data),
      account: optionsFrom(accounts.data),
    }),
    [projects.data, models.data, accounts.data],
  );
  const unpricedFor = useCallback(
    (kind: SpendLimitScopeKind, id: string | null): Unpriced => {
      const find = (report: SpendReport | undefined) => report?.groups.find((group) => group.key === id);
      switch (kind) {
        case 'app':
          return {
            calls: systems.data?.totals.unpricedCalls ?? 0,
            tokens: systems.data?.totals.unpricedTokens ?? 0,
          };
        case 'project':
          return unpricedOf(find(projects.data));
        case 'system':
          return unpricedOf(find(systems.data));
        case 'model':
          return unpricedOf(find(models.data));
        case 'account':
          return unpricedOf(find(accounts.data));
      }
    },
    [systems.data, projects.data, models.data, accounts.data],
  );
  const nameOfScope = useCallback((kind: 'project' | 'model' | 'account', id: string) => names[kind](id), [names]);

  const drillProject = project === undefined;
  return (
    <Stack gap="5">
      <Text>{t('spend.intro')}</Text>
      <SpendControls view={view} />
      <SpendTrail view={view} names={names} />
      <StateView<SpendReport>
        state={systems.state}
        label={t('spend.regionLabel')}
        errorTitle={t('spend.errorTitle')}
        isEmpty={(report) => report.totals.calls === 0}
        empty={{ icon: 'routeAnalytics', title: t('spend.empty.title'), description: t('spend.empty.description') }}
      >
        {(report) => (
          <Stack gap="4">
            <SpendTotalsRow totals={report.totals} />
            <DashboardGrid aria-label={t('spend.charts.label')}>
              <Timeline
                report={report}
                metric={view.metric}
                show={view.show}
                labelOf={(group) => groupLabel('system', group)}
              />
              <Breakdown
                title={t('spend.charts.bySystem')}
                state={rowsState(systems.state, 'system', view)}
                metric={view.metric}
                show={view.show}
                fileName={SPEND_FILE_NAMES.system}
                donut
                onOpen={(row) => {
                  const system = systemKeyOf(row.key);
                  if (system !== null) view.set({ system }, true);
                }}
              />
              {drillProject ? (
                <Breakdown
                  title={t('spend.charts.byProject')}
                  state={rowsState(projects.state, 'project', view)}
                  metric={view.metric}
                  show={view.show}
                  fileName={SPEND_FILE_NAMES.project}
                  onOpen={(row) => {
                    view.set({ project: row.key, session: null }, true);
                  }}
                />
              ) : (
                <Breakdown
                  title={t('spend.charts.bySession', { project: names.project(project) })}
                  state={rowsState(sessions.state, 'session', view)}
                  metric={view.metric}
                  show={view.show}
                  fileName={SPEND_FILE_NAMES.session}
                  onOpen={
                    session === undefined
                      ? (row) => {
                          view.set({ session: row.key }, true);
                        }
                      : undefined
                  }
                />
              )}
              <Breakdown
                title={t('spend.charts.byModel')}
                state={rowsState(models.state, 'model', view)}
                metric={view.metric}
                show={view.show}
                fileName={SPEND_FILE_NAMES.model}
                onOpen={(row) => {
                  view.set({ model: row.key }, true);
                }}
              />
              <Breakdown
                title={t('spend.charts.byAccount')}
                description={t('spend.charts.byAccountNote')}
                state={rowsState(accounts.state, 'account', view)}
                metric={view.metric}
                show={view.show}
                fileName={SPEND_FILE_NAMES.account}
                onOpen={(row) => {
                  view.set({ account: row.key }, true);
                }}
              />
            </DashboardGrid>
            <SpendCalls view={view} />
          </Stack>
        )}
      </StateView>
      <SpendTripwire view={view} />
      <SpendLimits view={view} options={options} nameOf={nameOfScope} unpricedFor={unpricedFor} />
    </Stack>
  );
}
