/**
 * The Spending tab's state in the URL, so Back, a reload and a shared link show the same view: the period
 * (`period`, and `from`/`to` for a custom range), the drill-down filters (`project`, `session`, `system`, `model`,
 * `account`), what the figures count (`metric`: cost or tokens), charts or tables (`show`) and the limit editor
 * (`limit`: a limit's id, or `new`). `show` rather than `view`: `view` belongs to the workbench hosts
 * (src/app/workbench/addresses.ts). Pure: no React.
 */
import { isSpendSystemKey, type SpendSystemKey } from '../../api/contract/index.ts';
import { DEFAULT_SPEND_PERIOD, isSpendPeriod, type SpendPeriod } from './period.ts';

export { SPEND_PARAMS, type SpendParam } from './param-names.ts';
import type { SpendParam } from './param-names.ts';

export type SpendMetric = 'cost' | 'tokens';
export type SpendShow = 'charts' | 'table';
/** The editor's target: a limit's id, or a new limit. */
export const NEW_LIMIT = 'new';

export interface SpendFilters {
  readonly project?: string;
  readonly session?: string;
  readonly system?: SpendSystemKey;
  readonly model?: string;
  readonly account?: string;
}

export interface SpendViewState {
  /** Null when the URL names none (the remembered or default period applies). */
  readonly period: SpendPeriod | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly filters: SpendFilters;
  readonly metric: SpendMetric;
  readonly show: SpendShow;
  readonly limit: string | null;
}

const text = (params: URLSearchParams, name: SpendParam): string | undefined => {
  const value = params.get(name);
  return value === null || value === '' ? undefined : value;
};

export function readSpendParams(params: URLSearchParams): SpendViewState {
  const period = params.get('period');
  const system = text(params, 'system');
  const project = text(params, 'project');
  const session = text(params, 'session');
  const model = text(params, 'model');
  const account = text(params, 'account');
  return {
    period: isSpendPeriod(period) ? period : null,
    from: text(params, 'from') ?? null,
    to: text(params, 'to') ?? null,
    filters: {
      ...(project === undefined ? {} : { project }),
      // A session belongs to a project: without one, the session is ignored.
      ...(session === undefined || project === undefined ? {} : { session }),
      ...(system !== undefined && isSpendSystemKey(system) ? { system } : {}),
      ...(model === undefined ? {} : { model }),
      ...(account === undefined ? {} : { account }),
    },
    metric: params.get('metric') === 'tokens' ? 'tokens' : 'cost',
    show: params.get('show') === 'table' ? 'table' : 'charts',
    limit: text(params, 'limit') ?? null,
  };
}

/** `current` with `changes` applied: a null or empty value removes the param. */
export function withSpendParams(
  current: URLSearchParams,
  changes: Partial<Readonly<Record<SpendParam, string | null>>>,
): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || value === '') next.delete(name);
    else next.set(name, value);
  }
  // A session without its project means nothing: clearing the project clears it too.
  if (changes.project === null) next.delete('session');
  return next;
}

/** The period the view shows: the URL's, else the remembered one, else the default. */
export const effectivePeriod = (state: SpendViewState, remembered: SpendPeriod | null): SpendPeriod =>
  state.period ?? remembered ?? DEFAULT_SPEND_PERIOD;
