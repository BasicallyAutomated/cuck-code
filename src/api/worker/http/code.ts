/** Code over HTTP: the coding workspace's schemas and routes (contract: src/api/contract/code.ts). */
import * as z from 'zod';
import type {
  CodeCompletionKind,
  CodeContextKind,
  CodeContextPlace,
  CodeDiagnosticSeverity,
  CodeEntryKind,
  CodeSessionStatus,
  CodeToolHostKind,
  CodeBackupState,
  CodeRestoreCheckResult,
  CodeToolset,
  GitDiffFileStatus,
  GitFileState,
  ReviewCodeHunkRequest,
  SupervisorSignal,
  TestCaseStatus,
  codeApi,
} from '../../contract/index.ts';
import {
  ACCOUNT_PICK_HARNESSES,
  CHAT_HARNESS_IDS,
  REGISTERED_CHAT_HARNESS_IDS,
  CODE_COMMAND_MODES,
  CODE_SHELVES,
  CODE_EFFORTS,
  CODE_PROJECT_FILES_FATES,
  CODE_REWIND_CONTINUATIONS,
  CODE_REWIND_RESTORES,
  MAX_MACHINES_OFF,
  MAX_CODE_MESSAGE_ATTACHMENTS,
  CODE_PROJECT_SCOPES,
  CODE_TEST_POLICIES,
  CODE_UPLOAD_CONFLICT_CHOICES,
  CODE_ULTRAREVIEW_PR_PATTERN,
  CODE_ULTRAREVIEW_REF_PATTERN,
  CODE_ULTRAREVIEW_STATES,
  MAX_ULTRAREVIEW_FINDINGS,
  SCAN_ACTIONS,
} from '../../contract/index.ts';
import { PERMISSION_MODES } from '../../../../packages/tool-host/src/protocol/permissions.ts';
import { TOOL_ERROR_CODES } from '../../../../packages/tool-host/src/protocol/errors.ts';
import { areaPath, count, cursor, cursorPageSchema, exactPartial, id, nullSchema, timestamp } from '../schemas.ts';
import { codeProjectEgressSchema, networkShape } from './code-egress.ts';
import { partialProtectionsSchema } from './supervisor-status.ts';
import { VENDORS } from './models.ts';
import { messageCallsSchema } from './message-calls.ts';
import { codeProjectDataTrailSchema } from './data-trail.ts';
import {
  checkpointPartSchema,
  diffHunkSchema,
  fileEditPartSchema,
  permissionDecisionSchema,
  permissionRequestPartSchema,
  reviewHunkPartSchema,
  testRunStatusSchema,
  testSummarySchema,
  subagentSummarySchema,
  subagentWorkerSchema,
  workerSpendSummarySchema,
} from './agent-parts.ts';
import { messagePageSchema, messageSchema, setMessageFeedbackResultSchema } from './chat.ts';
import { anyBlobRoute } from './blob.ts';
import { subagentChecksSchema } from './check-budget.ts';
import type { HttpRoutesFor } from './types.ts';

const ENUMS = {
  entry: ['file', 'dir', 'symlink'] as const satisfies readonly CodeEntryKind[],
  gitState: [
    'unmodified',
    'modified',
    'added',
    'deleted',
    'renamed',
    'copied',
    'untracked',
    'ignored',
    'conflicted',
  ] as const satisfies readonly GitFileState[],
  diffStatus: ['added', 'modified', 'deleted', 'renamed'] as const satisfies readonly GitDiffFileStatus[],
  encoding: ['utf-8', 'utf-8-bom', 'utf-16le', 'utf-16be'] as const,
  lineEnding: ['lf', 'crlf', 'mixed', 'none'] as const,
  terminal: ['open', 'exited'] as const,
  caseStatus: ['passed', 'failed', 'skipped', 'todo'] as const satisfies readonly TestCaseStatus[],
  severity: ['error', 'warning', 'info', 'hint'] as const satisfies readonly CodeDiagnosticSeverity[],
  completion: [
    'function',
    'variable',
    'class',
    'interface',
    'property',
    'keyword',
    'module',
    'text',
  ] as const satisfies readonly CodeCompletionKind[],
  toolHost: ['server', 'client'] as const satisfies readonly CodeToolHostKind[],
  toolset: ['files', 'commands', 'git', 'tests'] as const satisfies readonly CodeToolset[],
  session: ['idle', 'running', 'waiting', 'closed'] as const satisfies readonly CodeSessionStatus[],
  running: ['running'] as const,
  editDecision: ['accept', 'reject'] as const,
  hunkDecision: ['accepted', 'rejected'] as const,
  reviewVerdict: ['approved', 'changes_requested'] as const satisfies readonly ReviewCodeHunkRequest['verdict'][],
  contextKind: [
    'memory',
    'recalled',
    'mode',
    'instructions',
    'brief',
    'handoff',
    'family',
    'summary',
    'tools',
  ] as const satisfies readonly CodeContextKind[],
  contextPlace: ['system', 'messages', 'tools'] as const satisfies readonly CodeContextPlace[],
  source: { empty: 'empty', sample: 'sample', appSource: 'appSource', git: 'git' },
  lsp: { hover: 'hover', completion: 'completion', definition: 'definition' },
} as const;

const DISCRIMINATOR = { source: 'kind', lsp: 'kind', result: 'ok' } as const;

const path = z.string().min(1);
const permissionMode = z.enum(PERMISSION_MODES);
/** A machine's id as the machines tools name it (`m_…`, `hub-…`). */
const machineId = z.string().min(1).max(120);
/** The most accounts a chat's ordered account-cycling allowlist may name. */
const MAX_ACCOUNT_CYCLE = 32;

// ── projects ──────────────────────────────────────────────────────────────────────────────────────

/** A project's own licence actions (CodeProjectLicences): any class, each optional (left out: the organisation's). */
const licenceAction = z.enum(SCAN_ACTIONS).exactOptional();
export const codeProjectLicencesSchema = z
  .object({
    permissive: licenceAction,
    ['weak-copyleft' as const]: licenceAction,
    ['strong-copyleft' as const]: licenceAction,
    ['network-copyleft' as const]: licenceAction,
    unknown: licenceAction,
  })
  .readonly();

const settingsShape = {
  testCommand: z.string().min(1).nullable(),
  allowCommands: z.array(z.string().min(1)).readonly(),
  denyCommands: z.array(z.string().min(1)).readonly(),
  protectedPaths: z.array(z.string().min(1)).readonly(),
  runGitHooks: z.boolean(),
  testPolicy: z.enum(CODE_TEST_POLICIES),
  ...networkShape,
  relatedProjects: z.array(z.string().min(1)).max(5).readonly(),
  defaultWorkerModel: z.string().min(1).max(200).nullable(),
  frontierCap: z.number().int().min(0).max(100).exactOptional(),
  laneSeedFiles: z.array(z.string().min(1).max(200)).max(50).readonly().exactOptional(),
  chatLanes: z.boolean(),
  licences: codeProjectLicencesSchema,
};

export const codeProjectSettingsSchema = z.object(settingsShape).readonly();
export const codeProjectSettingsPatchSchema = z.object(exactPartial(settingsShape)).readonly();

const projectScope = z.enum(CODE_PROJECT_SCOPES);

/** A project's owner by name (CodeProjectOwner): a person or an organisation. */
export const codeProjectOwnerSchema = z.object({ id, name: z.string() }).readonly();

export const codeProjectSchema = z
  .object({
    id,
    scope: projectScope,
    owner: codeProjectOwnerSchema.nullable().exactOptional(),
    name: z.string().min(1),
    description: z.string(),
    permissionMode,
    settings: codeProjectSettingsSchema,
    branch: z.string().nullable(),
    createdAt: timestamp,
    updatedAt: timestamp,
    lastOpenedAt: timestamp.nullable(),
  })
  .readonly();

export const codeProjectPageSchema = cursorPageSchema(codeProjectSchema);

export const codeProjectSourceSchema = z.discriminatedUnion(DISCRIMINATOR.source, [
  z.object({ kind: z.literal(ENUMS.source.empty) }).readonly(),
  z.object({ kind: z.literal(ENUMS.source.sample) }).readonly(),
  z.object({ kind: z.literal(ENUMS.source.appSource) }).readonly(),
  z
    .object({ kind: z.literal(ENUMS.source.git), url: z.string().min(1), branch: z.string().min(1).exactOptional() })
    .readonly(),
]);

export const createCodeProjectRequestSchema = z
  .object({
    name: z.string().min(1),
    scope: projectScope.exactOptional(),
    source: codeProjectSourceSchema,
    permissionMode: permissionMode.exactOptional(),
    settings: codeProjectSettingsPatchSchema.exactOptional(),
  })
  .readonly();

export const updateCodeProjectRequestSchema = z
  .object({
    name: z.string().min(1).exactOptional(),
    permissionMode: permissionMode.exactOptional(),
    settings: codeProjectSettingsPatchSchema.exactOptional(),
  })
  .readonly();

// ── files ─────────────────────────────────────────────────────────────────────────────────────────

export const codeTreeEntrySchema = z
  .object({
    name: z.string().min(1),
    path,
    kind: z.enum(ENUMS.entry),
    size: count,
    git: z.enum(ENUMS.gitState).nullable(),
    outsideRoot: z.boolean(),
  })
  .readonly();

export const codeTreeListingSchema = z
  .object({
    path,
    entries: z.array(codeTreeEntrySchema).readonly(),
    truncated: z.boolean(),
    next: z.number().int().nonnegative().exactOptional(),
  })
  .readonly();

export const codeFileSchema = z
  .object({
    path,
    content: z.string(),
    etag: z.string().min(1),
    size: count,
    binary: z.boolean(),
    encoding: z.enum(ENUMS.encoding).nullable(),
    lineEnding: z.enum(ENUMS.lineEnding).nullable(),
    totalLines: count,
    startLine: count,
    endLine: count,
    truncated: z.boolean(),
    language: z.string().nullable(),
  })
  .readonly();

export const writeCodeFileRequestSchema = z
  .object({ path, content: z.string(), baseEtag: z.string().min(1).nullable() })
  .readonly();

export const codeFileWrittenSchema = z
  .object({ path, etag: z.string().min(1), size: count, created: z.boolean() })
  .readonly();

export const createCodeFolderRequestSchema = z.object({ path }).readonly();

export const codeFolderCreatedSchema = z.object({ path }).readonly();

export const placeCodeUploadRequestSchema = z
  .object({ uploadId: id, path, onConflict: z.enum(CODE_UPLOAD_CONFLICT_CHOICES).exactOptional() })
  .readonly();

export const codeUploadPlacedSchema = z
  .object({
    path,
    outcome: z.enum(['created', 'replaced', 'skipped']),
    size: count,
    etag: z.string().min(1).nullable(),
  })
  .readonly();

export const codeSearchResultSchema = z
  .object({
    matches: z
      .array(
        z
          .object({ path, line: z.number().int().positive(), column: z.number().int().positive(), text: z.string() })
          .readonly(),
      )
      .readonly(),
    filesSearched: count,
    truncated: z.boolean(),
  })
  .readonly();

// ── git ───────────────────────────────────────────────────────────────────────────────────────────

export const gitStatusFileSchema = z
  .object({
    path,
    oldPath: path.exactOptional(),
    index: z.enum(ENUMS.gitState),
    worktree: z.enum(ENUMS.gitState),
  })
  .readonly();

export const gitStatusOutputSchema = z
  .object({
    branch: z.string().nullable(),
    head: z.string().nullable(),
    upstream: z.string().nullable(),
    ahead: count,
    behind: count,
    files: z.array(gitStatusFileSchema).readonly(),
    clean: z.boolean(),
  })
  .readonly();

export const gitDiffFileSchema = z
  .object({
    path,
    oldPath: path.exactOptional(),
    status: z.enum(ENUMS.diffStatus),
    binary: z.boolean(),
    hunks: z.array(diffHunkSchema).readonly(),
  })
  .readonly();

export const gitDiffOutputSchema = z
  .object({ files: z.array(gitDiffFileSchema).readonly(), truncated: z.boolean() })
  .readonly();

export const gitCommitSchema = z
  .object({
    sha: z.string().min(1),
    shortSha: z.string().min(1),
    subject: z.string(),
    body: z.string(),
    author: z.string(),
    date: z.string(),
  })
  .readonly();

export const gitCommitOutputSchema = z.object({ commit: gitCommitSchema, branch: z.string().nullable() }).readonly();
export const gitCommitPageSchema = cursorPageSchema(gitCommitSchema);

export const gitBranchOutputSchema = z
  .object({ name: z.string().min(1), head: z.string(), current: z.boolean() })
  .readonly();

export const gitBranchListOutputSchema = z
  .object({ current: z.string().nullable(), branches: z.array(gitBranchOutputSchema).readonly() })
  .readonly();

export const commitCodeRequestSchema = z
  .object({ message: z.string().min(1), paths: z.array(path).readonly().exactOptional() })
  .readonly();

export const createCodeBranchRequestSchema = z
  .object({ name: z.string().min(1), from: z.string().min(1).exactOptional(), switch: z.boolean().exactOptional() })
  .readonly();

// ── terminals and tests ───────────────────────────────────────────────────────────────────────────

export const codeTerminalSchema = z
  .object({
    id,
    projectId: id,
    shell: z.string(),
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
    status: z.enum(ENUMS.terminal),
    exitCode: z.number().int().nullable(),
    createdAt: timestamp,
  })
  .readonly();

export const openCodeTerminalRequestSchema = z
  .object({ cols: z.number().int().positive(), rows: z.number().int().positive(), cwd: path.exactOptional() })
  .readonly();

export const testLocationSchema = z
  .object({ path, line: z.number().int().positive(), column: z.number().int().positive().exactOptional() })
  .readonly();

export const testCaseSchema = z
  .object({
    name: z.string(),
    fullName: z.string(),
    status: z.enum(ENUMS.caseStatus),
    durationMs: count,
    file: z.string().exactOptional(),
    failure: z
      .object({
        message: z.string(),
        stack: z.string().exactOptional(),
        expected: z.string().exactOptional(),
        actual: z.string().exactOptional(),
        location: testLocationSchema.exactOptional(),
      })
      .readonly()
      .exactOptional(),
  })
  .readonly();

export const testSuiteSchema = z
  .object({ name: z.string(), file: z.string().exactOptional(), cases: z.array(testCaseSchema).readonly() })
  .readonly();

export const codeTestRunSchema = z
  .object({
    id,
    projectId: id,
    command: z.string(),
    status: z.union([z.enum(ENUMS.running), testRunStatusSchema]),
    summary: testSummarySchema,
    suites: z.array(testSuiteSchema).readonly(),
    startedAt: timestamp,
    finishedAt: timestamp.nullable(),
  })
  .readonly();

export const startCodeTestRunRequestSchema = z.object({ filter: z.string().min(1).exactOptional() }).readonly();

// ── language intelligence ─────────────────────────────────────────────────────────────────────────

export const codePositionSchema = z.object({ line: count, character: count }).readonly();
export const codeRangeSchema = z.object({ start: codePositionSchema, end: codePositionSchema }).readonly();

export const codeDiagnosticSchema = z
  .object({
    path,
    range: codeRangeSchema,
    severity: z.enum(ENUMS.severity),
    message: z.string(),
    source: z.string().nullable(),
    code: z.string().nullable(),
  })
  .readonly();

export const codeDiagnosticsSchema = z.object({ diagnostics: z.array(codeDiagnosticSchema).readonly() }).readonly();

export const codeLspResultSchema = z.discriminatedUnion(DISCRIMINATOR.lsp, [
  z.object({ kind: z.literal(ENUMS.lsp.hover), contents: z.string(), range: codeRangeSchema.nullable() }).readonly(),
  z
    .object({
      kind: z.literal(ENUMS.lsp.completion),
      items: z
        .array(
          z
            .object({
              label: z.string().min(1),
              kind: z.enum(ENUMS.completion),
              detail: z.string().nullable(),
              insertText: z.string().nullable(),
            })
            .readonly(),
        )
        .readonly(),
      isIncomplete: z.boolean(),
    })
    .readonly(),
  z
    .object({
      kind: z.literal(ENUMS.lsp.definition),
      locations: z.array(z.object({ path, range: codeRangeSchema }).readonly()).readonly(),
    })
    .readonly(),
]);

// ── sessions ──────────────────────────────────────────────────────────────────────────────────────

/** Who answers a session's turns here (`CodeSessionEngine`): the session's own read and its runs-on view. */
export const codeSessionEngineSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('agent'),
      ranOut: z
        .object({ account: z.object({ id, label: z.string() }).readonly(), until: timestamp })
        .readonly()
        .exactOptional(),
    })
    .readonly(),
  z
    .object({
      kind: z.literal('claude-code'),
      account: z.object({ id, label: z.string() }).readonly(),
      models: z
        .array(
          z
            .object({
              id: z.string().min(1).max(200),
              name: z.string(),
              kind: z.enum(['latest', 'version']).exactOptional(),
              note: z.string().exactOptional(),
            })
            .readonly(),
        )
        .readonly()
        .exactOptional(),
      reportedModel: z.string().min(1).max(200).exactOptional(),
    })
    .readonly(),
  z
    .object({
      kind: z.literal('harness'),
      harness: z.enum(REGISTERED_CHAT_HARNESS_IDS),
      account: z.object({ id, label: z.string() }).readonly(),
      models: z
        .array(
          z.object({ id: z.string().min(1).max(300), name: z.string(), note: z.string().exactOptional() }).readonly(),
        )
        .readonly(),
      reportedModel: z.string().min(1).max(300).exactOptional(),
    })
    .readonly(),
  z
    .object({
      kind: z.literal('refused'),
      reason: z.string(),
      harness: z.enum(['claude-code', 'opencode', 'codex']).exactOptional(),
    })
    .readonly(),
]);

/** A Chat-tab chat's settings on its session (`CodeSession.assistantId` …), as read and as set. */
const chatSettingsShape = {
  assistantId: id.nullable().exactOptional(),
  knowledgeBaseIds: z.array(id).max(100).readonly().exactOptional(),
  useMemory: z.boolean().exactOptional(),
};

/** A pending automatic recovery for a failed turn (`CodeSessionRecovery`). */
export const codeSessionRecoverySchema = z
  .object({
    generation: z.number().int().nonnegative(),
    state: z.enum(['waiting', 'running']),
    runAt: timestamp,
    accountId: id.nullable(),
    failedTurnId: id,
  })
  .readonly();

export const codeSessionSchema = z
  .object({
    id,
    projectId: id,
    title: z.string(),
    permissionMode,
    toolHost: z.enum(ENUMS.toolHost),
    toolsets: z.array(z.enum(ENUMS.toolset)).readonly(),
    status: z.enum(ENUMS.session),
    rules: z
      .object({
        edits: z.boolean(),
        commands: z.array(z.string()).readonly(),
        tools: z.array(z.string()).readonly(),
      })
      .readonly(),
    messageCount: count,
    focusPath: areaPath.nullable().exactOptional(),
    areaId: id.nullable().exactOptional(),
    modelId: id.nullable().exactOptional(),
    effort: z.enum(CODE_EFFORTS).nullable().exactOptional(),
    claudeAccountId: id.nullable().exactOptional(),
    pinnedAt: timestamp.nullable().exactOptional(),
    archivedAt: timestamp.nullable().exactOptional(),
    clearedAt: timestamp.nullable().exactOptional(),
    commands: z.enum(CODE_COMMAND_MODES).nullable().exactOptional(),
    machinesOff: z.array(machineId).readonly().exactOptional(),
    autoResume: z.boolean().exactOptional(),
    accountCycling: z.boolean().exactOptional(),
    accountCycle: z.array(id).readonly().exactOptional(),
    recovery: codeSessionRecoverySchema.exactOptional(),
    protections: partialProtectionsSchema.exactOptional(),
    sandboxAvailable: z.boolean().exactOptional(),
    ...chatSettingsShape,
    temporary: z.boolean().exactOptional(),
    createdAt: timestamp,
    updatedAt: timestamp,
    answeringReplyId: z.string().min(1).exactOptional(),
    pendingSteers: z
      .array(z.object({ id, text: z.string(), replyId: id, sentAt: timestamp }).readonly())
      .readonly()
      .exactOptional(),
    engine: codeSessionEngineSchema.exactOptional(),
    projectless: z.boolean().exactOptional(),
    workingProject: z.object({ id, name: z.string() }).readonly().nullable().exactOptional(),
  })
  .readonly();

export const codeSessionPageSchema = cursorPageSchema(codeSessionSchema);

export const startCodeSessionRequestSchema = z
  .object({
    title: z.string().exactOptional(),
    permissionMode: permissionMode.exactOptional(),
    toolHost: z.enum(ENUMS.toolHost),
    toolsets: z.array(z.enum(ENUMS.toolset)).readonly().exactOptional(),
    focusPath: areaPath.nullable().exactOptional(),
    areaId: id.nullable().exactOptional(),
  })
  .readonly();

export const updateCodeSessionRequestSchema = z
  .object({
    title: z.string().exactOptional(),
    permissionMode: permissionMode.exactOptional(),
    status: z.literal('closed').exactOptional(),
    archived: z.boolean().exactOptional(),
    focusPath: areaPath.nullable().exactOptional(),
    areaId: id.nullable().exactOptional(),
    modelId: id.nullable().exactOptional(),
    effort: z.enum(CODE_EFFORTS).nullable().exactOptional(),
    claudeAccountId: id.nullable().exactOptional(),
    accountPick: z
      .object({ harness: z.enum(ACCOUNT_PICK_HARNESSES), vendor: z.enum(VENDORS), accountId: id.nullable() })
      .readonly()
      .exactOptional(),
    pinned: z.boolean().exactOptional(),
    workingProjectId: id.nullable().exactOptional(),
    commands: z.enum(CODE_COMMAND_MODES).nullable().exactOptional(),
    machinesOff: z.array(machineId).max(MAX_MACHINES_OFF).readonly().exactOptional(),
    autoResume: z.boolean().exactOptional(),
    accountCycling: z.boolean().exactOptional(),
    accountCycle: z.array(id).max(MAX_ACCOUNT_CYCLE).readonly().exactOptional(),
    cancelRecovery: z.boolean().exactOptional(),
    protections: partialProtectionsSchema.exactOptional(),
    ...chatSettingsShape,
  })
  .readonly();

export const sendCodeMessageRequestSchema = z
  .object({
    clientMessageId: z.string().min(1),
    assistantClientMessageId: z.string().min(1),
    content: z.string(),
    modelId: id.exactOptional(),
    effort: z.enum(CODE_EFFORTS).exactOptional(),
    context: z
      .object({
        openFiles: z.array(path).readonly().exactOptional(),
        selection: z
          .object({ path, startLine: z.number().int().positive(), endLine: z.number().int().positive() })
          .readonly()
          .exactOptional(),
        documentId: id.exactOptional(),
      })
      .readonly()
      .exactOptional(),
    resumeAfter: count.exactOptional(),
    liveActivity: z.boolean().exactOptional(),
    snapshot: z.boolean().exactOptional(),
    attachmentIds: z.array(id).max(MAX_CODE_MESSAGE_ATTACHMENTS).readonly().exactOptional(),
  })
  .readonly();

export const steerCodeMessageRequestSchema = z
  .object({
    clientMessageId: z.string().min(1).max(200),
    assistantClientMessageId: z.string().min(1).max(200),
    content: z.string().min(1),
  })
  .readonly();

export const steerCodeMessageResultSchema = z
  .object({ status: z.enum(['queued', 'idle']), replyId: id.nullable() })
  .readonly();

export const respondCodePermissionRequestSchema = z.object({ decision: permissionDecisionSchema }).readonly();

export const decideCodeEditRequestSchema = z
  .object({
    decision: z.enum(ENUMS.editDecision).exactOptional(),
    hunks: z
      .array(
        z
          .object({
            index: count,
            decision: z.enum(ENUMS.hunkDecision),
            comment: z.string().max(4000).exactOptional(),
          })
          .readonly(),
      )
      .readonly()
      .exactOptional(),
  })
  .readonly();

export const reviewCodeHunkRequestSchema = z
  .object({ verdict: z.enum(ENUMS.reviewVerdict), comment: z.string().max(4000).exactOptional() })
  .readonly();

export const restoreCodeCheckpointResultSchema = z
  .object({
    checkpoint: checkpointPartSchema,
    restored: z.array(z.string()).readonly(),
    deleted: z.array(z.string()).readonly(),
  })
  .readonly();

export const codeToolResultSchema = z.discriminatedUnion(DISCRIMINATOR.result, [
  z.object({ ok: z.literal(true), output: z.record(z.string(), z.unknown()).readonly() }).readonly(),
  z
    .object({
      ok: z.literal(false),
      error: z.object({ code: z.enum(TOOL_ERROR_CODES), message: z.string() }).readonly(),
    })
    .readonly(),
]);

export const submitCodeToolResultRequestSchema = z.object({ callId: id, result: codeToolResultSchema }).readonly();

export const rewindCodeSessionRequestSchema = z
  .object({ restore: z.enum(CODE_REWIND_RESTORES).exactOptional() })
  .readonly();

export const rewindCodeSessionResultSchema = z
  .object({
    restored: z.array(z.string()).readonly(),
    deleted: z.array(z.string()).readonly(),
    droppedMessageIds: z.array(z.string()).readonly(),
    restore: z.enum(CODE_REWIND_RESTORES),
    continues: z.enum(CODE_REWIND_CONTINUATIONS).nullable(),
  })
  .readonly();

export const switchCodeMessageVersionResultSchema = z
  .object({ continues: z.enum(CODE_REWIND_CONTINUATIONS).nullable() })
  .readonly();

export const compactCodeSessionRequestSchema = z.object({ focus: z.string().max(500).exactOptional() }).readonly();

export const compactCodeSessionResultSchema = z
  .object({
    compacted: z.boolean(),
    tokensBefore: z.number().int().nonnegative(),
    tokensAfter: z.number().int().nonnegative(),
    summarisedTurns: z.number().int().nonnegative(),
  })
  .readonly();

export const codeStartingContextSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            kind: z.enum(ENUMS.contextKind),
            label: z.string(),
            tokens: count,
            chars: count,
            in: z.enum(ENUMS.contextPlace),
            text: z.string().exactOptional(),
          })
          .readonly(),
      )
      .readonly(),
    totalTokens: count,
    family: z.string(),
  })
  .readonly();

export const codeFileListSchema = z.object({ paths: z.array(path).readonly(), truncated: z.boolean() }).readonly();

// ── secrets by reference (A3.14) and project backups (A4b.7) ──

/** A secret's name: the environment variable it is delivered as (no `CC_`: those are the sandbox's own). */
export const SECRET_NAME_PATTERN = /^(?!CC_)[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** Shorter values could not be told apart from ordinary text, so they could not be redacted from output. */
export const MIN_SECRET_VALUE_LENGTH = 8;
export const MAX_SECRET_VALUE_LENGTH = 32 * 1024;

export const projectSecretSchema = z
  .object({
    name: z.string().regex(SECRET_NAME_PATTERN),
    scope: z.enum(['project', 'org']),
    description: z.string().max(200),
    source: z.enum(['manual', 'import']),
    overridden: z.boolean(),
    updatedAt: timestamp,
    updatedBy: z.string().nullable(),
    lastUsedAt: timestamp.nullable(),
  })
  .readonly();
export const projectSecretListSchema = z
  .object({ items: z.array(projectSecretSchema).readonly(), canManage: z.boolean() })
  .readonly();
export const putProjectSecretRequestSchema = z
  .object({
    value: z
      .string()
      .min(MIN_SECRET_VALUE_LENGTH)
      .max(MAX_SECRET_VALUE_LENGTH)
      .refine((value) => !value.includes('\0')),
    description: z.string().max(200).optional(),
  })
  .readonly();

const BACKUP_ENUMS = {
  state: ['ok', 'failed', 'skipped', 'none'] as const satisfies readonly CodeBackupState[],
  restore: ['match', 'drifted', 'unreadable', 'not-run'] as const satisfies readonly CodeRestoreCheckResult[],
};

export const codeBackupBundleSchema = z
  .object({ id: z.string().min(1), createdAt: timestamp, sizeBytes: count, refCount: count })
  .readonly();
export const codeProjectBackupSchema = z
  .object({
    projectId: id,
    state: z.enum(BACKUP_ENUMS.state),
    lastRunAt: timestamp.nullable(),
    lastSuccessAt: timestamp.nullable(),
    detail: z.string().nullable(),
    bundles: z.array(codeBackupBundleSchema).readonly(),
    restoreCheck: z
      .object({
        result: z.enum(BACKUP_ENUMS.restore),
        checkedAt: timestamp.nullable(),
        detail: z.string().nullable(),
      })
      .readonly(),
  })
  .readonly();
export const codeBackupSettingsSchema = z
  .object({
    retentionDays: z.number().int().min(1).max(3650),
    lastRun: z
      .object({ at: timestamp, projects: count, ok: count, failed: count, skipped: count })
      .readonly()
      .nullable(),
  })
  .readonly();
export const updateCodeBackupSettingsRequestSchema = z
  .object({ retentionDays: z.number().int().min(1).max(3650) })
  .readonly();

/** The supervisor's reads, as keys (they name signals, not the colors they look like). */
const SUPERVISOR_SIGNALS = { green: true, amber: true, red: true } as const satisfies Record<SupervisorSignal, true>;
const supervisorSignal = z.enum(Object.keys(SUPERVISOR_SIGNALS) as [SupervisorSignal, ...SupervisorSignal[]]);

/** One subagent's crew card (`SubagentNode`, A2.7). */
export const subagentNodeSchema = subagentSummarySchema
  .unwrap()
  .extend({
    sessionId: id,
    parentId: id.nullable(),
    doingNow: z.string().nullable(),
    progress: z.object({ done: count, total: count }).readonly().nullable(),
    queuePosition: count.nullable(),
    machineId: id.nullable(),
    costUsd: z.number().nonnegative().nullable(),
    startedAt: timestamp,
    endedAt: timestamp.nullable(),
    supervisor: supervisorSignal.nullable(),
    paused: z.boolean(),
    checks: subagentChecksSchema.nullable(),
    worker: subagentWorkerSchema.nullable(),
  })
  .readonly();

export const subagentListSchema = z
  .object({
    data: z.array(subagentNodeSchema).readonly(),
    allowed: count.nullable(),
    workerSpend: workerSpendSummarySchema.nullable(),
  })
  .readonly();

export const actOnCodeSubagentRequestSchema = z.object({ op: z.enum(['pause', 'resume', 'stop']) }).readonly();

const externalEngine = z.enum(['claude-code', 'opencode', 'codex']);

const codeSessionClaudeCodeShape = {
  engineSessionId: z.string(),
  account: z.object({ id, label: z.string() }).readonly(),
  startedIn: z.enum(['app', 'terminal']),
  command: z.string(),
};

export const codeSessionClaudeCodeSchema = z.object(codeSessionClaudeCodeShape).readonly();

export const codeSessionRunsOnSchema = z
  .object({
    sessionId: id,
    engine: codeSessionEngineSchema,
    peer: z
      .object({
        instanceId: z.string(),
        name: z.string(),
        engine: externalEngine,
        folder: z.string(),
        state: z.enum(['ready', 'unavailable']),
        reason: z.string().nullable(),
      })
      .readonly()
      .nullable(),
    choices: z.array(z.object({ instanceId: z.string(), name: z.string() }).readonly()).readonly(),
    machine: z
      .object({
        machineId: id,
        name: z.string(),
        folder: z.string(),
        state: z.enum(['ready', 'unavailable']),
        reason: z.string().nullable(),
      })
      .readonly()
      .nullable(),
    machineChoices: z.array(z.object({ machineId: id, name: z.string(), folder: z.string() }).readonly()).readonly(),
    claudeCode: codeSessionClaudeCodeSchema.nullable(),
    carryConversation: z.boolean(),
    ultracode: z.boolean().exactOptional(),
    pending: z
      .object({
        claudeCode: z.boolean().exactOptional(),
        carryConversation: z.boolean().exactOptional(),
        ultracode: z.boolean().exactOptional(),
        move: z.boolean().exactOptional(),
        harness: z.enum(CHAT_HARNESS_IDS).exactOptional(),
      })
      .readonly()
      .exactOptional(),
    harness: z.enum(CHAT_HARNESS_IDS).exactOptional(),
  })
  .readonly();

export const codeSessionPeerFolderListSchema = z
  .object({
    sessionId: id,
    instances: z
      .array(
        z
          .object({
            instanceId: z.string(),
            name: z.string(),
            folders: z.array(z.string()).readonly(),
            reason: z.string().nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const setCodeSessionRunsOnRequestSchema = z
  .object({
    peer: z
      .object({
        instance: z.string().min(1).max(200),
        engine: externalEngine,
        folder: z.string().min(1).max(1000),
      })
      .readonly()
      .nullable(),
    machine: z
      .object({ machineId: id, folder: z.string().min(1).max(1000).startsWith('/') })
      .readonly()
      .nullable()
      .exactOptional(),
    /** The Claude Code session switch: on makes the session one, off puts it back on this app's agent. */
    claudeCode: z.boolean().exactOptional(),
    /** The chat's harness (wins over `claudeCode`). */
    harness: z.enum(CHAT_HARNESS_IDS).exactOptional(),
    carryConversation: z.boolean().exactOptional(),
    ultracode: z.boolean().exactOptional(),
  })
  .refine((body) => body.peer === null || body.machine === undefined || body.machine === null, {
    message: 'A session runs on a peer or on an SSH machine, not both.',
  } as const)
  .readonly();

const filesFate = z.enum(CODE_PROJECT_FILES_FATES);

export const codeProjectDeletionSchema = z
  .object({
    projectId: id,
    name: z.string(),
    canDelete: z.boolean(),
    folder: z.string(),
    files: filesFate,
    sessions: count,
    running: z.object({ titles: z.array(z.string()).readonly(), others: count }).readonly(),
    linkedToHub: z.boolean(),
  })
  .readonly();

export const codeProjectDeletedSchema = z
  .object({
    projectId: id,
    sessions: count,
    files: z.union([filesFate, z.literal('failed')]),
    hub: z.enum(['unlinked', 'failed']).nullable(),
    removed: z.record(z.string(), z.record(z.string(), z.number()).readonly()).readonly(),
  })
  .readonly();

export const getCodeSessionClaudeCodeResultSchema = z
  .object({
    ...codeSessionClaudeCodeShape,
    sessionId: id,
    projectId: id,
    configFolder: z.string(),
    projectFolder: z.string(),
    cwd: z.string().nullable().exactOptional(),
  })
  .readonly();

export const getClaudeCodeContextResultSchema = z.object({ projectId: id, context: z.string().nullable() }).readonly();

export const syncClaudeCodeSessionsResultSchema = z
  .object({
    sessions: z.array(z.object({ sessionId: id, turns: count, created: z.boolean() }).readonly()).readonly(),
  })
  .readonly();

export const syncClaudeCodeSessionsRequestSchema = z.record(z.string(), z.never()).readonly();

/** An absolute folder on the person's machine (POSIX `/…`, or a Windows drive or UNC path). */
/** A Claude Code transcript is a JSON Lines file (a protocol constant). */
const TRANSCRIPT_FILE = { extension: '.jsonl' } as const;

const absoluteFolder = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(value));

export const codeFolderLinkSchema = z.object({ projectId: id, folder: z.string(), createdAt: timestamp }).readonly();

export const codeFolderLinkListSchema = z.object({ links: z.array(codeFolderLinkSchema).readonly() }).readonly();

export const putCodeFolderLinkRequestSchema = z.object({ folder: absoluteFolder }).readonly();

export const registerClaudeTranscriptRequestSchema = z
  .object({
    engineSessionId: z.string().min(1).max(200),
    transcriptPath: absoluteFolder.refine((value) => value.endsWith(TRANSCRIPT_FILE.extension)),
    cwd: absoluteFolder,
    focusPath: areaPath.nullable().exactOptional(),
  })
  .readonly();

export const registerClaudeTranscriptResultSchema = z
  .object({ sessionId: id.nullable(), areaId: id.nullable() })
  .readonly();

export const listProjectlessChatsResultSchema = z.object({ chats: z.array(codeSessionSchema).readonly() }).readonly();

export const startProjectlessChatRequestSchema = z
  .object({
    title: z.string().max(200).exactOptional(),
    permissionMode: permissionMode.exactOptional(),
    ...chatSettingsShape,
    temporary: z.boolean().exactOptional(),
    modelId: id.nullable().exactOptional(),
  })
  .readonly();

export const moveProjectlessChatRequestSchema = z.union([
  z.object({ to: z.literal('project'), projectId: id }).readonly(),
  z.object({ to: z.literal('new'), name: z.string().min(1).max(120) }).readonly(),
]);

export const pinnedCodeSessionSchema = z
  .object({ session: codeSessionSchema, projectName: z.string().nullable() })
  .readonly();
export const listPinnedCodeSessionsResultSchema = z
  .object({ sessions: z.array(pinnedCodeSessionSchema).readonly() })
  .readonly();

const codeUltrareviewFindingSchema = z
  .object({
    file: z.string().max(1000).nullable(),
    line: z.number().int().nonnegative().nullable(),
    severity: z.string().max(80).nullable(),
    title: z.string().max(500),
    description: z.string().max(20_000).nullable(),
  })
  .readonly();

export const codeUltrareviewSchema = z
  .object({
    id,
    sessionId: id,
    target: z.string().max(200).nullable(),
    state: z.enum(CODE_ULTRAREVIEW_STATES),
    startedAt: timestamp,
    endedAt: timestamp.nullable(),
    findings: z.array(codeUltrareviewFindingSchema).max(MAX_ULTRAREVIEW_FINDINGS).readonly().nullable(),
    findingsTotal: count,
    raw: z.string().nullable(),
    error: z.string().nullable(),
    exitCode: z.number().int().nullable(),
    stderrTail: z.string().nullable(),
  })
  .readonly();

export const startCodeUltrareviewResultSchema = codeUltrareviewSchema;

/** Empty (the default branch), a PR number or a strict ref: passed to the CLI as one argument, never through a shell. */
const ultrareviewTarget = z
  .string()
  .max(200)
  .refine(
    (value) => value === '' || CODE_ULTRAREVIEW_PR_PATTERN.test(value) || CODE_ULTRAREVIEW_REF_PATTERN.test(value),
    {
      message: 'A target is a pull request number or a base branch, tag or commit.',
    } as const,
  );

export const startCodeUltrareviewRequestSchema = z
  .object({ target: ultrareviewTarget.nullable().exactOptional() })
  .readonly();

export const getCodeUltrareviewResultSchema = z
  .object({ sessionId: id, review: codeUltrareviewSchema.nullable() })
  .readonly();

/**
 * A chat in the strip. `status` is any short string, never an enum: a state this app does not know (a newer server)
 * must not fail the whole list ("An unexpected error occurred"); the strip sorts it last.
 */
export const codeChatStripEntrySchema = z
  .object({
    sessionId: id,
    projectId: id,
    projectName: z.string().nullable(),
    projectless: z.boolean(),
    title: z.string(),
    status: z.string().max(40),
    activityAt: timestamp,
    unseen: z.boolean(),
  })
  .readonly();

export const listCodeChatStripResultSchema = z
  .object({
    chats: z.array(codeChatStripEntrySchema).readonly(),
    total: count,
    nextCursor: cursor.nullable(),
  })
  .readonly();

export const markCodeSessionSeenResultSchema = z.object({ sessionId: id, seenAt: timestamp }).readonly();

export const codeSessionClaudeAccountSchema = z
  .object({
    id,
    label: z.string(),
    kind: z.enum(['claude-subscription', 'api-key', 'chatgpt-subscription']),
    state: z.enum(['active', 'out', 'revoked']),
    until: timestamp.nullable(),
    automationResetsAt: timestamp.nullable().exactOptional(),
  })
  .readonly();

export const listCodeSessionClaudeConversationsResultSchema = z
  .object({
    sessionId: id,
    conversations: z
      .array(
        z
          .object({
            engineSessionId: z.string(),
            lastAt: timestamp,
            turns: count,
            current: z.boolean(),
            available: z.boolean(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const continueCodeSessionClaudeConversationRequestSchema = z
  .object({ engineSessionId: z.string().min(1).max(200) })
  .readonly();

export const getCodeSessionClaudeAccountsResultSchema = z
  .object({
    sessionId: id,
    project: codeSessionClaudeAccountSchema.nullable(),
    picked: id.nullable(),
    accounts: z.array(codeSessionClaudeAccountSchema).readonly(),
  })
  .readonly();

export const getCodeSessionAccountPicksResultSchema = z
  .object({
    sessionId: id,
    harness: z.enum(ACCOUNT_PICK_HARNESSES).nullable(),
    platforms: z
      .array(
        z
          .object({
            vendor: z.enum(VENDORS),
            accounts: z.array(codeSessionClaudeAccountSchema).readonly(),
            picked: id.nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const codeShelfEntrySchema = z
  .object({ session: codeSessionSchema, projectName: z.string().nullable(), purgeAt: timestamp.nullable() })
  .readonly();
export const listCodeShelfResultSchema = z
  .object({ shelf: z.enum(CODE_SHELVES), entries: z.array(codeShelfEntrySchema).readonly() })
  .readonly();
export const purgeCodeSessionsResultSchema = z.object({ purged: z.number().int().nonnegative() }).readonly();

export const codeSessionTimerSchema = z
  .object({
    id,
    label: z.string(),
    message: z.string(),
    everyMinutes: z.number().positive().nullable(),
    times: z.number().int().positive().nullable(),
    fired: z.number().int().nonnegative(),
    nextAt: timestamp.nullable(),
    state: z.enum(['running', 'ended', 'cancelled']),
    createdAt: timestamp,
  })
  .readonly();

export const listCodeSessionTimersResultSchema = z
  .object({ timers: z.array(codeSessionTimerSchema).readonly() })
  .readonly();

export const cancelCodeSessionTimerResultSchema = listCodeSessionTimersResultSchema;

// @gen:schemas

export const codeHttp = {
  listCodeProjects: codeProjectPageSchema,
  createCodeProject: codeProjectSchema,
  getCodeProject: codeProjectSchema,
  updateCodeProject: codeProjectSchema,
  listCodeTree: codeTreeListingSchema,
  readCodeFile: codeFileSchema,
  readCodeFileBytes: anyBlobRoute('readCodeFileBytes'),
  writeCodeFile: codeFileWrittenSchema,
  createCodeFolder: codeFolderCreatedSchema,
  placeCodeUpload: codeUploadPlacedSchema,
  searchCode: codeSearchResultSchema,
  getCodeGitStatus: gitStatusOutputSchema,
  getCodeGitDiff: gitDiffOutputSchema,
  commitCode: gitCommitOutputSchema,
  listCodeCommits: gitCommitPageSchema,
  listCodeBranches: gitBranchListOutputSchema,
  createCodeBranch: gitBranchOutputSchema,
  switchCodeBranch: gitBranchOutputSchema,
  openCodeTerminal: codeTerminalSchema,
  closeCodeTerminal: codeTerminalSchema,
  startCodeTestRun: codeTestRunSchema,
  getCodeTestRun: codeTestRunSchema,
  cancelCodeTestRun: codeTestRunSchema,
  getCodeDiagnostics: codeDiagnosticsSchema,
  listCodeSessions: codeSessionPageSchema,
  startCodeSession: codeSessionSchema,
  getCodeSession: codeSessionSchema,
  updateCodeSession: codeSessionSchema,
  deleteCodeSession: nullSchema,
  listCodeSessionMessages: messagePageSchema,
  steerCodeMessage: steerCodeMessageResultSchema,
  respondCodePermission: permissionRequestPartSchema,
  decideCodeEdit: fileEditPartSchema,
  reviewCodeHunk: reviewHunkPartSchema,
  restoreCodeCheckpoint: restoreCodeCheckpointResultSchema,
  submitCodeToolResult: nullSchema,
  rewindCodeSession: rewindCodeSessionResultSchema,
  switchCodeMessageVersion: switchCodeMessageVersionResultSchema,
  compactCodeSession: compactCodeSessionResultSchema,
  getCodeSessionContext: codeStartingContextSchema,
  listCodeFiles: codeFileListSchema,
  listCodeProjectSecrets: projectSecretListSchema,
  listCodeProjectEgress: codeProjectEgressSchema,
  putCodeProjectSecret: projectSecretSchema,
  deleteCodeProjectSecret: nullSchema,
  listOrgSecrets: projectSecretListSchema,
  putOrgSecret: projectSecretSchema,
  deleteOrgSecret: nullSchema,
  getCodeProjectBackup: codeProjectBackupSchema,
  checkCodeProjectBackup: codeProjectBackupSchema,
  getCodeBackupSettings: codeBackupSettingsSchema,
  updateCodeBackupSettings: codeBackupSettingsSchema,
  listCodeSubagents: subagentListSchema,
  actOnCodeSubagent: subagentNodeSchema,
  getCodeProjectDataTrail: codeProjectDataTrailSchema,
  updateCodeProjectBlocks: codeProjectDataTrailSchema,
  getCodeSessionRunsOn: codeSessionRunsOnSchema,
  getCodeSessionPeerFolders: codeSessionPeerFolderListSchema,
  setCodeSessionRunsOn: codeSessionRunsOnSchema,
  getCodeProjectDeletion: codeProjectDeletionSchema,
  deleteCodeProject: codeProjectDeletedSchema,
  getCodeSessionClaudeCode: getCodeSessionClaudeCodeResultSchema,
  getClaudeCodeContext: getClaudeCodeContextResultSchema,
  listCodeFolderLinks: codeFolderLinkListSchema,
  putCodeFolderLink: codeFolderLinkSchema,
  registerClaudeTranscript: registerClaudeTranscriptResultSchema,
  syncClaudeCodeSessions: syncClaudeCodeSessionsResultSchema,
  listProjectlessChats: listProjectlessChatsResultSchema,
  startProjectlessChat: codeSessionSchema,
  moveProjectlessChat: codeSessionSchema,
  listPinnedCodeSessions: listPinnedCodeSessionsResultSchema,
  getCodeMessageCalls: messageCallsSchema,
  startCodeUltrareview: startCodeUltrareviewResultSchema,
  getCodeUltrareview: getCodeUltrareviewResultSchema,
  getCodeSessionMessage: messageSchema,
  setCodeMessageFeedback: setMessageFeedbackResultSchema,
  listCodeChatStrip: listCodeChatStripResultSchema,
  markCodeSessionSeen: markCodeSessionSeenResultSchema,
  getCodeSessionClaudeAccounts: getCodeSessionClaudeAccountsResultSchema,
  listCodeSessionClaudeConversations: listCodeSessionClaudeConversationsResultSchema,
  continueCodeSessionClaudeConversation: listCodeSessionClaudeConversationsResultSchema,
  getCodeSessionAccountPicks: getCodeSessionAccountPicksResultSchema,
  listCodeShelf: listCodeShelfResultSchema,
  restoreCodeSession: codeSessionSchema,
  purgeCodeSession: purgeCodeSessionsResultSchema,
  emptyCodeTrash: purgeCodeSessionsResultSchema,
  clearCodeSession: codeSessionSchema,
  listCodeSessionTimers: listCodeSessionTimersResultSchema,
  cancelCodeSessionTimer: cancelCodeSessionTimerResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof codeApi>;
