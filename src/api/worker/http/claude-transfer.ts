/**
 * Transfer from Claude Code (../../contract/claude-transfer.ts): the zod schemas of the bundle's JSON files and of the
 * import's request and answers. The engine validates every JSON file of a bundle with these before it writes
 * anything; tests/unit/claude-transfer/schema.test.ts proves each infers exactly its contract type.
 */
import * as z from 'zod';
import {
  CLAUDE_INHERITED_FILES,
  CLAUDE_TRANSFER_FORMAT,
  CLAUDE_TRANSFER_ITEM_KINDS,
  CLAUDE_TRANSFER_PARTS,
  CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
  CLAUDE_TRANSFER_VERSION,
  isSafeBundlePath,
  type ClaudeTransferErrorCode,
  type ClaudeTransferStatus,
  type claudeTransferApi,
} from '../../contract/claude-transfer.ts';
import type { HttpRoutesFor } from './types.ts';
import { areaPath, count, id, timestamp } from '../schemas.ts';

const text = z.string();
const named = z.string().min(1);
const bundlePath = z.string().refine(isSafeBundlePath);
const positive = z.number().int().positive();

export const claudeTransferPartSchema = z.enum(CLAUDE_TRANSFER_PARTS);
const partsRecord = z.record(claudeTransferPartSchema, z.boolean()).readonly();

export const claudeTransferBoundsSchema = z
  .object({
    maxMemoryFiles: positive,
    maxFileBytes: positive,
    maxPlans: positive,
    maxPlanBytes: positive,
    maxWorkflowRuns: positive,
    maxResultBytes: positive,
    transcriptSessions: positive,
    turnsPerSession: positive,
    maxTurnBytes: positive,
    maxBundleBytes: positive,
  })
  .readonly();

export const claudeTransferSourceSchema = z.object({ projectPath: named, slug: named, claudeDir: named }).readonly();

const ledgerCountsSchema = z.object({ done: count, inProgress: count, open: count }).readonly();

export const claudeTransferCountsSchema = z
  .object({
    memoryFiles: count,
    instructionFiles: count,
    plans: count,
    ledger: ledgerCountsSchema,
    workflowRuns: count,
    agents: count,
    transcripts: count,
    turns: count,
  })
  .readonly();

export const claudeTransferSecretScanSchema = z
  .object({ filesScanned: count, redactions: count, byRule: z.record(named, count).readonly() })
  .readonly();

export const claudeTransferFileSchema = z
  .object({ path: bundlePath, bytes: count, sha256: z.string().regex(/^[0-9a-f]{64}$/) })
  .readonly();

export const claudeTransferTruncationSchema = z
  .object({
    path: bundlePath,
    reason: z.enum(['file_too_large', 'over_count', 'turns_cut', 'result_cut', 'turn_cut']),
    kept: count,
    total: count,
  })
  .readonly();

export const claudeTransferPlanRefSchema = z
  .object({
    path: bundlePath,
    original: named,
    referencedFrom: z.array(named).readonly(),
    rebuilt: z.object({ writes: count, editsApplied: count, editsSkipped: count }).readonly().exactOptional(),
  })
  .readonly();

const sourceKind = z.enum(['main', 'subfolder', 'worktree', 'parent']);
const commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
const sourceTag = z.object({ slug: named, kind: sourceKind, area: areaPath.nullable() }).readonly();

export const claudeTransferSourceRefSchema = z
  .object({
    slug: named,
    kind: sourceKind,
    path: named,
    area: areaPath.nullable(),
    transcripts: count,
    memoryFiles: count,
    included: z.boolean(),
    parent: z
      .object({
        workflowRuns: count,
        matchedBy: z
          .array(z.enum(['cwd_inside', 'tool_paths', 'names_repo_path', 'names_repo_folder', 'agents_worked_in']))
          .readonly(),
      })
      .readonly()
      .exactOptional(),
  })
  .readonly();

const itemKind = z.enum(CLAUDE_TRANSFER_ITEM_KINDS);

export const claudeTransferExclusionSchema = z
  .object({
    kind: itemKind,
    id: named,
    reason: z.enum(['pattern', 'picked', 'part_off', 'parent_not_picked', 'missing']),
    pattern: named.nullable(),
    sourceSlug: named.nullable(),
  })
  .readonly();

export const claudeTransferForeignHintSchema = z.object({ path: named, otherRepo: named }).readonly();

export const claudeInheritedInstructionSchema = z
  .object({
    path: bundlePath,
    original: named,
    depth: positive,
    file: z.enum(CLAUDE_INHERITED_FILES),
    bytes: count,
    oversized: z.boolean(),
  })
  .readonly();

export const claudeTransferGitSchema = z
  .object({
    bundle: bundlePath.nullable(),
    head: z.object({ branch: named.nullable(), commit }).readonly(),
    history: z
      .object({
        mode: z.enum(['kept', 'head_only']),
        reason: z.enum(['secret_found', 'too_large', 'unavailable']).nullable(),
        branches: count,
        tags: count,
        commits: count,
        findings: z.array(z.object({ commit, path: named, rule: named }).readonly()).readonly(),
      })
      .readonly(),
    uncommitted: z
      .object({
        branch: z.literal(CLAUDE_TRANSFER_UNCOMMITTED_BRANCH),
        commit,
        modified: count,
        deleted: count,
        untracked: count,
        lines: count,
      })
      .readonly()
      .nullable(),
    nestedIn: named.nullable(),
  })
  .readonly();

export const claudeTransferChoicesSchema = z
  .object({
    parentInstructions: z.boolean(),
    uncommitted: z.boolean(),
    keepHistory: z.boolean(),
    parent: z.enum(['none', 'all', 'picked']),
    exclude: z.array(named).readonly(),
  })
  .readonly();

export const claudeTransferManifestSchema = z
  .object({
    format: z.literal(CLAUDE_TRANSFER_FORMAT),
    version: z.literal(CLAUDE_TRANSFER_VERSION),
    exportedAt: timestamp,
    exporter: named,
    source: claudeTransferSourceSchema,
    parts: partsRecord,
    counts: claudeTransferCountsSchema,
    bounds: claudeTransferBoundsSchema,
    secretScan: claudeTransferSecretScanSchema,
    plans: z.array(claudeTransferPlanRefSchema).readonly(),
    files: z.array(claudeTransferFileSchema).readonly(),
    truncated: z.array(claudeTransferTruncationSchema).readonly(),
    sources: z.array(claudeTransferSourceRefSchema).readonly().exactOptional(),
    choices: claudeTransferChoicesSchema.exactOptional(),
    excluded: z.array(claudeTransferExclusionSchema).readonly().exactOptional(),
    foreign: z.array(claudeTransferForeignHintSchema).readonly().exactOptional(),
    inheritedInstructions: z.array(claudeInheritedInstructionSchema).readonly().exactOptional(),
    git: claudeTransferGitSchema.exactOptional(),
  })
  .readonly();

export const claudeTransferRedactionSchema = z
  .object({
    path: bundlePath,
    line: positive.nullable(),
    field: named.nullable(),
    rule: named,
    name: named,
  })
  .readonly();
export const claudeTransferRedactionsSchema = z.array(claudeTransferRedactionSchema).readonly();

export const claudeLedgerLineSchema = z
  .object({
    id: named.nullable(),
    text,
    status: z.enum(['done', 'in_progress', 'open']),
    phase: named.nullable(),
    source: z.object({ path: bundlePath, line: positive }).readonly(),
    detail: z.array(text).readonly(),
  })
  .readonly();

export const claudeLedgerSchema = z
  .object({
    sources: z.array(bundlePath).readonly(),
    lines: z.array(claudeLedgerLineSchema).readonly(),
    counts: ledgerCountsSchema,
  })
  .readonly();

const workflowRunState = z.enum(['finished', 'was_running', 'unknown']);

export const claudeWorkflowAgentSchema = z
  .object({
    agentId: named.nullable(),
    label: named,
    state: z.enum(['done', 'live', 'never_started']),
    startedAt: timestamp.nullable(),
    finishedAt: timestamp.nullable(),
    result: text.nullable(),
    resultBytes: count,
    resultTruncated: z.boolean(),
  })
  .readonly();

export const claudeWorkflowRunSchema = z
  .object({
    runId: named,
    sessionId: named,
    name: named.nullable(),
    description: text.nullable(),
    script: bundlePath.nullable(),
    state: workflowRunState,
    agents: z.array(claudeWorkflowAgentSchema).readonly(),
    source: sourceTag.exactOptional(),
  })
  .readonly();

export const claudeTranscriptTurnSchema = z
  .object({
    index: count,
    role: z.enum(['user', 'assistant']),
    at: timestamp.nullable(),
    text,
    textTruncated: z.boolean(),
    tools: z.array(named).readonly(),
  })
  .readonly();

export const claudeTranscriptSchema = z
  .object({
    sessionId: named,
    startedAt: timestamp.nullable(),
    lastAt: timestamp.nullable(),
    totalTurns: count,
    keptFrom: count,
    turns: z.array(claudeTranscriptTurnSchema).readonly(),
    source: sourceTag.exactOptional(),
  })
  .readonly();

export const importClaudeTransferRequestSchema = z
  .object({
    uploadId: id,
    parts: z.array(claudeTransferPartSchema).readonly().exactOptional(),
    indexKnowledge: z.boolean().exactOptional(),
    analysis: z.boolean().exactOptional(),
  })
  .readonly();

const statuses = ['queued', 'applying', 'done', 'partial', 'failed'] as const satisfies readonly ClaudeTransferStatus[];
const errorCodes = [
  'not_a_bundle',
  'unsupported_version',
  'checksum_mismatch',
  'unsafe_path',
  'too_large',
  'project_unavailable',
] as const satisfies readonly ClaudeTransferErrorCode[];

export const claudeTransferAreaViewSchema = z
  .object({
    path: areaPath,
    name: named,
    kind: z.enum(['app', 'package', 'plugin', 'service', 'other']),
    status: z.enum(['suggested', 'confirmed', 'ignored']),
  })
  .readonly();

export const claudeTransferAppliedSchema = z
  .object({
    memoryNotes: z.object({ created: count, unchanged: count, review: count, refused: count }).readonly(),
    memoryDocuments: count,
    rules: z.object({ written: count, alreadyRead: count }).readonly(),
    userRule: z.enum(['written', 'already_read', 'skipped']),
    planDocuments: count,
    projectPlan: z.boolean(),
    ledgerFile: named.nullable(),
    ledger: ledgerCountsSchema,
    handoffs: count,
    transcripts: z.object({ sessions: count, turns: count }).readonly(),
    knowledge: z
      .object({ documents: count, passages: count, embedded: z.boolean(), indexing: z.boolean().exactOptional() })
      .readonly()
      .nullable(),
    areas: z.array(claudeTransferAreaViewSchema).readonly().exactOptional(),
    memoryPlacement: z
      .object({ scoped: count, machine: count, flagged: count, duplicates: count })
      .readonly()
      .exactOptional(),
    toolMemory: z.object({ notes: count, documents: count }).readonly().exactOptional(),
    toolRules: count.exactOptional(),
  })
  .readonly();

export const claudeTransferSchema = z
  .object({
    id,
    projectId: id,
    status: z.enum(statuses),
    source: claudeTransferSourceSchema,
    exportedAt: timestamp,
    parts: partsRecord,
    counts: claudeTransferCountsSchema,
    secretScan: claudeTransferSecretScanSchema,
    truncated: z.array(claudeTransferTruncationSchema).readonly(),
    applied: claudeTransferAppliedSchema.nullable(),
    warnings: z.array(text).readonly(),
    error: z
      .object({ code: z.enum(errorCodes), message: text })
      .readonly()
      .nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly();

export const claudeHandoffSchema = z
  .object({
    id,
    transferId: id,
    runId: named,
    sessionId: named,
    name: named.nullable(),
    state: workflowRunState,
    finished: z
      .array(z.object({ agentId: named.nullable(), label: named, result: text.nullable() }).readonly())
      .readonly(),
    wasRunning: z.array(z.object({ agentId: named.nullable(), label: named }).readonly()).readonly(),
    neverStarted: z.array(z.object({ label: named }).readonly()).readonly(),
  })
  .readonly();

export const continueFromClaudeResultSchema = z
  .object({
    sessionId: id,
    draftMessage: named,
    sections: z.array(z.object({ label: named, tokens: count }).readonly()).readonly(),
  })
  .readonly();

export const claudeTransferListSchema = z.object({ transfers: z.array(claudeTransferSchema).readonly() }).readonly();
export const claudeHandoffListSchema = z.object({ handoffs: z.array(claudeHandoffSchema).readonly() }).readonly();
export const claudeHistorySchema = z.object({ transcripts: z.array(claudeTranscriptSchema).readonly() }).readonly();

export const claudeTransferHttp = {
  importClaudeTransfer: claudeTransferSchema,
  listClaudeTransfers: claudeTransferListSchema,
  getClaudeTransfer: claudeTransferSchema,
  listClaudeHandoffs: claudeHandoffListSchema,
  listClaudeHistory: claudeHistorySchema,
  continueFromClaude: continueFromClaudeResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof claudeTransferApi>;
