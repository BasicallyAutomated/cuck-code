/**
 * Lane HYGIENE's proof (A5.49; docs/architecture/quality-hygiene.md), on real turns over the in-memory tool host and
 * its small git:
 *
 *  1. the diff cap: a turn that leaves 600 changed lines is sent back to split, with its files and areas named, and
 *     ends NOT done when it does not; 300 lines pass; with `diffCap` off the turn is untouched;
 *  2. duplication: a turn that pastes the body of an existing helper is sent back with the helper NAMED and its file
 *     and lines; new code that only looks similar passes; with `duplication` off the turn is untouched;
 *  3. runner output: a long `run_command` answer is a summary, ERROR lines and at most SHAPED_MAX_LINES lines per
 *     stream, with the path of a log that holds all of it; a long test job likewise; switch off, or no extension, or
 *     short output: the answer exactly as before; the `--fast` sample is deterministic;
 *  4. mutation feedback: surviving mutants are fed back with the line before and after, and stop the task, only with
 *     `feedback` on; off, the outcome is exactly as before;
 *  5. property tests: new pure logic without a property test is asked for one, once a turn; impure code, or a change
 *     that adds a property test, is not.
 *
 * Negative controls (run by hand, each turning this file red, then restored): `cap-ignored` (kind-diff-size.ts
 * `over: changed > cap` → `over: false`) and `dup-missed` (duplication.ts never matching a window).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  inProcessToolHost,
  type AgentSession,
  type ModeCeiling,
  type RuntimePorts,
  type SurfaceProfile,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import {
  attachHostExtension,
  defineTool,
  defineToolSet,
  fastSample,
  RUNNER_OUTPUT,
  TESTS,
  type AgentToolContext,
  type AnyAgentTool,
  type RunnerOutputPort,
  type StandardSchemaV1,
  type TestJobListing,
  type TestsToolPort,
} from '@cuckcode/agent-runtime/tools';
import { foregroundSeams } from '../../../packages/agent-runtime/src/tools/shell/foreground.ts';
import { toolset as shellTools } from '../../../packages/agent-runtime/src/tools/shell/index.ts';
import { toolset as testTools } from '../../../packages/agent-runtime/src/tools/tests/index.ts';
import { errorLines, SHAPED_MAX_LINES } from '../../../packages/agent-runtime/src/tools/tests/output.ts';
import { isRunnerCommand } from '../../../packages/agent-runtime/src/tools/shell/output.ts';
import { copyFinding, enclosingName, normaliseLine, propertyTestsGate } from '@cuckcode/agent-runtime/checks';
import { runQualityCheck } from '../../../packages/agent-runtime/src/verifier/checks.ts';
import { QUALITY_ALL_OFF, qualityHooks, type QualitySwitches } from '@cuckcode/agent-runtime/quality';
import {
  approve,
  newPlan,
  withCritique,
  type PlanDocument,
  type PlanRecord,
  type PlanStore,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, manualClock, scriptedModel, type ScriptedReply } from '@cuckcode/agent-runtime/testing';
import { runMutation } from '../../../packages/agent-runtime/src/verifier/mutation.ts';
import type { DoneCommandPort, DoneTask } from '../../../packages/agent-runtime/src/verifier/types.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { jsonSchemaOf, person } from '../agent-runtime/support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['fixture'], maxStepsPerTurn: 12 };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };
const signal = new AbortController().signal;

function strings<const K extends string>(...keys: K[]): StandardSchemaV1<Record<K, string>> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        if (typeof value !== 'object' || value === null) return { issues: [{ message: 'object' }] };
        const record = value as Readonly<Record<string, unknown>>;
        for (const key of keys) if (typeof record[key] !== 'string') return { issues: [{ message: `${key}: string` }] };
        return { value: record as Record<K, string> };
      },
    },
  };
}

/** `fixture_write`: one whole-file write through the tool host (an edit: the loop records its path as changed). */
const fixtureTools = defineToolSet('fixture', ({ ports }) => [
  defineTool({
    name: 'fixture_write',
    description: 'Writes a whole file.',
    input: strings('path', 'content'),
    inputJsonSchema: { type: 'object' },
    readOnly: false,
    effect: 'edit',
    tier: 1,
    target: (input) => input.path,
    async execute(context, input) {
      const result = await ports.toolHost?.call(
        { tool: 'fs.write', input: { path: input.path, content: input.content } },
        { signal: context.signal },
      );
      return result?.ok === true
        ? { ok: true, value: 'written' }
        : { ok: false, reason: 'failed', message: 'not written' };
    },
  }),
]);

const lines = (count: number, make: (n: number) => string): string =>
  `${Array.from({ length: count }, (_, n) => make(n)).join('\n')}\n`;

const RANGE_HELPER = `/** Parses "a-b" into a range. */
export function parseRange(text: string): { start: number; end: number } | null {
  const match = /^(\\d+)-(\\d+)$/.exec(text.trim());
  if (match === null) return null;
  const start = Number.parseInt(match[1] ?? '', 10);
  const end = Number.parseInt(match[2] ?? '', 10);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  if (end < start) return { start: end, end: start };
  return { start, end };
}
`;

/** The repository every turn starts from (its first commit). */
const REPO = {
  'README.md': '# Fixture\n',
  'packages/core/src/range.ts': RANGE_HELPER,
  'packages/core/src/index.ts': "export { parseRange } from './range.ts';\n",
};

interface TurnRecord {
  readonly status: string;
  readonly error: string | null;
  /** Every user message the model was sent after its first (what the gates said). */
  readonly told: readonly string[];
  readonly bytes: string;
}

/** One turn on a fresh repository: the scripted writes, then the model ends; `extra` ends after a return. */
async function turn(
  writes: readonly { readonly path: string; readonly content: string }[],
  switches: QualitySwitches | null,
  options: { readonly returns?: number; readonly planned?: boolean } = {},
): Promise<TurnRecord> {
  const host = createMemoryToolHost({ files: REPO, git: true });
  const clock = manualClock(1_000);
  const first: ScriptedReply = [
    { type: 'text.delta', text: 'Writing.' },
    ...writes.map(
      (write, at) => ({ type: 'tool_use', id: `w${String(at)}`, name: 'fixture_write', input: write }) as const,
    ),
    done('tool_use'),
  ];
  const end: ScriptedReply = [{ type: 'text.delta', text: 'Done.' }, done('end_turn')];
  const model = scriptedModel([first, end, ...Array.from({ length: options.returns ?? 4 }, () => end)]);
  const ports = fakePorts({ model, toolHost: inProcessToolHost(host), clock });
  const runtime = createRuntime(ports, PROFILE, {
    jsonSchemaOf,
    extraToolSets: [fixtureTools],
    system: () => 'You are the agent.',
    ...(switches === null ? {} : { quality: qualityHooks({ switches: () => Promise.resolve(switches) }) }),
    ...(options.planned === true
      ? { harness: { dataFolder: '.cuckcode', planStore: approvedFor(writes.map((write) => write.path)) } }
      : {}),
  });
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
  const result = await runtime.runTurn(session.id, 'make the change', person(), signal);
  const requests = model.requests.map(({ signal: _signal, ...rest }) => rest);
  const told = requests.slice(1).flatMap((request) => {
    const last = request.messages.at(-1);
    return last?.role === 'user' ? last.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])) : [];
  });
  return {
    status: result.status,
    error: result.error,
    told,
    bytes: JSON.stringify({ result, requests }),
  };
}

/** A plan store whose every session works under one approved plan naming `paths` (one step per file). */
function approvedFor(paths: readonly string[]): PlanStore {
  const document: PlanDocument = {
    title: 'The report',
    context: 'A planned change.',
    decisions: [],
    steps: paths.map((path, at) => ({
      id: `s${String(at + 1)}`,
      title: `write ${path}`,
      files: [{ path, isNew: true }],
      reuses: [],
      check: 'its test',
      laneId: null,
      estimate: null,
    })),
    lanes: [],
    risks: [],
    assumptions: [],
    knownUnknowns: [],
  };
  const plan = (sessionId: string): PlanRecord => {
    const critiqued = withCritique(
      newPlan({ id: 'plan-1', projectId: 'p', sessionId, document, now: 1 }),
      { ok: true, problems: [] },
      2,
    );
    const approved = approve(
      critiqued,
      document.steps.map((step) => step.id),
      3,
    );
    if (!approved.ok) throw new Error(approved.reason);
    return approved.plan;
  };
  return {
    current: (sessionId) => Promise.resolve(plan(sessionId)),
    latest: (sessionId) => Promise.resolve(plan(sessionId)),
    save: () => Promise.resolve(),
    history: (sessionId) => Promise.resolve([plan(sessionId)]),
  };
}

const only = (key: keyof QualitySwitches): QualitySwitches => ({ ...QUALITY_ALL_OFF, [key]: true });

describe('1. the diff cap', () => {
  const big = [
    {
      path: 'packages/core/src/report.ts',
      content: lines(450, (n) => `export const metric${String(n)} = ${String(n)} * 2;`),
    },
    {
      path: 'server/features/report/route.ts',
      content: lines(150, (n) => `export const route${String(n)} = '/r${String(n)}';`),
    },
  ];

  it('a 600-line change is asked to split, by file and by area, and ends not done when it never does', async () => {
    const on = await turn(big, only('diffCap'));
    expect(on.status).toBe('interrupted');
    expect(on.error).toMatch(/^not done: diff-size: 600 changed lines, over the cap of 400/);
    const message = on.told[0] ?? '';
    expect(message).toContain('Split it into stacked steps');
    expect(message).toContain('packages/core/src/report.ts (450)');
    expect(message).toContain('step 1: packages/core (450 lines in 1 file)');
    expect(message).toContain('step 2: server/features/report (150 lines in 1 file)');
  });

  it('a change made under an approved plan is never asked to split again: the plan is the split (2026-11-29)', async () => {
    const planned = await turn(big, only('diffCap'), { planned: true });
    expect(planned.status).toBe('done');
    expect(planned.told.join('\n')).not.toContain('Split it into stacked steps');
  });

  it('300 lines pass, and with diffCap off the turn is untouched', async () => {
    const small = [
      { path: 'packages/core/src/report.ts', content: lines(300, (n) => `export const m${String(n)} = 1;`) },
    ];
    expect((await turn(small, only('diffCap'))).status).toBe('done');
    const before = await turn(big, null);
    expect(before.status).toBe('done');
    expect((await turn(big, QUALITY_ALL_OFF)).bytes).toBe(before.bytes);
    expect((await turn(big, { ...QUALITY_ALL_OFF, duplication: true })).bytes).toBe(before.bytes);
  });
});

describe('1b. what the diff cap counts', () => {
  it('lockfiles and files that say they are generated never count; a generated-sounding name alone does', async () => {
    const lock = { path: 'pnpm-lock.yaml', content: lines(500, (n) => `  pkg${String(n)}: 1.0.${String(n)}`) };
    const headed = {
      path: 'src/api.generated.ts',
      content: `// @generated by contract:openapi. DO NOT EDIT.\n${lines(500, (n) => `export const op${String(n)} = ${String(n)};`)}`,
    };
    expect((await turn([lock, headed], only('diffCap'))).status).toBe('done');
    const named = { path: 'src/foo.generated.ts', content: lines(500, (n) => `export const f${String(n)} = 1;`) };
    const counted = await turn([named], only('diffCap'));
    expect(counted.error).toMatch(/^not done: diff-size: 500 changed lines/);
    const built = { path: 'src/build/plan.ts', content: lines(500, (n) => `export const b${String(n)} = 1;`) };
    expect((await turn([built], only('diffCap'))).error).toMatch(/^not done: diff-size: 500 changed lines/);
  });

  it('a diff the host cut short is read file by file, and never passes (nor sends the turn back) when even that is cut', async () => {
    const host = createMemoryToolHost({ files: REPO, git: true });
    await host.fs.writeFile('pnpm-lock.yaml', new TextEncoder().encode(lines(900, (n) => `x${String(n)}`)), {
      createDirs: true,
    });
    await host.fs.writeFile('src/a.ts', new TextEncoder().encode(lines(30, (n) => `export const a${String(n)} = 1;`)), {
      createDirs: true,
    });
    const inner = inProcessToolHost(host);
    const cut = (cutAlsoOne: boolean): ToolHostPort => ({
      ...inner,
      call: async (call, options) => {
        const answer = await inner.call(call, options);
        if (call.tool !== 'git.diff' || !answer.ok) return answer;
        const output = answer.output as { files: readonly { path: string }[]; truncated: boolean };
        const one = (call.input as { path?: string }).path !== undefined;
        // The whole diff: cut after the lockfile (path order). One file: whole, unless `cutAlsoOne`.
        const as = (value: unknown): typeof answer => value as typeof answer;
        if (!one)
          return as({ ...answer, output: { files: output.files.filter((f) => f.path < 'q'), truncated: true } });
        return cutAlsoOne ? as({ ...answer, output: { files: [], truncated: true } }) : answer;
      },
    });
    const run = async (cutAlsoOne: boolean) =>
      runQualityCheck(
        'diff-size',
        {
          task: {
            id: 't',
            sessionId: 's',
            projectId: 'p',
            changedPaths: ['pnpm-lock.yaml', 'src/a.ts'],
            addedTests: [],
          },
          ports: fakePorts({ model: scriptedModel([]), toolHost: cut(cutAlsoOne) }),
          signal,
        },
        () => 0,
      );
    const read = await run(false);
    expect(read.outcome).toBe('passed');
    expect(read.detail).toBe('30 of 400 changed lines (against the last commit)');
    // Nothing could be read: the size is unknown, so the check says so (skipped), never passed and never a split asked
    // for over a change nobody measured.
    const unread = await run(true);
    expect(unread.outcome).toBe('skipped');
    expect(unread.detail).toMatch(/^could not read the whole change \(0 changed lines read, under the cap of 400\)/);
  });
});

describe('2. duplication', () => {
  const pasted = `import { log } from './log.ts';

export function readSpan(text: string): { start: number; end: number } | null {
  log('span', text);
  const match = /^(\\d+)-(\\d+)$/.exec(text.trim());
  if (match === null) return null;
  const start = Number.parseInt(match[1] ?? '', 10);
  const end = Number.parseInt(match[2] ?? '', 10);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  if (end < start) return { start: end, end: start };
  return { start, end };
}
`;

  it('a pasted copy of an existing helper is sent back with the helper named', async () => {
    const on = await turn([{ path: 'server/features/report/span.ts', content: pasted }], only('duplication'));
    expect(on.status).toBe('interrupted');
    expect(on.error).toBe('not done: duplication: 1 copied block');
    const message = on.told[0] ?? '';
    expect(message).toContain('server/features/report/span.ts:5-11 (in readSpan) repeats parseRange');
    expect(message).toContain('(packages/core/src/range.ts:3-9)');
    expect(message).toContain('use parseRange, or extend it, instead of a copy');
  });

  it('new code that only looks similar passes, and with duplication off the turn is untouched', async () => {
    const own = `export function sumSpan(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += value;
  const average = values.length === 0 ? 0 : total / values.length;
  const rounded = Math.round(average * 100) / 100;
  return Number.isFinite(rounded) ? rounded : 0;
}
`;
    expect((await turn([{ path: 'server/features/report/sum.ts', content: own }], only('duplication'))).status).toBe(
      'done',
    );
    const write = [{ path: 'server/features/report/span.ts', content: pasted }];
    const before = await turn(write, null);
    expect((await turn(write, QUALITY_ALL_OFF)).bytes).toBe(before.bytes);
    expect((await turn(write, only('diffCap'))).bytes).toBe(before.bytes);
  });
});

describe('2b. what duplication reports, and how it names the twin', () => {
  it('a copy in a test file is not reported; a copy with other whitespace is', async () => {
    const copy = RANGE_HELPER.split('\n').slice(2, 9).join('\n');
    const inTest = `import { it } from 'vitest';\nit('parses', () => {\n${copy}\n});\n`;
    expect((await turn([{ path: 'tests/range.test.ts', content: inTest }], only('duplication'))).status).toBe('done');
    const spaced = `export function readSpan(text: string): { start: number; end: number } | null {\n${copy.replace(/ = /g, '  =  ')}\n}\n`;
    const found = await turn([{ path: 'server/span.ts', content: spaced }], only('duplication'));
    expect(found.error).toBe('not done: duplication: 1 copied block');
    expect(found.told[0]).toContain('repeats parseRange (packages/core/src/range.ts:3-9)');
  });

  it('a twin outside any function gets the neutral advice, never a wrong name', () => {
    const lines = [
      'export function first(a: number): number {',
      '  return a + 1;',
      '}',
      'const total = (a + b) * c;',
      'const rows = table.map((row) => row.value);',
      'const kept = rows.filter((value) => value > 0);',
    ];
    expect(enclosingName(lines, 5, 6)).toBeNull();
    expect(enclosingName(lines, 2, 2)).toBe('first');
    expect(enclosingName(['def slug(title):', '    lower = title.lower()', 'TOP = 1'], 2, 2)).toBe('slug');
    expect(enclosingName(['def slug(title):', '    lower = title.lower()', 'TOP = 1'], 3, 3)).toBeNull();
    expect(normaliseLine('  #cache = new Map<string, number>();', 'src/store.ts')).toBe(
      '#cache = new Map<string, number>();',
    );
    expect(normaliseLine('  # a comment', 'tools/run.py')).toBe('');
    expect(
      copyFinding({
        path: 'a.ts',
        startLine: 1,
        endLine: 5,
        name: null,
        twin: { path: 'b.ts', startLine: 4, endLine: 8, name: null },
      }),
    ).toContain('move that code into one helper');
  });
});

// ── 3. runner output ──────────────────────────────────────────────────────────────────────────────────────────

const SESSION = { id: 's1', projectId: 'p' } as AgentSession;

/** A tool host whose `cmd.run` answers `stdout`/`stderr` (and `exitCode`), the rest the memory host's. */
function commandHost(
  stdout: string,
  stderr: string,
  exitCode = 1,
): { port: ToolHostPort; memory: ReturnType<typeof createMemoryToolHost> } {
  const memory = createMemoryToolHost({ files: REPO, git: true });
  const inner = inProcessToolHost(memory);
  const port: ToolHostPort = {
    ...inner,
    call: (call, options) =>
      call.tool === 'cmd.run'
        ? Promise.resolve({
            ok: true,
            output: {
              exitCode,
              signal: null,
              termination: 'exit',
              stdout,
              stderr,
              truncated: false,
              durationMs: 1234,
            },
          })
        : inner.call(call, options),
  };
  return { port, memory };
}

function toolNamed(ports: RuntimePorts, set: typeof shellTools, name: string): AnyAgentTool {
  const tool = set.create({ ports, jsonSchemaOf }).find((each) => each.name === name);
  if (tool === undefined) throw new Error(`no ${name}`);
  return tool;
}

const context = (ports: RuntimePorts): AgentToolContext => ({
  session: SESSION,
  ports,
  ledger: { kind: 'session', sessionId: 's1' } as AgentToolContext['ledger'],
  signal,
  emitPart: () => undefined,
});

/** The logs the host kept, by path (a server writes them into the session's scratch). */
const logs = new Map<string, string>();
/**
 * The runner-output port. `seenBy`: the tool host whose files the log lands among (the hub's disk, as the session's
 * host reads it); null: a log the session cannot see (its files are on a worker's lease). `keeps` false: no log.
 */
const outputPort = (
  on: boolean,
  seenBy: ReturnType<typeof createMemoryToolHost> | null,
  keeps = true,
): RunnerOutputPort => ({
  enabled: () => Promise.resolve(on),
  saveLog: async (_session, name, text) => {
    if (!keeps) return null;
    const path = `.app/scratch/s1/logs/${name}-${String(logs.size + 1)}.log`;
    logs.set(path, text);
    await seenBy?.fs.writeFile(path, new TextEncoder().encode(text), { createDirs: true });
    return path;
  },
});

const testOutput = lines(400, (n) =>
  n === 120
    ? 'FAIL tests/range.test.ts > parseRange > swaps a reversed range'
    : n === 121
      ? 'AssertionError: expected { start: 5, end: 2 } to deeply equal { start: 2, end: 5 }'
      : `  ✓ case ${String(n)}`,
);

describe('3. runner output', () => {
  // The shaping reads a finished command's answer whichever road ran it; these take the one-call road (cmd.run, which
  // the stand-in host answers). The followed road (proc.spawn, stdout and stderr interleaved) has its own proof,
  // packages/agent-runtime/src/tools/shell/foreground.test.ts.
  beforeEach(() => {
    foregroundSeams.follow = () => false;
  });
  afterEach(() => {
    foregroundSeams.follow = () => true;
  });

  it('a long command answer is a summary, ERROR lines and its head and tail, with the whole output in a log', async () => {
    const { port, memory } = commandHost(
      testOutput,
      lines(80, (n) => (n === 3 ? 'error TS2345: bad argument' : `warn ${String(n)}`)),
    );
    const ports = fakePorts({ model: scriptedModel([]), toolHost: port });
    attachHostExtension(ports, RUNNER_OUTPUT, outputPort(true, memory));
    const ran = await toolNamed(ports, shellTools, 'run_command').execute(context(ports), { command: 'pnpm test' });
    expect(ran.ok).toBe(true);
    const value = (ran as { value: Record<string, unknown> }).value;
    expect(String(value['summary'])).toBe(
      'pnpm test: exit 1 after 1234 ms; 400 lines of stdout, 80 of stderr, 3 ERROR lines',
    );
    expect(value['errors']).toEqual([
      'ERROR error TS2345: bad argument',
      'ERROR FAIL tests/range.test.ts > parseRange > swaps a reversed range',
      'ERROR AssertionError: expected { start: 5, end: 2 } to deeply equal { start: 2, end: 5 }',
    ]);
    const stdout = String(value['stdout']).split('\n');
    expect(stdout.length).toBeLessThanOrEqual(SHAPED_MAX_LINES);
    const log = String(value['log']);
    expect(log).toMatch(/^\.app\/scratch\/s1\/logs\/command-\d+\.log$/);
    expect(stdout.find((line) => line.includes('lines not shown'))).toContain(log);
    const whole = logs.get(log) ?? '';
    expect(whole).toContain('AssertionError: expected { start: 5, end: 2 }');
    expect(whole.split('\n').length).toBeGreaterThan(480);
  });

  it('off, without the extension, or for short output: the answer exactly as before', async () => {
    const { port, memory } = commandHost(testOutput, '');
    const raw = {
      exitCode: 1,
      signal: null,
      termination: 'exit',
      stdout: testOutput,
      stderr: '',
      truncated: false,
      durationMs: 1234,
    };
    const bare = fakePorts({ model: scriptedModel([]), toolHost: port });
    const off = fakePorts({ model: scriptedModel([]), toolHost: port });
    // The log would be seen: only the switch keeps the answer as it was.
    attachHostExtension(off, RUNNER_OUTPUT, outputPort(false, memory));
    for (const ports of [bare, off]) {
      const ran = await toolNamed(ports, shellTools, 'run_command').execute(context(ports), { command: 'pnpm test' });
      expect(ran).toEqual({ ok: true, value: raw });
    }
    const short = commandHost('ok\n', '');
    const on = fakePorts({ model: scriptedModel([]), toolHost: short.port });
    attachHostExtension(on, RUNNER_OUTPUT, outputPort(true, short.memory));
    const ran = await toolNamed(on, shellTools, 'run_command').execute(context(on), { command: 'true' });
    expect(ran).toEqual({ ok: true, value: { ...raw, stdout: 'ok\n' } });
  });

  it('a long finished test job is shaped the same way (get_test_job), a running one is not', async () => {
    const job: TestJobListing = {
      id: 'j1',
      status: 'failed',
      snapshot: '4f2a1c09bead1234',
      stale: false,
      cached: false,
      summary: { total: 400, passed: 399, failed: 1, skipped: 0 },
      files: null,
      waitingFor: null,
      output: testOutput,
    };
    const tests: TestsToolPort = {
      start: () => Promise.resolve({ ok: true, job }),
      get: (_session, id) => Promise.resolve(id === 'j1' ? job : { ...job, id, status: 'running' }),
    };
    const { port, memory } = commandHost('', '');
    const ports = fakePorts({ model: scriptedModel([]), toolHost: port });
    attachHostExtension(ports, TESTS, tests);
    const get = toolNamed(ports, testTools, 'get_test_job');
    const before = await get.execute(context(ports), { jobId: 'j1' });
    expect(before).toEqual({ ok: true, value: job });
    attachHostExtension(ports, RUNNER_OUTPUT, outputPort(true, memory));
    const shaped = (await get.execute(context(ports), { jobId: 'j1' })) as { value: TestJobListing };
    expect(shaped.value.summaryLine).toBe(
      'failed: 1 of 400 failed, 399 passed, 0 skipped (all test files, on 4f2a1c09bead)',
    );
    expect(shaped.value.errors).toEqual([
      'ERROR FAIL tests/range.test.ts > parseRange > swaps a reversed range',
      'ERROR AssertionError: expected { start: 5, end: 2 } to deeply equal { start: 2, end: 5 }',
    ]);
    expect((shaped.value.output ?? '').split('\n').length).toBeLessThanOrEqual(SHAPED_MAX_LINES);
    expect(shaped.value.log).toMatch(/test-j1-/);
    const running = (await get.execute(context(ports), { jobId: 'j2' })) as { value: TestJobListing };
    expect(running.value.output).toBe(testOutput);
  });

  it('a log the session cannot read, or none kept, leaves the whole output (never a cut one)', async () => {
    const raw = { exitCode: 1, signal: null, termination: 'exit', stdout: testOutput, stderr: '', truncated: false };
    for (const port of [outputPort(true, null), outputPort(true, null, false)]) {
      // null: the hub kept the log, but the session's files are elsewhere (a worker's lease); false: none was kept.
      const host = commandHost(testOutput, '');
      const ports = fakePorts({ model: scriptedModel([]), toolHost: host.port });
      attachHostExtension(ports, RUNNER_OUTPUT, port);
      const ran = await toolNamed(ports, shellTools, 'run_command').execute(context(ports), { command: 'pnpm test' });
      expect(ran).toEqual({ ok: true, value: { ...raw, durationMs: 1234 } });
    }
  });

  it('a read the agent asked for is never shaped; a passing runner is, with no ERROR lines', async () => {
    const grep = lines(300, (n) => `src/a${String(n)}.ts:${String(n)}: throw new Error('error ${String(n)}')`);
    for (const command of ['grep -rn error src/', 'sed -n 1,300p src/a.ts', 'git diff', 'cat src/a.ts | grep make']) {
      const host = commandHost(grep, '', 0);
      const ports = fakePorts({ model: scriptedModel([]), toolHost: host.port });
      attachHostExtension(ports, RUNNER_OUTPUT, outputPort(true, host.memory));
      const ran = (await toolNamed(ports, shellTools, 'run_command').execute(context(ports), { command })) as {
        value: Record<string, unknown>;
      };
      expect(ran.value['stdout']).toBe(grep);
      expect('summary' in ran.value).toBe(false);
    }
    const host = commandHost(
      lines(200, (n) => `  ✓ case ${String(n)}`).concat('Tests  0 failed | 200 passed\n'),
      '',
      0,
    );
    const ports = fakePorts({ model: scriptedModel([]), toolHost: host.port });
    attachHostExtension(ports, RUNNER_OUTPUT, outputPort(true, host.memory));
    const ran = (await toolNamed(ports, shellTools, 'run_command').execute(context(ports), {
      command: 'CI=1 pnpm --filter core test',
    })) as { value: Record<string, unknown> };
    expect(String(ran.value['summary'])).toMatch(/: exit 0 after .*0 ERROR lines$/);
    expect(ran.value['errors']).toEqual([]);
    expect(isRunnerCommand('heavy --mem 8 --name t -- pnpm vitest run')).toBe(true);
    expect(isRunnerCommand('cd server && cargo test -p core')).toBe(true);
    expect(isRunnerCommand('grep -rn make src')).toBe(false);
  });

  it("ERROR lines leave out summaries that only look like failures ('0 failed', 'no errors')", () => {
    expect(errorLines('Tests  0 failed | 12 passed\n# fail 0\nFound no errors.\nFAIL src/a.test.ts > adds\n')).toEqual([
      'ERROR FAIL src/a.test.ts > adds',
    ]);
  });

  it('the --fast sample is deterministic, spread, and never empty', () => {
    const files = Array.from({ length: 200 }, (_, n) => `tests/t${String(n).padStart(3, '0')}.test.ts`);
    const a = fastSample(files, 0.05, 'seed');
    expect(a).toHaveLength(10);
    expect(fastSample([...files].reverse(), 0.05, 'seed')).toEqual(a);
    expect(fastSample(files, 0.05, 'other')).not.toEqual(a);
    expect(a.filter((file) => file < 'tests/t100').length).toBeGreaterThan(0);
    expect(a.filter((file) => file >= 'tests/t100').length).toBeGreaterThan(0);
    expect(fastSample(files.slice(0, 3), 0.01, 'seed')).toHaveLength(1);
  });
});

// ── 4. mutation feedback ──────────────────────────────────────────────────────────────────────────────────────

describe('4. mutation feedback', () => {
  const code =
    'export const clamp = (value: number, low: number, high: number): number =>\n  value < low ? low : value > high ? high : value;\nexport const LIMIT = 10;\n';
  const task: DoneTask = {
    id: 't',
    sessionId: 's',
    projectId: 'p',
    changedPaths: ['src/clamp.ts', 'src/clamp.test.ts'],
    addedTests: ['src/clamp.test.ts'],
  };
  const files = new Map<string, string>();
  const workspace = {
    read: (path: string) => Promise.resolve(files.get(path) ?? null),
    write: (path: string, content: string) => {
      files.set(path, content);
      return Promise.resolve();
    },
  };
  // The new test catches a flipped comparison only: every other mutant survives.
  const commands: DoneCommandPort = {
    run: () => {
      const now = files.get('src/clamp.ts') ?? '';
      const caught = now !== code && /value >= low|value <= high/.test(now);
      return Promise.resolve({ status: caught ? 'failed' : 'passed', detail: null, jobId: null, durationMs: 1 });
    },
  };

  it('survivors are fed back with the line before and after, and stop the task, only with feedback on', async () => {
    files.set('src/clamp.ts', code);
    const off = await runMutation(task, { maxMutants: 8, timeoutMs: 1_000 }, { commands, workspace }, signal);
    expect(off.blocking).toBeNull();
    expect('feedback' in off).toBe(false);
    expect(off.report.surviving.length).toBeGreaterThan(0);
    const on = await runMutation(
      task,
      { maxMutants: 8, timeoutMs: 1_000, feedback: true },
      { commands, workspace },
      signal,
    );
    expect(on.report).toEqual(off.report);
    expect(on.feedback).toHaveLength(off.report.surviving.length);
    expect(on.blocking).toContain(
      `${String(off.report.surviving.length)} of ${String(off.report.planted)} planted mutants survived`,
    );
    expect(on.blocking).toContain(
      'src/clamp.ts:3 (change-constant): `export const LIMIT = 10;` → `export const LIMIT = 11;`',
    );
    expect(on.blocking).toContain('add a test that fails on this change');
    expect(files.get('src/clamp.ts')).toBe(code); // the original is back
  });
});

describe('4b. an equivalent mutant can be dismissed with a reason', () => {
  it('a survivor on a line marked mutation-equivalent no longer blocks, and is listed with its reason', async () => {
    const code =
      'export const clamp = (value: number, low: number, high: number): number =>\n  value < low ? low : value > high ? high : value;\n// mutation-equivalent: LIMIT is only a display hint, no behaviour reads it\nexport const LIMIT = 10;\n';
    const files = new Map<string, string>([['src/clamp.ts', code]]);
    let original = code;
    const workspace = {
      read: (path: string) => Promise.resolve(files.get(path) ?? null),
      write: (path: string, content: string) => {
        files.set(path, content);
        return Promise.resolve();
      },
    };
    // Every mutant but the constant one is caught.
    const commands: DoneCommandPort = {
      run: () => {
        const now = files.get('src/clamp.ts') ?? '';
        const caught = now !== original && !/LIMIT = (?!10;)/.test(now);
        return Promise.resolve({ status: caught ? 'failed' : 'passed', detail: null, jobId: null, durationMs: 1 });
      },
    };
    const task: DoneTask = {
      id: 't',
      sessionId: 's',
      projectId: 'p',
      changedPaths: ['src/clamp.ts', 'src/clamp.test.ts'],
      addedTests: ['src/clamp.test.ts'],
    };
    const on = await runMutation(
      task,
      { maxMutants: 8, timeoutMs: 1_000, feedback: true },
      { commands, workspace },
      signal,
    );
    expect(on.report.surviving.length).toBeGreaterThan(0);
    expect(on.blocking).toBeNull();
    expect(on.feedback).toEqual([]);
    expect(on.dismissed?.[0]).toMatch(
      /^src\/clamp\.ts:4 \(change-constant\): equivalent: LIMIT is only a display hint/,
    );
    original = code.replace(/\/\/ mutation-equivalent:.*\n/, '\n');
    files.set('src/clamp.ts', original);
    const unmarked = await runMutation(
      task,
      { maxMutants: 8, timeoutMs: 1_000, feedback: true },
      { commands, workspace },
      signal,
    );
    expect(unmarked.blocking).toContain('mark its line with a comment `mutation-equivalent: <why>`');
  });
});

// ── 5. property tests ─────────────────────────────────────────────────────────────────────────────────────────

describe('5. property tests asked for on pure logic', () => {
  const pure = `export function slugOf(title: string): string {
  const lower = title.trim().toLowerCase();
  const dashed = lower.replace(/[^a-z0-9]+/g, '-');
  const trimmed = dashed.replace(/^-+|-+$/g, '');
  const short = trimmed.length > 60 ? trimmed.slice(0, 60) : trimmed;
  return short === '' ? 'untitled' : short;
}
`;
  const gateAt = async (
    writes: Readonly<Record<string, string>>,
  ): Promise<{ first: string; second: string; message: string | null }> => {
    const host = createMemoryToolHost({ files: REPO, git: true });
    const toolHost = inProcessToolHost(host);
    toolHost.onPermissionRequest(() => Promise.resolve('allow_once'));
    for (const [path, content] of Object.entries(writes))
      await toolHost.call({ tool: 'fs.write', input: { path, content } }, { signal });
    const gate = propertyTestsGate();
    const input = {
      ports: fakePorts({ model: scriptedModel([]), toolHost }),
      harness: undefined,
      session: SESSION,
      task: 'add slugs',
      turnId: 'turn-1',
      steps: [],
      changedPaths: Object.keys(writes),
      lastText: 'done',
      returns: 0,
      signal,
    };
    const first = await gate.atStop(input);
    const second = await gate.atStop(input);
    return {
      first: first.verdict,
      second: second.verdict,
      message: first.verdict === 'return' ? first.message : null,
    };
  };

  it('new pure logic without a property test is asked for one, once a turn', async () => {
    const asked = await gateAt({ 'packages/core/src/slug.ts': pure });
    expect(asked.first).toBe('return');
    expect(asked.message).toContain('pure logic without a property test: packages/core/src/slug.ts');
    expect(asked.second).toBe('pass');
  });

  it('impure code, or a change that adds a property test, is not asked', async () => {
    expect(
      (await gateAt({ 'packages/core/src/slug.ts': pure.replace("'untitled'", 'String(Date.now())') })).first,
    ).toBe('pass');
    const property =
      "import fc from 'fast-check';\nfc.assert(fc.property(fc.string(), (s) => slugOf(s).length <= 60));\n";
    expect(
      (await gateAt({ 'packages/core/src/slug.ts': pure, 'packages/core/src/slug.test.ts': property })).first,
    ).toBe('pass');
  });
});
