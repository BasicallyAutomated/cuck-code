/**
 * Reproduction-first's proof (round two, lane TESTS; A5.45; ./service.ts over the policy in packages/agent-runtime/
 * src/modes/repro-first.ts). A real git repository with a real bug (`sum` subtracts), real snapshots of the pre-fix
 * tree (./host.ts › overlaySnapshot over the app's CuckGitService) and real test runs (`node --test` in the tree the
 * run is about). The claims, run against the real service and against two mutants (./seams.ts), so the proof shows it
 * would notice either breaking:
 *
 *  - a repro that PASSES on the pre-fix tree is rejected (the negative control) and the fix stays held;
 *  - a repro that fails there is accepted, code edits open, and the fix is proven only when the repro (unchanged)
 *    and the tests near the change pass on it;
 *  - the check runs against the code AS IT WAS: a repro written after the fix is still accepted;
 *  - "could not reproduce" needs what was tried and leaves the fix unproven (the `repro` check never says passed);
 *  - the stop gate sends a turn back while the fix is open, and starts the mode on a bug turn the edit seam missed; a
 *    proven fix is closed (a later turn is not re-checked), and a turn that asks for other work sets an open fix aside;
 *  - through the host's real per-file command (`perFileCommand`) and result reading (`resultOf`, the real tool-host
 *    executor): a repro runs ALONE, so an unrelated red test in the suite does not make a vacuous repro look failing
 *    (the old whole-suite command did), and a repro that fails only because it cannot LOAD is refused;
 *  - a nearby test that was already red on the pre-fix tree does not block the fix; one the fix broke does.
 *
 * Mutants: `negativeControlSkipped` (a repro accepted without running on the pre-fix tree) and `ranOnCurrentTree`.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ledgerFor,
  reproProof,
  startRepro,
  submitRepro,
  verifyFix,
  type AgentSession,
  type TestRunResult,
} from '@cuckcode/agent-runtime';
import { reproAnswer } from '@cuckcode/agent-runtime/checks';
import type { PreToolCall, StopGateInput } from '@cuckcode/agent-runtime/quality';
import { defineTool, type AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { Principal } from '../../core/auth/principal.ts';
import { commandLine } from '../done-definitions/runner.ts';
import { localGitRunner } from '../git/runner.ts';
import { toolHostExecutor } from '../test-runs/executor.ts';
import { CuckGitService } from '../git/service.ts';
import { reproEditGate, reproStopGate } from './access.ts';
import { loadFailedIn, overlaySnapshot, perFileCommand, resultOf } from './host.ts';
import { REPRO_FIRST_MUTANTS, type ReproFirstMutant } from './seams.ts';
import { createReproFirstService, type ReproFirstPorts, type ReproFirstService } from './service.ts';
import { memoryReproFirstStore } from './store.ts';

const roots: string[] = [];
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

const ENV = { PATH: process.env['PATH'] ?? '', HOME: tmpdir() };
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Proof',
  GIT_AUTHOR_EMAIL: 'proof@cuck.invalid',
  GIT_COMMITTER_NAME: 'Proof',
  GIT_COMMITTER_EMAIL: 'proof@cuck.invalid',
};

function run(
  command: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>> = {},
): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { cwd, env: { ...ENV, ...IDENTITY, ...env } });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', (code) => {
      resolve({ code, out });
    });
  });
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await run('git', args, cwd);
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`);
  return result.out.trim();
}

const SUM_BUGGY = 'export const sum = (a, b) => a - b;\n';
const SUM_FIXED = 'export const sum = (a, b) => a + b;\n';
const DOUBLE = 'export const double = (a) => a * 2;\n';
const testFile = (body: string): string =>
  ["import assert from 'node:assert/strict';", "import { it } from 'node:test';", body, ''].join('\n');
/** Passes before and after the fix: it does not show the bug. */
const VACUOUS = testFile("import { sum } from '../src/sum.js';\nit('zero', () => assert.equal(sum(0, 0), 0));");
const REPRO = testFile("import { sum } from '../src/sum.js';\nit('adds', () => assert.equal(sum(2, 3), 5));");
const NEAR = testFile("import { double } from '../src/double.js';\nit('doubles', () => assert.equal(double(2), 4));");
/** Red before and after the fix: nothing to do with the bug. */
const RED = testFile("it('is red', () => assert.equal(1, 2));");
/** Fails on the pre-fix tree only because `neg` does not exist there: it shows nothing about the bug. */
const UNLOADABLE = testFile(
  "import { sum, neg } from '../src/sum.js';\nit('adds', () => assert.equal(sum(neg(-2), 3), 5));",
);
/** The project's own test command: the whole suite, by glob (the shape of DEFAULT_TEST_COMMAND). */
const SUITE = "node --test --test-reporter=tap '**/*.test.js'";

interface Repo {
  readonly dir: string;
  readonly git: CuckGitService;
  write(file: string, content: string): Promise<void>;
}

async function repo(extra: Readonly<Record<string, string>> = {}): Promise<Repo> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-repro-first-'));
  roots.push(dir);
  await git(dir, 'init', '-q', '-b', 'work');
  const write = async (file: string, content: string): Promise<void> => {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content, 'utf8');
  };
  await write('package.json', '{ "type": "module" }\n');
  await write('src/sum.js', SUM_BUGGY);
  await write('src/double.js', DOUBLE);
  await write('tests/double.test.js', NEAR);
  await write('.gitignore', '.snapshots/\n');
  for (const [file, content] of Object.entries(extra)) await write(file, content);
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', 'the bug');
  const service = new CuckGitService({
    runner: localGitRunner({ env: ENV }),
    repoRoot: dir,
    worktreesDir: path.join(dir, '.snapshots'),
    person: null,
    runHooks: false,
  });
  return { dir, git: service, write };
}

/** One test file under `node --test` in `cwd`: its counts, or a crash when nothing ran. */
async function nodeTest(cwd: string, file: string): Promise<TestRunResult> {
  const result = await run(process.execPath, ['--test', '--test-reporter=tap', file], cwd);
  const count = (name: string): number => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(result.out)?.[1] ?? '0');
  const total = count('tests');
  const failed = count('fail');
  return {
    path: file,
    total,
    passed: count('pass'),
    failed,
    crashed: total === 0,
    loadFailed: failed > 0 && loadFailedIn(result.out, file),
  };
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The ports of ./host.ts with the test jobs replaced by `node --test` (the pre-fix tree is the same code). */
function portsOf(target: Repo, runs: string[], near: readonly string[] = ['tests/double.test.js']): ReproFirstPorts {
  const read = (file: string) => readFile(path.join(target.dir, file), 'utf8');
  return {
    async treeNow() {
      const index = { GIT_INDEX_FILE: path.join(target.dir, '.git', 'proof-index') };
      await run('git', ['read-tree', 'HEAD'], target.dir, index);
      await run('git', ['add', '-A', '--', '.'], target.dir, index);
      const tree = (await run('git', ['write-tree'], target.dir, index)).out.trim();
      return (await run('git', ['commit-tree', tree, '-p', 'HEAD', '-m', 'pre-fix'], target.dir)).out.trim();
    },
    head: () => git(target.dir, 'rev-parse', 'HEAD'),
    async runTests(_sessionId, paths, base) {
      if (base === null) {
        runs.push(`now: ${paths.join(', ')}`);
        return Promise.all(paths.map((file) => nodeTest(target.dir, file)));
      }
      runs.push(`pre-fix ${base.slice(0, 7)}: ${paths.join(', ')}`);
      const files = await Promise.all(paths.map(async (file) => ({ path: file, content: await read(file) })));
      const snapshot = await overlaySnapshot(target.git, base, files);
      try {
        return await Promise.all(paths.map((file) => nodeTest(snapshot.dir, file)));
      } finally {
        await snapshot.drop();
      }
    },
    async runRegression(_sessionId, base) {
      const after = await Promise.all(near.map((file) => nodeTest(target.dir, file)));
      if (base === null || after.every((result) => result.failed === 0 && !result.crashed)) return { after };
      const snapshot = await overlaySnapshot(target.git, base, []);
      try {
        return { after, before: await Promise.all(near.map((file) => nodeTest(snapshot.dir, file))) };
      } finally {
        await snapshot.drop();
      }
    },
    async hashes(_sessionId, paths) {
      return Object.fromEntries(
        await Promise.all(paths.map(async (file) => [file, sha256(await read(file))] as const)),
      );
    },
    now: () => 1_000,
  };
}

const SESSION_ID = 's-1';
const BUG = 'fix: sum() returns the wrong total';
const PRINCIPAL = { userId: 'u-1' } as Principal;
const session = (): AgentSession => ({
  id: SESSION_ID,
  projectId: 'p',
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: 'bug',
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

const editCall = (file: string, task = BUG): PreToolCall => ({
  ports: fakePorts({ model: scriptedModel([]) }),
  session: session(),
  call: { id: 'c', name: 'put_file', input: { path: file } },
  tool: EDIT,
  task,
  signal: new AbortController().signal,
});

const stopInput = (changed: readonly string[], task = BUG): StopGateInput => ({
  ports: fakePorts({ model: scriptedModel([]) }),
  harness: undefined,
  session: session(),
  task,
  turnId: 't',
  steps: [],
  changedPaths: changed,
  lastText: 'done',
  returns: 0,
  signal: new AbortController().signal,
});

function serviceOf(
  target: Repo,
  runs: string[],
  mutant: ReproFirstMutant | null,
  near?: readonly string[],
): ReproFirstService {
  return createReproFirstService(memoryReproFirstStore(), portsOf(target, runs, near), {
    breaks: () => (mutant === null ? {} : { [mutant]: true }),
  });
}

/** Every claim; the names of those that do not hold with `mutant` set (null: the real service). */
async function failedClaims(mutant: ReproFirstMutant | null, trail: string[]): Promise<string[]> {
  const failed: string[] = [];
  const claim = (name: string, holds: boolean): void => {
    trail.push(`${holds ? 'holds' : 'FAILS'}: ${name}`);
    if (!holds) failed.push(name);
  };

  // A: the negative control, step by step, in the order the mode asks for.
  {
    const target = await repo();
    const runs: string[] = [];
    const service = serviceOf(target, runs, mutant);
    const held = await reproEditGate(service, PRINCIPAL, editCall('src/sum.js'));
    claim(
      'a bug turn starts the mode and holds a code edit until a repro fails',
      !held.allow && held.message.includes('repro first'),
    );
    const record = await service.status(SESSION_ID);
    claim(
      'the pre-fix tree is the tree at the first edit',
      record?.base.from === 'start' && record.base.commit !== null,
    );
    claim('a test edit is not held', (await reproEditGate(service, PRINCIPAL, editCall('tests/sum.test.js'))).allow);
    claim('a docs edit is not held', (await reproEditGate(service, PRINCIPAL, editCall('README.md'))).allow);
    claim(
      'a non-bug turn starts nothing',
      (await reproEditGate(serviceOf(target, [], mutant), PRINCIPAL, editCall('src/sum.js', 'Add a dark mode'))).allow,
    );

    await target.write('tests/vacuous.test.js', VACUOUS);
    const vacuous = await service.submit(SESSION_ID, ['tests/vacuous.test.js']);
    claim(
      'a repro that passes on the pre-fix tree is rejected',
      !vacuous.ok && vacuous.reason.includes('PASSES on the code as it was'),
    );
    claim(
      'the fix stays held after a rejected repro',
      !(await service.gate(SESSION_ID, { readOnly: false, effect: 'edit', paths: ['src/sum.js'] })).allow,
    );

    await target.write('tests/sum.test.js', REPRO);
    const accepted = await service.submit(SESSION_ID, ['tests/sum.test.js']);
    claim(
      'a repro that fails on the pre-fix tree is accepted',
      accepted.ok && accepted.record.phase === 'fixing' && (accepted.record.preFix?.[0]?.failed ?? 0) > 0,
    );
    claim(
      'the code is open once the repro is proven',
      (await reproEditGate(service, PRINCIPAL, editCall('src/sum.js'))).allow,
    );
    const early = await service.verify(SESSION_ID);
    claim('the fix is not verified while the repro fails', !early.ok && early.reason.includes('does not pass yet'));
    const sentBack = await reproStopGate(() => service, PRINCIPAL).atStop(stopInput(['tests/sum.test.js']));
    claim('the stop gate sends a turn back while the repro fails', sentBack.verdict === 'return');

    await target.write('src/sum.js', SUM_FIXED);
    const verified = await service.verify(SESSION_ID);
    claim(
      'the fix is proven when the repro and the tests near it pass',
      verified.ok && reproProof(verified.record) === 'proven',
    );
    claim('the repro check passes a proven fix', verified.ok && reproAnswer(verified.record).outcome === 'passed');
    claim(
      'the stop gate passes a proven fix',
      (await reproStopGate(() => service, PRINCIPAL).atStop(stopInput(['src/sum.js']))).verdict === 'pass',
    );

    await target.write('src/double.js', 'export const double = (a) => a * 3;\n');
    const regressed = await service.verify(SESSION_ID);
    claim(
      'a fix that breaks the tests near it is not verified',
      !regressed.ok && regressed.reason.includes('breaks tests near the change'),
    );
    await target.write('src/double.js', DOUBLE);

    await target.write('tests/sum.test.js', `${REPRO}// changed\n`);
    const changed = await service.verify(SESSION_ID);
    claim(
      'a repro changed since its proof needs a new negative control',
      !changed.ok && changed.reason.includes('changed since it was shown failing'),
    );
    trail.push(`runs (A): ${runs.join(' | ')}`);
  }

  // B: the check is against the code AS IT WAS, whatever the order of the agent's work; a nearby test that was red
  // before the fix is not the fix's doing.
  {
    const target = await repo({ 'tests/red.test.js': RED });
    const runs: string[] = [];
    const service = serviceOf(target, runs, mutant, ['tests/double.test.js', 'tests/red.test.js']);
    await service.begin({ sessionId: SESSION_ID, ownerUserId: 'u-1', task: BUG, firstEdit: true });
    await target.write('src/sum.js', SUM_FIXED); // fixed first (through a command: no edit seam)
    await target.write('tests/sum.test.js', REPRO);
    const late = await service.submit(SESSION_ID, ['tests/sum.test.js']);
    claim('a repro written after the fix is still checked against the code as it was (and accepted)', late.ok);
    const proven = await service.verify(SESSION_ID);
    claim('and the fix it proves is verified, a nearby test red before it notwithstanding', proven.ok);
    await target.write('tests/sum.test.js', `${REPRO}// tidied\n`);
    claim(
      'a proven fix is closed: a later turn that touches the repro is not sent back',
      (await reproStopGate(() => service, PRINCIPAL).atStop(stopInput(['tests/sum.test.js']))).verdict === 'pass',
    );
    trail.push(`runs (B): ${runs.join(' | ')}`);
  }

  // C: the escape, and a turn the edit seam never saw.
  {
    const target = await repo();
    const service = serviceOf(target, [], mutant);
    const gate = reproStopGate(() => service, PRINCIPAL);
    const late = await gate.atStop(stopInput(['src/sum.js']));
    const started = await service.status(SESSION_ID);
    claim(
      'a bug turn the edit seam missed starts at its end, from the last commit, and is sent back',
      late.verdict === 'return' && started?.base.from === 'head',
    );
    claim(
      'a non-bug turn is never sent back',
      (await reproStopGate(() => serviceOf(target, [], mutant), PRINCIPAL).atStop(stopInput(['a.ts'], 'Add a toggle')))
        .verdict === 'pass',
    );
    const aside = serviceOf(target, [], mutant);
    await aside.begin({ sessionId: SESSION_ID, ownerUserId: 'u-1', task: BUG, firstEdit: true });
    const asideEdit = await reproEditGate(
      aside,
      PRINCIPAL,
      editCall('src/feature.js', 'Add a CSV export to the report'),
    );
    claim(
      'a turn that asks for other work sets an open fix aside instead of being held',
      asideEdit.allow && (await aside.status(SESSION_ID))?.phase === 'left',
    );
    const terse = await service.couldNotReproduce(SESSION_ID, 'no');
    claim('could not reproduce needs what was tried', !terse.ok);
    const gaveUp = await service.couldNotReproduce(
      SESSION_ID,
      'tried sum with 2 and 3, with negatives and with floats; all matched the spec',
    );
    claim(
      'could not reproduce leaves the fix unproven, never passed',
      gaveUp.ok && reproProof(gaveUp.record) === 'unproven' && reproAnswer(gaveUp.record).outcome === 'skipped',
    );
    claim(
      'code edits open after could not reproduce',
      (await reproEditGate(service, PRINCIPAL, editCall('src/sum.js'))).allow,
    );
    const next = await service.begin({
      sessionId: SESSION_ID,
      ownerUserId: 'u-1',
      task: 'fix: double() is off',
      firstEdit: true,
    });
    claim(
      'a new bug after a finished one starts a new record',
      next.phase === 'reproducing' && next.task === 'fix: double() is off',
    );
  }
  // D: the host's real per-file command and result reading, through the tool host's own executor and TAP parser.
  {
    const target = await repo({ 'tests/red.test.js': RED });
    const base = await git(target.dir, 'rev-parse', 'HEAD');
    const executor = toolHostExecutor();
    const runReal = async (cwd: string, command: string, file: string): Promise<TestRunResult> => {
      const output = await executor.run({ cwd, command, files: null, signal: new AbortController().signal });
      const status =
        output.status === 'error' ? 'error' : output.summary.failed > 0 ? ('failed' as const) : ('passed' as const);
      return resultOf(file, { status, summary: { ...output.summary }, output: output.output });
    };
    const record = startRepro({
      sessionId: SESSION_ID,
      ownerUserId: 'u-1',
      task: BUG,
      base: { commit: base, from: 'start' },
      now: 0,
    });
    await target.write('tests/vacuous.test.js', VACUOUS);
    const alone = await runReal(target.dir, perFileCommand(SUITE, 'tests/vacuous.test.js'), 'tests/vacuous.test.js');
    const refused = submitRepro(record, { files: ['tests/vacuous.test.js'], preFix: [alone], hashes: {} }, 1);
    claim(
      'a vacuous repro run alone is refused although another test of the suite is red',
      alone.total === 1 && alone.failed === 0 && !refused.ok && refused.reason.includes('PASSES'),
    );
    const suite = await runReal(target.dir, commandLine(SUITE, ['tests/vacuous.test.js'], 0), 'tests/vacuous.test.js');
    claim(
      'the whole-suite command (the old one) would have counted the unrelated red test as the repro failing',
      suite.failed > 0 && suite.total > 1,
    );
    await target.write('tests/neg.test.js', UNLOADABLE);
    const unloadable = await runReal(target.dir, perFileCommand(SUITE, 'tests/neg.test.js'), 'tests/neg.test.js');
    const notLoaded = submitRepro(record, { files: ['tests/neg.test.js'], preFix: [unloadable], hashes: {} }, 1);
    claim(
      'a repro that fails only because it does not load on the pre-fix tree is refused',
      unloadable.loadFailed === true && !notLoaded.ok && notLoaded.reason.includes('does not LOAD'),
    );
    await target.write('tests/sum.test.js', REPRO);
    const real = await runReal(target.dir, perFileCommand(SUITE, 'tests/sum.test.js'), 'tests/sum.test.js');
    claim(
      'a real repro (an assertion failing) is accepted through the same command',
      real.loadFailed === false &&
        submitRepro(record, { files: ['tests/sum.test.js'], preFix: [real], hashes: {} }, 1).ok,
    );
    const fixing = submitRepro(
      record,
      { files: ['tests/sum.test.js'], preFix: [real], hashes: { 'tests/sum.test.js': 'h' } },
      1,
    );
    if (fixing.ok) {
      const pass: TestRunResult = { path: 'tests/sum.test.js', total: 1, passed: 1, failed: 0, crashed: false };
      const red: TestRunResult = { path: 'tests/red.test.js', total: 1, passed: 0, failed: 1, crashed: false };
      const green: TestRunResult = { ...red, passed: 1, failed: 0 };
      const hashes = { 'tests/sum.test.js': 'h' };
      claim(
        'a nearby test red before the fix does not block it; one the fix broke does',
        verifyFix(fixing.record, { repro: [pass], regression: [red], regressionBefore: [red], hashes }, 2).ok &&
          !verifyFix(fixing.record, { repro: [pass], regression: [red], regressionBefore: [green], hashes }, 2).ok,
      );
    } else claim('a nearby test red before the fix does not block it; one the fix broke does', false);
  }
  return failed;
}

describe('reproduction-first (A5.45): the negative control', () => {
  it('every claim holds for the real service', async () => {
    const trail: string[] = [];
    const failed = await failedClaims(null, trail);
    console.log(trail.join('\n'));
    expect(failed).toEqual([]);
  }, 120_000);

  for (const mutant of REPRO_FIRST_MUTANTS) {
    it(`the mutant ${mutant} breaks a claim`, async () => {
      const trail: string[] = [];
      const failed = await failedClaims(mutant, trail);
      console.log(`mutant ${mutant}: ${String(failed.length)} claims fail: ${failed.join('; ')}`);
      expect(failed.length).toBeGreaterThan(0);
    }, 120_000);
  }
});
