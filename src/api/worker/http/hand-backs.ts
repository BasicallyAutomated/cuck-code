/** Hand-backs over HTTP (contract: src/api/contract/hand-backs.ts; A2.42): the part, and Run's body. */
import * as z from 'zod';
import type { HandBackStatus } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';

const HAND_BACK_STATUSES = [
  'offered',
  'running',
  'succeeded',
  'failed',
  'expired',
] as const satisfies readonly HandBackStatus[];

/** A sha-256 in hex: what the one-time approval is bound to. */
const argsHash = z.string().regex(/^[0-9a-f]{64}$/u);

export const handBackPartSchema = z
  .object({
    type: z.literal('hand_back'),
    id,
    kind: z.enum(['run', 'approve']),
    command: z.string().min(1).max(8_000),
    cwd: z.string().max(1_000).nullable(),
    sessionId: id,
    refusal: z
      .object({ ruleId: z.string().min(1).max(200), rule: z.string().max(2_000) })
      .readonly()
      .nullable(),
    argsHash,
    status: z.enum(HAND_BACK_STATUSES),
    result: z
      .object({
        exitCode: z.number().int().nullable(),
        output: z.string().max(64_000),
        durationMs: z.number().int().nonnegative(),
      })
      .readonly()
      .nullable(),
    createdAt: timestamp,
    ranAt: timestamp.nullable(),
  })
  .readonly();

export const runHandBackRequestSchema = z
  .object({ command: z.string().min(1).max(8_000), argsHash })
  .strict()
  .readonly();
