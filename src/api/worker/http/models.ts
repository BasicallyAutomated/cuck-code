/** The models API over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type {
  ModelCapability,
  ModelChainEntryStatus,
  ModelEffortLevel,
  ModelInUseSource,
  ModelInUseState,
  RoutingModeValue,
  ModelRole,
  ModelTier,
  ModelTierSource,
  ModelVendor,
  modelsApi,
} from '../../contract/index.ts';
import {
  MAX_MODEL_INSTRUCTIONS,
  MODEL_BEST_PRACTICE_LIMITS,
  MODEL_LADDER_ID,
  MODEL_LADDER_LIMITS,
} from '../../contract/index.ts';
import { knownNames, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const TIERS = ['fast', 'standard', 'strong', 'frontier'] as const satisfies readonly ModelTier[];
export const ROLES = [
  'planner',
  'coder',
  'reviewer',
  'extractor',
  'summariser',
  'embedder',
  'reranker',
  'vision',
  'fast',
] as const satisfies readonly ModelRole[];
export const CAPABILITIES = [
  'tools',
  'images',
  'documents',
  'reasoning',
  'embeddings',
  'rerank',
  'prompt-cache',
  'decision',
] as const satisfies readonly ModelCapability[];
export const VENDORS = [
  'anthropic',
  'openai-compatible',
  'fireworks',
  'ollama',
  'local',
  'cloudflare',
  'aimlapi',
] as const satisfies readonly ModelVendor[];
const TIER_SOURCES = ['vendor', 'benchmark', 'manual'] as const satisfies readonly ModelTierSource[];

export const modelPriceSchema = z
  .object({
    currency: z.string(),
    inputPerMTok: z.number(),
    outputPerMTok: z.number(),
    cacheReadPerMTok: z.number().nullable(),
    cacheWritePerMTok: z.number().nullable(),
    effectiveFrom: timestamp,
  })
  .readonly();

export const catalogueModelSchema = z
  .object({
    id: z.string().min(1),
    vendor: z.enum(VENDORS),
    displayName: z.string(),
    tier: z.enum(TIERS),
    tierSource: z.enum(TIER_SOURCES),
    capabilities: knownNames(CAPABILITIES),
    contextTokens: z.number().int().nonnegative(),
    maxOutputTokens: z.number().int().nonnegative(),
    price: modelPriceSchema.nullable(),
    available: z.boolean(),
    effortControl: z.boolean(),
    listed: z.boolean(),
    embeddingDimensions: z.number().int().positive().optional(),
  })
  .readonly();

export const modelCatalogueSchema = z.object({ models: z.array(catalogueModelSchema).readonly() }).readonly();

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly ModelEffortLevel[];

export const modelChainEntrySchema = z
  .object({
    modelId: z.string().min(1),
    requires: z.array(z.enum(CAPABILITIES)).readonly(),
    effort: z.enum(EFFORTS).nullish(),
  })
  .readonly();

export const CHAIN_ENTRY_STATUSES = [
  'ok',
  'no-account',
  'not-listed',
] as const satisfies readonly ModelChainEntryStatus[];

export const modelChainEntryViewSchema = z
  .object({
    modelId: z.string().min(1),
    requires: z.array(z.enum(CAPABILITIES)).readonly(),
    effort: z.enum(EFFORTS).nullable(),
    status: z.enum(CHAIN_ENTRY_STATUSES),
  })
  .readonly();

export const IN_USE_SOURCES = ['chain', 'environment', 'none'] as const satisfies readonly ModelInUseSource[];
export const IN_USE_STATES = [
  'ready',
  'no-account',
  'not-listed',
  'paused',
  'off',
  'none',
] as const satisfies readonly ModelInUseState[];

export const modelChainInUseSchema = z
  .object({
    modelId: z.string().min(1).nullable(),
    model: z.string().min(1).nullable(),
    host: z.string().min(1).nullable(),
    from: z.enum(IN_USE_SOURCES),
    state: z.enum(IN_USE_STATES),
    accountLabel: z.string().nullable(),
    dimensions: z.number().int().positive().nullable(),
    reembed: z
      .object({
        done: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
        replacing: z.string().min(1),
      })
      .readonly()
      .nullable(),
    kept: z
      .object({ vectorsOf: z.string().min(1), since: z.string().min(1) })
      .readonly()
      .nullable(),
  })
  .readonly();

export const modelChainSchema = z
  .object({
    role: z.enum(ROLES),
    featureKey: z.string().min(1).nullable(),
    entries: z.array(modelChainEntryViewSchema).readonly(),
    requires: z.array(z.enum(CAPABILITIES)).readonly(),
    custom: z.boolean(),
    inUse: modelChainInUseSchema.optional(),
  })
  .readonly();

export const reindexEmbeddingsResultSchema = z.object({ indexes: z.number().int().nonnegative() }).readonly();

export const modelChainListSchema = z.object({ chains: z.array(modelChainSchema).readonly() }).readonly();

export const setModelChainRequestSchema = z
  .object({
    role: z.enum(ROLES),
    featureKey: z.string().min(1).nullable(),
    entries: z.array(modelChainEntrySchema).max(24).readonly(),
  })
  .readonly();

export const ROUTING_MODE_VALUES = ['on', 'off'] as const satisfies readonly RoutingModeValue[];

export const modelLadderEntrySchema = z
  .object({
    id: z.string().regex(MODEL_LADDER_ID).max(MODEL_LADDER_LIMITS.idLength),
    modelId: z.string().min(1).max(200),
    effort: z.enum(EFFORTS),
    description: z.string().min(1).max(MODEL_LADDER_LIMITS.descriptionLength),
    examples: z
      .array(z.string().min(1).max(MODEL_LADDER_LIMITS.exampleLength))
      .max(MODEL_LADDER_LIMITS.examples)
      .readonly(),
  })
  .readonly();

export const modelLadderSchema = z
  .object({ entries: z.array(modelLadderEntrySchema).readonly(), custom: z.boolean() })
  .readonly();

export const setModelLadderRequestSchema = z
  .object({ entries: z.array(modelLadderEntrySchema).max(MODEL_LADDER_LIMITS.entries).readonly() })
  .readonly();

const modelBestPracticeSchema = z
  .object({
    modelId: z.string().min(1).max(200),
    text: z.string().trim().min(1).max(MODEL_BEST_PRACTICE_LIMITS.textLength),
  })
  .readonly();

export const modelBestPracticesSchema = z
  .object({ notes: z.array(modelBestPracticeSchema).readonly(), custom: z.boolean() })
  .readonly();

export const setModelBestPracticesRequestSchema = z
  .object({ notes: z.array(modelBestPracticeSchema).max(MODEL_BEST_PRACTICE_LIMITS.notes).readonly() })
  .readonly();

export const routingModeQuerySchema = z.object({
  projectId: z.string().min(1).max(100).optional(),
  sessionId: z.string().min(1).max(100).optional(),
});

export const decisionSettingSchema = z
  .object({ modelId: z.string().nullable(), threshold: z.number().min(0.5).max(0.99) })
  .readonly();

export const routingModeViewSchema = z
  .object({
    projectId: z.string().nullable(),
    sessionId: z.string().nullable(),
    project: z.enum(ROUTING_MODE_VALUES).nullable(),
    session: z.enum(ROUTING_MODE_VALUES).nullable(),
    effective: z.enum(ROUTING_MODE_VALUES),
    routerModel: z
      .object({
        project: z.string().nullable(),
        org: z.string().nullable(),
        effective: z.string().nullable(),
      })
      .readonly(),
    decision: z.object({ router: decisionSettingSchema, reviewer: decisionSettingSchema }).readonly(),
  })
  .readonly();

export const setRoutingModeRequestSchema = z
  .object({
    scope: z.enum(['project', 'session']),
    id: z.string().min(1).max(100),
    mode: z.enum(ROUTING_MODE_VALUES).nullable(),
  })
  .readonly();

export const setRouterModelRequestSchema = z
  .object({
    scope: z.enum(['org', 'project']),
    id: z.string().min(1).max(100).optional(),
    modelId: z.string().min(1).max(200).nullable(),
  })
  .readonly();

export const setDecisionModelRequestSchema = z
  .object({
    role: z.enum(['router', 'reviewer']),
    modelId: z.string().min(1).max(200).nullable(),
    threshold: z.number().min(0.5).max(0.99).optional(),
  })
  .readonly();

export const modelInstructionListSchema = z
  .object({
    entries: z
      .array(
        z
          .object({
            modelId: z.string().min(1),
            instructions: z.string(),
            updatedAt: timestamp,
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const setModelInstructionRequestSchema = z
  .object({
    modelId: z.string().min(1).max(200),
    instructions: z.string().max(MAX_MODEL_INSTRUCTIONS).nullable(),
  })
  .readonly();

export const modelListingSchema = z
  .object({
    sources: z
      .array(
        z
          .object({
            vendor: z.enum(VENDORS),
            source: z.string().min(1),
            label: z.string().nullable(),
            at: timestamp.nullable(),
            models: z.number().int().nonnegative(),
            error: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    accountsError: z.string().nullable(),
  })
  .readonly();

// @gen:schemas

export const modelsHttp = {
  listModelCatalogue: modelCatalogueSchema,
  listModelChains: modelChainListSchema,
  setModelChain: modelChainSchema,
  getModelLadder: modelLadderSchema,
  setModelLadder: modelLadderSchema,
  getModelBestPractices: modelBestPracticesSchema,
  setModelBestPractices: modelBestPracticesSchema,
  getRoutingMode: routingModeViewSchema,
  setRoutingMode: routingModeViewSchema,
  setRouterModel: routingModeViewSchema,
  setDecisionModel: routingModeViewSchema,
  reindexEmbeddings: reindexEmbeddingsResultSchema,
  listModelInstructions: modelInstructionListSchema,
  setModelInstruction: modelInstructionListSchema,
  getModelListing: modelListingSchema,
  refreshModelListing: modelListingSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof modelsApi>;
