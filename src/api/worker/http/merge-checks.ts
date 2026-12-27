/** The Merge checks panel over HTTP (src/api/contract/merge-checks.ts): the zod schema HttpBackend validates with. */
import * as z from 'zod';
import type { mergeChecksApi } from '../../contract/index.ts';
import { count, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

const text = z.string().max(500);

export const mergeCheckSchema = z
  .object({
    name: z.string().min(1).max(80),
    selected: z.boolean(),
    reasons: z.array(text).max(200).readonly(),
    scope: z.string().max(200).nullable(),
  })
  .readonly();

export const mergeCheckRecordSchema = z
  .object({
    rev: z.string().min(4).max(64),
    base: z.string().min(4).max(64),
    title: z.string().max(500),
    at: timestamp,
    changedFiles: count,
    checks: z.array(mergeCheckSchema).max(100).readonly(),
    waveOnly: z.array(z.string().max(80)).max(50).readonly(),
    outsideGate: z.array(z.string().max(80)).max(50).readonly(),
  })
  .readonly();

export const mergeChecksDataSchema = z
  .object({ merges: z.array(mergeCheckRecordSchema).max(200).readonly() })
  .readonly();

// @gen:schemas

export const mergeChecksHttp = {
  getMergeChecks: mergeChecksDataSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof mergeChecksApi>;
