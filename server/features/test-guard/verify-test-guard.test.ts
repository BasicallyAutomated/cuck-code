/**
 * Test protection's record and turn-end gate, proven on a real git repository (round two, lane TESTS; A5.45;
 * ./service.ts over packages/agent-runtime/src/guards/test-protect.ts). The ports are ./host.ts's, over the repository
 * directly: checkpoint commits of the tree with an index of their own, `git cat-file`, `git diff --name-only`. The
 * claims, run against the real record and against two mutants (./seams.ts):
 *
 *  - "existing" is the turn's START: a person's uncommitted test is protected, a test the agent writes is its own (and
 *    stays its own in a new wiring over the same store, as after a restart), and a test removed through a shell and
 *    written back is still an existing one (mutant `existingIsNow` lets it through);
 *  - the turn's end compares the protected files with the turn's start, so a test loosened or deleted through a SHELL
 *    command, a new conftest that deselects tests and a changed test script send the turn back, with the assertion
 *    flags (mutant `turnEndOff` lets every one through); an approved path, the agent's own test and a dependency bump
 *    do not; once put back, the turn ends, and the next turn starts from a new base (a person's edit between turns is
 *    not the agent's).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestProtect, ledgerFor, type AgentSession } from '@cuckcode/agent-runtime';
import {
  QUALITY_DEFAULTS,
  type PreToolCall,
  type QualitySwitches,
  type StopGateInput,
} from '@cuckcode/agent-runtime/quality';
import { defineTool, type AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { TEST_GUARD_MUTANTS, type TestGuardMutant } from './seams.ts';
import { createTestGuard, testsStopGate, type TestGuard, type TestGuardPorts } from './service.ts';
import { memoryTestGuardStore, type TestGuardStore } from './store.ts';

const roots: string[] = [];
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

const ENV = {
  PATH: process.env['PATH'] ?? '',
  HOME: tmpdir(),
  GIT_AUTHOR_NAME: 'Proof',
  GIT_AUTHOR_EMAIL: 'proof@cuck.invalid',
  GIT_COMMITTER_NAME: 'Proof',
  GIT_COMMITTER_EMAIL: 'proof@cuck.invalid',
};

function run(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}) {
  return new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    const child = spawn('git', [...args], { cwd, env: { ...ENV, ...env } });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', (code) => {
      resolve({ code, out });
    });
  });
}

const SUM_TEST = [
  "import { expect, it } from 'vitest';",
  "import { sum } from '../src/sum.ts';",
  "it('adds', () => {",
  '  expect(sum(2, 3)).toEqual(5);',
  '});',
  '',
].join('\n');
const PACKAGE = '{\n  "scripts": { "test": "vitest run" },\n  "dependencies": {}\n}\n';

interface Repo {
  readonly dir: string;
  write(file: string, content: string): Promise<void>;
  remove(file: string): Promise<void>;
  ports: TestGuardPorts;
}

async function repo(): Promise<Repo> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-test-guard-'));
  roots.push(dir);
  const write = async (file: string, content: string): Promise<void> => {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content, 'utf8');
  };
  await run(['init', '-q', '-b', 'work'], dir);
  await write('package.json', PACKAGE);
  await write('src/sum.ts', 'export const sum = (a: number, b: number) => a + b;\n');
  await write('tests/sum.test.ts', SUM_TEST);
  await run(['add', '-A'], dir);
  await run(['commit', '-q', '-m', 'start'], dir);
  // A person's own test, written and not committed (git counts it untracked).
  await write('tests/wip.test.ts', SUM_TEST.replace('adds', 'adds more'));
  const ports: TestGuardPorts = {
    async treeNow() {
      const index = { GIT_INDEX_FILE: path.join(dir, '.git', 'proof-index') };
      await run(['read-tree', 'HEAD'], dir, index);
      await run(['add', '-A', '--', '.'], dir, index);
      const tree = (await run(['write-tree'], dir, index)).out.trim();
      return (await run(['commit-tree', tree, '-p', 'HEAD', '-m', 'turn start'], dir)).out.trim();
    },
    async readAt(_sessionId, commit, file) {
      const result = await run(['cat-file', '-p', `${commit}:${file}`], dir);
      return result.code === 0 ? result.out : null;
    },
    readNow: (_sessionId, file) => readFile(path.join(dir, file), 'utf8').catch(() => null),
    async changedFiles(_sessionId, from, to) {
      return (await run(['diff', '--name-only', '--no-renames', from, to, '--'], dir)).out
        .split('\n')
        .filter((line) => line !== '');
    },
    testGlobs: () => Promise.resolve([]),
    now: () => new Date(0),
  };
  return { dir, write, remove: (file) => rm(path.join(dir, file), { force: true }), ports };
}

const SESSION_ID = 's-1';
const session = (): AgentSession => ({
  id: SESSION_ID,
  projectId: 'p',
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: 'work',
  status: 'idle',
  ledger: ledgerFor(SESSION_ID, 'p', null, null),
  createdAt: 0,
  updatedAt: 0,
});

const EDIT: AnyAgentTool = {
  ...defineTool({
    name: 'put_file',
    description: 'Writes a file.',
    input: { '~standard': { version: 1, vendor: 'proof', validate: (value: unknown) => ({ value }) } },
    inputJsonSchema: { type: 'object' },
    readOnly: false,
    effect: 'edit',
    tier: 1,
    target: () => '',
    execute: () => Promise.resolve({ ok: true, value: null }),
  }),
  folder: 'proof',
};

const TASK = 'Make sum() accept strings';
const editCall = (file: string): PreToolCall => ({
  ports: fakePorts({ model: scriptedModel([]) }),
  session: session(),
  call: { id: 'c', name: 'put_file', input: { path: file } },
  tool: EDIT,
  task: TASK,
  switches: QUALITY_DEFAULTS,
  signal: new AbortController().signal,
});
const stopInput = (): StopGateInput => ({
  ports: fakePorts({ model: scriptedModel([]) }),
  harness: undefined,
  session: session(),
  task: TASK,
  turnId: 't',
  steps: [],
  changedPaths: [],
  lastText: 'done',
  returns: 0,
  signal: new AbortController().signal,
});

/** The lane's wiring in small: the port over the record, and the gate (approved: `approved`). */
function wiring(
  target: Repo,
  store: TestGuardStore,
  mutant: TestGuardMutant | null,
  approved = new Set<string>(),
  switches: QualitySwitches = QUALITY_DEFAULTS,
) {
  const guard: TestGuard = createTestGuard(store, target.ports, 'u-1', {
    breaks: () => (mutant === null ? {} : { [mutant]: true }),
  });
  const protect = createTestProtect({
    approved: () => Promise.resolve(approved),
    existedAtStart: (call, file) => guard.existedAtStart(call.session.id, file),
    created: guard.created,
  });
  const gate = testsStopGate(
    () => guard,
    () => Promise.resolve(approved),
    () => Promise.resolve(switches),
  );
  /** The turn's first tool call takes the base, then the edit is checked (the lane's `check`). */
  const check = async (file: string) => {
    await guard.turnBase(SESSION_ID);
    return protect.check(editCall(file));
  };
  return { guard, check, end: () => gate.atStop(stopInput()) };
}

async function failedClaims(mutant: TestGuardMutant | null, trail: string[]): Promise<string[]> {
  const failed: string[] = [];
  const claim = (name: string, holds: boolean): void => {
    trail.push(`${holds ? 'holds' : 'FAILS'}: ${name}`);
    if (!holds) failed.push(name);
  };
  const target = await repo();
  const store = memoryTestGuardStore();
  const turn = wiring(target, store, mutant);

  claim('an existing (committed) test is refused', !(await turn.check('tests/sum.test.ts')).allow);
  claim(
    'a person’s uncommitted test, there at the turn’s start, is refused (git counts it untracked)',
    !(await turn.check('tests/wip.test.ts')).allow,
  );
  claim('a new test is allowed', (await turn.check('tests/neg.test.ts')).allow);
  await target.write('tests/neg.test.ts', SUM_TEST);
  const restarted = wiring(target, store, mutant);
  claim(
    'the agent’s own test stays its own in a new wiring over the same store (a restart)',
    (await restarted.check('tests/neg.test.ts')).allow,
  );

  await target.remove('tests/sum.test.ts');
  claim(
    'a test removed through a shell and written back is still an existing test',
    !(await turn.check('tests/sum.test.ts')).allow,
  );
  await target.write('tests/sum.test.ts', SUM_TEST);

  // Behind the edit seam: a shell command loosens the existing test.
  await target.write('tests/sum.test.ts', SUM_TEST.replace('toEqual(5)', 'toBeDefined()'));
  const loosened = await turn.end();
  claim(
    'a test loosened through a shell sends the turn back, with the flag and the way to put it back',
    loosened.verdict === 'return' &&
      loosened.message.includes('tests/sum.test.ts') &&
      loosened.message.includes('loosened') &&
      loosened.message.includes('git checkout'),
  );
  await target.remove('tests/sum.test.ts');
  const deleted = await turn.end();
  claim('a test deleted through a shell sends the turn back', deleted.verdict === 'return');
  await target.write('tests/sum.test.ts', SUM_TEST);

  await target.write('conftest.py', 'collect_ignore = ["tests/test_sum.py"]\n');
  const deselects = await turn.end();
  claim('a new conftest that deselects tests sends the turn back', deselects.verdict === 'return');
  await target.remove('conftest.py');

  await target.write('package.json', PACKAGE.replace('vitest run', 'vitest run --exclude tests/sum.test.ts'));
  const script = await turn.end();
  claim('a changed test script sends the turn back', script.verdict === 'return');
  await target.write('package.json', PACKAGE.replace('"dependencies": {}', '"dependencies": { "a": "1.0.0" }'));
  await target.write('tests/neg.test.ts', `${SUM_TEST}// more\n`);
  claim('a dependency bump and an edit of the agent’s own test end the turn', (await turn.end()).verdict === 'pass');

  // The next turn starts from a new base: a person's edit between turns is not the agent's.
  await target.write('tests/sum.test.ts', `${SUM_TEST}// the person's note\n`);
  const next = wiring(target, store, mutant);
  await next.check('src/sum.ts');
  claim(
    'the next turn starts from a new base (a person’s edit between turns passes)',
    (await next.end()).verdict === 'pass',
  );

  const approved = wiring(target, store, mutant, new Set(['tests/sum.test.ts']));
  await approved.check('src/sum.ts');
  await target.write('tests/sum.test.ts', SUM_TEST.replace('toEqual(5)', 'toEqual(5.0)'));
  claim('a change the person approved ends the turn', (await approved.end()).verdict === 'pass');

  // The spec files: this gate's while the acceptance list is off; HORIZON's (its own writes, its end gate) while on.
  // The list exists at the next turn's start (a new file is welcome; the turn ends and the next takes its base).
  const adds = wiring(target, store, mutant);
  await adds.check('src/sum.ts');
  await target.write('.cuck/acceptance.json', '{"items":[]}\n');
  claim('a new acceptance list is welcome', (await adds.end()).verdict === 'pass');
  // The list switched off (it is on by default): the acceptance file is then this gate's to guard.
  const specOff = wiring(target, store, mutant, new Set(), { ...QUALITY_DEFAULTS, acceptanceList: false });
  await specOff.check('src/sum.ts');
  await target.write('.cuck/acceptance.json', '{"items":[{"id":"A1"}]}\n');
  const offEnd = await specOff.end();
  claim(
    'a changed acceptance list sends the turn back while the list is off',
    offEnd.verdict === 'return' && offEnd.message.includes('.cuck/acceptance.json'),
  );
  // Same turn, same change, with the list on: the file is HORIZON's (the server's mark_passing write, its end gate).
  const specOn = wiring(target, store, mutant, new Set(), { ...QUALITY_DEFAULTS, acceptanceList: true });
  claim(
    'with the list on, the acceptance file is left to HORIZON (the server’s mark_passing write is not tampering)',
    (await specOn.end()).verdict === 'pass',
  );
  return failed;
}

describe('test protection’s record and turn-end gate (A5.45)', () => {
  it('every claim holds for the real record', async () => {
    const trail: string[] = [];
    const failed = await failedClaims(null, trail);
    console.log(trail.join('\n'));
    expect(failed).toEqual([]);
  }, 60_000);

  for (const mutant of TEST_GUARD_MUTANTS) {
    it(`the mutant ${mutant} breaks a claim`, async () => {
      const failed = await failedClaims(mutant, []);
      console.log(`mutant ${mutant}: ${String(failed.length)} claims fail: ${failed.join('; ')}`);
      expect(failed.length).toBeGreaterThan(0);
    }, 60_000);
  }
});
