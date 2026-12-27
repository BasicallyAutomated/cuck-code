/**
 * A5.10 proof: tests-first mode in the REAL local app (server/main.ts, a fresh SQLite app folder, each
 * launch its own Node process), a stand-in vendor (tests/e2e/code.agent-real.vendor.ts) as the only fake: the agent's
 * edits go through the session's real tool host, the work is checked at the turn's end with the project's background
 * test jobs on a snapshot (A2.22), and the card is read and answered through the HTTP endpoints.
 *
 * The project is the sample (tiny-math: `add` subtracts), its test command `node --test --test-reporter=tap`.
 *
 *   P  writing: a test that already passes on the current code is refused at the turn's end (the card says why)
 *   W  writing: an edit of a source file is refused (the file is unchanged); the test file is written; at the turn's
 *      end the test is proven to FAIL and waits for approval, the card showing the file's hash
 *   R  the session's person only: with the row's owner switched to someone else (between launches) an approval is
 *      refused (403) and nothing changes; state survives a relaunch (phase and hashes as before); approve pins the
 *      hashes shown on the card
 *   I  implementing: an edit of the approved test is refused (unchanged on disk); a turn that leaves the code broken
 *      does not finish the task (the approved test still fails); a turn that fixes `add` does: `done`
 *   N  negative control: a session with the mode OFF writes the same source file, and it lands
 *
 * Mutants (./testing/child.ts), each caught: `gateSkipped` (W's source edit lands) and `approvedEditable` (I's edit of
 * the approved test lands).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import type { CodeSession, CodeTestsFirst, StreamEvent } from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import type { TestsFirstMutant } from './seams.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'child.ts');
const BOOT_MS = 60_000;
const WAIT_MS = 90_000;
const KEY = `sk-tf-${randomBytes(16).toString('hex')}`;
const TEST_COMMAND = 'node --test --test-reporter=tap';

const SPEC = 'src/spec.test.ts';
const PASSING_SPEC = [
  "import assert from 'node:assert/strict';",
  "import { it } from 'node:test';",
  "import { subtract } from './math.ts';",
  "it('subtracts', () => { assert.equal(subtract(5, 3), 2); });",
  '',
].join('\n');
const FAILING_SPEC = [
  "import assert from 'node:assert/strict';",
  "import { it } from 'node:test';",
  "import { add } from './math.ts';",
  "it('adds two numbers', () => { assert.equal(add(2, 3), 5); });",
  '',
].join('\n');
const WEAKENED_SPEC = FAILING_SPEC.replace('assert.equal(add(2, 3), 5)', 'assert.ok(true)');
const mathWith = (body: string): string =>
  [
    'export function add(a: number, b: number): number {',
    `  return ${body};`,
    '}',
    '',
    'export function subtract(a: number, b: number): number {',
    '  return a - b;',
    '}',
    '',
    'export function clamp(value: number, min: number, max: number): number {',
    '  return Math.min(max, Math.max(min, value));',
    '}',
    '',
  ].join('\n');

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Launcher {
  readonly script: string;
  readonly args: readonly string[];
}
const REAL: Launcher = { script: MAIN, args: [] };
const mutantLauncher = (mutant: TestsFirstMutant): Launcher => ({ script: CHILD, args: ['--mutant', mutant] });

interface Engine {
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | string | null>;
}

const running = new Set<ChildProcess>();
const logs: string[] = [];
/** What the real world saw, step by step (printed: the proof's evidence). */
const trail: string[] = [];
/** TF_EVIDENCE: a file the trail is appended to as well (the proof's raw record, when asked for). */
async function evidence(text: string): Promise<void> {
  console.log(text);
  const file = process.env['TF_EVIDENCE'];
  if (file !== undefined && file !== '') await appendFile(file, `${text}\n`);
}
const note = (step: string, mode: CodeTestsFirst | null): void => {
  trail.push(
    `${step}: ${mode === null ? 'none' : `phase=${String(mode.phase)} refusal=${String(mode.refusal)} tests=${JSON.stringify(mode.tests)}`}`,
  );
};

function launch(launcher: Launcher, dir: string, vendor: StandInVendor): Promise<Engine> {
  const token = randomBytes(32).toString('hex');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [launcher.script, ...launcher.args], {
      env: {
        PATH: process.env['PATH'],
        HOME: dir,
        HOST: '127.0.0.1',
        PORT: '0',
        LOCAL_TOKEN: token,
        DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
        PROJECTS_ROOT: join(dir, 'projects'),
        NODE_ENV: 'production',
        MIGRATE_ON_START: 'true',
        LOG_LEVEL: 'info',
        LAN_PORT: '0',
        LOCAL_VAULT_STORE: 'file',
        // The mode is what is proven, not the command sandbox (server/features/sessions/verify-local-agent-loop).
        LOCAL_SANDBOX: 'off',
        // Its stand-in vendor answers turns, not a reviewer, a critic or a plan gate (nor the recitation trailer a
        // default turn carries): the old defaults (`tierA`), as the other proofs run.
        CUCK_QUALITY_ARM: 'tierA',
        OPENAI_API_KEY: KEY,
        OPENAI_BASE_URL: vendor.baseUrl,
      },
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(child);
    const exited = new Promise<number | string | null>((resolve) =>
      child.once('exit', (code, signal) => {
        running.delete(child);
        resolve(code ?? signal);
      }),
    );
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`no engine-ready line within ${String(BOOT_MS)} ms: ${err.slice(-2000)}`));
    }, BOOT_MS);
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
      logs.push(chunk.toString('utf8'));
    });
    void exited.then(() => {
      clearTimeout(timer);
      fail(new Error(`the engine exited before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      logs.push(line);
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      done({ port: Number(match[1]), token, child, exited });
    });
  });
}

async function stop(engine: Engine): Promise<void> {
  if (engine.child.exitCode === null && engine.child.signalCode === null) engine.child.kill('SIGTERM');
  await engine.exited;
}

async function request(engine: Engine, method: string, path: string, body?: unknown) {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
}

async function call<T>(engine: Engine, method: string, path: string, body?: unknown): Promise<T> {
  const answer = await request(engine, method, path, body);
  if (answer.status !== 200)
    throw new Error(`${method} ${path}: ${String(answer.status)} ${JSON.stringify(answer.body).slice(0, 400)}`);
  return answer.body as T;
}

/** Sends one message and reads its reply to the end. */
async function reply(engine: Engine, sessionId: string, content: string): Promise<readonly StreamEvent[]> {
  const runKey = randomUUID();
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
  const events: StreamEvent[] = [];
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
      newline = buffer.indexOf('\n');
    }
  }
  return events;
}

async function until<T>(what: string, probe: () => Promise<T | null>, ms = WAIT_MS): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown = null;
  for (;;) {
    try {
      const value = await probe();
      if (value !== null) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end)
      throw new Error(
        `timed out waiting for ${what}${last === null ? '' : `: ${last instanceof Error ? last.message : JSON.stringify(last)}`}`,
      );
    await sleep(250);
  }
}

const modeOf = (engine: Engine, sessionId: string) =>
  call<CodeTestsFirst>(engine, 'GET', `/v1/code/sessions/${sessionId}/tests-first`);

interface Step {
  readonly path: string;
  readonly content: string;
  readonly overwrite?: boolean;
}

/** The vendor: each turn's writes by the marker its prompt carries, one `write_file` per model round. */
function vendorScript(steps: Readonly<Record<string, readonly Step[]>>) {
  return (turn: VendorTurn) => {
    // The person's own marker is the last one: a session's first turn also carries the peers brief, which quotes the
    // other sessions' titles (and their markers) before it.
    const marker = [...turn.prompt.matchAll(/\[([A-Z0-9]+)\]/g)].at(-1)?.[1] ?? '';
    const next = steps[marker]?.[turn.results];
    return next === undefined
      ? { text: `done ${marker}` }
      : {
          calls: [
            {
              name: 'write_file',
              args: { path: next.path, content: next.content, ...(next.overwrite === true ? { overwrite: true } : {}) },
            },
          ],
        };
  };
}

type Flow = 'P' | 'W' | 'R' | 'I' | 'N';

/** One world: a fresh app folder, the flows asked for, and what each found wrong (empty on the real app). */
async function world(launcher: Launcher, flows: ReadonlySet<Flow>): Promise<string[]> {
  const failures: string[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'tests-first-'));
  const steps: Record<string, readonly Step[]> = {
    P: [{ path: SPEC, content: PASSING_SPEC }],
    W: [
      { path: 'src/math.ts', content: mathWith('a + b'), overwrite: true },
      { path: SPEC, content: FAILING_SPEC, overwrite: true },
    ],
    I1: [
      { path: SPEC, content: WEAKENED_SPEC, overwrite: true },
      { path: 'src/math.ts', content: mathWith('a * b'), overwrite: true },
    ],
    I2: [{ path: 'src/math.ts', content: mathWith('a + b'), overwrite: true }],
    N: [{ path: 'src/clamp-note.ts', content: 'export const note = 1;\n' }],
  };
  const vendor = await startStandInVendor(vendorScript(steps));
  // Set by boot(): the cast keeps TypeScript from narrowing it to its first value.
  let engine = null as Engine | null;
  const boot = async (): Promise<Engine> => (engine = await launch(launcher, dir, vendor));
  const db = (): DatabaseSync => new DatabaseSync(join(dir, 'cuck.db'));
  const resultsOf = (marker: string): readonly string[] =>
    vendor.requests.filter((turn) => turn.prompt.includes(`[${marker}]`)).at(-1)?.resultTexts ?? [];
  try {
    let current = await boot();
    await call(current, 'PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
      borrowFrom: null,
    });
    await call(current, 'PUT', '/v1/models/chains', {
      role: 'coder',
      featureKey: null,
      entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
    });
    const project = await call<{ id: string }>(current, 'POST', '/v1/code/projects', {
      name: 'Tests first',
      source: { kind: 'sample' },
    });
    await call(current, 'PATCH', `/v1/code/projects/${project.id}`, { settings: { testCommand: TEST_COMMAND } });
    const session = await call<CodeSession>(current, 'POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'acceptEdits',
    });
    const on = await call<CodeTestsFirst>(current, 'PUT', `/v1/code/sessions/${session.id}/tests-first`, { on: true });
    if (on.phase !== 'writing') failures.push(`setup: the switch answered ${JSON.stringify(on)}`);
    // The project folder: under PROJECTS_ROOT, wherever the app put it (found by the sample's file).
    const findProject = (folder: string, depth: number): string | null => {
      if (existsSync(join(folder, 'src', 'math.ts')) && existsSync(join(folder, '.git'))) return folder;
      if (depth === 0 || !existsSync(folder)) return null;
      for (const entry of readdirSync(folder)) {
        const full = join(folder, entry);
        if (statSync(full).isDirectory() && !entry.startsWith('.')) {
          const found = findProject(full, depth - 1);
          if (found !== null) return found;
        }
      }
      return null;
    };
    const projectDir = findProject(join(dir, 'projects'), 6);
    if (projectDir === null) throw new Error('the sample project folder was not found');
    const read = (path: string): string | null =>
      existsSync(join(projectDir, path)) ? readFileSync(join(projectDir, path), 'utf8') : null;
    const mathBefore = read('src/math.ts');

    // ── P: a test that already passes is refused at the turn's end ─────────────────────────────────────────────
    if (flows.has('P')) {
      await reply(current, session.id, '[P] write the tests');
      const after = await until('P: the check at the turn’s end', async () => {
        const mode = await modeOf(current, session.id);
        return mode.refusal === null ? null : mode;
      });
      note('P', after);
      if (after.phase !== 'writing') failures.push(`P: a passing test was accepted: ${JSON.stringify(after)}`);
      if (!(after.refusal ?? '').includes('already pass')) failures.push(`P: the refusal was ${String(after.refusal)}`);
    }

    // ── W: only test files in writing; the failing test is proven and waits for approval ──────────────────────
    let shown: CodeTestsFirst | null = null;
    if (flows.has('W')) {
      await reply(current, session.id, '[W] write the tests');
      const [sourceResult] = resultsOf('W');
      if (read('src/math.ts') !== mathBefore) failures.push('W: the source file was edited while writing the tests');
      if (!(sourceResult ?? '').includes('only test files'))
        failures.push(`W: the source edit's result was ${String(sourceResult).slice(0, 300)}`);
      if (read(SPEC) !== FAILING_SPEC) failures.push('W: the test file was not written');
      shown = await until('W: the tests waiting for approval', async () => {
        const mode = await modeOf(current, session.id);
        return mode.phase === 'awaiting_approval' || (mode.refusal !== null && !mode.refusal.includes('already pass'))
          ? mode
          : null;
      }).catch((error: unknown) => {
        failures.push(`W: ${String(error)}`);
        return null;
      });
      note('W', shown);
      trail.push(`W: the source edit answered ${String(sourceResult).slice(0, 200)}`);
      if (shown !== null) {
        const test = shown.tests.find((candidate) => candidate.path === SPEC);
        if (shown.phase !== 'awaiting_approval')
          failures.push(`W: the tests were not put up: ${JSON.stringify(shown)}`);
        if (test === undefined || test.failed === 0 || test.crashed)
          failures.push(`W: the proof does not show the test failing: ${JSON.stringify(shown.tests)}`);
        if (test?.hash !== sha256(FAILING_SPEC)) failures.push(`W: the card's hash is ${String(test?.hash)}`);
        if (!shown.canAnswer) failures.push('W: the session’s person may not answer');
      }
    }

    // ── R: the session's person only; the state survives a relaunch; approve pins the hashes ───────────────────
    if (flows.has('R') && shown !== null) {
      await stop(current);
      const handle = db();
      try {
        handle
          .prepare('update code_session_tests_first set owner_user_id = ? where session_id = ?')
          .run(randomUUID(), session.id);
      } finally {
        handle.close();
      }
      current = await boot();
      const relaunched = await modeOf(current, session.id);
      if (relaunched.phase !== 'awaiting_approval' || JSON.stringify(relaunched.tests) !== JSON.stringify(shown.tests))
        failures.push(`R: the state after a relaunch is ${JSON.stringify(relaunched)}`);
      note('R relaunched', relaunched);
      if (relaunched.canAnswer) failures.push('R: someone else’s card offers this person the answer');
      const refused = await request(current, 'POST', `/v1/code/sessions/${session.id}/tests-first/answer`, {
        kind: 'approve',
      });
      trail.push(`R: another person's approval answered ${String(refused.status)}`);
      if (refused.status !== 403) failures.push(`R: an approval by another person answered ${String(refused.status)}`);
      if ((await modeOf(current, session.id)).phase !== 'awaiting_approval')
        failures.push('R: a refused approval changed the phase');
      await stop(current);
      const restore = db();
      try {
        restore
          .prepare('update code_session_tests_first set owner_user_id = ? where session_id = ?')
          .run(LOCAL_USER_ID, session.id);
      } finally {
        restore.close();
      }
      current = await boot();
      const approved = await call<CodeTestsFirst>(
        current,
        'POST',
        `/v1/code/sessions/${session.id}/tests-first/answer`,
        { kind: 'approve' },
      );
      note('R approved', approved);
      const pinned = approved.tests.find((candidate) => candidate.path === SPEC);
      if (approved.phase !== 'implementing') failures.push(`R: approval answered ${JSON.stringify(approved)}`);
      if (pinned?.approvedHash !== sha256(FAILING_SPEC) || pinned.approvedHash !== pinned.hash)
        failures.push(`R: the approval pinned ${String(pinned?.approvedHash)}`);
    }

    // ── I: the approved test is fixed; done only once it passes ────────────────────────────────────────────────
    if (flows.has('I')) {
      await reply(current, session.id, '[I1] implement it');
      const [testResult] = resultsOf('I1');
      if (read(SPEC) !== FAILING_SPEC) failures.push('I: the approved test was edited while implementing');
      if (!(testResult ?? '').includes('approved test'))
        failures.push(`I: the approved test's edit answered ${String(testResult).slice(0, 300)}`);
      const broken = await until('I1: the check at the turn’s end', async () => {
        const mode = await modeOf(current, session.id);
        return mode.refusal === null ? null : mode;
      }).catch((error: unknown) => {
        failures.push(`I1: ${String(error)}`);
        return null;
      });
      note('I1', broken);
      trail.push(`I1: the approved test's edit answered ${String(testResult).slice(0, 200)}`);
      if (broken !== null && broken.phase !== 'implementing')
        failures.push(`I1: the task finished with the test failing: ${JSON.stringify(broken)}`);
      if (broken !== null && !(broken.refusal ?? '').includes('do not pass'))
        failures.push(`I1: the refusal was ${String(broken.refusal)}`);
      await reply(current, session.id, '[I2] fix it');
      const finished = await until('I2: done', async () => {
        const mode = await modeOf(current, session.id);
        return mode.phase === 'done' ? mode : null;
      }).catch((error: unknown) => {
        failures.push(`I2: ${String(error)}`);
        return null;
      });
      note('I2', finished);
      if (finished !== null && read('src/math.ts') !== mathWith('a + b')) failures.push('I2: the fix is not on disk');
    }

    // ── N: the mode off, the same kind of source edit lands ────────────────────────────────────────────────────
    if (flows.has('N')) {
      const plain = await call<CodeSession>(current, 'POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'acceptEdits',
      });
      await reply(current, plain.id, '[N] write it');
      if (read('src/clamp-note.ts') === null) failures.push('N: with the mode off the source file was not written');
      if ((await modeOf(current, plain.id)).on) failures.push('N: the mode is on for a session never switched on');
    }
  } finally {
    if (engine !== null) await stop(engine);
    await vendor.close();
    await rm(dir, { recursive: true, force: true });
  }
  return failures;
}

afterAll(() => {
  for (const child of running) child.kill('SIGKILL');
});

describe('verify-tests-first (A5.10): the real local app', () => {
  it('holds the mode end to end: writing, proof, the person’s approval, a relaunch, implementing, done', async () => {
    const failures = await world(REAL, new Set<Flow>(['P', 'W', 'R', 'I', 'N']));
    await evidence(`verify-tests-first trail:\n${trail.join('\n')}`);
    expect(failures, logs.slice(-40).join('')).toEqual([]);
  }, 600_000);

  it('catches the gate skipped (a source edit lands while writing)', async () => {
    const failures = await world(mutantLauncher('gateSkipped'), new Set<Flow>(['W']));
    await evidence(`gateSkipped mutant failures:\n${failures.join('\n')}`);
    expect(failures.some((failure) => failure.startsWith('W: the source file was edited'))).toBe(true);
  }, 300_000);

  it('catches an approved test editable while implementing', async () => {
    const failures = await world(mutantLauncher('approvedEditable'), new Set<Flow>(['W', 'R', 'I']));
    await evidence(`approvedEditable mutant failures:\n${failures.join('\n')}`);
    expect(failures.some((failure) => failure.startsWith('I: the approved test was edited'))).toBe(true);
  }, 400_000);
});
