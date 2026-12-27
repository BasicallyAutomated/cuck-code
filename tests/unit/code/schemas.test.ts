/**
 * The code schemas (src/api/worker/http/code.ts, agent-parts.ts) infer exactly the contract interfaces (compile
 * time), and the agent parts and code realtime frames validate at runtime. Mock variants: the generic per-endpoint
 * test in tests/unit/api/schemas.test.ts.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import { SAMPLE_HUB_APPROVAL, SAMPLE_HUB_PUBLISH } from '../../../src/mocks/hub-cards.mock.ts';
import type * as z from 'zod';
import {
  AGENT_PART_TYPES,
  type AgentPart,
  type CheckpointPart,
  type CodeDiagnostic,
  type CodeDiagnostics,
  type CodeFile,
  type CodeFileWritten,
  type CodeLspResult,
  type CodeProject,
  type CodeProjectSettings,
  type CodeProjectSettingsPatch,
  type CodeFileList,
  type ActOnCodeSubagentRequest,
  type SubagentList,
  type SubagentNode,
  type CodeSearchResult,
  type CodeSession,
  type CodeTerminal,
  type CodeTestRun,
  type CodeToolCall,
  type CodeToolResult,
  type CodeTreeListing,
  type CommandPart,
  type CommitCodeRequest,
  type CreateCodeBranchRequest,
  type CreateCodeProjectRequest,
  type CursorPage,
  type DecideCodeEditRequest,
  type ReviewCodeHunkRequest,
  type FileEditPart,
  type GitBranchListOutput,
  type GitBranchOutput,
  type GitCommit,
  type GitCommitOutput,
  type GitDiffOutput,
  type GitStatusOutput,
  type OpenCodeTerminalRequest,
  type PermissionRequestPart,
  type PlanPart,
  type RestoreCodeCheckpointResult,
  type SendCodeMessageRequest,
  type SteerCodeMessageRequest,
  type SteerCodeMessageResult,
  type SteerPart,
  type StartCodeSessionRequest,
  type StartCodeTestRunRequest,
  type SubmitCodeToolResultRequest,
  type TestCase,
  type TestRunPart,
  type TestSuite,
  type UpdateCodeProjectRequest,
  type UpdateCodeSessionRequest,
  type WriteCodeFileRequest,
  type CreateCodeFolderRequest,
  type CodeFolderCreated,
  type PlaceCodeUploadRequest,
  type CodeUploadPlaced,
} from '../../../src/api/contract/index.ts';
import {
  AGENT_PART_SCHEMAS,
  checkpointPartSchema,
  codeToolCallSchema,
  commandPartSchema,
  fileEditPartSchema,
  permissionRequestPartSchema,
  steerPartSchema,
  planPartSchema,
  testRunPartSchema,
} from '../../../src/api/worker/http/agent-parts.ts';
import {
  codeDiagnosticSchema,
  codeDiagnosticsSchema,
  codeFileSchema,
  codeFileWrittenSchema,
  codeLspResultSchema,
  codeProjectPageSchema,
  codeProjectSchema,
  codeProjectSettingsPatchSchema,
  codeProjectSettingsSchema,
  codeFileListSchema,
  codeSearchResultSchema,
  codeSessionSchema,
  codeTerminalSchema,
  codeTestRunSchema,
  codeToolResultSchema,
  codeTreeListingSchema,
  commitCodeRequestSchema,
  createCodeBranchRequestSchema,
  createCodeProjectRequestSchema,
  decideCodeEditRequestSchema,
  reviewCodeHunkRequestSchema,
  actOnCodeSubagentRequestSchema,
  subagentListSchema,
  subagentNodeSchema,
  gitBranchListOutputSchema,
  gitBranchOutputSchema,
  gitCommitOutputSchema,
  gitCommitSchema,
  gitDiffOutputSchema,
  gitStatusOutputSchema,
  openCodeTerminalRequestSchema,
  restoreCodeCheckpointResultSchema,
  sendCodeMessageRequestSchema,
  steerCodeMessageRequestSchema,
  steerCodeMessageResultSchema,
  startCodeSessionRequestSchema,
  startCodeTestRunRequestSchema,
  submitCodeToolResultRequestSchema,
  testCaseSchema,
  testSuiteSchema,
  updateCodeProjectRequestSchema,
  updateCodeSessionRequestSchema,
  writeCodeFileRequestSchema,
  createCodeFolderRequestSchema,
  codeFolderCreatedSchema,
  placeCodeUploadRequestSchema,
  codeUploadPlacedSchema,
} from '../../../src/api/worker/http/code.ts';
import { realtimeEventSchema } from '../../../src/api/worker/http/realtime.ts';
import { messagePartSchema } from '../../../src/api/worker/http/chat.ts';

describe('code schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof planPartSchema>>().toEqualTypeOf<PlanPart>();
    expectTypeOf<z.infer<typeof fileEditPartSchema>>().toEqualTypeOf<FileEditPart>();
    expectTypeOf<z.infer<typeof commandPartSchema>>().toEqualTypeOf<CommandPart>();
    expectTypeOf<z.infer<typeof permissionRequestPartSchema>>().toEqualTypeOf<PermissionRequestPart>();
    expectTypeOf<z.infer<typeof testRunPartSchema>>().toEqualTypeOf<TestRunPart>();
    expectTypeOf<z.infer<typeof checkpointPartSchema>>().toEqualTypeOf<CheckpointPart>();
    expectTypeOf<z.infer<(typeof AGENT_PART_SCHEMAS)[number]>>().toEqualTypeOf<AgentPart>();
    expectTypeOf<z.infer<typeof codeToolCallSchema>>().toEqualTypeOf<CodeToolCall>();
    expectTypeOf<z.infer<typeof codeProjectSettingsSchema>>().toEqualTypeOf<CodeProjectSettings>();
    expectTypeOf<z.infer<typeof codeProjectSettingsPatchSchema>>().toEqualTypeOf<CodeProjectSettingsPatch>();
    expectTypeOf<z.infer<typeof codeProjectSchema>>().toEqualTypeOf<CodeProject>();
    expectTypeOf<z.infer<typeof codeProjectPageSchema>>().toEqualTypeOf<CursorPage<CodeProject>>();
    expectTypeOf<z.infer<typeof createCodeProjectRequestSchema>>().toEqualTypeOf<CreateCodeProjectRequest>();
    expectTypeOf<z.infer<typeof updateCodeProjectRequestSchema>>().toEqualTypeOf<UpdateCodeProjectRequest>();
    expectTypeOf<z.infer<typeof codeTreeListingSchema>>().toEqualTypeOf<CodeTreeListing>();
    expectTypeOf<z.infer<typeof codeFileSchema>>().toEqualTypeOf<CodeFile>();
    expectTypeOf<z.infer<typeof writeCodeFileRequestSchema>>().toEqualTypeOf<WriteCodeFileRequest>();
    expectTypeOf<z.infer<typeof codeFileWrittenSchema>>().toEqualTypeOf<CodeFileWritten>();
    expectTypeOf<z.infer<typeof createCodeFolderRequestSchema>>().toEqualTypeOf<CreateCodeFolderRequest>();
    expectTypeOf<z.infer<typeof codeFolderCreatedSchema>>().toEqualTypeOf<CodeFolderCreated>();
    expectTypeOf<z.infer<typeof placeCodeUploadRequestSchema>>().toEqualTypeOf<PlaceCodeUploadRequest>();
    expectTypeOf<z.infer<typeof codeUploadPlacedSchema>>().toEqualTypeOf<CodeUploadPlaced>();
    expectTypeOf<z.infer<typeof codeSearchResultSchema>>().toEqualTypeOf<CodeSearchResult>();
    expectTypeOf<z.infer<typeof codeFileListSchema>>().toEqualTypeOf<CodeFileList>();
    expectTypeOf<z.infer<typeof gitStatusOutputSchema>>().toEqualTypeOf<GitStatusOutput>();
    expectTypeOf<z.infer<typeof gitDiffOutputSchema>>().toEqualTypeOf<GitDiffOutput>();
    expectTypeOf<z.infer<typeof gitCommitSchema>>().toEqualTypeOf<GitCommit>();
    expectTypeOf<z.infer<typeof gitCommitOutputSchema>>().toEqualTypeOf<GitCommitOutput>();
    expectTypeOf<z.infer<typeof gitBranchOutputSchema>>().toEqualTypeOf<GitBranchOutput>();
    expectTypeOf<z.infer<typeof gitBranchListOutputSchema>>().toEqualTypeOf<GitBranchListOutput>();
    expectTypeOf<z.infer<typeof commitCodeRequestSchema>>().toEqualTypeOf<CommitCodeRequest>();
    expectTypeOf<z.infer<typeof createCodeBranchRequestSchema>>().toEqualTypeOf<CreateCodeBranchRequest>();
    expectTypeOf<z.infer<typeof codeTerminalSchema>>().toEqualTypeOf<CodeTerminal>();
    expectTypeOf<z.infer<typeof openCodeTerminalRequestSchema>>().toEqualTypeOf<OpenCodeTerminalRequest>();
    expectTypeOf<z.infer<typeof testCaseSchema>>().toEqualTypeOf<TestCase>();
    expectTypeOf<z.infer<typeof testSuiteSchema>>().toEqualTypeOf<TestSuite>();
    expectTypeOf<z.infer<typeof codeTestRunSchema>>().toEqualTypeOf<CodeTestRun>();
    expectTypeOf<z.infer<typeof startCodeTestRunRequestSchema>>().toEqualTypeOf<StartCodeTestRunRequest>();
    expectTypeOf<z.infer<typeof codeDiagnosticSchema>>().toEqualTypeOf<CodeDiagnostic>();
    expectTypeOf<z.infer<typeof codeDiagnosticsSchema>>().toEqualTypeOf<CodeDiagnostics>();
    expectTypeOf<z.infer<typeof codeLspResultSchema>>().toEqualTypeOf<CodeLspResult>();
    expectTypeOf<z.infer<typeof codeSessionSchema>>().toEqualTypeOf<CodeSession>();
    expectTypeOf<z.infer<typeof startCodeSessionRequestSchema>>().toEqualTypeOf<StartCodeSessionRequest>();
    expectTypeOf<z.infer<typeof updateCodeSessionRequestSchema>>().toEqualTypeOf<UpdateCodeSessionRequest>();
    expectTypeOf<z.infer<typeof sendCodeMessageRequestSchema>>().toEqualTypeOf<SendCodeMessageRequest>();
    expectTypeOf<z.infer<typeof steerCodeMessageRequestSchema>>().toEqualTypeOf<SteerCodeMessageRequest>();
    expectTypeOf<z.infer<typeof steerCodeMessageResultSchema>>().toEqualTypeOf<SteerCodeMessageResult>();
    expectTypeOf<z.infer<typeof steerPartSchema>>().toEqualTypeOf<SteerPart>();
    expectTypeOf<z.infer<typeof decideCodeEditRequestSchema>>().toEqualTypeOf<DecideCodeEditRequest>();
    expectTypeOf<z.infer<typeof reviewCodeHunkRequestSchema>>().toEqualTypeOf<ReviewCodeHunkRequest>();
    expectTypeOf<z.infer<typeof subagentNodeSchema>>().toEqualTypeOf<SubagentNode>();
    expectTypeOf<z.infer<typeof subagentListSchema>>().toEqualTypeOf<SubagentList>();
    expectTypeOf<z.infer<typeof actOnCodeSubagentRequestSchema>>().toEqualTypeOf<ActOnCodeSubagentRequest>();
    expectTypeOf<z.infer<typeof restoreCodeCheckpointResultSchema>>().toEqualTypeOf<RestoreCodeCheckpointResult>();
    expectTypeOf<z.infer<typeof codeToolResultSchema>>().toEqualTypeOf<CodeToolResult>();
    expectTypeOf<z.infer<typeof submitCodeToolResultRequestSchema>>().toEqualTypeOf<SubmitCodeToolResultRequest>();
    // @gen:schema-types
  });

  it('every agent part type has a schema in the message part union (a renderer registry can rely on the list)', () => {
    const samples: Record<(typeof AGENT_PART_TYPES)[number], AgentPart> = {
      plan: { type: 'plan', id: 'p', todos: [] },
      file_edit: {
        type: 'file_edit',
        id: 'e',
        path: 'a',
        action: 'create',
        baseHash: null,
        hunks: [],
        status: 'pending',
        summary: '',
        resultHash: null,
      },
      command: {
        type: 'command',
        id: 'c',
        command: 'ls',
        cwd: '.',
        streamId: 's',
        status: 'running',
        exitCode: null,
        output: '',
        durationMs: null,
      },
      permission_request: {
        type: 'permission_request',
        id: 'r',
        action: 'execute',
        tool: 'cmd.run',
        target: 'ls',
        cwd: '.',
        sessionRule: 'ls:*',
        options: ['allow_once', 'allow_session', 'deny'],
        status: 'pending',
        decision: null,
      },
      test_run: {
        type: 'test_run',
        id: 't',
        runId: 'r',
        command: 'pnpm test',
        status: 'running',
        summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
        failures: [],
      },
      checkpoint: {
        type: 'checkpoint',
        id: 'k',
        checkpointId: 'cp',
        label: '',
        files: [],
        createdAt: '2026-10-16T00:00:00.000Z',
        restoredAt: null,
      },
      subagent_started: {
        type: 'subagent_started',
        id: 'ss',
        subagents: [
          {
            subagentId: 'a1',
            role: 'explorer',
            title: 'map the server',
            mode: 'plan',
            modelId: null,
            modelReason: null,
            status: 'starting',
          },
        ],
      },
      subagent_result: {
        type: 'subagent_result',
        id: 'sr',
        subagent: {
          subagentId: 'a1',
          role: 'coder',
          title: 'fix it',
          mode: 'auto',
          modelId: 'm',
          modelReason: 'routine task',
          status: 'done',
        },
        summary: 'fixed',
        costUsd: 0.12,
        durationMs: 3000,
      },
      question: {
        type: 'question',
        id: 'q',
        question: 'Which?',
        options: [{ id: 'o1', label: 'A', description: null, recommended: true }],
        multiple: false,
        allowText: true,
        askedBy: { subagentId: 'a1', title: 'fix it' },
        status: 'answered',
        answer: { optionIds: ['o1'], text: null },
      },
      known_unknowns: {
        type: 'known_unknowns',
        id: 'ku',
        items: [{ id: 'u1', kind: 'untested', text: 'Windows paths', path: 'src/a.ts' }],
      },
      plan_step: {
        type: 'plan_step',
        id: 'ps',
        planId: 'pl',
        stepId: 's1',
        title: 'Add the port',
        status: 'in_progress',
        files: ['packages/a.ts'],
        laneId: null,
      },
      review_hunk: {
        type: 'review_hunk',
        id: 'rh',
        path: 'a.ts',
        hunk: { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] },
        by: 'reviewer',
        verdict: 'changes_requested',
        comment: 'why?',
      },
      question_batch: {
        type: 'question_batch',
        id: 'qb',
        questions: [
          {
            id: 'b1',
            question: 'Keep the old endpoint?',
            assumption: 'Assumed yes: kept it behind a flag',
            options: [{ id: 'yes', label: 'Keep it', recommended: true }],
            blocking: false,
            status: 'open',
            answer: null,
            overturned: null,
          },
        ],
        askedBy: null,
        attentionId: null,
      },
      hand_back: {
        type: 'hand_back',
        id: 'hb',
        kind: 'run',
        command: 'pnpm test',
        cwd: null,
        sessionId: 's',
        refusal: { ruleId: 'mode.plan', rule: 'Plan reads and plans; it changes nothing except the plan.' },
        argsHash: 'a'.repeat(64),
        status: 'offered',
        result: null,
        createdAt: '2026-11-16T00:00:00.000Z',
        ranAt: null,
      },
      choice_pick: {
        type: 'choice_pick',
        id: 'cp',
        choiceId: '0b6f5a52-4f7e-4a59-9a3c-2d6f1b9f6e11',
        question: 'Which layout?',
        option: { id: 'o2', title: 'List', description: null },
        optionCount: 2,
        pickedAt: '2026-11-16T10:00:00.000Z',
      },
      model_route: {
        type: 'model_route',
        id: 'mr',
        entryId: 'steady',
        position: 2,
        entries: 4,
        modelId: 'anthropic/claude-sonnet-5-5',
        effort: 'high',
        source: 'router',
        reason: 'router: most coding',
      },
      hub_approval: SAMPLE_HUB_APPROVAL,
      hub_publish: SAMPLE_HUB_PUBLISH,
      steer: {
        type: 'steer',
        id: 's1',
        text: 'Also say BANANA at the end',
        status: 'delivered',
        sentAt: '2026-11-29T05:25:29.000Z',
        afterStep: 2,
        nextReplyId: null,
      },
      peer_message: {
        type: 'peer_message',
        id: 'pm1',
        fromName: 'website-deployment-1a2b3c',
        fromSessionId: '0b6f5a52-4f7e-4a59-9a3c-2d6f1b9f6e12',
        fromTitle: 'Website deployment',
        fromProjectId: '0b6f5a52-4f7e-4a59-9a3c-2d6f1b9f6e13',
        fromProjectName: 'Site',
        text: 'The deploy key moved to vega.',
        sentAt: '2026-11-30T05:25:29.000Z',
        delivery: 'queued',
      },
    };
    for (const type of AGENT_PART_TYPES) expect(messagePartSchema.parse(samples[type])).toEqual(samples[type]);
    expect(messagePartSchema.safeParse({ ...samples.command, status: 'exploded' }).success).toBe(false);
    expect(messagePartSchema.safeParse({ ...samples.question, status: 'maybe' }).success).toBe(false);
    expect(messagePartSchema.safeParse({ ...samples.steer, status: 'lost' }).success).toBe(false);
    expect(messagePartSchema.safeParse({ ...samples.peer_message, delivery: 'later' }).success).toBe(false);
    expect(messagePartSchema.safeParse({ ...samples.hand_back, argsHash: 'not-a-hash' }).success).toBe(false);
    expect(messagePartSchema.safeParse({ ...samples.subagent_started, subagents: [{ subagentId: 'x' }] }).success).toBe(
      false,
    );
  });

  it('code realtime events validate (and a bad one is refused)', () => {
    const output = { type: 'code.output', streamId: 'pty-1', seq: 1, stream: 'pty', data: 'hi' };
    expect(realtimeEventSchema.parse(output)).toEqual(output);
    expect(realtimeEventSchema.safeParse({ ...output, stream: 'video' }).success).toBe(false);
    const lsp = {
      type: 'code.lsp.response',
      requestId: 'r',
      result: { kind: 'definition', locations: [] },
      error: null,
    };
    expect(realtimeEventSchema.parse(lsp)).toEqual(lsp);
  });
});
