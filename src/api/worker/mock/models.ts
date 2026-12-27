/** Models' mock fragment: the catalogue, and chains that a PUT replaces in memory (empty entries restore the default). */
import type {
  DecisionSetting,
  ModelBestPractices,
  ModelChain,
  ModelLadder,
  modelsApi,
  RoutingModeValue,
  RoutingModeView,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { createModelsMocks, mockEntryStatus, mockInUse } from '../../../mocks/models.mock.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createModelsMock: MockFeature<typeof modelsApi> = (mock) => {
  const {
    listModelCatalogue,
    listModelChains,
    setModelChain,
    getModelLadder,
    setModelLadder,
    getModelBestPractices,
    setModelBestPractices,
    getRoutingMode,
    setRoutingMode,
    setRouterModel,
    setDecisionModel,
    reindexEmbeddings,
    listModelInstructions,
    setModelInstruction,
    getModelListing,
    refreshModelListing,
  } = mock.data.endpoints;
  let instructions = listModelInstructions.populated;
  let ladder: ModelLadder = getModelLadder.populated;
  let practices: ModelBestPractices = getModelBestPractices.populated;
  const projectModes = new Map<string, RoutingModeValue>();
  const sessionModes = new Map<string, RoutingModeValue>();
  const routerModels = new Map<string, string>();
  const decisions: Record<'router' | 'reviewer', DecisionSetting> = {
    router: { modelId: null, threshold: 0.8 },
    reviewer: { modelId: null, threshold: 0.8 },
  };
  const modeView = (projectId: string | null, sessionId: string | null): RoutingModeView => {
    const routerProject = projectId === null ? null : (routerModels.get(projectId) ?? null);
    const routerOrg = routerModels.get('*') ?? null;
    const project = projectId === null ? null : (projectModes.get(projectId) ?? null);
    const session = sessionId === null ? null : (sessionModes.get(sessionId) ?? null);
    return {
      projectId,
      sessionId,
      project,
      session,
      effective: session ?? project ?? 'on',
      routerModel: { project: routerProject, org: routerOrg, effective: routerProject ?? routerOrg },
      decision: { router: decisions.router, reviewer: decisions.reviewer },
    };
  };
  const chains = new Map<string, ModelChain>();
  const keyOf = (role: string, featureKey: string | null) => `${role}\u0000${featureKey ?? ''}`;
  for (const chain of listModelChains.populated.chains) chains.set(keyOf(chain.role, chain.featureKey), chain);
  const shippedChains = new Map(chains);
  return {
    listModelCatalogue: (params, ctx) =>
      mock.query('listModelCatalogue', undefined, logParamsOf(params), ctx, listModelCatalogue, (mode) =>
        mode === 'empty' ? listModelCatalogue.empty : listModelCatalogue.populated,
      ),
    listModelChains: (params, ctx) =>
      mock.query('listModelChains', undefined, logParamsOf(params), ctx, listModelChains, (mode) =>
        mode === 'empty' ? listModelChains.empty : { chains: [...chains.values()] },
      ),
    setModelChain: ({ body }, ctx) =>
      mock.mutation('setModelChain', { role: body.role, entries: body.entries.length }, ctx, setModelChain, () => {
        const catalogue = listModelCatalogue.populated;
        const known = new Set(catalogue.models.map((model) => model.id));
        if (body.entries.some((entry) => !known.has(entry.modelId))) throw new ApiFailure(setModelChain.error.error);
        const key = keyOf(body.role, body.featureKey);
        if (body.entries.length === 0) {
          chains.delete(key);
          const shipped = shippedChains.get(key);
          if (shipped !== undefined) chains.set(key, shipped);
          return shipped ?? { role: body.role, featureKey: body.featureKey, entries: [], requires: [], custom: false };
        }
        const next: ModelChain = {
          role: body.role,
          featureKey: body.featureKey,
          entries: body.entries.map((entry) => ({
            modelId: entry.modelId,
            requires: entry.requires,
            effort: entry.effort ?? null,
            status: mockEntryStatus(catalogue, entry.modelId),
          })),
          requires: chains.get(key)?.requires ?? body.entries[0]?.requires ?? [],
          custom: true,
          // The Embedder and the Reranker say what knowledge and memory now call (one model: the first).
          ...((body.role === 'embedder' || body.role === 'reranker') &&
          body.featureKey === null &&
          body.entries[0] !== undefined
            ? { inUse: mockInUse(catalogue, body.role, body.entries[0].modelId) }
            : {}),
        };
        chains.set(key, next);
        return next;
      }),
    getModelLadder: (params, ctx) =>
      mock.query('getModelLadder', undefined, logParamsOf(params), ctx, getModelLadder, (mode) =>
        mode === 'empty' ? getModelLadder.empty : ladder,
      ),
    setModelLadder: ({ body }, ctx) =>
      mock.mutation('setModelLadder', { entries: body.entries.length }, ctx, setModelLadder, () => {
        const known = new Set(listModelCatalogue.populated.models.map((model) => model.id));
        if (body.entries.some((entry) => !known.has(entry.modelId))) throw new ApiFailure(setModelLadder.error.error);
        ladder = body.entries.length === 0 ? getModelLadder.populated : { entries: body.entries, custom: true };
        return ladder;
      }),
    getModelBestPractices: (params, ctx) =>
      mock.query('getModelBestPractices', undefined, logParamsOf(params), ctx, getModelBestPractices, (mode) =>
        mode === 'empty' ? getModelBestPractices.empty : practices,
      ),
    setModelBestPractices: ({ body }, ctx) =>
      mock.mutation('setModelBestPractices', { notes: body.notes.length }, ctx, setModelBestPractices, () => {
        const notes = body.notes.map((note) => ({ modelId: note.modelId, text: note.text.trim() }));
        practices = notes.length === 0 ? getModelBestPractices.populated : { notes, custom: true };
        return practices;
      }),
    getRoutingMode: ({ query }, ctx) =>
      mock.query('getRoutingMode', undefined, logParamsOf({ query }), ctx, getRoutingMode, () =>
        modeView(query.projectId ?? null, query.sessionId ?? null),
      ),
    setRoutingMode: ({ body }, ctx) =>
      mock.mutation('setRoutingMode', { scope: body.scope, mode: body.mode }, ctx, setRoutingMode, () => {
        const modes = body.scope === 'project' ? projectModes : sessionModes;
        if (body.mode === null) modes.delete(body.id);
        else modes.set(body.id, body.mode);
        return body.scope === 'project' ? modeView(body.id, null) : modeView(null, body.id);
      }),
    setRouterModel: ({ body }, ctx) =>
      mock.mutation('setRouterModel', { scope: body.scope, modelId: body.modelId }, ctx, setRouterModel, () => {
        const known = new Set(listModelCatalogue.populated.models.map((model) => model.id));
        if (body.modelId !== null && !known.has(body.modelId)) throw new ApiFailure(setRouterModel.error.error);
        const key = body.scope === 'org' ? '*' : (body.id ?? '');
        if (body.modelId === null) routerModels.delete(key);
        else routerModels.set(key, body.modelId);
        return modeView(body.scope === 'project' ? (body.id ?? null) : null, null);
      }),
    setDecisionModel: ({ body }, ctx) =>
      mock.mutation('setDecisionModel', { role: body.role, modelId: body.modelId }, ctx, setDecisionModel, () => {
        const known = new Set(
          listModelCatalogue.populated.models
            .filter((model) => model.capabilities.includes('decision'))
            .map((model) => model.id),
        );
        if (body.modelId !== null && !known.has(body.modelId)) throw new ApiFailure(setDecisionModel.error.error);
        decisions[body.role] = {
          modelId: body.modelId,
          threshold: body.threshold ?? decisions[body.role].threshold,
        };
        return modeView(null, null);
      }),
    getModelListing: (params, ctx) =>
      mock.query('getModelListing', undefined, logParamsOf(params), ctx, getModelListing, (mode) =>
        mode === 'empty' ? getModelListing.empty : getModelListing.populated,
      ),
    refreshModelListing: (_params, ctx) =>
      mock.mutation('refreshModelListing', {}, ctx, refreshModelListing, () => refreshModelListing.success),
    reindexEmbeddings: (_params, ctx) =>
      mock.mutation('reindexEmbeddings', {}, ctx, reindexEmbeddings, () => reindexEmbeddings.success),
    listModelInstructions: (params, ctx) =>
      mock.query('listModelInstructions', undefined, logParamsOf(params), ctx, listModelInstructions, (mode) =>
        mode === 'empty' ? listModelInstructions.empty : instructions,
      ),
    setModelInstruction: ({ body }, ctx) =>
      mock.mutation('setModelInstruction', { modelId: body.modelId }, ctx, setModelInstruction, () => {
        const text = body.instructions?.trim() ?? '';
        const others = instructions.entries.filter((entry) => entry.modelId !== body.modelId);
        instructions = {
          entries:
            text === ''
              ? others
              : [...others, { modelId: body.modelId, instructions: text, updatedAt: new Date().toISOString() }],
        };
        return instructions;
      }),
  };
};

export const modelsMockFragment: MockFragment<typeof modelsApi> = {
  data: createModelsMocks,
  handlers: createModelsMock,
};
