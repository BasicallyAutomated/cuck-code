/**
 * W3's contracts (lane cc27): each zod schema infers exactly its contract type (compile time) and round-trips a sample
 * (run time), refusing a malformed one; the runtime's shapes are assignable to the app's where the two meet; and the
 * runtime's pure helpers answer as their contracts say.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  AttentionItem,
  ChoicePickPart,
  DoneDefinition,
  ExternalEngineRun,
  HookRun,
  HookSpec,
  MutationReport,
  QuestionBatchPart,
  QueuedRun,
  ReplayRequest,
  ReplaySummary,
  SpendTripwireEvent,
  SupervisorEvent,
  VerifierVerdict,
} from '../../../src/api/contract/index.ts';
import { attentionItemSchema, questionBatchPartSchema } from '../../../src/api/worker/http/attention.ts';
import {
  doneDefinitionSchema,
  mutationReportSchema,
  verifierVerdictSchema,
} from '../../../src/api/worker/http/done.ts';
import { hookRunSchema, hookSpecSchema } from '../../../src/api/worker/http/hooks.ts';
import { queuedRunSchema } from '../../../src/api/worker/http/queue.ts';
import {
  externalEngineRunSchema,
  replayRequestSchema,
  replaySummarySchema,
} from '../../../src/api/worker/http/runs.ts';
import { spendTripwireEventSchema, supervisorEventSchema } from '../../../src/api/worker/http/supervisor.ts';
import { messagePartSchema } from '../../../src/api/worker/http/chat.ts';
import {
  canMove,
  donePasses,
  HOOK_EVENTS,
  matchRecorded,
  mergeVerdicts,
  nextEscalation,
  overturns,
  tripsSpend,
  type BatchQuestion,
  type ChoicePickPartShape,
  type QuestionBatchPartShape,
  type RecordedToolResult,
} from '../../../packages/agent-runtime/src/index.ts';

const AT = '2026-11-15T12:00:00.000Z';

const batch: QuestionBatchPart = {
  type: 'question_batch',
  id: 'qb1',
  questions: [
    {
      id: 'q1',
      question: 'Rename the endpoint?',
      assumption: 'Assumed no: kept the old name',
      options: [
        { id: 'keep', label: 'Keep it', recommended: true },
        { id: 'rename', label: 'Rename it', recommended: false },
      ],
      blocking: false,
      status: 'answered',
      answer: { optionIds: ['rename'], text: null },
      overturned: { taskId: 'task-9', title: 'Rename the endpoint' },
    },
  ],
  askedBy: { subagentId: 'sub-1', title: 'API pass' },
  attentionId: 'att-1',
};

const run: QueuedRun = {
  id: 'run-1',
  projectId: 'p1',
  work: { kind: 'turn', sessionId: 's1' },
  state: 'parked',
  parked: { kind: 'strict_pool_used_up', poolId: 'pool-1', until: AT },
  priority: 0,
  attempts: 1,
  checkpoint: '7',
  error: null,
  enqueuedAt: AT,
  updatedAt: AT,
};

const definition: DoneDefinition = {
  projectId: 'p1',
  version: 3,
  checks: [
    { kind: 'tests', id: 'unit', command: null, filter: null },
    { kind: 'build', id: 'build', command: 'pnpm build' },
    { kind: 'preview', id: 'page', path: '/', expectStatus: 200, screenshot: true },
    { kind: 'command', id: 'lint', label: 'Lint', command: 'pnpm lint', expectExit: 0 },
    { kind: 'invariants', id: 'rules', invariantIds: [] },
  ],
  required: ['unit', 'build'],
  mutation: { enabled: true, maxMutants: 20, timeoutMs: 120_000 },
  source: 'prover',
  updatedAt: AT,
};

const mutation: MutationReport = {
  planted: 4,
  caught: 3,
  surviving: [
    {
      id: 'm4',
      path: 'src/a.ts',
      line: 12,
      operator: 'flip-comparison',
      caught: false,
      caughtBy: null,
      timedOut: false,
    },
  ],
  provesNothing: ['tests/a.test.ts > adds'],
  skipped: null,
};

const SAMPLES = [
  [questionBatchPartSchema, batch],
  [
    attentionItemSchema,
    {
      id: 'att-1',
      kind: 'question_batch',
      projectId: 'p1',
      source: { kind: 'session', sessionId: 's1' },
      title: 'Two questions from the API pass',
      personId: null,
      partId: 'qb1',
      status: 'open',
      urgency: 'normal',
      createdAt: AT,
      resolvedAt: null,
    } satisfies AttentionItem,
  ],
  [queuedRunSchema, run],
  [doneDefinitionSchema, definition],
  [mutationReportSchema, mutation],
  [
    verifierVerdictSchema,
    {
      taskId: 't1',
      definitionVersion: 3,
      results: [{ checkId: 'unit', kind: 'tests', outcome: 'passed', detail: null, durationMs: 900 }],
      mutation,
      agrees: false,
      at: AT,
    } satisfies VerifierVerdict,
  ],
  [
    supervisorEventSchema,
    {
      id: 'sv1',
      finding: {
        kind: 'looping',
        target: { kind: 'session', sessionId: 's1' },
        evidence: 'fs.edit failed 6 times with edit_no_match',
        source: 'mechanical',
        at: AT,
      },
      action: { kind: 'stronger_model', fromModelId: 'small', toModelId: 'large' },
      health: 'amber',
      at: AT,
    } satisfies SupervisorEvent,
  ],
  [
    spendTripwireEventSchema,
    {
      type: 'spend_tripwire.paused',
      id: 'sp1',
      scope: { kind: 'hub' },
      rateUsdPerHour: 80,
      baselineUsdPerHour: 6,
      factor: 5,
      windowMs: 900_000,
      pausedRuns: 12,
      at: AT,
    } satisfies SpendTripwireEvent,
  ],
  [
    hookSpecSchema,
    {
      id: 'h1',
      event: 'PreToolUse',
      matcher: 'cmd.run',
      command: './hooks/guard',
      timeoutMs: 5000,
      required: true,
    } satisfies HookSpec,
  ],
  [
    hookRunSchema,
    {
      hookId: 'h1',
      event: 'PreToolUse',
      sessionId: 's1',
      verdict: { decision: 'deny', reason: 'no force pushes', context: null },
      outcome: 'ran',
      durationMs: 40,
      at: AT,
    } satisfies HookRun,
  ],
  [
    externalEngineRunSchema,
    {
      sessionId: 's2',
      engine: 'claude-code',
      engineVersion: '2.1.0',
      engineSessionId: 'abc',
      state: 'running',
      reportedCostUsd: 0.42,
      startedAt: AT,
      endedAt: null,
    } satisfies ExternalEngineRun,
  ],
  [
    replayRequestSchema,
    {
      sourceSessionId: 's1',
      untilTurnId: 't3',
      untilStepIndex: 4,
      modelId: 'other',
      prompt: null,
      onUnmatched: 'gap',
    } satisfies ReplayRequest,
  ],
  [
    replaySummarySchema,
    {
      sessionId: 's3',
      sourceSessionId: 's1',
      matched: { exact: 5, sameTool: 1, unmatched: 0 },
      stoppedAt: null,
    } satisfies ReplaySummary,
  ],
] as const;

describe('W3 contract schemas', () => {
  it('infer exactly the contract types', () => {
    expectTypeOf<z.infer<typeof questionBatchPartSchema>>().toEqualTypeOf<QuestionBatchPart>();
    expectTypeOf<z.infer<typeof attentionItemSchema>>().toEqualTypeOf<AttentionItem>();
    expectTypeOf<z.infer<typeof queuedRunSchema>>().toEqualTypeOf<QueuedRun>();
    expectTypeOf<z.infer<typeof doneDefinitionSchema>>().toEqualTypeOf<DoneDefinition>();
    expectTypeOf<z.infer<typeof mutationReportSchema>>().toEqualTypeOf<MutationReport>();
    expectTypeOf<z.infer<typeof verifierVerdictSchema>>().toEqualTypeOf<VerifierVerdict>();
    expectTypeOf<z.infer<typeof supervisorEventSchema>>().toEqualTypeOf<SupervisorEvent>();
    expectTypeOf<z.infer<typeof spendTripwireEventSchema>>().toEqualTypeOf<SpendTripwireEvent>();
    expectTypeOf<z.infer<typeof hookSpecSchema>>().toEqualTypeOf<HookSpec>();
    expectTypeOf<z.infer<typeof hookRunSchema>>().toEqualTypeOf<HookRun>();
    expectTypeOf<z.infer<typeof externalEngineRunSchema>>().toEqualTypeOf<ExternalEngineRun>();
    expectTypeOf<z.infer<typeof replayRequestSchema>>().toEqualTypeOf<ReplayRequest>();
    expectTypeOf<z.infer<typeof replaySummarySchema>>().toEqualTypeOf<ReplaySummary>();
  });

  it('round-trip a sample of each through JSON', () => {
    for (const [schema, sample] of SAMPLES) {
      expect(schema.parse(JSON.parse(JSON.stringify(sample)))).toEqual(sample);
    }
  });

  it('a question_batch is a message part, and a malformed one is refused', () => {
    expect(messagePartSchema.parse(batch)).toEqual(batch);
    expect(messagePartSchema.safeParse({ ...batch, questions: [] }).success).toBe(false);
    const noAssumption = { ...batch, questions: [{ ...batch.questions[0], assumption: '' }] };
    expect(messagePartSchema.safeParse(noAssumption).success).toBe(false);
  });

  it('refuse the shapes each contract rules out', () => {
    expect(queuedRunSchema.safeParse({ ...run, state: 'queued' }).success).toBe(false);
    expect(queuedRunSchema.safeParse({ ...run, parked: null }).success).toBe(false);
    expect(queuedRunSchema.safeParse({ ...run, parked: { kind: 'lunch' } }).success).toBe(false);
    expect(doneDefinitionSchema.safeParse({ ...definition, required: ['nope'] }).success).toBe(false);
    expect(mutationReportSchema.safeParse({ ...mutation, caught: 9 }).success).toBe(false);
    expect(hookSpecSchema.safeParse({ ...SAMPLES[8][1], event: 'OnCommit' }).success).toBe(false);
    expect(replayRequestSchema.safeParse({ ...SAMPLES[11][1], untilStepIndex: null }).success).toBe(false);
  });
});

describe('W3 runtime contracts', () => {
  it("the runtime's question batch is the app's part", () => {
    expectTypeOf<QuestionBatchPartShape>().toExtend<QuestionBatchPart>();
    expectTypeOf<QuestionBatchPart>().toExtend<QuestionBatchPartShape>();
    expectTypeOf<ChoicePickPartShape>().toExtend<ChoicePickPart>();
    expectTypeOf<ChoicePickPart>().toExtend<ChoicePickPartShape>();
  });

  it('an answer overturns an assumption when it is not the recommended option', () => {
    const question = batch.questions[0] as unknown as BatchQuestion;
    expect(overturns(question, { optionIds: ['rename'], text: null })).toBe(true);
    expect(overturns(question, { optionIds: ['keep'], text: null })).toBe(false);
    expect(overturns(question, { optionIds: ['keep'], text: 'and also log it' })).toBe(true);
  });

  it('the queue moves only along its transitions', () => {
    expect(canMove('queued', 'running')).toBe(true);
    expect(canMove('running', 'parked')).toBe(true);
    expect(canMove('parked', 'running')).toBe(false);
    expect(canMove('parked', 'resumed')).toBe(true);
    expect(canMove('done', 'queued')).toBe(false);
  });

  it('done passes only with every required check passed', () => {
    const passed = (checkId: string) => ({
      checkId,
      kind: 'tests' as const,
      outcome: 'passed' as const,
      detail: null,
      durationMs: 1,
    });
    const runtimeDefinition = { ...definition, updatedAt: 0 };
    expect(donePasses(runtimeDefinition, [passed('unit'), passed('build')])).toBe(true);
    expect(donePasses(runtimeDefinition, [passed('unit')])).toBe(false);
  });

  it('the supervisor escalates in order and the spend wire needs a floor and a factor', () => {
    expect(nextEscalation(null)).toBe('nudge');
    expect(nextEscalation('nudge')).toBe('restart_from_checkpoint');
    expect(nextEscalation('pause')).toBe('reassign');
    expect(nextEscalation('reassign')).toBe('reassign');
    expect(tripsSpend(80, 6, 5, 10)).toBe(true);
    expect(tripsSpend(8, 1, 5, 10)).toBe(false);
    expect(tripsSpend(20, 6, 5, 10)).toBe(false);
  });

  it('hook verdicts merge to the strongest, and an event refuses decisions it does not take', () => {
    expect(HOOK_EVENTS).toEqual(['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'UserPromptSubmit']);
    const merged = mergeVerdicts('PreToolUse', [
      { decision: 'allow', reason: null, context: 'a' },
      { decision: 'deny', reason: 'no', context: 'b' },
    ]);
    expect(merged).toEqual({ decision: 'deny', reason: 'no', context: 'a\n\nb' });
    expect(mergeVerdicts('SessionStart', [{ decision: 'deny', reason: 'x', context: null }]).decision).toBe('continue');
    expect(mergeVerdicts('Stop', []).decision).toBe('continue');
  });

  it('a replay matches recordings by position and tool', () => {
    const recorded: RecordedToolResult = {
      sessionId: 's1',
      turnId: 't1',
      stepIndex: 1,
      call: { id: 'c1', name: 'fs.read', input: { path: 'a' } },
      outcome: { ok: true, value: 'x' },
      durationMs: 3,
    };
    expect(matchRecorded([recorded], { id: 'n', name: 'fs.read', input: { path: 'a' } }, 0).match).toBe('exact');
    expect(matchRecorded([recorded], { id: 'n', name: 'fs.read', input: { path: 'b' } }, 0).match).toBe('same-tool');
    expect(matchRecorded([recorded], { id: 'n', name: 'cmd.run', input: {} }, 0).match).toBe('unmatched');
    expect(matchRecorded([recorded], { id: 'n', name: 'fs.read', input: {} }, 1).recorded).toBeNull();
  });

  it('an exact match does not depend on the key order of the input (A5.13)', () => {
    const recorded: RecordedToolResult = {
      sessionId: 's1',
      turnId: 't1',
      stepIndex: 0,
      call: { id: 'c1', name: 'fs.edit', input: { path: 'a', opts: { x: 1, y: [{ b: 2, a: 1 }] } } },
      outcome: { ok: true, value: 'x' },
      durationMs: 3,
    };
    const reordered = { opts: { y: [{ a: 1, b: 2 }], x: 1 }, path: 'a' };
    expect(matchRecorded([recorded], { id: 'n', name: 'fs.edit', input: reordered }, 0).match).toBe('exact');
    // A real difference is still not exact, and an array's order still counts.
    const other = { path: 'a', opts: { x: 1, y: [{ a: 1, b: 3 }] } };
    expect(matchRecorded([recorded], { id: 'n', name: 'fs.edit', input: other }, 0).match).toBe('same-tool');
  });
});
