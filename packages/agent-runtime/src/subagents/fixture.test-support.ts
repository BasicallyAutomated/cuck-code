/**
 * The crew tests' fixture: a real runtime (`createRuntime`) over fake ports, its model port metered, a model that
 * answers per session from a behaviour the test names, and the crew with its two tools offered. Nothing here talks
 * to a vendor or a machine.
 */
import { createRuntime, type RuntimeOptions } from '../runtime.ts';
import { CODE_PROFILE } from '../profiles/code.ts';
import type { GitPort, ModelEvent, ModelPort, ModelRequest, Worktree } from '../ports.ts';
import { countingIds, done, fakePorts, memorySessionStore } from '../testing/index.ts';
import { defineTool, defineToolSet, type StandardSchemaV1, type ToolSet } from '../tools/types.ts';
import type { AgentSession, Clock, Mode, ModeCeiling, SubagentSpec } from '../index.ts';
import { createCrew, type Crew, type CrewOptions } from './crew.ts';
import { createSpendMeter, sessionOfContext, type PriceCall } from './meter.ts';
import type { LadderRouting } from './ladder.ts';
import type { SkillSource } from '../skills/library.ts';
import { subagentToolSet, type ClaudeSubagents, type PersonWrote, type WorkerTools } from './tools.ts';
import { withParentDecides } from './worker.ts';
import type { AskedBy, CrewAskPerson } from './types.ts';

export const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };

/** What the model says on a session's n-th call (1-based), given what it was sent. */
export type Behaviour = (call: number, request: ModelRequest, session: AgentSession) => readonly ModelEvent[];

export const say = (text: string): readonly ModelEvent[] => [
  { type: 'text.delta', text },
  done('end_turn', 'test-model'),
];
export const callTool = (name: string, input: unknown, id = `call-${name}`): readonly ModelEvent[] => [
  { type: 'tool_use', id, name, input },
  { ...done('tool_use', 'test-model') },
];

/** The last tool result's JSON in a request (what `start_subagent` answered, say). */
export function lastResult(request: ModelRequest): unknown {
  for (const message of [...request.messages].reverse()) {
    for (const content of [...message.content].reverse()) {
      if (content.type === 'tool_result') return JSON.parse(content.content) as unknown;
    }
  }
  return null;
}

const anyObject: StandardSchemaV1<Record<string, unknown>> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) =>
      typeof value === 'object' && value !== null
        ? { value: value as Record<string, unknown> }
        : { issues: [{ message: 'object' }] },
  },
};

/** One edit tool in the `files` folder: what a subagent in `ask` mode has to ask about. */
const editTool = defineToolSet('files', () => [
  defineTool<StandardSchemaV1<Record<string, unknown>>, string>({
    name: 'edit_for_test',
    description: 'test edit',
    input: anyObject,
    inputJsonSchema: {},
    readOnly: false,
    effect: 'edit',
    tier: 1,
    target: (input) => (typeof input['path'] === 'string' ? input['path'] : ''),
    execute: () => Promise.resolve({ ok: true, value: 'written' }),
  }),
]);

export interface Fixture {
  readonly crew: Crew;
  readonly root: AgentSession;
  readonly meter: ReturnType<typeof createSpendMeter>;
  readonly asked: AskedBy[];
  readonly worktrees: { readonly branch: string; readonly base: string }[];
  readonly sessions: ReturnType<typeof memorySessionStore>;
  readonly runRoot: (input: string) => ReturnType<ReturnType<typeof createRuntime>['runTurn']>;
}

export interface FixtureOptions {
  readonly behaviour: Behaviour;
  /** A subagent's calls as a stream of the test's own (one that never answers, say); the root keeps `behaviour`. */
  readonly stream?: (request: ModelRequest, session: AgentSession) => AsyncIterable<ModelEvent>;
  readonly limit: number | null;
  readonly rootMode?: Mode;
  readonly price?: PriceCall;
  readonly clock?: Clock;
  readonly git?: boolean;
  /** Model latency per call in ms (real time), so concurrent subagents overlap. */
  readonly delayMs?: number;
  readonly answer?: CrewAskPerson;
  /** More tool folders the sessions are offered (a tool that blocks until a test releases it, say). */
  readonly toolSets?: readonly ToolSet[];
  /** The crew's `explainModel` (A2.33: the server feeds it from the routing record). */
  readonly explainModel?: CrewOptions['explainModel'];
  /** The runtime's per-session tier (A2.32's router). */
  readonly tier?: RuntimeOptions['tier'];
  /** The routing ladder (A2.39): the crew's, and the runtime's tier and model choice from it. */
  readonly ladder?: LadderRouting;
  /** Parent by request: offers `model`, `escalate` and `message_subagent` with this resolver. */
  readonly workers?: WorkerTools;
  /** Claude Code subagents: offers `start_subagent`'s `claudeCode` on this account. */
  readonly claude?: ClaudeSubagents;
  /** The crew's Frontier-call cap (a number, or read live); default the escalation chart's. */
  readonly frontierCap?: CrewOptions['frontierCap'];
  /** The session's skills library (A5.1). */
  readonly skills?: SkillSource;
  /** A worker's step boundary hands it its parent's messages sent while it ran (`Crew.inbox`), as a host wires it. */
  readonly parentMessages?: boolean;
  /** wait_for_subagent's way to learn the person wrote to the session (it then returns early). */
  readonly personWrote?: PersonWrote;
  /** Children in another project: the crew's port, given the fixture's ports (its sessions and metered model). */
  readonly projects?: (ports: Parameters<typeof createRuntime>[0]) => NonNullable<CrewOptions['projects']>;
  /** Workers' own lanes: the crew's port, given the fixture's runtime. */
  readonly lanes?: (runtime: ReturnType<typeof createRuntime>) => NonNullable<CrewOptions['lanes']>;
}

export async function fixture(options: FixtureOptions): Promise<Fixture> {
  const newId = countingIds('s');
  const base = fakePorts({
    model: {
      stream: () => {
        throw new Error('the fixture model is set below');
      },
    },
    newId,
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  const sessions = memorySessionStore(newId, base.clock);
  const calls = new Map<string, number>();
  const model: ModelPort = {
    async *stream(request) {
      const id = sessionOfContext(request.ledger);
      const session = await sessions.getSession(id);
      if (session === null) throw new Error(`no session ${id}`);
      const n = (calls.get(id) ?? 0) + 1;
      calls.set(id, n);
      if ((options.delayMs ?? 0) > 0) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      if (options.stream !== undefined && session.parentId !== null) {
        yield* options.stream(request, session);
        return;
      }
      for (const event of options.behaviour(n, request, session)) yield event;
    },
  };
  const meter = createSpendMeter({ price: options.price ?? (() => 0.01) });
  const worktrees: { branch: string; base: string }[] = [];
  const git: GitPort = {
    addWorktree: ({ branch, base: from }) => {
      worktrees.push({ branch, base: from });
      const tree: Worktree = { path: `/trees/${branch}`, branch, head: 'abc1234' };
      return Promise.resolve(tree);
    },
    removeWorktree: () => Promise.resolve(),
    listWorktrees: () => Promise.resolve([]),
    commit: () => Promise.resolve({ sha: 'abc1234' }),
    aheadBehind: () => Promise.resolve({ ahead: 0, behind: 0 }),
  };
  let crew: Crew | null = null;
  const ports = { ...base, sessions, model: meter.wrap(model), git: options.git === false ? null : git };
  const runtime = createRuntime(ports, CODE_PROFILE, {
    jsonSchemaOf: () => ({}),
    ...(options.skills === undefined ? {} : { skills: options.skills }),
    ...(options.parentMessages === true
      ? { boundary: (session: AgentSession) => Promise.resolve(crew?.inbox(session.id) ?? []) }
      : {}),
    ...(options.tier === undefined ? {} : { tier: options.tier }),
    // As a host wires it: a parent-decided worker's tier and model first (./worker.ts), then the ladder's.
    ...(options.ladder === undefined
      ? options.workers === undefined
        ? {}
        : withParentDecides({ tier: options.tier ?? (() => null) })
      : withParentDecides({
          tier: (session: AgentSession) => options.ladder?.tier(session) ?? null,
          modelChoice: (session: AgentSession) =>
            options.ladder?.modelChoice(session) ?? { modelId: null, effort: null },
        })),
    extraToolSets: [
      subagentToolSet(
        (id) => (crew?.has(id) === true ? crew : null),
        null,
        options.workers ?? null,
        options.claude ?? null,
        options.personWrote ?? null,
      ),
      editTool,
      ...(options.toolSets ?? []),
    ],
  });
  const root = await runtime.createSession({
    projectId: 'p1',
    title: 'root',
    mode: options.rootMode ?? 'bypass',
    ceiling: CEILING,
  });
  const asked: AskedBy[] = [];
  crew = createCrew({
    runtime,
    sessions,
    meter,
    clock: ports.clock,
    git: ports.git,
    root,
    limit: options.limit,
    ...(options.explainModel === undefined ? {} : { explainModel: options.explainModel }),
    ...(options.ladder === undefined ? {} : { ladder: options.ladder }),
    ...(options.frontierCap === undefined ? {} : { frontierCap: options.frontierCap }),
    ...(options.projects === undefined ? {} : { projects: options.projects(ports) }),
    ...(options.lanes === undefined ? {} : { lanes: options.lanes(runtime) }),
    askPerson:
      options.answer ??
      ((by) => {
        asked.push(by);
        return Promise.resolve('allow_once');
      }),
  });
  const io = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once' as const) };
  return {
    crew,
    root,
    meter,
    asked,
    worktrees,
    sessions,
    runRoot: (input) => runtime.runTurn(root.id, input, io, new AbortController().signal),
  };
}

export function spec(overrides: Partial<SubagentSpec> = {}): SubagentSpec {
  return {
    role: 'coder',
    title: 'a task',
    task: 'do it',
    mode: 'bypass',
    budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
    lane: null,
    tier: null,
    ...overrides,
  };
}
