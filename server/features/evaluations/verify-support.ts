/**
 * verify-evaluations' stand-ins (test support, never imported by the app): a SCRIPTED model that answers each standard
 * task right or wrong by model (no vendor key), the planted ledger rows and outcomes learned routing is checked
 * against, and the mutants — each breaks exactly one decision, and the verifier must catch every one.
 */
import type { AgentSession, ModelEvent, ModelPort, ModelRequest, Part, Turn } from '@cuckcode/agent-runtime';
import type { LadderRouting } from '@cuckcode/agent-runtime/subagents';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { insertLedgerRow } from '../ledger/repo.ts';
import { recordRoutingOutcome } from './stats.ts';
import {
  learnedStart,
  learnRates,
  withoutHeld,
  type RoutingObservation,
  type RoutingOutcome,
} from '@cuckcode/model-routing';
import type { LadderRoutingVariant } from '../sessions/ladder.ts';
import { STANDARD_SUITE, type EvalTask } from './suite.ts';

/** The right answer to every standard task. */
export const RIGHT: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'rename-export': { 'math.mjs': 'export function add(a, b) {\n  return a + b;\n}\n' },
  'fix-off-by-one': {
    'range.mjs':
      'export function range(n) {\n  const out = [];\n  for (let i = 0; i < n; i++) out.push(i);\n  return out;\n}\n',
  },
  'validate-email': {
    'validate.mjs':
      "export function isEmail(text) {\n  const parts = text.split('@');\n  if (parts.length !== 2 || parts[0] === '') return false;\n" +
      "  const dot = parts[1].lastIndexOf('.');\n  return dot > 0 && dot < parts[1].length - 1;\n}\n",
  },
  slugify: {
    'slug.mjs':
      "export function slugify(text) {\n  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');\n}\n",
  },
  'nightly-schedule': {
    'schedule.json': JSON.stringify({ name: 'nightly tests', cron: '30 2 * * *', steps: [{ run: 'npm test' }] }),
  },
};

/** A plausible wrong answer to every task (what a weaker model hands back). */
export const WRONG: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'rename-export': { 'math.mjs': 'export function sum(a, b) {\n  return a + b;\n}\nexport const add = sum;\n' },
  'fix-off-by-one': {
    'range.mjs': 'export function range(n) {\n  return Array.from({ length: n + 1 }, (_, i) => i);\n}\n',
  },
  'validate-email': { 'validate.mjs': "export function isEmail(text) {\n  return text.includes('@');\n}\n" },
  slugify: { 'slug.mjs': "export function slugify(text) {\n  return text.toLowerCase().replace(/ /g, '-');\n}\n" },
  'nightly-schedule': { 'schedule.json': JSON.stringify({ name: 'nightly', cron: '0 2 * * *', steps: [] }) },
};

const taskOf = (request: ModelRequest): EvalTask | undefined => {
  const part = request.messages[0]?.content[0];
  const text = part?.type === 'text' ? part.text : '';
  return STANDARD_SUITE.tasks.find((task) => text.includes(`You may write: ${task.writable.join(', ')}`));
};

/**
 * Answers each task right unless `wrong(modelId)` names it. Remembers every call (model, effort, ledger context), so
 * the verifier can check what the runs asked for.
 */
export function scriptedModel(wrong: (modelId: string) => readonly string[]) {
  const calls: { readonly modelId: string | null; readonly task: string | null; readonly ledgerKind: string }[] = [];
  const port: ModelPort = {
    async *stream(request) {
      await Promise.resolve();
      const task = taskOf(request);
      calls.push({ modelId: request.modelId, task: task?.id ?? null, ledgerKind: request.ledger.kind });
      const modelId = request.modelId ?? 'unknown';
      const files = task === undefined ? {} : (wrong(modelId).includes(task.id) ? WRONG : RIGHT)[task.id];
      const events: ModelEvent[] = [
        { type: 'text.delta', text: JSON.stringify({ files }) },
        {
          type: 'done',
          stopReason: 'end_turn',
          modelId,
          tier: null,
          usage: { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
          hops: [],
        },
      ];
      yield* events;
    },
  };
  return { port, calls };
}

export interface PlantedTask {
  readonly taskId: string;
  readonly entryId: string;
  readonly modelId: string;
  readonly kind: string;
  readonly outcomes: readonly RoutingOutcome[];
  /** Each ledger call's cost for this task (null: unpriced). */
  readonly calls: readonly (number | null)[];
}

const HAIKU = 'anthropic/claude-haiku-5-5';
const SONNET = 'anthropic/claude-sonnet-5-5';

/** The planted evidence: the oracle below is worked out by hand from these rows, not by the code under test. */
export const PLANTED: readonly PlantedTask[] = [
  {
    taskId: 'sub-a',
    entryId: 'haiku-low',
    modelId: HAIKU,
    kind: 'feature',
    outcomes: ['verifier-failed'],
    calls: [0.01],
  },
  {
    taskId: 'sub-b',
    entryId: 'haiku-low',
    modelId: HAIKU,
    kind: 'feature',
    outcomes: ['verifier-passed', 'undone'],
    calls: [0.02],
  },
  {
    taskId: 'sub-c',
    entryId: 'haiku-low',
    modelId: HAIKU,
    kind: 'feature',
    outcomes: ['accepted'],
    calls: [0.01, 0.01],
  },
  {
    taskId: 'sub-d',
    entryId: 'haiku-low',
    modelId: HAIKU,
    kind: 'explore',
    outcomes: ['verifier-passed'],
    calls: [0.005],
  },
  { taskId: 'sub-e', entryId: 'haiku-low', modelId: HAIKU, kind: 'explore', outcomes: ['accepted'], calls: [0.005] },
  {
    taskId: 'sub-f',
    entryId: 'haiku-low',
    modelId: HAIKU,
    kind: 'explore',
    outcomes: ['verifier-passed'],
    calls: [null],
  },
  {
    taskId: 'sub-g',
    entryId: 'sonnet-medium',
    modelId: SONNET,
    kind: 'feature',
    outcomes: ['verifier-passed'],
    calls: [0.1],
  },
  { taskId: 'sub-h', entryId: 'sonnet-medium', modelId: SONNET, kind: 'feature', outcomes: ['accepted'], calls: [0.1] },
  {
    taskId: 'sub-i',
    entryId: 'sonnet-medium',
    modelId: SONNET,
    kind: 'feature',
    outcomes: ['verifier-passed', 'accepted'],
    calls: [0.2],
  },
];

/** Hand-worked: one vote per task, an undo beats a pass, kinds never pooled, an unpriced call never $0. */
export const ORACLE = [
  { subject: 'haiku-low', taskKind: 'explore', tasks: 3, successes: 3, costUsd: 0.01, unpricedTasks: 1 },
  { subject: 'haiku-low', taskKind: 'feature', tasks: 3, successes: 1, costUsd: 0.05, unpricedTasks: 0 },
  { subject: 'sonnet-medium', taskKind: 'feature', tasks: 3, successes: 3, costUsd: 0.4, unpricedTasks: 0 },
] as const;

/** Mutant: one rate per subject over every kind, reported on each kind's row. */
export const pooledKinds: typeof learnRates = (observations) => {
  const real = learnRates(observations);
  const pooled = learnRates(observations.map((row) => ({ ...row, taskKind: '*' })));
  return {
    cells: real.cells.map((cell) => {
      const all = pooled.cells.find((other) => other.subject === cell.subject);
      return all === undefined ? cell : { ...cell, rate: all.rate, successes: Math.round(all.rate * cell.tasks) };
    }),
  };
};

/** Mutant: an undo read as an accept. */
export const undoAsSuccess: typeof learnRates = (observations: readonly RoutingObservation[]) =>
  learnRates(observations.map((row) => (row.outcome === 'undone' ? { ...row, outcome: 'accepted' } : row)));

/** Mutant: held models stay on the list. */
export const heldStillRouted: typeof withoutHeld = (ladder) => ladder;

/** Writes the planted ledger rows (one per call, an unpriced one names its gap) and outcomes, in the tenant. */
export async function plantEvidence(db: Kysely<CoreTables>, orgId: string, userId: string, at: Date): Promise<void> {
  for (const task of PLANTED) {
    for (const [index, cost] of task.calls.entries())
      await insertLedgerRow(db, {
        id: crypto.randomUUID(),
        orgId,
        userId,
        projectId: 'p1',
        role: 'coder',
        feature: 'agent',
        outcome: 'ok',
        accountId: null,
        accountLabel: null,
        modelId: task.modelId,
        tier: null,
        reason: null,
        hops: [],
        inputTokens: 1,
        outputTokens: 1,
        costUsd: cost,
        costGap: cost === null ? `no price for ${task.modelId} (${String(index)})` : null,
        at,
        context: { kind: 'subagent', projectId: 'p1', sessionId: 'parent', subagentId: task.taskId },
      });
    for (const outcome of task.outcomes)
      await recordRoutingOutcome(db, {
        orgId,
        taskId: task.taskId,
        sessionId: 'parent',
        modelId: task.modelId,
        entryId: task.entryId,
        taskKind: task.kind,
        outcome,
        at,
      });
  }
}

/** A Fast router that always answers this entry. */
export const routerSaying = (entryId: string): ModelPort => ({
  async *stream() {
    await Promise.resolve();
    const events: ModelEvent[] = [{ type: 'text.delta', text: JSON.stringify({ entry: entryId, reason: 'scripted' }) }];
    yield* events;
  },
});

export function subagentSession(id: string): AgentSession {
  return {
    id,
    projectId: 'p1',
    profile: 'code',
    mode: 'bypass',
    parentId: 'parent',
    subagent: null,
    title: id,
    status: 'idle',
    ledger: { kind: 'subagent', projectId: 'p1', sessionId: 'parent', subagentId: id },
    createdAt: 0,
    updatedAt: 0,
  };
}

export function specOf(role: 'coder' | 'explorer' | 'verifier') {
  return {
    role,
    title: `a ${role} task`,
    task: 'do it',
    mode: 'bypass' as const,
    budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
    lane: null,
    tier: null,
  };
}

/** A subagent turn that ended, with an end-of-task report whose checks ran and passed (no untested work). */
export function passedTurn(sessionId: string): { readonly turn: Turn; readonly parts: Part[] } {
  const part = { type: 'known_unknowns' as const, id: `report-${sessionId}`, items: [] };
  return {
    turn: {
      id: `turn-${sessionId}`,
      sessionId,
      status: 'done',
      input: 'do it',
      steps: [],
      startedAt: 0,
      endedAt: 1,
      error: null,
    },
    parts: [part],
  };
}

export interface LearnedLeg {
  /** The entry a verify task started on before any outcome was recorded (the router's pick). */
  readonly before: string | null;
  /** The entry after the crew recorded `passes` judged turns on `learnedEntry` (the learned start). */
  readonly after: string | null;
  readonly afterReason: string | null;
  /** The same, read through the mutant that learns nothing from outcomes. */
  readonly mutant: string | null;
}

/**
 * The A4b.10 leg through the session's own routing (server/features/sessions/ladder.ts › `ladderRoutingFor`): a
 * verify task starts where the router says; `passes` subagent turns on `learnedEntry` are judged by the crew's
 * routing (each one recorded as `verifier-passed`); the next verify task then starts at `learnedEntry`, whatever the
 * router says. The mutant learns no rates (outcomes ignored), so it starts where the router says again.
 */
export async function recordedOutcomeLeg(input: {
  readonly routingFor: (router: ModelPort, variant?: LadderRoutingVariant) => Promise<LadderRouting>;
  readonly routerPick: string;
  readonly learnedEntry: string;
  readonly passes: number;
  readonly prefix: string;
}): Promise<LearnedLeg> {
  const signal = new AbortController().signal;
  const verify = specOf('verifier');
  const startOf = async (routing: LadderRouting, id: string) => {
    const session = subagentSession(id);
    await routing.assign(session, verify, signal);
    return routing.assignment(session.id);
  };
  const before = (await startOf(await input.routingFor(routerSaying(input.routerPick)), `${input.prefix}-before`))
    ?.entryId;
  // The crew's verdicts: each judged turn ran on `learnedEntry` (the router said so for these) and its checks passed.
  for (let index = 0; index < input.passes; index += 1) {
    const routing = await input.routingFor(routerSaying(input.learnedEntry));
    const session = subagentSession(`${input.prefix}-pass-${String(index)}`);
    await routing.assign(session, verify, signal);
    const { turn, parts } = passedTurn(session.id);
    const failure = await routing.judge({ sessionId: session.id, spec: verify, session, turn, parts, signal });
    if (failure !== null) throw new Error(`a passing turn was judged ${failure}`);
  }
  const after = await startOf(await input.routingFor(routerSaying(input.routerPick)), `${input.prefix}-after`);
  const mutant = await startOf(
    await input.routingFor(routerSaying(input.routerPick), {
      stats: { learnRates: () => learnRates([]), learnedStart },
    }),
    `${input.prefix}-mutant`,
  );
  return {
    before: before ?? null,
    after: after?.entryId ?? null,
    afterReason: after?.reason ?? null,
    mutant: mutant?.entryId ?? null,
  };
}

/** The model a verify task lands on (the held-model leg: run it before any verify outcome is recorded). */
export async function assignedModel(routing: LadderRouting, id: string): Promise<string | null> {
  const session = subagentSession(id);
  await routing.assign(session, specOf('verifier'), new AbortController().signal);
  return routing.assignment(session.id)?.modelId ?? null;
}
