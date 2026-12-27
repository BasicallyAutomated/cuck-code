/** Legacy import's report, secret findings and analysis over HTTP (./imports.ts uses them): zod schemas. */
import * as z from 'zod';
import type { CODE_IMPORT_SECTION_KEYS } from '../../contract/imports-report.ts';
import { count, id, timestamp } from '../schemas.ts';
import {
  claudeTransferAppliedSchema,
  claudeTransferAreaViewSchema,
  claudeTransferCountsSchema,
} from './claude-transfer.ts';

const named = z.string().min(1);
const usd = z.number().nonnegative();

export const codeImportSecretFindingSchema = z
  .object({
    name: named,
    foundAt: named,
    rule: named,
    status: z.enum(['stored', 'exists', 'invalid']),
    action: z.enum(['removed', 'redacted', 'kept']),
  })
  .readonly();

export const codeImportAnalysisRoleSchema = z.enum([
  'architect',
  'instructions',
  'memories',
  'build',
  'tasks',
  'converter',
]);

export const codeImportAnalysisSchema = z
  .object({
    status: z.enum(['waiting', 'running', 'done', 'off']),
    budgetUsd: usd,
    costUsd: usd,
    runs: z
      .array(
        z
          .object({
            role: codeImportAnalysisRoleSchema,
            status: z.enum(['queued', 'running', 'done', 'failed', 'stopped', 'skipped']),
            costUsd: usd,
            budgetUsd: usd,
            steps: count,
            note: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    off: z
      .object({ cause: z.enum(['blocked', 'no-model', 'no-organisation', 'not-asked']), detail: z.string().nullable() })
      .readonly()
      .exactOptional(),
    listed: z.object({ files: count, truncated: z.boolean() }).readonly().exactOptional(),
  })
  .readonly();

export const codeImportSectionKeySchema = z.enum([
  'brief',
  'instructions',
  'memories',
  'done',
  'tasks',
  'secrets',
  'skills',
  'hooks',
]) satisfies z.ZodType<(typeof CODE_IMPORT_SECTION_KEYS)[number]>;

export const codeImportEntrySchema = z
  .object({
    id: named,
    title: z.string(),
    body: z.string(),
    source: z.string().nullable(),
    change: z.enum(['new', 'changed']),
    memory: z
      .object({
        kind: z.enum(['fact', 'preference', 'procedure', 'tool']),
        confidence: z.number().min(0).max(1),
        personal: z.boolean(),
      })
      .readonly()
      .nullable(),
  })
  .readonly();

export const codeImportReportSchema = z
  .object({
    importId: id,
    itemId: id,
    projectId: id.nullable(),
    name: named,
    reimportOf: id.nullable(),
    files: z
      .object({
        added: z.array(named).readonly(),
        changed: z.array(named).readonly(),
        missing: z.array(named).readonly(),
      })
      .readonly()
      .nullable(),
    analysis: codeImportAnalysisSchema.nullable(),
    sections: z
      .array(
        z
          .object({
            key: codeImportSectionKeySchema,
            decision: z.enum(['pending', 'accepted', 'dropped']),
            entries: z.array(codeImportEntrySchema).readonly(),
            unchanged: count,
            note: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
    live: z.boolean(),
    fromClaude: z
      .object({
        transferId: id,
        exportedAt: timestamp,
        counts: claudeTransferCountsSchema,
        applied: claudeTransferAppliedSchema.nullable(),
      })
      .readonly()
      .nullable()
      .exactOptional(),
    areas: z.array(claudeTransferAreaViewSchema).readonly().exactOptional(),
  })
  .readonly();

/** At most this many entries left out or edited in one decision, and characters in one edited entry. */
export const MAX_DECISION_ENTRIES = 500;
export const MAX_EDITED_BODY = 20_000;

export const decideCodeImportSectionRequestSchema = z
  .object({
    decision: z.enum(['accepted', 'dropped']),
    omit: z.array(named.max(200)).max(MAX_DECISION_ENTRIES).readonly().exactOptional(),
    edits: z
      .array(z.object({ id: named.max(200), body: z.string().min(1).max(MAX_EDITED_BODY) }).readonly())
      .max(MAX_DECISION_ENTRIES)
      .readonly()
      .exactOptional(),
  })
  .readonly();
