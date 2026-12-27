/** Stub data for the models API (the catalogue and the role chains): every variant lives here, keyed by endpoint id. */
import type {
  ModelCatalogue,
  ModelChain,
  ModelChainEntryStatus,
  ModelChainInUse,
  ModelChainList,
  ModelBestPractices,
  ModelInstructionList,
  ModelLadder,
  ModelListing,
  ReindexEmbeddingsResult,
  RoutingModeView,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

/** One model with extra instructions (Lab › Models). */
const MOCK_MODEL_INSTRUCTIONS: ModelInstructionList = {
  entries: [
    {
      modelId: 'claude-haiku-4-5',
      instructions: 'Do only what you are explicitly asked; ask before anything else.',
      updatedAt: new Date(MOCK_EPOCH_MS).toISOString(),
    },
  ],
};

/** What a chain entry can do in the mock: the catalogue's own answer (retired, nobody can pay, or fine). */
export function mockEntryStatus(catalogue: ModelCatalogue, modelId: string): ModelChainEntryStatus {
  const model = catalogue.models.find((candidate) => candidate.id === modelId);
  if (model?.listed !== true) return 'not-listed';
  return model.available ? 'ok' : 'no-account';
}

const EFFECTIVE = new Date(MOCK_EPOCH_MS - 90 * 86_400_000).toISOString();
const LOADING = { delayMs: 1_600 } as const;
const unavailable = (requestId: string) =>
  apiError('unavailable', 'Models are temporarily unavailable.', requestId, true);

const CATALOGUE: ModelCatalogue = {
  models: [
    {
      id: 'anthropic/claude-haiku-5-5',
      vendor: 'anthropic',
      displayName: 'Claude Haiku',
      tier: 'fast',
      tierSource: 'vendor',
      capabilities: ['tools', 'images', 'documents', 'prompt-cache'],
      contextTokens: 200_000,
      maxOutputTokens: 8192,
      price: {
        currency: 'USD',
        inputPerMTok: 1,
        outputPerMTok: 5,
        cacheReadPerMTok: 0.1,
        cacheWritePerMTok: 1.25,
        effectiveFrom: EFFECTIVE,
      },
      available: true,
      effortControl: true,
      listed: true,
    },
    {
      id: 'anthropic/claude-sonnet-5-5',
      vendor: 'anthropic',
      displayName: 'Claude Sonnet',
      tier: 'standard',
      tierSource: 'vendor',
      capabilities: ['tools', 'images', 'documents', 'reasoning', 'prompt-cache'],
      contextTokens: 200_000,
      maxOutputTokens: 16_384,
      price: {
        currency: 'USD',
        inputPerMTok: 3,
        outputPerMTok: 15,
        cacheReadPerMTok: 0.3,
        cacheWritePerMTok: 3.75,
        effectiveFrom: EFFECTIVE,
      },
      available: true,
      effortControl: true,
      listed: true,
    },
    {
      id: 'fireworks/glm-5p3',
      vendor: 'fireworks',
      displayName: 'GLM 5.3 (Fireworks)',
      tier: 'standard',
      tierSource: 'manual',
      capabilities: ['tools', 'reasoning'],
      contextTokens: 200_000,
      maxOutputTokens: 16_384,
      price: null,
      available: false,
      effortControl: false,
      listed: true,
    },
    {
      id: 'anthropic/claude-opus-5-5',
      vendor: 'anthropic',
      displayName: 'Claude Opus',
      tier: 'strong',
      tierSource: 'vendor',
      capabilities: ['tools', 'images', 'documents', 'reasoning', 'prompt-cache'],
      contextTokens: 200_000,
      maxOutputTokens: 32_000,
      price: {
        currency: 'USD',
        inputPerMTok: 15,
        outputPerMTok: 75,
        cacheReadPerMTok: 1.5,
        cacheWritePerMTok: 18.75,
        effectiveFrom: EFFECTIVE,
      },
      available: true,
      effortControl: true,
      listed: true,
    },
    {
      id: 'cloudflare/clef-flash',
      vendor: 'cloudflare',
      displayName: 'Clef Flash (Cloudflare)',
      tier: 'fast',
      tierSource: 'manual',
      capabilities: ['decision'],
      effortControl: false,
      contextTokens: 65_536,
      maxOutputTokens: 0,
      price: {
        currency: 'USD',
        inputPerMTok: 0.09,
        outputPerMTok: 0,
        cacheReadPerMTok: null,
        cacheWritePerMTok: null,
        effectiveFrom: EFFECTIVE,
      },
      available: true,
      listed: true,
    },
    {
      id: 'fireworks/kimi-k2',
      vendor: 'fireworks',
      displayName: 'Kimi K2 (Fireworks)',
      tier: 'strong',
      tierSource: 'manual',
      capabilities: ['tools', 'reasoning'],
      contextTokens: 128_000,
      maxOutputTokens: 16_384,
      price: null,
      available: false,
      effortControl: false,
      listed: false,
    },
    // The Embedder's and Reranker's models (Lab › Models): Fireworks' (paid by its key) and the person's own gateway's.
    serviceModel(
      'fireworks/qwen3-embedding-8b',
      'fireworks',
      'Qwen3 Embedding 8B (Fireworks)',
      'embeddings',
      0.1,
      4096,
    ),
    serviceModel('openai/qwen3-embedding-8b', 'openai-compatible', 'Qwen3 Embedding 8B (local)', 'embeddings', 0, 4096),
    serviceModel('fireworks/qwen3-reranker-8b', 'fireworks', 'Qwen3 Reranker 8B (Fireworks)', 'rerank', 0.2),
    serviceModel('openai/qwen3-reranker-0.6b', 'openai-compatible', 'Qwen3 Reranker 0.6B (local)', 'rerank', 0),
  ],
};

/** An embedding or a rerank model as the catalogue lists it: one job, no chat, priced per million input tokens. */
function serviceModel(
  id: string,
  vendor: 'fireworks' | 'openai-compatible',
  displayName: string,
  capability: 'embeddings' | 'rerank',
  inputPerMTok: number,
  embeddingDimensions?: number,
): ModelCatalogue['models'][number] {
  return {
    id,
    vendor,
    displayName,
    tier: 'fast',
    tierSource: 'manual',
    capabilities: [capability],
    effortControl: false,
    contextTokens: vendor === 'fireworks' ? 40_960 : 32_768,
    maxOutputTokens: 0,
    price: {
      currency: 'USD',
      inputPerMTok,
      outputPerMTok: 0,
      cacheReadPerMTok: null,
      cacheWritePerMTok: null,
      effectiveFrom: EFFECTIVE,
    },
    available: true,
    listed: true,
    ...(embeddingDimensions === undefined ? {} : { embeddingDimensions }),
  };
}

/** What knowledge and memory call for a picked model, as the server reports it (the mock's: ready, or why not). */
export function mockInUse(catalogue: ModelCatalogue, role: 'embedder' | 'reranker', modelId: string): ModelChainInUse {
  const model = catalogue.models.find((candidate) => candidate.id === modelId);
  const status = mockEntryStatus(catalogue, modelId);
  const local = model?.vendor === 'openai-compatible';
  return {
    modelId,
    model: model === undefined ? null : modelId.slice(modelId.indexOf('/') + 1),
    host: local ? '10.20.12.141' : (model?.vendor ?? null),
    from: 'chain',
    state: status === 'ok' ? 'ready' : status,
    accountLabel: status !== 'ok' || local ? null : 'Fireworks key from the environment',
    dimensions: role === 'embedder' ? 768 : null,
    reembed: null,
    // a picked Embedder keeps the vectors Fireworks made until Re-index everything (2026-11-26)
    kept:
      role === 'embedder'
        ? { vectorsOf: 'accounts/fireworks/models/qwen3-embedding-8b', since: '2026-11-26T03:00:00.000Z' }
        : null,
  };
}

/** No Embedder picked: the server's settings (MEMORY_EMBEDDINGS_*: Fireworks' Qwen3 Embedding 8B) are its default. */
const EMBEDDER_CHAIN: ModelChain = {
  role: 'embedder',
  featureKey: null,
  entries: [{ modelId: 'fireworks/qwen3-embedding-8b', requires: ['embeddings'], effort: null, status: 'ok' }],
  requires: ['embeddings'],
  custom: false,
  inUse: {
    modelId: 'fireworks/qwen3-embedding-8b',
    model: 'accounts/fireworks/models/qwen3-embedding-8b',
    host: 'fireworks',
    from: 'environment',
    state: 'ready',
    accountLabel: 'Fireworks key from the environment',
    dimensions: 768,
    reembed: null,
    kept: null,
  },
};

/** No Reranker picked and none in the server's settings: results keep their search order. */
const RERANKER_CHAIN: ModelChain = {
  role: 'reranker',
  featureKey: null,
  entries: [],
  requires: ['rerank'],
  custom: false,
  inUse: {
    modelId: null,
    model: null,
    host: null,
    from: 'none',
    state: 'none',
    accountLabel: null,
    dimensions: null,
    reembed: null,
    kept: null,
  },
};

const CHAIN: ModelChain = {
  role: 'coder',
  featureKey: null,
  entries: [
    { modelId: 'anthropic/claude-sonnet-5-5', requires: ['tools'], effort: null, status: 'ok' },
    { modelId: 'fireworks/glm-5p3', requires: ['tools'], effort: null, status: 'no-account' },
  ],
  requires: ['tools'],
  custom: false,
};

/** The shipped ladder as the mock serves it (simplest first; the server's is `@cuckcode/model-routing`'s). */
/** Where the live models come from: two AI accounts that answered, one that did not. */
export const MOCK_MODEL_LISTING: ModelListing = {
  sources: [
    {
      vendor: 'fireworks',
      source: 'account:acc-fireworks',
      label: 'HomeLab Fireworks API',
      at: new Date(MOCK_EPOCH_MS - 2 * 60_000).toISOString(),
      models: 39,
      error: null,
    },
    {
      vendor: 'anthropic',
      source: 'account:acc-anthropic',
      label: 'Work Anthropic key',
      at: new Date(MOCK_EPOCH_MS - 2 * 60_000).toISOString(),
      models: 14,
      error: null,
    },
    {
      vendor: 'anthropic',
      source: 'account:acc-anthropic-old',
      label: 'Old Anthropic key',
      at: new Date(MOCK_EPOCH_MS - 2 * 60_000).toISOString(),
      models: 0,
      error: 'model list: HTTP 401',
    },
  ],
  accountsError: null,
};

export const MOCK_LADDER: ModelLadder = {
  custom: false,
  entries: [
    {
      id: 'haiku-low',
      modelId: 'anthropic/claude-haiku-5-5',
      effort: 'low',
      description: 'Look things up and make mechanical edits.',
      examples: ['find where a function is called', 'rename a prop across two files'],
    },
    {
      id: 'sonnet-medium',
      modelId: 'anthropic/claude-sonnet-5-5',
      effort: 'medium',
      description: 'A contained change in a few files, with its tests.',
      examples: ['add a field to a form and its validation', 'fix a failing unit test'],
    },
    {
      id: 'glm-high',
      modelId: 'fireworks/glm-5p3',
      effort: 'high',
      description: 'A second opinion on a contained change.',
      examples: [],
    },
    {
      id: 'sonnet-high',
      modelId: 'anthropic/claude-sonnet-5-5',
      effort: 'high',
      description: 'Verify finished work, research, or check a risky action.',
      examples: ['check that a change does what its task asked'],
    },
  ],
};

/** The shipped best-practice notes as the mock serves them (the server's: server/features/models/best-practices.ts). */
export const MOCK_BEST_PRACTICES: ModelBestPractices = {
  custom: false,
  notes: [
    {
      modelId: 'fireworks/glm-5p3',
      text: 'Thinks at length: low effort is usually right. Give one small deliverable at a time, with exact file paths.',
    },
    {
      modelId: 'fireworks/kimi-k2',
      text: 'Thinks briefly even at high effort: medium or high is fine for real work.',
    },
  ],
};

const MODE: RoutingModeView = {
  projectId: null,
  sessionId: null,
  project: null,
  session: null,
  effective: 'on',
  routerModel: { project: null, org: null, effective: null },
  decision: { router: { modelId: null, threshold: 0.8 }, reviewer: { modelId: null, threshold: 0.8 } },
};

export function createModelsMocks() {
  return {
    listModelCatalogue: {
      populated: CATALOGUE,
      empty: { models: [] },
      error: unavailable('mock-req-list-model-catalogue'),
      loading: LOADING,
    } satisfies MockVariants<ModelCatalogue>,
    listModelChains: {
      populated: { chains: [CHAIN, EMBEDDER_CHAIN, RERANKER_CHAIN] },
      empty: { chains: [] },
      error: unavailable('mock-req-list-model-chains'),
      loading: LOADING,
    } satisfies MockVariants<ModelChainList>,
    setModelChain: {
      success: CHAIN,
      error: unavailable('mock-req-set-model-chain'),
    } satisfies MockMutationVariants<ModelChain>,
    getModelLadder: {
      populated: MOCK_LADDER,
      empty: { entries: [], custom: false },
      error: unavailable('mock-req-get-model-ladder'),
      loading: LOADING,
    } satisfies MockVariants<ModelLadder>,
    setModelLadder: {
      success: MOCK_LADDER,
      error: unavailable('mock-req-set-model-ladder'),
    } satisfies MockMutationVariants<ModelLadder>,
    getModelBestPractices: {
      populated: MOCK_BEST_PRACTICES,
      empty: { notes: [], custom: false },
      error: unavailable('mock-req-get-model-best-practices'),
      loading: LOADING,
    } satisfies MockVariants<ModelBestPractices>,
    setModelBestPractices: {
      success: MOCK_BEST_PRACTICES,
      error: unavailable('mock-req-set-model-best-practices'),
    } satisfies MockMutationVariants<ModelBestPractices>,
    getRoutingMode: {
      populated: MODE,
      empty: MODE,
      error: unavailable('mock-req-get-routing-mode'),
      loading: LOADING,
    } satisfies MockVariants<RoutingModeView>,
    setRoutingMode: {
      success: MODE,
      error: unavailable('mock-req-set-routing-mode'),
    } satisfies MockMutationVariants<RoutingModeView>,
    setRouterModel: {
      success: MODE,
      error: unavailable('mock-req-set-router-model'),
    } satisfies MockMutationVariants<RoutingModeView>,
    setDecisionModel: {
      success: MODE,
      error: unavailable('mock-req-set-decision-model'),
    } satisfies MockMutationVariants<RoutingModeView>,
    reindexEmbeddings: {
      success: { indexes: 3 },
      error: unavailable('mock-req-reindex-embeddings'),
    } satisfies MockMutationVariants<ReindexEmbeddingsResult>,
    listModelInstructions: {
      populated: MOCK_MODEL_INSTRUCTIONS,
      empty: { entries: [] },
      error: unavailable('mock-req-list-model-instructions'),
      loading: LOADING,
    } satisfies MockVariants<ModelInstructionList>,
    setModelInstruction: {
      success: MOCK_MODEL_INSTRUCTIONS,
      error: unavailable('mock-req-set-model-instruction'),
    } satisfies MockMutationVariants<ModelInstructionList>,
    getModelListing: {
      populated: MOCK_MODEL_LISTING,
      empty: { sources: [], accountsError: null },
      error: unavailable('mock-req-get-model-listing'),
      loading: LOADING,
    } satisfies MockVariants<ModelListing>,
    refreshModelListing: {
      success: MOCK_MODEL_LISTING,
      error: unavailable('mock-req-refresh-model-listing'),
    } satisfies MockMutationVariants<ModelListing>,
    // @gen:mock-variants
  };
}
