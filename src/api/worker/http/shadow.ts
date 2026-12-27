/** Shadow mode for automations over HTTP (contract: src/api/contract/shadow.ts; A5.11). */
import * as z from 'zod';
import { CODE_AUTOMATION_MODES, type shadowApi } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const codeShadowEffectSchema = z
  .object({ kind: z.string().min(1).max(40), target: z.string().max(500) })
  .readonly();

const effects = z.array(codeShadowEffectSchema).max(20).readonly();

export const codeShadowRowSchema = z
  .object({
    eventKey: z.string(),
    wouldHave: effects,
    actual: effects.nullable(),
    verdict: z.enum(['same', 'differs', 'would-only', 'actual-only']),
  })
  .readonly();

export const codeShadowReportSchema = z
  .object({
    triggerId: id,
    name: z.string(),
    mode: z.enum(CODE_AUTOMATION_MODES),
    promotedAt: timestamp.nullable(),
    rows: z.array(codeShadowRowSchema).readonly(),
    counts: z.object({ same: count, differs: count, 'would-only': count, 'actual-only': count } as const).readonly(),
    agreement: z.number().min(0).max(1).nullable(),
  })
  .readonly();

export const codeShadowReportsSchema = z.object({ automations: z.array(codeShadowReportSchema).readonly() }).readonly();

export const recordCodeShadowActualRequestSchema = z
  .object({ eventKey: z.string().min(1).max(300), effects })
  .readonly();

export const shadowHttp = {
  getCodeShadowReports: codeShadowReportsSchema,
  recordCodeShadowActual: codeShadowReportSchema,
  promoteCodeTrigger: codeShadowReportSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof shadowApi>;
