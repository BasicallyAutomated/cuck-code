/**
 * The HTTP schemas of the AI policy, the blocks and the data trail (A4b.1, A4b.2, A4b.4, A4b.5;
 * src/api/contract/data-trail.ts, whose `isGovernanceBlockValue` is the one value grammar the server checks again).
 */
import * as z from 'zod';
import {
  AI_VENDOR_IDS,
  DATA_TRAIL_DESTINATION_KINDS,
  DATA_TRAIL_OUTCOMES,
  DATA_TRAIL_SURFACES,
  GOVERNANCE_BLOCK_KINDS,
  isGovernanceBlockValue,
  MAX_GOVERNANCE_BLOCKS,
} from '../../contract/data-trail.ts';
import { count, id, timestamp } from '../schemas.ts';
import { TIERS } from './models.ts';

export const governanceBlockInputSchema = z
  .object({ kind: z.enum(GOVERNANCE_BLOCK_KINDS), value: z.string().max(253) })
  .readonly()
  .refine((block) => isGovernanceBlockValue(block.kind, block.value));

export const updateGovernanceBlocksSchema = z
  .object({ blocks: z.array(governanceBlockInputSchema).max(MAX_GOVERNANCE_BLOCKS).readonly() })
  .readonly();

export const governanceBlockSchema = z
  .object({
    id,
    kind: z.enum(GOVERNANCE_BLOCK_KINDS),
    value: z.string().max(253),
    scope: z.enum(['org', 'project']),
    setAt: timestamp,
    setBy: z.string().nullable(),
  })
  .readonly();

export const governanceBlockListSchema = z
  .object({ blocks: z.array(governanceBlockSchema).readonly(), canChange: z.boolean() })
  .readonly();

const MODEL_ID = z
  .string()
  .min(3)
  .max(120)
  .regex(/^[a-z0-9-]+\/[a-z0-9.\-_]+$/);

export const aiPolicySchema = z
  .object({
    allowedVendors: z.array(z.enum(AI_VENDOR_IDS)).max(AI_VENDOR_IDS.length).readonly().nullable(),
    allowedModels: z.array(MODEL_ID).max(64).readonly().nullable(),
    maxTier: z.enum(TIERS).nullable(),
    monthlyUsdCeiling: z.number().nonnegative().max(1_000_000_000).nullable(),
  })
  .readonly();

export const aiPolicyViewSchema = z
  .object({
    policy: aiPolicySchema,
    stored: z.boolean(),
    updatedAt: timestamp.nullable(),
    monthSpendUsd: z.number().nonnegative(),
    canChange: z.boolean(),
  })
  .readonly();

export const dataTrailEntrySchema = z
  .object({
    id,
    at: timestamp,
    surface: z.enum(DATA_TRAIL_SURFACES),
    sessionId: id.nullable(),
    sessionTitle: z.string().nullable(),
    person: z.string().nullable(),
    destinationKind: z.enum(DATA_TRAIL_DESTINATION_KINDS),
    destination: z.string().max(260),
    outcome: z.enum(DATA_TRAIL_OUTCOMES),
    detail: z.string().max(500).nullable(),
    bytes: count.nullable(),
  })
  .readonly();

export const codeProjectDataTrailSchema = z
  .object({
    projectBlocks: z.array(governanceBlockSchema).readonly(),
    orgBlocks: z.array(governanceBlockSchema).readonly(),
    canChange: z.boolean(),
    enforcement: z.enum(['sandbox', 'local']),
    items: z.array(dataTrailEntrySchema).max(200).readonly(),
  })
  .readonly();
