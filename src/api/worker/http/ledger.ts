/** The AI ledger API over HTTP: the zod schemas. Rows hold ids, counts and short machine reasons: no prompt, no key. */
import * as z from 'zod';
import {
  LEDGER_EXPORT_MIME,
  type LedgerContextKind,
  type LedgerHopTrigger,
  type LedgerOutcome,
  type LedgerReporter,
  type ledgerApi,
} from '../../contract/index.ts';
import { count, cursor, id, timestamp } from '../schemas.ts';
import { typedBlobRoute } from './blob.ts';
import type { HttpRoutesFor } from './types.ts';
import { ROLES, TIERS } from './models.ts';
import { spendSystemKeySchema } from './spend.ts';

const TRIGGERS = [
  'error',
  'timeout',
  'rate-limit',
  'too-long',
  'circuit-open',
  'missing-capability',
  'account-unavailable',
  'blocked',
  'not-listed',
] as const satisfies readonly LedgerHopTrigger[];
const DETAIL = { notCsv: 'expected a CSV file' } as const;
const OUTCOMES = ['ok', 'failed', 'parked'] as const satisfies readonly LedgerOutcome[];
const CONTEXT_KINDS = [
  'project',
  'session',
  'subagent',
  'task',
  'automationRun',
  'reviewerCheck',
] as const satisfies readonly LedgerContextKind[];
const REPORTERS = ['claude-code', 'opencode', 'codex'] as const satisfies readonly LedgerReporter[];

export const ledgerHopSchema = z
  .object({
    modelId: z.string(),
    accountId: id.nullable(),
    tier: z.enum(TIERS),
    trigger: z.enum(TRIGGERS).nullable(),
    detail: z.string().nullable(),
    at: timestamp,
  })
  .readonly();

export const ledgerRowSchema = z
  .object({
    id,
    at: timestamp,
    userId: id,
    projectId: id.nullable(),
    accountId: id.nullable(),
    accountLabel: z.string().nullable(),
    modelId: z.string().nullable(),
    role: z.enum(ROLES).nullable(),
    tier: z.enum(TIERS).nullable(),
    feature: z.string().nullable(),
    outcome: z.enum(OUTCOMES),
    inputTokens: count,
    outputTokens: count,
    costUsd: z.number().nullable(),
    costGap: z.string().nullable(),
    poolLevel: z.enum(['project', 'organization', 'person', 'server']).nullable(),
    poolPosition: count.nullable(),
    borrowed: z.boolean(),
    hops: z.array(ledgerHopSchema).readonly(),
    misbilled: z.boolean(),
    sessionId: id.nullable(),
    taskId: id.nullable(),
    contextKind: z.enum(CONTEXT_KINDS).nullable(),
    reportedBy: z.enum(REPORTERS).nullable(),
    billed: z.boolean(),
    system: spendSystemKeySchema,
    cacheReadTokens: count,
    cacheWriteTokens: count,
  })
  .readonly();

export const ledgerPageSchema = z
  .object({ rows: z.array(ledgerRowSchema).readonly(), nextCursor: cursor.nullable() })
  .readonly();

const reportProjectSchema = z
  .object({ projectId: id.nullable(), requests: count, costUsd: z.number().nullable() })
  .readonly();

export const accountReportSchema = z
  .object({
    accounts: z
      .array(
        z
          .object({
            accountId: id,
            label: z.string(),
            requests: count,
            costUsd: z.number().nullable(),
            unpricedRequests: count,
            borrowedRequests: count,
            misbilledRequests: count,
            byProject: z.array(reportProjectSchema).readonly(),
          })
          .readonly(),
      )
      .readonly(),
    generatedAt: timestamp,
  })
  .readonly();

/** The Spending tab's ledger filters, as they arrive in a URL (shared by the list and the export). */
const ledgerFilters = {
  accountId: id.exactOptional(),
  projectId: id.exactOptional(),
  sessionId: id.exactOptional(),
  system: spendSystemKeySchema.exactOptional(),
  role: z.enum(ROLES).exactOptional(),
  feature: z.string().trim().min(1).max(200).exactOptional(),
  model: z.string().trim().min(1).max(200).exactOptional(),
  from: timestamp.exactOptional(),
  to: timestamp.exactOptional(),
};

/** The query of `listAiLedger` as it arrives in a URL (every value is text). */
export const ledgerQuerySchema = z
  .object({
    ...ledgerFilters,
    misbilledOnly: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .exactOptional(),
    limit: z.coerce.number().int(),
    before: cursor.exactOptional(),
  })
  .readonly();

/** The query of `exportAiLedger`: the same filters and the file's format (CSV only). */
export const ledgerExportQuerySchema = z.object({ ...ledgerFilters, format: z.literal('csv') }).readonly();

// @gen:schemas

export const ledgerHttp = {
  listAiLedger: ledgerPageSchema,
  getAiAccountReport: accountReportSchema,
  exportAiLedger: typedBlobRoute('exportAiLedger', [LEDGER_EXPORT_MIME], DETAIL.notCsv),
  // @gen:http
} satisfies HttpRoutesFor<typeof ledgerApi>;
