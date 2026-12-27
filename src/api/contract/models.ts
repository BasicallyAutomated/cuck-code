/**
 * The models API (Lab › Models): the catalogue of models with their capabilities, prices and tiers, and the ordered
 * chains each role walks (docs/design/DESIGN.md § Choosing the model for each job). Which model answers is decided by
 * the TIER and the role's CHAIN; who pays is the accounts API's business (src/api/contract/accounts.ts). The LADDER
 * (A2.39) is the ordered list of model + effort entries a subagent is assigned from, with its routing mode.
 *
 * Open-weight models are placed in a tier by hand and say so (`tierSource: 'manual'`): the benchmark set that would
 * place them is a later line. A model with no known price carries `price: null`; the ledger then names the gap and
 * never records a zero.
 */
import type { IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type ModelTier = 'fast' | 'standard' | 'strong' | 'frontier';
export type ModelRole =
  'planner' | 'coder' | 'reviewer' | 'extractor' | 'summariser' | 'embedder' | 'reranker' | 'vision' | 'fast';
export type ModelCapability =
  'tools' | 'images' | 'documents' | 'reasoning' | 'embeddings' | 'rerank' | 'prompt-cache' | 'decision';
export type ModelVendor =
  'anthropic' | 'openai-compatible' | 'fireworks' | 'ollama' | 'local' | 'cloudflare' | 'aimlapi';
export type ModelTierSource = 'vendor' | 'benchmark' | 'manual';

export interface ModelPriceInfo {
  readonly currency: string;
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
  readonly cacheReadPerMTok: number | null;
  readonly cacheWritePerMTok: number | null;
  readonly effectiveFrom: IsoTimestamp;
}

export interface CatalogueModel {
  /** `anthropic/claude-sonnet-5-5`: stable, used everywhere. */
  readonly id: string;
  readonly vendor: ModelVendor;
  readonly displayName: string;
  readonly tier: ModelTier;
  readonly tierSource: ModelTierSource;
  readonly capabilities: readonly ModelCapability[];
  readonly contextTokens: number;
  readonly maxOutputTokens: number;
  readonly price: ModelPriceInfo | null;
  /** True when an account this person can bill to serves it (so a call would not park for want of a key). */
  readonly available: boolean;
  /** True when a vendor takes an effort setting for this model; false: effort is ignored ("no effort control"). */
  readonly effortControl: boolean;
  /** False for a shipped model its vendor's own list no longer has (retired): shown, never routed to or added. */
  readonly listed: boolean;
  /** An embedding model's own vector size (Qwen3 Embedding 8B: 4096); absent for every other model. */
  readonly embeddingDimensions?: number | undefined;
}

export interface ModelCatalogue {
  readonly models: readonly CatalogueModel[];
}

export interface ModelChainEntry {
  readonly modelId: string;
  readonly requires: readonly ModelCapability[];
  /**
   * How hard the model thinks on every call that walks this entry (a session's or ladder entry's own effort wins);
   * null or absent: the model's own default. Ignored (and said so) for a model with no effort control.
   */
  readonly effort?: ModelEffortLevel | null | undefined;
}

/**
 * Whether a chain entry can run here: `ok`; `no-account` (no account this person can bill serves it); `not-listed`
 * (its vendor no longer lists it). A call skips the last two and records why in its hops, never silently.
 */
export type ModelChainEntryStatus = 'ok' | 'no-account' | 'not-listed';

export interface ModelChainEntryView extends ModelChainEntry {
  readonly effort: ModelEffortLevel | null;
  readonly status: ModelChainEntryStatus;
}

export interface ModelChain {
  readonly role: ModelRole;
  /** A feature key's own chain overrides the role's; null for the role's. */
  readonly featureKey: string | null;
  /**
   * In order, primary first. A default chain is built from the vendors this organisation has an account for and the
   * models they still list (so it can be empty: no usable model can do the job); an organisation's own is as saved.
   */
  readonly entries: readonly ModelChainEntryView[];
  /** What every model of this job must do (tools for the coder, images for vision, embeddings for the embedder). */
  readonly requires: readonly ModelCapability[];
  /** True when the organisation set it; false when it is the shipped default. */
  readonly custom: boolean;
  /** The Embedder's and the Reranker's model in use (knowledge and memory call it); absent for every other job. */
  readonly inUse?: ModelChainInUse | undefined;
}

/**
 * Where the Embedder's or Reranker's model in use comes from: `chain` (the organisation picked it here),
 * `environment` (no chain is set: the server's MEMORY_EMBEDDINGS_* or KNOWLEDGE_RERANK_* settings, else the person's
 * Fireworks key, saved or the server's), `none` (nothing can do the job).
 */
export type ModelInUseSource = 'chain' | 'environment' | 'none';

/**
 * Whether that model runs: `ready`; `no-account` (no account this person can bill serves the picked model);
 * `not-listed` (its vendor no longer lists it); `paused` (its vendor refused the key, or it failed repeatedly);
 * `off` (switched off in this build or by the server's settings); `none` (no model). A picked model that cannot run
 * is never replaced by another: vectors from two embedders are never mixed, so embedding stops and says so.
 */
export type ModelInUseState = 'ready' | 'no-account' | 'not-listed' | 'paused' | 'off' | 'none';

export interface ModelChainInUse {
  /** The model's catalogue id; null for an environment model the catalogue does not name. */
  readonly modelId: string | null;
  /** The vendor's own model name as sent (`accounts/fireworks/models/qwen3-embedding-8b`), or null. */
  readonly model: string | null;
  /** Where it runs, as governance names it: a vendor (`fireworks`), `local`, or a server's host (`10.0.0.5`). */
  readonly host: string | null;
  readonly from: ModelInUseSource;
  readonly state: ModelInUseState;
  /** The account that pays, by its label; null when none does (a server of the person's own network costs nothing). */
  readonly accountLabel: string | null;
  /** The vector size asked for (the Embedder only), else null. */
  readonly dimensions: number | null;
  /** A re-embed running after the embedder changed (the Embedder only), summed over the project indexes; else null. */
  readonly reembed: ModelChainReembed | null;
  /**
   * The Embedder was changed and not re-indexed after (the Embedder only; else null): the vectors made so far stay in
   * use, under the id they were made with. Lab › Models offers Re-index everything (`reindexEmbeddings`).
   */
  readonly kept: ModelChainKept | null;
}

export interface ModelChainKept {
  /** The embedder the kept vectors were made with, by its id (`accounts/fireworks/models/qwen3-embedding-8b`). */
  readonly vectorsOf: string;
  /** When the Embedder was changed (ISO). */
  readonly since: string;
}

/**
 * `GET /v1/models/listing`: where the catalogue's live models come from. Each source (a vendor key in the engine's
 * environment, or an AI account's key) asks its vendor for the models it can use, at start and every
 * LLM_CATALOGUE_REFRESH_HOURS; a listing that failed is asked again within minutes. `POST /v1/models/listing/refresh`
 * asks every source now and answers when they have.
 */
export interface ModelListing {
  readonly sources: readonly ModelListingSource[];
  /** Why the AI accounts' keys could not be read at the last listing (their last lists stay), or null. */
  readonly accountsError: string | null;
}

export interface ModelListingSource {
  readonly vendor: ModelVendor;
  /** `account:<id>` for an AI account's key, the vendor for the environment's. */
  readonly source: string;
  /** The AI account's label, or null for the environment's key. */
  readonly label: string | null;
  /** When it last asked (ISO), or null before its first answer. */
  readonly at: string | null;
  /** How many catalogue models its last good list holds. */
  readonly models: number;
  /** Why its last listing failed (its last good list stays), or null. */
  readonly error: string | null;
}

export interface ReindexEmbeddingsResult {
  /** How many knowledge indexes were queued to embed again (memory's notes are queued too). */
  readonly indexes: number;
}

export interface ModelChainReembed {
  /** Chunks that have a vector of the new embedder. */
  readonly done: number;
  /** Chunks to embed. */
  readonly total: number;
  /** The embedder being replaced, by its id (`10.0.0.5/qwen3-embedding-8b`). */
  readonly replacing: string;
}

export interface ModelChainList {
  readonly chains: readonly ModelChain[];
}

/**
 * `PUT /v1/models/chains`: replaces one chain (needs `org.manage`): add, remove, replace and reorder are one PUT of the
 * whole list. An empty `entries` list restores the default. Refused: a model the catalogue does not know, a model
 * listed twice, and ADDING a model its vendor no longer lists (one already in the chain may stay, marked). A model no
 * account pays for may be saved: it is marked `no-account` and skipped until an account for it exists.
 */
export interface SetModelChainRequest {
  readonly role: ModelRole;
  readonly featureKey: string | null;
  readonly entries: readonly ModelChainEntry[];
}

/** How hard a ladder entry's model thinks: the five words of a session's `/effort` (xhigh: 2026-11-28). */
export type ModelEffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * One rung of the routing ladder (A2.39): a model plus an effort, with when to use it. The ladder is ONE ordered list,
 * simplest first; the Fast router reads the descriptions and examples to assign each subagent an entry, and a failure
 * moves the task up one entry.
 */
/**
 * A ladder's limits: the request schema (`setModelLadderRequestSchema`) refuses past them, the editor counts against
 * them. Text lengths count the trimmed text; an example is never empty.
 */
export const MODEL_LADDER_LIMITS = {
  entries: 12,
  idLength: 40,
  descriptionLength: 300,
  examples: 8,
  exampleLength: 160,
} as const;

/** A ladder entry's id (at most `MODEL_LADDER_LIMITS.idLength` characters). */
export const MODEL_LADDER_ID = /^[a-z0-9][a-z0-9-]*$/;

export interface ModelLadderEntry {
  /** Lowercase letters, digits and dashes; unique in the list. */
  readonly id: string;
  readonly modelId: string;
  readonly effort: ModelEffortLevel;
  readonly description: string;
  readonly examples: readonly string[];
}

export interface ModelLadder {
  readonly entries: readonly ModelLadderEntry[];
  /** True when the organisation wrote it; false while the shipped list applies. */
  readonly custom: boolean;
}

/** `PUT /v1/models/ladder` (needs `org.manage`): replaces the list. Empty restores the shipped one. */
export interface SetModelLadderRequest {
  readonly entries: readonly ModelLadderEntry[];
}

/**
 * A model's best-practice note (2026-12-13): kept beside the ladder, keyed by catalogue model id (a model has one whether or
 * not it is on the ladder), and shown to an agent that starts workers (`list_models`, `start_subagent`'s answer).
 */
export interface ModelBestPractice {
  readonly modelId: string;
  readonly text: string;
}

/** The notes' limits: the request schema refuses past them (text counts trimmed, never empty), the editor counts. */
export const MODEL_BEST_PRACTICE_LIMITS = { notes: 40, textLength: 1000 } as const;

export interface ModelBestPractices {
  readonly notes: readonly ModelBestPractice[];
  /** True when the organisation wrote them; false while the shipped notes apply. */
  readonly custom: boolean;
}

/** `PUT /v1/models/best-practices` (needs `org.manage`): replaces the notes (one per model). Empty: the shipped. */
export interface SetModelBestPracticesRequest {
  readonly notes: readonly ModelBestPractice[];
}

/** On: the router assigns every subagent an entry. Off: the agent picks one from the list. */
export type RoutingModeValue = 'on' | 'off';

export interface RoutingModeQuery {
  readonly projectId?: string;
  readonly sessionId?: string;
}

/** The mode a project and a session set, and the one that applies (the session's, else the project's, else on). */
export interface RoutingModeView {
  readonly projectId: string | null;
  readonly sessionId: string | null;
  readonly project: RoutingModeValue | null;
  readonly session: RoutingModeValue | null;
  readonly effective: RoutingModeValue;
  /** The model the router runs on: a project's, the app's, and the one that applies (null: the first Fast entry). */
  readonly routerModel: {
    readonly project: string | null;
    readonly org: string | null;
    readonly effective: string | null;
  };
  /** The optional decision models (organisation-wide; Lab › Models › Routing mode). */
  readonly decision: { readonly router: DecisionSetting; readonly reviewer: DecisionSetting };
}

/** Who a decision model answers for: the ladder router, or Auto mode's reviewer. */
export type DecisionRole = 'router' | 'reviewer';

/** The decision model chosen for a role (null: none, the ordinary model answers) and the confidence it must reach. */
export interface DecisionSetting {
  readonly modelId: string | null;
  /** 0.5 to 0.99: under it the decision model's answer is not used and the ordinary model answers. Default 0.8. */
  readonly threshold: number;
}

/** `PUT /v1/models/decision-model`: chooses (or, with null, clears) a role's decision model, and its threshold. */
export interface SetDecisionModelRequest {
  readonly role: DecisionRole;
  readonly modelId: string | null;
  /** Omitted: keep the role's threshold (0.8 for a new choice). */
  readonly threshold?: number | undefined;
}

/** `PUT /v1/models/router-model`: sets (or, with null, clears) the router model of the app or of a project. */
export interface SetRouterModelRequest {
  readonly scope: 'org' | 'project';
  /** The project's id (scope `project`). */
  readonly id?: string | undefined;
  readonly modelId: string | null;
}

/** `PUT /v1/models/routing-mode`: sets (or, with null, clears) a project's or a session's mode. */
export interface SetRoutingModeRequest {
  readonly scope: 'project' | 'session';
  readonly id: string;
  readonly mode: RoutingModeValue | null;
}

/**
 * Extra instructions for one model (2026-11-26, e.g. telling a small local model to do only what it is told): added to the system prompt of
 * every turn that model answers, after the app's own instructions. One per organisation and model.
 */
export interface ModelInstruction {
  readonly modelId: string;
  readonly instructions: string;
  readonly updatedAt: IsoTimestamp;
}

/** `GET /v1/models/instructions`: every model that has extra instructions. */
export interface ModelInstructionList {
  readonly entries: readonly ModelInstruction[];
}

/** The longest extra instructions one model may have (characters). */
export const MAX_MODEL_INSTRUCTIONS = 4000;

/** `PUT /v1/models/instructions`: sets a model's extra instructions; null or blank removes them. */
export interface SetModelInstructionRequest {
  readonly modelId: string;
  readonly instructions: string | null;
}

export const modelsApi = defineApi({
  endpoints: {
    listModelCatalogue: endpoint.get('/v1/models/catalogue').returns<ModelCatalogue>(),
    listModelChains: endpoint.get('/v1/models/chains').returns<ModelChainList>(),
    setModelChain: endpoint.put('/v1/models/chains').body<SetModelChainRequest>().returns<ModelChain>(),
    getModelLadder: endpoint.get('/v1/models/ladder').returns<ModelLadder>(),
    setModelLadder: endpoint.put('/v1/models/ladder').body<SetModelLadderRequest>().returns<ModelLadder>(),
    getModelBestPractices: endpoint.get('/v1/models/best-practices').returns<ModelBestPractices>(),
    setModelBestPractices: endpoint
      .put('/v1/models/best-practices')
      .body<SetModelBestPracticesRequest>()
      .returns<ModelBestPractices>(),
    getRoutingMode: endpoint.get('/v1/models/routing-mode').query<RoutingModeQuery>().returns<RoutingModeView>(),
    setRoutingMode: endpoint.put('/v1/models/routing-mode').body<SetRoutingModeRequest>().returns<RoutingModeView>(),
    setRouterModel: endpoint.put('/v1/models/router-model').body<SetRouterModelRequest>().returns<RoutingModeView>(),
    setDecisionModel: endpoint
      .put('/v1/models/decision-model')
      .body<SetDecisionModelRequest>()
      .returns<RoutingModeView>(),
    reindexEmbeddings: endpoint.post('/v1/models/embedder/reindex').returns<ReindexEmbeddingsResult>(),
    listModelInstructions: endpoint.get('/v1/models/instructions').returns<ModelInstructionList>(),
    setModelInstruction: endpoint
      .put('/v1/models/instructions')
      .body<SetModelInstructionRequest>()
      .returns<ModelInstructionList>(),
    getModelListing: endpoint.get('/v1/models/listing').returns<ModelListing>(),
    refreshModelListing: endpoint.post('/v1/models/listing/refresh').returns<ModelListing>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listModelCatalogue: (options?: RequestOptions) => request('listModelCatalogue', {}, options),
    listModelChains: (options?: RequestOptions) => request('listModelChains', {}, options),
    setModelChain: (body: SetModelChainRequest, options?: RequestOptions) =>
      request('setModelChain', { body }, options),
    getModelLadder: (options?: RequestOptions) => request('getModelLadder', {}, options),
    setModelLadder: (body: SetModelLadderRequest, options?: RequestOptions) =>
      request('setModelLadder', { body }, options),
    getModelBestPractices: (options?: RequestOptions) => request('getModelBestPractices', {}, options),
    setModelBestPractices: (body: SetModelBestPracticesRequest, options?: RequestOptions) =>
      request('setModelBestPractices', { body }, options),
    getRoutingMode: (query: RoutingModeQuery = {}, options?: RequestOptions) =>
      request('getRoutingMode', { query }, options),
    setRoutingMode: (body: SetRoutingModeRequest, options?: RequestOptions) =>
      request('setRoutingMode', { body }, options),
    setRouterModel: (body: SetRouterModelRequest, options?: RequestOptions) =>
      request('setRouterModel', { body }, options),
    setDecisionModel: (body: SetDecisionModelRequest, options?: RequestOptions) =>
      request('setDecisionModel', { body }, options),
    reindexEmbeddings: (options?: RequestOptions) => request('reindexEmbeddings', {}, options),
    listModelInstructions: (options?: RequestOptions) => request('listModelInstructions', {}, options),
    setModelInstruction: (body: SetModelInstructionRequest, options?: RequestOptions) =>
      request('setModelInstruction', { body }, options),
    getModelListing: (options?: RequestOptions) => request('getModelListing', {}, options),
    refreshModelListing: (options?: RequestOptions) => request('refreshModelListing', {}, options),
    // @gen:client
  }),
});
