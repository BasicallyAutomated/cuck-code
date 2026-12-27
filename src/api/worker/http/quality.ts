/**
 * Round two's quality switches over HTTP (contract: src/api/contract/quality.ts): the answers HttpBackend validates
 * and the request body the server checks.
 */
import * as z from 'zod';
import {
  CODE_QUALITY_SOURCES,
  CODE_QUALITY_SWITCH_KEYS,
  CODE_QUALITY_TIERS,
  type qualityApi,
} from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeQualitySwitchSchema = z
  .object({
    key: z.enum(CODE_QUALITY_SWITCH_KEYS),
    rank: z.number().int().nonnegative(),
    tier: z.enum(CODE_QUALITY_TIERS),
    on: z.boolean(),
    from: z.enum(CODE_QUALITY_SOURCES),
    defaultOn: z.boolean(),
  })
  .readonly();

export const codeProjectQualitySchema = z
  .object({
    projectId: id,
    switches: z.array(codeQualitySwitchSchema).readonly(),
    arm: z.string().max(200).nullable(),
    canChange: z.boolean(),
    updatedAt: timestamp.nullable(),
  })
  .readonly();

/** Only known switches, each a value or null (back to the default); unknown keys are refused. */
export const setCodeProjectQualityRequestSchema = z
  .object({
    switches: z
      .partialRecord(z.enum(CODE_QUALITY_SWITCH_KEYS), z.boolean().nullable())
      .refine((value) => Object.keys(value).length > 0)
      .readonly(),
  })
  .strict()
  .readonly();

export const qualityHttp = {
  getCodeProjectQuality: codeProjectQualitySchema,
  setCodeProjectQuality: codeProjectQualitySchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof qualityApi>;
