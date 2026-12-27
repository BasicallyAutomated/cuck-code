/**
 * The check budget's mock fragment (A2b.16): serves src/mocks/check-budget.mock.ts and keeps what a person changes,
 * with the server's rules in miniature: a level's switch shows as coming from that level, and a suggestion leaves the
 * list only when it is decided (accepting it switches that check off for the project; dismissing leaves it on).
 */
import { codeApi } from '../../contract/code.ts';
import type { CheckBudgetView, checkBudgetApi } from '../../contract/index.ts';
import { createCheckBudgetMocks } from '../../../mocks/check-budget.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createCheckBudgetMock: MockFeature<typeof checkBudgetApi> = (mock) => {
  const data = mock.data.endpoints;
  let current: CheckBudgetView | null = null;
  const state = (): CheckBudgetView => (current ??= data.getCheckBudget.populated);
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  return {
    getCheckBudget: ({ path }, ctx) => {
      const variants = data.getCheckBudget;
      return mock.query('getCheckBudget', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        return mode === 'empty' ? variants.empty : { ...state(), projectId: path.projectId };
      });
    },
    setCheckBudgetLevel: ({ path, body }, ctx) =>
      mock.mutation('setCheckBudgetLevel', null, ctx, data.setCheckBudgetLevel, () => {
        projectOf(path.projectId);
        const view = state();
        const level = {
          scope: body.scope,
          scopeId: body.scope === 'project' ? path.projectId : (body.scopeId ?? ''),
          preset: body.preset,
          switches: body.switches,
          updatedAt: mock.iso(),
        };
        current = {
          ...view,
          preset: body.preset ?? view.preset,
          presetFrom: body.preset === null ? view.presetFrom : body.scope,
          switches: view.switches.map((entry) => {
            const set = body.switches[entry.kind];
            return set === undefined ? entry : { ...entry, value: set, from: body.scope };
          }),
          levels: { ...view.levels, [body.scope]: level },
          generatedAt: mock.iso(),
        };
        return current;
      }),
    decideCheckSuggestion: ({ path, body }, ctx) =>
      mock.mutation('decideCheckSuggestion', null, ctx, data.decideCheckSuggestion, () => {
        projectOf(path.projectId);
        const view = state();
        if (!view.suggestions.some((entry) => entry.kind === path.kind))
          throw new ApiFailure(data.decideCheckSuggestion.error.error);
        current = {
          ...view,
          suggestions: view.suggestions.filter((entry) => entry.kind !== path.kind),
          switches:
            body.decision === 'accept'
              ? view.switches.map((entry) =>
                  entry.kind === path.kind ? { ...entry, value: 'off' as const, from: 'project' as const } : entry,
                )
              : view.switches,
          generatedAt: mock.iso(),
        };
        return current;
      }),
    listCheckPlans: ({ path, query }, ctx) => {
      const variants = data.listCheckPlans;
      return mock.query('listCheckPlans', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        if (mode === 'empty') return variants.empty;
        return { data: variants.populated.data.filter((plan) => plan.sessionId === query.sessionId) };
      });
    },
    // @gen:handlers
  };
};

/** The check budget's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const checkBudgetMockFragment: MockFragment<typeof checkBudgetApi> = {
  needs: [codeApi],
  data: createCheckBudgetMocks,
  handlers: createCheckBudgetMock,
};
