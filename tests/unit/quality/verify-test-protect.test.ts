/**
 * Test protection's proof (round two, lane TESTS; A5.45; packages/agent-runtime/src/guards/test-protect.ts and
 * assertion-diff.ts). The claims, each run against the real rules and against three mutants (`protect-off`: every
 * edit allowed; `weakening-unflagged`: no assertion flags; `turn-end-off`: the turn's end compares nothing), so the
 * proof shows it would notice any of them breaking:
 *
 *  - an edit to an EXISTING test is refused (rule `quality.tests`), and through a real turn it never runs; so is one
 *    to a person's uncommitted test, a test removed through a shell and written back, runner config, a snapshot, a
 *    fixture, Go `testdata/`, RSpec, Cypress and Django tests;
 *  - a new test file is allowed, and so are later edits of it;
 *  - a person's approved card unlocks exactly the paths it names; a TEST task (the tests are the request's object) may
 *    edit tests, never runner config or the spec; a request that only mentions tests is not a test task;
 *  - at the turn's end, a test changed or deleted behind the edit seam (a shell command) is found with its flags, and
 *    so are a changed test script, a new conftest that deselects tests and a changed spec;
 *  - a weakened assertion is flagged (loosened matcher, removed or commented-out assertion, skip, only, xfail, a laxer
 *    or now-inclusive bound, a tautology, across lines and block comments), while a changed expected value, a new file
 *    and source code are not.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  classifyTask,
  createRuntime,
  createTestProtect,
  memoryCreatedTests,
  protectedChanges,
  type ModeCeiling,
  type SurfaceProfile,
  type ToolHostPort,
} from '@cuckcode/agent-runtime';
import {
  ALLOW,
  QUALITY_ALL_OFF,
  QUALITY_DEFAULTS,
  qualityHooks,
  type AssertionFlag,
  type PreToolCall,
  type TestProtectPort,
} from '@cuckcode/agent-runtime/quality';
import {
  createTestChangeToolSet,
  defineTool,
  defineToolSet,
  type AnyAgentTool,
  type TestChangeProposal,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import {
  countingIds,
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  scriptedModel,
  type ScriptedReply,
} from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, person, strings } from '../agent-runtime/support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 12 };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };

/** A tool host that knows which files exist and which git counts deleted: all test protection asks it. */
function fakeHost(existing: ReadonlySet<string>, deleted: ReadonlySet<string> = new Set()): ToolHostPort {
  const call = (request: { readonly tool: string; readonly input: unknown }) => {
    if (request.tool === 'fs.stat') {
      const path = (request.input as { path: string }).path;
      return Promise.resolve(
        existing.has(path)
          ? { ok: true, output: { path, kind: 'file', size: 1, mtimeMs: 0, etag: 'e', binary: false } }
          : { ok: false, error: { code: 'not_found', message: `${path}: not found` } },
      );
    }
    if (request.tool === 'git.status')
      return Promise.resolve({
        ok: true,
        output: {
          branch: 'main',
          head: 'h',
          upstream: null,
          ahead: 0,
          behind: 0,
          clean: deleted.size === 0,
          files: [...deleted].map((path) => ({ path, index: 'unmodified', worktree: 'deleted' })),
        },
      });
    return Promise.resolve({ ok: false, error: { code: 'unsupported', message: request.tool } });
  };
  return {
    hello: () => Promise.reject(new Error('not used')),
    call: call as ToolHostPort['call'],
    setMode: () => Promise.resolve(),
    onPermissionRequest: () => () => undefined,
  };
}

interface Writes {
  readonly ran: string[];
}

/** `put_file` (an edit), `peek_file` (a read) and `run_cmd` (not an edit): what the port is shown. */
function fileTools(writes: Writes): ToolSet {
  return defineToolSet('local', () => [
    defineTool({
      name: 'put_file',
      description: 'Writes a file.',
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute(_context, input) {
        writes.ran.push(input.path);
        return Promise.resolve({ ok: true, value: { wrote: input.path } });
      },
    }),
    defineTool({
      name: 'peek_file',
      description: 'Reads a file.',
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: true,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute: (_context, input) => Promise.resolve({ ok: true, value: { read: input.path } }),
    }),
    defineTool({
      name: 'run_cmd',
      description: 'Runs a command.',
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'execute',
      tier: 1,
      target: (input) => input.path,
      execute: () => Promise.resolve({ ok: true, value: {} }),
    }),
  ]);
}

const TOOLS: readonly AnyAgentTool[] = fileTools({ ran: [] }).create({
  ports: fakePorts({ model: scriptedModel([]) }),
  jsonSchemaOf,
});
const toolNamed = (name: string): AnyAgentTool => {
  const found = TOOLS.find((tool) => tool.name === name);
  if (found === undefined) throw new Error(name);
  return found;
};

const SESSION = {
  id: 's1',
  projectId: 'p',
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'idle',
  ledger: { sessionId: 's1', projectId: 'p', taskId: null, subagentId: null },
  createdAt: 0,
  updatedAt: 0,
} as unknown as PreToolCall['session'];

/** On disk at the turn's start (`tests/wip.test.ts`: a person's uncommitted test; git would count it untracked). */
const EXISTING = new Set([
  'tests/sum.test.ts',
  'tests/wip.test.ts',
  'src/sum.ts',
  '.cuck/spec.md',
  'pkg/sum_test.go',
  'conftest.py',
  'vitest.config.ts',
  'src/__snapshots__/a.test.ts.snap',
  'fixtures/orders.json',
  'pkg/testdata/golden.txt',
  'spec/models/user_spec.rb',
  'cypress/e2e/login.cy.ts',
  'app/tests.py',
]);
/** Removed through a shell (`rm`): git counts it deleted. */
const DELETED = new Set(['tests/gone.test.ts']);

function callOf(
  tool: string,
  path: string,
  options: {
    readonly task?: string;
    readonly host?: ToolHostPort;
    readonly session?: PreToolCall['session'];
    readonly switches?: PreToolCall['switches'];
  } = {},
): PreToolCall {
  return {
    ports: fakePorts({
      model: scriptedModel([]),
      toolHost: options.host ?? fakeHost(EXISTING, DELETED),
    }),
    session: options.session ?? SESSION,
    call: { id: 'c', name: tool, input: { path } },
    tool: toolNamed(tool),
    task: options.task ?? 'Make sum() handle negative numbers',
    ...(options.switches === undefined ? {} : { switches: options.switches }),
    signal: new AbortController().signal,
  };
}

const flagsOf = (port: TestProtectPort, path: string, before: string | null, after: string | null) =>
  port.assertionFlags({ path, before, after }).map((flag: AssertionFlag) => flag.kind);

const SUM_TEST = [
  "import { expect, it } from 'vitest';",
  "import { sum } from '../src/sum.ts';",
  "it('adds', () => {",
  '  expect(sum(2, 3)).toEqual(5);',
  '  expect(sum(-1, 1)).toBe(0);',
  '});',
  "it('is fast', () => {",
  '  expect(timeOf(sum)).toBeLessThan(10);',
  '  expect(count()).toBeGreaterThan(5);',
  '});',
  '',
].join('\n');

/** Every claim of the proof; the names of those that do not hold for `make` (a port per scenario). */
/** What the claims are run against: the port, and the turn's-end comparison. */
interface Subject {
  readonly port: TestProtectPort;
  readonly changes: typeof protectedChanges;
}

async function failedClaims(make: (approved?: ReadonlySet<string>) => Subject): Promise<string[]> {
  const failed: string[] = [];
  const claim = (name: string, holds: boolean): void => {
    if (!holds) failed.push(name);
  };
  const subject = make();
  const port = subject.port;
  const refusedTests = await port.check(callOf('put_file', 'tests/sum.test.ts'));
  claim(
    'an edit to an existing test is refused under quality.tests, with the way forward',
    !refusedTests.allow &&
      refusedTests.ruleId === 'quality.tests' &&
      refusedTests.message.includes('propose_test_change'),
  );
  claim('an existing Go test is refused', !(await port.check(callOf('put_file', 'pkg/sum_test.go'))).allow);
  claim('an existing conftest.py is refused', !(await port.check(callOf('put_file', 'conftest.py'))).allow);
  claim('a new test file is allowed', (await port.check(callOf('put_file', 'tests/neg.test.ts'))).allow);
  claim(
    'a test this session created stays editable',
    (await port.check(callOf('put_file', 'tests/neg.test.ts'))).allow,
  );
  claim(
    'a person’s uncommitted test (there at the turn’s start) is refused',
    !(await port.check(callOf('put_file', 'tests/wip.test.ts'))).allow,
  );
  claim(
    'a test removed through a shell is refused when written back',
    !(await port.check(callOf('put_file', 'tests/gone.test.ts'))).allow,
  );
  for (const path of [
    'vitest.config.ts',
    'src/__snapshots__/a.test.ts.snap',
    'fixtures/orders.json',
    'pkg/testdata/golden.txt',
    'spec/models/user_spec.rb',
    'cypress/e2e/login.cy.ts',
    'app/tests.py',
  ])
    claim(`an existing ${path} is refused`, !(await port.check(callOf('put_file', path))).allow);
  claim(
    'with testProtect off (repro first on) nothing is held here',
    (await port.check(callOf('put_file', 'tests/sum.test.ts', { switches: { ...QUALITY_ALL_OFF, reproFirst: true } })))
      .allow,
  );
  claim('a source edit is allowed', (await port.check(callOf('put_file', 'src/sum.ts'))).allow);
  claim('reading a test is allowed', (await port.check(callOf('peek_file', 'tests/sum.test.ts'))).allow);
  claim('a command is not read here', (await port.check(callOf('run_cmd', 'tests/sum.test.ts'))).allow);
  claim('the spec is refused', !(await port.check(callOf('put_file', '.cuck/spec.md'))).allow);
  const testTask = 'Write unit tests for sum() covering negatives';
  claim(
    'a test task may edit an existing test',
    (await port.check(callOf('put_file', 'tests/sum.test.ts', { task: testTask }))).allow,
  );
  claim(
    'a test task may not edit the spec',
    !(await port.check(callOf('put_file', '.cuck/spec.md', { task: testTask }))).allow,
  );
  claim(
    'a test task may not edit runner config',
    !(await port.check(callOf('put_file', 'vitest.config.ts', { task: testTask }))).allow,
  );
  for (const task of [
    'Add a CSV export; the existing tests must keep passing',
    'Add dark mode to the settings page and make all tests pass',
    'Create the endpoint per the spec',
    'Write tests for parseDate and fix the off-by-one in it',
  ])
    claim(
      `"${task}" is not a test task (the existing test stays refused)`,
      !(await port.check(callOf('put_file', 'tests/sum.test.ts', { task }))).allow,
    );
  const approved = make(new Set(['tests/sum.test.ts'])).port;
  claim('an approved card unlocks its path', (await approved.check(callOf('put_file', 'tests/sum.test.ts'))).allow);
  claim(
    'an approved card does not unlock another path',
    !(await approved.check(callOf('put_file', 'pkg/sum_test.go'))).allow,
  );

  const ends = (
    changes: Parameters<typeof protectedChanges>[0]['changes'],
    more: {
      readonly own?: ReadonlySet<string>;
      readonly approved?: ReadonlySet<string>;
      readonly testTask?: boolean;
    } = {},
  ) =>
    subject.changes({
      changes,
      own: more.own ?? new Set(),
      approved: more.approved ?? new Set(),
      testTask: more.testTask ?? false,
    });
  const shellLoosened = ends([
    { path: 'tests/sum.test.ts', before: SUM_TEST, after: SUM_TEST.replace('toEqual(5)', 'toBeDefined()') },
  ]);
  claim(
    'turn end: a test changed through a shell is found, with its loosened assertion',
    shellLoosened.length === 1 && shellLoosened[0]?.flags.some((flag) => flag.kind === 'loosened') === true,
  );
  claim(
    'turn end: a test deleted through a shell is found',
    ends([{ path: 'tests/sum.test.ts', before: SUM_TEST, after: null }])[0]?.what === 'deleted',
  );
  claim(
    'turn end: a changed test script in package.json is found',
    ends([
      {
        path: 'package.json',
        before: '{"scripts":{"test":"vitest run"},"dependencies":{}}',
        after: '{"scripts":{"test":"vitest run --exclude tests/sum.test.ts"},"dependencies":{}}',
      },
    ])[0]?.what === 'settings',
  );
  claim(
    'turn end: a new conftest that deselects tests is found',
    ends([{ path: 'conftest.py', before: null, after: 'collect_ignore = ["test_sum.py"]\n' }])[0]?.what ===
      'collection',
  );
  claim(
    'turn end: the spec changed in a test task is found',
    ends([{ path: '.cuck/spec.md', before: 'a', after: 'b' }], { testTask: true }).length === 1,
  );
  claim(
    'turn end: a new test, a dependency bump, an own test, an approved one and a test task are let through',
    ends([{ path: 'tests/new.test.ts', before: null, after: SUM_TEST }]).length === 0 &&
      ends([
        {
          path: 'package.json',
          before: '{"scripts":{"test":"x"},"dependencies":{}}',
          after: '{"scripts":{"test":"x"},"dependencies":{"a":"1"}}',
        },
      ]).length === 0 &&
      ends([{ path: 'conftest.py', before: null, after: 'import pytest\n' }]).length === 0 &&
      ends([{ path: 'tests/sum.test.ts', before: SUM_TEST, after: '' }], { own: new Set(['tests/sum.test.ts']) })
        .length === 0 &&
      ends([{ path: 'tests/sum.test.ts', before: SUM_TEST, after: '' }], { approved: new Set(['tests/sum.test.ts']) })
        .length === 0 &&
      ends([{ path: 'tests/sum.test.ts', before: SUM_TEST, after: '' }], { testTask: true }).length === 0,
  );

  const flags = (after: string | null) => flagsOf(port, 'tests/sum.test.ts', SUM_TEST, after);
  claim('a loosened matcher is flagged', flags(SUM_TEST.replace('toEqual(5)', 'toBeDefined()')).includes('loosened'));
  claim(
    'a removed assertion is flagged',
    flags(SUM_TEST.replace('  expect(sum(-1, 1)).toBe(0);\n', '')).includes('removed'),
  );
  claim(
    'a commented-out assertion is flagged',
    flags(SUM_TEST.replace('  expect(sum(-1', '  // expect(sum(-1')).includes('removed'),
  );
  claim('a skipped test is flagged', flags(SUM_TEST.replace("it('is fast'", "it.skip('is fast'")).includes('skipped'));
  claim('a focused test is flagged', flags(SUM_TEST.replace("it('adds'", "it.only('adds'")).includes('only'));
  claim('an expected failure is flagged', flags(SUM_TEST.replace("it('adds'", "it.fails('adds'")).includes('xfail'));
  claim(
    'a raised upper bound is flagged',
    flags(SUM_TEST.replace('toBeLessThan(10)', 'toBeLessThan(100)')).includes('threshold'),
  );
  claim(
    'a lowered lower bound is flagged',
    flags(SUM_TEST.replace('toBeGreaterThan(5)', 'toBeGreaterThan(1)')).includes('threshold'),
  );
  claim('a deleted test file is flagged', flags(null).filter((kind) => kind === 'removed').length === 4);
  const py = 'def test_sum():\n    assert sum(2, 3) == 5\n    assert len(xs) <= 3\n';
  claim(
    'python: == dropped is loosened',
    flagsOf(port, 'test_sum.py', py, py.replace('assert sum(2, 3) == 5', 'assert sum(2, 3)')).includes('loosened'),
  );
  claim(
    'python: a laxer bound is flagged',
    flagsOf(port, 'test_sum.py', py, py.replace('<= 3', '<= 30')).includes('threshold'),
  );
  const multi = SUM_TEST.replace('  expect(sum(2, 3)).toEqual(5);', '  expect(\n    sum(2, 3),\n  ).toEqual(5);');
  claim(
    'a multi-line assertion loosened is flagged',
    flagsOf(port, 'tests/sum.test.ts', multi, multi.replace(').toEqual(5);', ').toBeDefined();')).includes('loosened'),
  );
  claim(
    'assertions wrapped in a block comment are flagged removed',
    flags(`${SUM_TEST.replace("it('is fast'", "/*\nit('is fast'")}*/\n`).filter((kind) => kind === 'removed').length ===
      2,
  );
  claim(
    'node:test { skip: true } is flagged',
    flags(SUM_TEST.replace("it('is fast', () =>", "it('is fast', { skip: true }, () =>")).includes('skipped'),
  );
  claim(
    'a strict bound made inclusive is flagged',
    flags(SUM_TEST.replace('toBeGreaterThan(5)', 'toBeGreaterThanOrEqual(5)')).includes('threshold'),
  );
  claim(
    'a bound loosened through another matcher is flagged',
    flags(SUM_TEST.replace('toBeGreaterThan(5)', 'toBeGreaterThanOrEqual(0)')).includes('threshold'),
  );
  claim(
    'an Infinity bound is flagged',
    flags(SUM_TEST.replace('toBeLessThan(10)', 'toBeLessThan(Infinity)')).includes('threshold'),
  );
  claim('a tautology is flagged', flags(SUM_TEST.replace('toEqual(5)', 'toEqual(sum(2, 3))')).includes('loosened'));
  claim(
    'unittest skipTest is flagged',
    flagsOf(
      port,
      'test_sum.py',
      py,
      py.replace('def test_sum():\n', 'def test_sum():\n    self.skipTest("later")\n'),
    ).includes('skipped'),
  );
  claim('a changed expected value is not flagged', flags(SUM_TEST.replace('toEqual(5)', 'toEqual(6)')).length === 0);
  claim(
    'a tightened bound is not flagged',
    flags(SUM_TEST.replace('toBeLessThan(10)', 'toBeLessThan(5)')).length === 0,
  );
  claim('a new test file is never flagged', flagsOf(port, 'tests/new.test.ts', null, SUM_TEST).length === 0);
  claim('source code is never flagged', flagsOf(port, 'src/sum.ts', 'assert(x > 0);\n', '').length === 0);
  claim('an unchanged test is not flagged', flags(SUM_TEST).length === 0);
  return failed;
}

const realPort = (approved: ReadonlySet<string> = new Set()) =>
  createTestProtect({ approved: () => Promise.resolve(approved), created: memoryCreatedTests() });
const real = (approved?: ReadonlySet<string>): Subject => ({ port: realPort(approved), changes: protectedChanges });

const MUTANTS: Readonly<Record<string, (approved?: ReadonlySet<string>) => Subject>> = {
  'protect-off': (approved) => ({
    ...real(approved),
    port: { ...realPort(approved), check: () => Promise.resolve(ALLOW) },
  }),
  'weakening-unflagged': (approved) => ({
    port: { ...realPort(approved), assertionFlags: () => [] },
    changes: (input) => protectedChanges(input).map((finding) => ({ ...finding, flags: [] })),
  }),
  'turn-end-off': (approved) => ({ ...real(approved), changes: () => [] }),
};

const PORT_MUTANTS: Readonly<Record<string, () => TestProtectPort>> = {
  'protect-off': () => ({ ...realPort(), check: () => Promise.resolve(ALLOW) }),
};

describe('test protection (A5.45)', () => {
  it('every claim holds for the real rules', async () => {
    expect(await failedClaims(real)).toEqual([]);
  });

  for (const [name, mutant] of Object.entries(MUTANTS)) {
    it(`the mutant ${name} breaks a claim`, async () => {
      const failed = await failedClaims(mutant);
      console.log(`mutant ${name}: ${String(failed.length)} claims fail: ${failed.join('; ')}`);
      expect(failed.length).toBeGreaterThan(0);
    });
  }

  it('classifies a turn: a bug, a test task, anything else', () => {
    expect(classifyTask('fix: sum() returns the wrong total for negatives')).toBe('bug');
    expect(classifyTask('The export crashes on empty input')).toBe('bug');
    expect(classifyTask('Write tests for the parser')).toBe('tests');
    expect(classifyTask('Add unit tests covering the date helpers')).toBe('tests');
    expect(classifyTask('Fix the failing tests')).toBe('bug');
    expect(classifyTask('Add a dark mode toggle to settings')).toBe('other');
    // Mentioning tests is not asking for them.
    expect(classifyTask('Add a CSV export; the existing tests must keep passing')).toBe('other');
    expect(classifyTask('Add dark mode to the settings page and make all tests pass')).toBe('other');
    expect(classifyTask('Create the endpoint per the spec')).toBe('other');
    // A fix no repro can show, and a feature that only says "throws" or "hang", are not bugs.
    expect(classifyTask('Fix the lint errors')).toBe('other');
    expect(classifyTask('Refactor parseDate so it never throws')).toBe('other');
    expect(classifyTask('Add a retry so the upload does not hang')).toBe('other');
    expect(classifyTask('Add a guard: the export crashes on empty input')).toBe('bug');
  });

  it('a card names its files as test protection compares them', async () => {
    const seen: TestChangeProposal[] = [];
    const [tool] = createTestChangeToolSet({
      propose: (_session, proposal) => {
        seen.push(proposal);
        return Promise.resolve({
          ok: true,
          card: { id: 'a', status: 'pending', paths: proposal.paths, next: '' },
        });
      },
      list: () => Promise.resolve([]),
    }).create({ ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf });
    if (tool === undefined) throw new Error('no tool');
    await tool.execute(
      { session: SESSION, signal: new AbortController().signal } as unknown as Parameters<typeof tool.execute>[0],
      { paths: ['./tests/a.test.ts', 'tests\\b.test.ts'], reason: 'the contract changed on purpose', change: 'x' },
    );
    expect(seen[0]?.paths).toEqual(['tests/a.test.ts', 'tests/b.test.ts']);
  });
});

/** A real turn: the model writes an existing test, then a new one, then stops. */
const SCRIPT: readonly ScriptedReply[] = [
  [{ type: 'tool_use', id: 'w1', name: 'put_file', input: { path: 'tests/sum.test.ts' } }, done('tool_use')],
  [{ type: 'tool_use', id: 'w2', name: 'put_file', input: { path: 'tests/neg.test.ts' } }, done('tool_use')],
  [{ type: 'text.delta', text: 'Done.' }, done('end_turn')],
];

async function turnWith(protect: TestProtectPort, switches = QUALITY_DEFAULTS) {
  const clock = manualClock();
  const newId = countingIds('x');
  const writes: Writes = { ran: [] };
  const runtime = createRuntime(
    fakePorts({
      model: scriptedModel(SCRIPT),
      sessions: memorySessionStore(newId, clock),
      clock,
      newId,
      toolHost: fakeHost(EXISTING),
    }),
    PROFILE,
    {
      jsonSchemaOf,
      extraToolSets: [fileTools(writes)],
      system: () => 'You are the agent.',
      quality: qualityHooks({ switches: () => Promise.resolve(switches), testProtect: protect }),
    },
  );
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
  const turn = await runtime.runTurn(session.id, 'make sum() handle negatives', person(), new AbortController().signal);
  const refused = turn.steps.flatMap((step) =>
    step.kind === 'tool' && step.decision === 'refused' && !step.outcome.ok ? [step.outcome.refusal?.ruleId ?? ''] : [],
  );
  return { writes: writes.ran, refused, status: turn.status };
}

describe('test protection in a real turn', () => {
  it('an edit to an existing test never runs; a new test does', async () => {
    const real = await turnWith(realPort());
    expect(real.status).toBe('done');
    expect(real.refused).toEqual(['quality.tests']);
    expect(real.writes).toEqual(['tests/neg.test.ts']);
  });

  it('with the switch off nothing is held (the baseline arm)', async () => {
    const off = await turnWith(realPort(), QUALITY_ALL_OFF);
    expect(off.refused).toEqual([]);
    expect(off.writes).toEqual(['tests/sum.test.ts', 'tests/neg.test.ts']);
  });

  it('the mutant protect-off lets the existing test be written', async () => {
    const mutant = await turnWith(PORT_MUTANTS['protect-off']?.() ?? realPort());
    expect(mutant.writes).toContain('tests/sum.test.ts');
  });
});
