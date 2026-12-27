/**
 * Evaluations' mock fragment (src/mocks/evaluations.mock.ts), kept in memory for the session with the server's rule in
 * miniature: "Run now" answers the list at once (the run is queued), "Evaluate these models" (`changed`) queues the
 * pending models and clears the offer, and accepting a held model trusts it (an unknown or not-held model answers
 * `not_found`, as the server does).
 */
import type { evaluationsApi, ModelEvaluations } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { createEvaluationsMocks, evaluationErrors } from '../../../mocks/evaluations.mock.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createEvaluationsMock: MockFeature<typeof evaluationsApi> = (mock) => {
  const data = mock.data.endpoints;
  let evaluations: ModelEvaluations = data.listModelEvaluations.populated;
  return {
    listModelEvaluations: (params, ctx) =>
      mock.query('listModelEvaluations', undefined, logParamsOf(params), ctx, data.listModelEvaluations, (mode) =>
        mode === 'empty' ? data.listModelEvaluations.empty : evaluations,
      ),
    runModelEvaluations: ({ body }, ctx) =>
      mock.mutation(
        'runModelEvaluations',
        { modelId: body.modelId ?? null, changed: body.changed ?? false },
        ctx,
        data.runModelEvaluations,
        () => {
          if (body.changed === true) evaluations = { ...evaluations, pending: [] };
          return evaluations;
        },
      ),
    acceptEvaluatedModel: ({ body }, ctx) =>
      mock.mutation('acceptEvaluatedModel', { modelId: body.modelId }, ctx, data.acceptEvaluatedModel, () => {
        const held = evaluations.models.find((model) => model.modelId === body.modelId && model.status === 'held');
        if (held === undefined) throw new ApiFailure(evaluationErrors.heldNotFound.error);
        evaluations = {
          ...evaluations,
          models: evaluations.models.map((model) =>
            model.modelId === body.modelId
              ? { ...model, status: 'trusted', accepted: true, updatedAt: mock.iso() }
              : model,
          ),
        };
        return evaluations;
      }),
    getRoutingStats: ({ query }, ctx) =>
      mock.query('getRoutingStats', undefined, { query }, ctx, data.getRoutingStats, (mode) => {
        if (mode === 'empty') return data.getRoutingStats.empty;
        const stats = data.getRoutingStats.populated;
        if (query.taskKind === undefined) return stats;
        return {
          ...stats,
          cells: stats.cells.filter((cell) => cell.taskKind === query.taskKind),
          starts: stats.starts.filter((start) => start.taskKind === query.taskKind),
        };
      }),
  };
};

export const evaluationsMockFragment: MockFragment<typeof evaluationsApi> = {
  data: createEvaluationsMocks,
  handlers: createEvaluationsMock,
};
