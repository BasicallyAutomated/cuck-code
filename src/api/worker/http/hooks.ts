/** Hooks over HTTP (contract: src/api/contract/hooks.ts; W3, lane cc27). */
import * as z from 'zod';
import type { HookDecision, HookEvent } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';

const EVENTS = [
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'SessionStart',
  'UserPromptSubmit',
] as const satisfies readonly HookEvent[];
const DECISIONS = ['continue', 'allow', 'deny', 'ask', 'block'] as const satisfies readonly HookDecision[];

export const hookSpecSchema = z
  .object({
    id,
    event: z.enum(EVENTS),
    matcher: z.string().min(1).nullable(),
    command: z.string().min(1),
    timeoutMs: z.number().int().positive().max(600_000),
    required: z.boolean(),
  })
  .readonly();

export const hookVerdictSchema = z
  .object({
    decision: z.enum(DECISIONS),
    reason: z.string().nullable(),
    context: z.string().nullable(),
    updatedInput: z.unknown().optional(),
  })
  .readonly();

export const hookRunSchema = z
  .object({
    hookId: id,
    event: z.enum(EVENTS),
    sessionId: id,
    verdict: hookVerdictSchema,
    outcome: z.enum(['ran', 'timeout', 'crashed']),
    durationMs: count,
    at: timestamp,
  })
  .readonly();
