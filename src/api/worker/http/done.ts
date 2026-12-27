/** The definition of done and the verifier's verdict over HTTP (contract: src/api/contract/done.ts; W3, lane cc27). */
import * as z from 'zod';
import type { DoneCheckKind, DoneCheckOutcome } from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';

const KINDS = ['tests', 'build', 'preview', 'command', 'invariants'] as const satisfies readonly DoneCheckKind[];
const OUTCOMES = ['passed', 'failed', 'skipped', 'error'] as const satisfies readonly DoneCheckOutcome[];
const command = z.string().min(1);

export const doneCheckSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tests'), id, command: command.nullable(), filter: z.string().nullable() }).readonly(),
  z.object({ kind: z.literal('build'), id, command }).readonly(),
  z
    .object({
      kind: z.literal('preview'),
      id,
      path: z.string().startsWith('/'),
      expectStatus: z.number().int().min(100).max(599),
      screenshot: z.boolean(),
    })
    .readonly(),
  z
    .object({ kind: z.literal('command'), id, label: z.string().min(1), command, expectExit: z.number().int() })
    .readonly(),
  z.object({ kind: z.literal('invariants'), id, invariantIds: z.array(id).readonly() }).readonly(),
]);

export const doneDefinitionSchema = z
  .object({
    projectId: id,
    version: count,
    checks: z.array(doneCheckSchema).readonly(),
    required: z.array(id).readonly(),
    mutation: z.object({ enabled: z.boolean(), maxMutants: count, timeoutMs: count }).readonly(),
    source: z.enum(['person', 'prover']),
    updatedAt: timestamp,
  })
  .readonly()
  .refine((definition) => definition.required.every((need) => definition.checks.some((check) => check.id === need)), {
    message: 'every required check is one of the checks' as const,
    path: ['required' as const],
  });

export const doneCheckResultSchema = z
  .object({
    checkId: id,
    kind: z.enum(KINDS),
    outcome: z.enum(OUTCOMES),
    detail: z.string().nullable(),
    durationMs: count.nullable(),
  })
  .readonly();

export const mutantResultSchema = z
  .object({
    id,
    path: z.string().min(1),
    line: z.number().int().positive(),
    operator: z.string().min(1),
    caught: z.boolean(),
    caughtBy: z.string().nullable(),
    timedOut: z.boolean(),
  })
  .readonly();

export const mutationReportSchema = z
  .object({
    planted: count,
    caught: count,
    surviving: z.array(mutantResultSchema).readonly(),
    provesNothing: z.array(z.string()).readonly(),
    skipped: z.object({ reason: z.string() }).readonly().nullable(),
  })
  .readonly()
  .refine((report) => report.caught <= report.planted, {
    message: 'caught exceeds planted' as const,
    path: ['caught' as const],
  });

export const verifierVerdictSchema = z
  .object({
    taskId: id,
    definitionVersion: count.nullable(),
    results: z.array(doneCheckResultSchema).readonly(),
    mutation: mutationReportSchema.nullable(),
    agrees: z.boolean(),
    at: timestamp,
  })
  .readonly();
