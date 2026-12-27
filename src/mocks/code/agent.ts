/**
 * The mock coding agent: a deterministic stand-in for an LLM agent loop, playing the scenarios in ./script.ts over
 * the tool-host protocol. Environment-neutral (no worker or Node globals): MockBackend runs it in api.worker for the
 * app, and in Node for the SDK's mock transport (the CLI's `--mock`).
 *
 * It only speaks through `AgentTurnIo`: text (streamed as deltas), parts (appended or updated in place), tool calls
 * (to the session's tool host — the in-memory sandbox for server-hosted sessions, a `tool.request` to the client
 * otherwise), permission checks and edit decisions (the session asks the user), and live command output. The host
 * enforces the security model; the agent just reacts to what it answers (a denied call ends the turn politely).
 */
import type {
  AgentPart,
  CodeToolHostKind,
  CodeToolset,
  CommandPart,
  FileEditHunk,
  FileEditPart,
  MessagePart,
  PermissionMode,
  PlanPart,
  PlanStepPart,
  PlanTodoStatus,
  TestRunPart,
} from '../../api/contract/index.ts';
import { applyHunks, diffHunks } from '../../../packages/tool-host/src/lib/diff.ts';
import type {
  CallEvent,
  TestRunOutput,
  ToolInput,
  ToolName,
  ToolResult,
} from '../../../packages/tool-host/src/protocol/tools.ts';
import { CHAT_PANELS, SHOW_PANEL } from '@cuckcode/agent-runtime/panels';
import { AGENT_SCRIPT, SCENARIO_KEYWORDS, type AgentScenarioId, type ScriptEdit } from './script.ts';
import { SAMPLE_TEST_COMMAND } from './sample-project.ts';
import { crewTurn, type CrewTurnIo } from './crew-turn.ts';
import { parentTurn } from './parent-turn.ts';

/** Command and test output a card keeps (the tail). */
export const OUTPUT_TAIL_CHARS = 8_192;

export interface AgentToolOptions {
  /** In process only (server-hosted sessions): the user already consented to exactly this call. */
  readonly grant?: boolean;
  readonly onEvent?: (event: CallEvent) => void;
}

export interface AgentTurnIo {
  readonly toolHost: CodeToolHostKind;
  readonly toolsets: ReadonlySet<CodeToolset>;
  /** The session's permission mode now (it may change mid-turn). */
  mode(): PermissionMode;
  /** Streams text (deltas). */
  say(text: string): Promise<void>;
  /** Appends a part; answers its index. */
  part(part: MessagePart): Promise<number>;
  /** Replaces the part at `index` (a status change). */
  update(index: number, part: MessagePart): Promise<void>;
  /** Server-hosted, `ask` mode: waits until the user decided on the pending edit; answers it decided. */
  awaitEdit(index: number, part: FileEditPart): Promise<FileEditPart>;
  /**
   * Server-hosted: asks the session's permission gate before a command runs (a `permission_request` part when it
   * asks); answers whether it may run. Client-hosted sessions answer true: the client's own host asks.
   */
  authorize(tool: 'cmd.run' | 'test.run', command: string): Promise<boolean>;
  call<T extends ToolName>(tool: T, input: ToolInput<T>, options?: AgentToolOptions): Promise<ToolResult<T>>;
  /** Live output of a command (realtime `code.output`). */
  output(streamId: string, stream: 'stdout' | 'stderr', data: string): void;
  newId(): string;
  /** ISO timestamp. */
  now(): string;
  /** The crew scenario's hooks (A2.7): absent where the session runs no subagents (it then says so). */
  readonly crew?: CrewTurnIo;
}

export function pickScenario(message: string): AgentScenarioId {
  const text = message.toLowerCase();
  return SCENARIO_KEYWORDS.find((entry) => entry.all.every((word) => text.includes(word)))?.id ?? 'fallback';
}

const tail = (text: string): string => (text.length > OUTPUT_TAIL_CHARS ? text.slice(-OUTPUT_TAIL_CHARS) : text);

/** One turn's helpers over the io. */
class Turn {
  readonly io: AgentTurnIo;
  #plan: { index: number; part: PlanPart } | null = null;

  constructor(io: AgentTurnIo) {
    this.io = io;
  }

  async plan(todos: readonly string[]): Promise<void> {
    const part: PlanPart = {
      type: 'plan',
      id: this.io.newId(),
      todos: todos.map((content, index) => ({
        id: this.io.newId(),
        content,
        status: index === 0 ? 'in_progress' : 'pending',
      })),
    };
    this.#plan = { index: await this.io.part(part), part };
  }

  /** Marks todos before `index` completed and `index` in progress (`index` = length: all done). */
  async progress(index: number): Promise<void> {
    if (!this.#plan) return;
    const status = (at: number): PlanTodoStatus =>
      at < index ? 'completed' : at === index ? 'in_progress' : 'pending';
    const part: PlanPart = {
      ...this.#plan.part,
      todos: this.#plan.part.todos.map((todo, at) => ({ ...todo, status: status(at) })),
    };
    this.#plan = { index: this.#plan.index, part };
    await this.io.update(this.#plan.index, part);
  }

  /** Reads a file as the model would (a tool call and its one-line result); null when it failed. */
  async read(path: string): Promise<{ readonly content: string; readonly etag: string } | null> {
    const id = this.io.newId();
    await this.io.part({ type: 'tool_call', id, name: 'fs.read', input: JSON.stringify({ path }) });
    const result = await this.io.call('fs.read', { path });
    await this.io.part({
      type: 'tool_result',
      toolCallId: id,
      output: result.ok
        ? AGENT_SCRIPT.readResult(path, result.output.totalLines)
        : AGENT_SCRIPT.readFailed(path, result.error.code),
      isError: !result.ok,
    });
    return result.ok ? { content: result.output.content, etag: result.output.etag } : null;
  }

  /** Snapshots the files about to change (restoring it undoes the turn's edits). */
  async checkpoint(label: string, edits: readonly ScriptEdit[]): Promise<void> {
    const paths = [...new Set(edits.map((edit) => edit.path))];
    const result = await this.io.call('checkpoint.create', { label, paths });
    if (!result.ok) return;
    await this.io.part({
      type: 'checkpoint',
      id: this.io.newId(),
      checkpointId: result.output.checkpointId,
      label,
      files: result.output.files.map((file) => file.path),
      createdAt: this.io.now(),
      restoredAt: null,
    });
  }

  /**
   * Proposes and (when allowed) applies one edit. Server-hosted in `ask` mode it waits for the user's per-hunk
   * decision and writes only the accepted hunks; otherwise it asks the host to apply it (whose gate decides).
   * Answers whether anything was applied.
   */
  async edit(edit: ScriptEdit): Promise<boolean> {
    const current = await this.io.call('fs.read', { path: edit.path });
    if (!current.ok) return false;
    const before = current.output.content;
    const after = before.replace(edit.oldText, edit.newText);
    const hunks: FileEditHunk[] = diffHunks(before, after).map((hunk, index) => ({
      ...hunk,
      index,
      decision: 'pending',
    }));
    const proposed: FileEditPart = {
      type: 'file_edit',
      id: this.io.newId(),
      path: edit.path,
      action: 'modify',
      baseHash: current.output.etag,
      hunks,
      status: 'pending',
      summary: edit.summary,
      resultHash: null,
    };
    const index = await this.io.part(proposed);
    const decide = (decision: 'accepted' | 'rejected'): FileEditHunk[] => hunks.map((hunk) => ({ ...hunk, decision }));
    if (this.io.toolHost === 'server' && this.io.mode() === 'ask') {
      const decided = await this.io.awaitEdit(index, proposed);
      const accepted = decided.hunks.filter((hunk) => hunk.decision === 'accepted');
      if (accepted.length === 0) {
        await this.io.update(index, { ...decided, status: 'rejected' });
        return false;
      }
      const content = applyHunks(before, accepted) ?? before;
      const written = await this.io.call(
        'fs.write',
        { path: edit.path, content, baseEtag: current.output.etag },
        { grant: true },
      );
      await this.io.update(index, {
        ...decided,
        status: written.ok ? 'applied' : 'rejected',
        resultHash: written.ok ? written.output.etag : null,
      });
      return written.ok;
    }
    const applied = await this.io.call('fs.edit', {
      path: edit.path,
      baseEtag: current.output.etag,
      edits: [{ oldText: edit.oldText, newText: edit.newText }],
    });
    await this.io.update(index, {
      ...proposed,
      hunks: decide(applied.ok ? 'accepted' : 'rejected'),
      status: applied.ok ? 'applied' : 'rejected',
      resultHash: applied.ok ? applied.output.etag : null,
    });
    return applied.ok;
  }

  /** Runs a command or the tests with a command card (and a test-run card). Null: not allowed. */
  async run(
    kind: 'command' | 'tests',
    command: string,
  ): Promise<{ readonly exitCode: number | null; readonly report: TestRunOutput | null } | null> {
    const tool = kind === 'tests' ? 'test.run' : 'cmd.run';
    if (!(await this.io.authorize(tool, command))) return null;
    const streamId = this.io.newId();
    const started = Date.parse(this.io.now());
    let commandPart: CommandPart = {
      type: 'command',
      id: this.io.newId(),
      command,
      cwd: '.',
      streamId,
      status: 'running',
      exitCode: null,
      output: '',
      durationMs: null,
    };
    const commandIndex = await this.io.part(commandPart);
    let testPart: TestRunPart | null = null;
    let testIndex = -1;
    if (kind === 'tests') {
      testPart = {
        type: 'test_run',
        id: this.io.newId(),
        runId: streamId,
        command,
        status: 'running',
        summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
        failures: [],
      };
      testIndex = await this.io.part(testPart);
    }
    let output = '';
    const onEvent = (event: CallEvent): void => {
      if (event.kind !== 'output') return;
      output = tail(output + event.data);
      this.io.output(streamId, event.stream, event.data);
    };
    const options: AgentToolOptions = { grant: this.io.toolHost === 'server', onEvent };
    const result =
      kind === 'tests'
        ? await this.io.call('test.run', {}, options)
        : await this.io.call('cmd.run', { command }, options);
    const durationMs = Math.max(0, Date.parse(this.io.now()) - started);
    if (!result.ok) {
      commandPart = { ...commandPart, status: 'denied', output, durationMs };
      await this.io.update(commandIndex, commandPart);
      if (testPart) await this.io.update(testIndex, { ...testPart, status: 'cancelled' });
      return null;
    }
    const exitCode = result.output.exitCode;
    commandPart = {
      ...commandPart,
      status: exitCode === 0 ? 'succeeded' : 'failed',
      exitCode,
      output: tail(output),
      durationMs,
    };
    await this.io.update(commandIndex, commandPart);
    const report = 'summary' in result.output ? result.output : null;
    if (testPart && report) {
      await this.io.update(testIndex, {
        ...testPart,
        status: report.status,
        summary: report.summary,
        failures: report.suites
          .flatMap((suite) => suite.cases)
          .filter((testCase) => testCase.status === 'failed')
          .map((testCase) => ({
            fullName: testCase.fullName,
            message: testCase.failure?.message ?? '',
            path: testCase.failure?.location?.path ?? testCase.file ?? null,
            line: testCase.failure?.location?.line ?? null,
          })),
      });
    }
    return { exitCode, report };
  }
}

async function fixFailingTest(turn: Turn): Promise<void> {
  const script = AGENT_SCRIPT.fixFailingTest;
  const { io } = turn;
  await io.say(script.intro);
  await turn.plan(script.todos);
  for (const path of script.reads) await turn.read(path);
  await io.say(script.diagnosis);
  if (io.mode() === 'plan') {
    await io.say(AGENT_SCRIPT.planMode);
    return;
  }
  await turn.progress(1);
  await turn.checkpoint(script.checkpointLabel, [script.edit]);
  if (!(await turn.edit(script.edit))) {
    await io.say(script.rejected);
    return;
  }
  await turn.progress(2);
  if (!io.toolsets.has('tests')) {
    await io.say(AGENT_SCRIPT.testsOff);
    return;
  }
  const run = await turn.run('tests', SAMPLE_TEST_COMMAND);
  if (!run) {
    await io.say(script.runDenied);
    return;
  }
  if (run.report?.status === 'passed') {
    await turn.progress(3);
    await io.say(script.passed);
  } else await io.say(script.stillFailing);
}

async function addFunction(turn: Turn): Promise<void> {
  const script = AGENT_SCRIPT.addFunction;
  const { io } = turn;
  await io.say(script.intro);
  await turn.plan(script.todos);
  for (const path of script.reads) await turn.read(path);
  if (io.mode() === 'plan') {
    await io.say(AGENT_SCRIPT.planMode);
    return;
  }
  await turn.progress(1);
  await turn.checkpoint(script.checkpointLabel, script.edits);
  let applied = 0;
  for (const edit of script.edits) if (await turn.edit(edit)) applied += 1;
  if (applied === 0) {
    await io.say(script.rejected);
    return;
  }
  await turn.progress(2);
  await io.say(script.done);
}

async function explainFile(turn: Turn, message: string): Promise<void> {
  const script = AGENT_SCRIPT.explainFile;
  const path = Object.keys(script.explanations).find((candidate) => message.includes(candidate)) ?? script.defaultPath;
  await turn.read(path);
  await turn.io.say(script.explanations[path] ?? script.generic);
}

async function install(turn: Turn): Promise<void> {
  const script = AGENT_SCRIPT.install;
  const { io } = turn;
  await io.say(script.intro);
  if (!io.toolsets.has('commands')) {
    await io.say(AGENT_SCRIPT.commandsOff);
    return;
  }
  const run = await turn.run('command', script.command);
  await io.say(run ? script.done : script.denied);
}

async function stubbornTest(turn: Turn): Promise<void> {
  const script = AGENT_SCRIPT.stubbornTest;
  const { io } = turn;
  await io.say(script.intro);
  await turn.plan(script.todos);
  for (const path of script.reads) await turn.read(path);
  if (io.mode() === 'plan') {
    await io.say(AGENT_SCRIPT.planMode);
    return;
  }
  await turn.checkpoint(script.checkpointLabel, [script.testEdit, ...script.attempts]);
  if (!(await turn.edit(script.testEdit))) {
    await io.say(AGENT_SCRIPT.denied);
    return;
  }
  await turn.progress(1);
  for (const [attempt, edit] of script.attempts.entries()) {
    if (!(await turn.edit(edit))) {
      await io.say(AGENT_SCRIPT.denied);
      return;
    }
    await turn.progress(2);
    if (!io.toolsets.has('tests')) {
      await io.say(AGENT_SCRIPT.testsOff);
      return;
    }
    const run = await turn.run('tests', SAMPLE_TEST_COMMAND);
    if (!run) {
      await io.say(script.runDenied);
      return;
    }
    if (run.report?.status === 'passed') return;
    if (attempt < script.attempts.length - 1) await io.say(script.retry);
  }
  await io.say(script.giveUp);
}

/**
 * The plan scenario (closing a plan, 2026-11-29) shows the session's plan (the knowledge
 * mock's) as the planning tools do, its to-do list and one `plan_step` part per step; records
 * a new step with `record_deviation`, which the knowledge mock applies to an approved plan as the server does (it stops
 * for re-approval).
 */
async function planCache(turn: Turn, message: string): Promise<void> {
  const script = AGENT_SCRIPT.planCache;
  const { io } = turn;
  if (message.toLowerCase().includes(script.start)) {
    const id = io.newId();
    const input = { kind: script.newStepKind, title: script.newStep.title, reason: script.newStep.reason };
    await io.part({ type: 'tool_call', id, name: script.deviationTool, input: JSON.stringify(input) });
    await io.part({ type: 'tool_result', toolCallId: id, output: JSON.stringify({ stopped: true }), isError: false });
    await io.say(script.stopped);
    return;
  }
  await io.part({
    type: 'plan',
    id: `plan:${script.planId}`,
    todos: script.steps.map((step) => ({ id: step.id, content: step.title, status: 'pending' })),
  });
  for (const step of script.steps) {
    const part: PlanStepPart = {
      type: 'plan_step',
      id: `plan_step:${script.planId}:${step.id}`,
      planId: script.planId,
      stepId: step.id,
      title: step.title,
      status: 'pending',
      files: step.files,
      laneId: null,
    };
    await io.part(part);
  }
  await io.say(script.planned);
}

/** The agent opens or closes a panel (`show_panel`, 2026-12-11): the page reads the call and moves its panels. */
async function showPanel(io: AgentTurnIo, message: string): Promise<void> {
  const script = AGENT_SCRIPT.showPanel;
  const words = message.toLowerCase();
  const panel = CHAT_PANELS.find((each) => words.includes(each)) ?? script.defaultPanel;
  const open = !words.includes('close');
  const id = io.newId();
  await io.part({ type: 'tool_call', id, name: SHOW_PANEL, input: JSON.stringify({ panel, open }) });
  await io.part({ type: 'tool_result', toolCallId: id, output: JSON.stringify({ panel, open }), isError: false });
  await io.say(open ? script.opened(panel) : script.closed(panel));
}

/** Plays one turn for the user's `message`. Returns when the reply is complete. */
export async function runAgentTurn(message: string, io: AgentTurnIo): Promise<void> {
  const turn = new Turn(io);
  switch (pickScenario(message)) {
    case 'fix-failing-test':
      return fixFailingTest(turn);
    case 'add-function':
      return addFunction(turn);
    case 'explain-file':
      return explainFile(turn, message);
    case 'install':
      return install(turn);
    case 'stubborn-test':
      return stubbornTest(turn);
    case 'crew':
      return io.crew === undefined ? io.say(AGENT_SCRIPT.fallback) : crewTurn(io, io.crew);
    case 'parent':
      return io.crew === undefined ? io.say(AGENT_SCRIPT.fallback) : parentTurn(io, io.crew);
    case 'plan-cache':
      return planCache(turn, message);
    case 'show-panel':
      return showPanel(io, message);
    case 'fallback':
      return io.say(AGENT_SCRIPT.fallback);
  }
}

export type { AgentPart };
