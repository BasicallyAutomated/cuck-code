/**
 * A project's definition of done over HTTP (contract: src/api/contract/done-definitions.ts): the answers HttpBackend
 * validates and the request bodies the server checks. The definition's own schemas are cc27's (./done.ts).
 */
import * as z from 'zod';
import type { doneDefinitionsApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import { doneCheckSchema, doneDefinitionSchema, verifierVerdictSchema } from './done.ts';
import type { HttpRoutesFor } from './types.ts';

const source = z.enum(['person', 'prover']);

/** The refusals' messages and paths (diagnostics a client may show; protocol constants, not content). */
const REFUSALS = {
  uniqueIds: 'every check has its own id',
  requiredKnown: 'every required check is one of the checks',
  checks: 'checks',
  required: 'required',
} as const;

export const codeDoneVersionSchema = z
  .object({ version: count, source, updatedAt: timestamp, updatedBy: id.nullable() })
  .readonly();

export const codeDoneProposalSchema = z
  .object({
    definition: doneDefinitionSchema,
    unproven: z.array(z.object({ command: z.string(), note: z.string() }).readonly()).readonly(),
    proposedAt: timestamp,
  })
  .readonly();

export const codeDoneViewSchema = z
  .object({
    projectId: id,
    definition: doneDefinitionSchema.nullable(),
    versions: z.array(codeDoneVersionSchema).readonly(),
    proposal: codeDoneProposalSchema.nullable(),
    verdicts: z.array(verifierVerdictSchema).max(10).readonly(),
    canEdit: z.boolean(),
  })
  .readonly();

export const doneMutationSettingsSchema = z
  .object({
    enabled: z.boolean(),
    maxMutants: z.number().int().min(1).max(50),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60_000),
  })
  .readonly();

export const updateCodeDoneRequestSchema = z
  .object({
    checks: z.array(doneCheckSchema).max(30).readonly(),
    required: z.array(id).readonly(),
    mutation: doneMutationSettingsSchema,
    baseVersion: count.nullable(),
  })
  .readonly()
  .refine((body) => new Set(body.checks.map((check) => check.id)).size === body.checks.length, {
    message: REFUSALS.uniqueIds,
    path: [REFUSALS.checks],
  })
  .refine((body) => body.required.every((need) => body.checks.some((check) => check.id === need)), {
    message: REFUSALS.requiredKnown,
    path: [REFUSALS.required],
  });

export const proposeCodeDoneRequestSchema = z
  .object({
    commands: z
      .array(
        z
          .object({
            purpose: z.enum(['build', 'test', 'lint', 'typecheck', 'dev']),
            command: z.string().min(1).max(2000),
            proven: z.boolean(),
            note: z.string().nullable(),
          })
          .readonly(),
      )
      .max(50)
      .readonly(),
  })
  .readonly();

export const doneDefinitionsHttp = {
  getCodeDoneDefinition: codeDoneViewSchema,
  updateCodeDoneDefinition: codeDoneViewSchema,
  proposeCodeDoneDefinition: codeDoneViewSchema,
  acceptCodeDoneProposal: codeDoneViewSchema,
  dropCodeDoneProposal: codeDoneViewSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof doneDefinitionsApi>;
