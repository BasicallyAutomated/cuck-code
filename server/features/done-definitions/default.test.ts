/**
 * The implicit definition of done (round two, A5.44; ./default.ts) and the session verifier that uses it
 * (../sessions/session-verifier.ts), in local mode:
 *
 *  - the definition: one typecheck per touched workspace (its `typecheck` script, else its tsconfig), the changed
 *    files' tests chosen through relative imports and run with the package's own runner, Python's `test_<module>.py`
 *    with pytest; a change no check reaches is listed, never silently passed as checked;
 *  - the wiring: no stored definition and `defaultDone` off is no verifier (as before round two); `defaultDone` on
 *    gives the implicit one, with its limits in the known unknowns; `stopGate` marks it with its close gate;
 *  - end to end through the real test-job service: a red typecheck closes as `returned`, a green one as `done`.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession } from '@cuckcode/agent-runtime';
import { closeGateOf, judgeDone } from '../../../packages/agent-runtime/src/done/gate.ts';
import { resolveHarness } from '../../../packages/agent-runtime/src/planning/harness.ts';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { VerifierReportWithDone } from '../../../packages/agent-runtime/src/contract/done.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { harnessFilesFor } from '../knowledge/files.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { DEFAULT_DONE_LIMITS, sessionVerifier } from '../sessions/session-verifier.ts';
import { defaultDefinition } from './default.ts';

const run = promisify(execFile);
const TOKEN = randomBytes(24).toString('hex');

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-default-done-'));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), content);
  }
  return root;
}

const input = (worktree: string, changedPaths: readonly string[], testCommand: string | null = null) => ({
  projectId: 'p',
  worktree,
  dataFolder: '.cuck',
  changedPaths,
  testCommand,
  now: 5,
});

describe('the implicit definition of done', () => {
  it('names only runners it knows, the project’s own Python, never browser tests, never tsc without TypeScript', async () => {
    const root = await tree({
      'package.json': JSON.stringify({}),
      'tsconfig.json': '{}',
      'm/package.json': JSON.stringify({ devDependencies: { mocha: '10' } }),
      'm/src/a.js': 'export const a = 1;\n',
      'm/src/a.test.js': "import { a } from './a.js';\n",
      'n/package.json': JSON.stringify({}),
      'n/src/b.ts': 'export const b = 1;\n',
      'n/src/b.test.ts': "import test from 'node:test';\nimport { b } from './b.ts';\n",
      'n/src/c.test.tsx': "import { b } from './b.ts';\n",
      'n/e2e/b.spec.ts': "import { test } from '@playwright/test';\nimport { b } from '../src/b.ts';\n",
      'bun/package.json': JSON.stringify({ scripts: { test: 'bun test' } }),
      'bun/x.ts': 'export const x = 1;\n',
      'bun/x.test.ts': "import { x } from './x.ts';\n",
      '.venv/bin/python': '',
      'lib/util.py': 'def f():\n    return 1\n',
      'tests/test_util.py': 'from lib.util import f\n',
    });
    try {
      const { definition, notCovered } = await defaultDefinition(
        input(root, ['m/src/a.js', 'n/src/b.ts', 'bun/x.ts', 'lib/util.py']),
      );
      const commands = definition.checks.map((check) => ('command' in check ? check.command : ''));
      expect(commands).toContain("cd 'm' && npx --no-install mocha 'src/a.test.js'");
      expect(commands).toContain("node --test --test-reporter=tap 'n/src/b.test.ts'");
      expect(commands).toContain("bun --cwd 'bun' test 'x.test.ts'");
      expect(commands).toContain(".venv/bin/python -m pytest -q 'tests/test_util.py'");
      // No tsc fallback: the project has no TypeScript (not a dependency, not installed).
      expect(commands.some((command) => (command ?? '').includes('tsc'))).toBe(false);
      expect(notCovered).toEqual(
        expect.arrayContaining([
          expect.stringContaining('n/src/b.ts: no typecheck reaches it'),
          'n/src/c.test.tsx: no test runner is known for it (the package names none)',
          'n/e2e/b.spec.ts: a browser test (left to the late gate, never run here)',
        ]),
      );
      const uv = await tree({ 'uv.lock': '', 'a.py': 'x = 1\n', 'test_a.py': 'import a\n' });
      try {
        const viaUv = await defaultDefinition(input(uv, ['a.py']));
        expect(viaUv.definition.checks.map((check) => ('command' in check ? check.command : ''))).toEqual([
          "uv run python -m pytest -q 'test_a.py'",
        ]);
      } finally {
        await rm(uv, { recursive: true, force: true });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('typechecks each touched workspace once and tests the changed files with the package’s runner', async () => {
    const root = await tree({
      'pnpm-lock.yaml': '',
      'package.json': JSON.stringify({ scripts: { typecheck: 'tsc -b' }, devDependencies: { vitest: '5' } }),
      'packages/a/package.json': JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }),
      'packages/a/src/math.ts': 'export const add = (a: number, b: number) => a + b;\n',
      'packages/a/src/other.ts': 'export const one = 1;\n',
      'packages/a/src/math.test.ts': "import { add } from './math.ts';\nadd(1, 2);\n",
      'packages/a/src/unrelated.test.ts': "import { one } from './other.ts';\n",
      'packages/b/src/b.ts': 'export const b = 2;\n',
      'README.md': '# r\n',
    });
    try {
      const { definition, notCovered } = await defaultDefinition(
        input(root, ['packages/a/src/math.ts', 'packages/a/src/other.ts', 'packages/b/src/b.ts', 'README.md']),
      );
      expect(definition.version).toBe(0);
      expect(definition.required).toEqual(definition.checks.map((check) => check.id));
      const commands = definition.checks.map((check) => [check.id, 'command' in check ? check.command : null]);
      expect(commands).toEqual([
        ['typecheck packages/a', "pnpm --dir 'packages/a' run typecheck"],
        // packages/b has no package.json of its own: the root's typecheck covers it.
        ['typecheck .', 'pnpm run typecheck'],
        // Only the test that reaches math.ts or other.ts runs, in its package, by the root's runner (vitest).
        ['tests packages/a', "pnpm --dir 'packages/a' exec vitest run 'src/math.test.ts' 'src/unrelated.test.ts'"],
      ]);
      expect(notCovered).toEqual([]);
      // A Markdown-only change is checked by nothing, and nothing claims it was.
      const none = await defaultDefinition(input(root, ['README.md']));
      expect(none.definition.checks).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('falls back to tsconfig, the project’s own test command, and says what no check reaches', async () => {
    const root = await tree({
      'package.json': JSON.stringify({ devDependencies: { typescript: '5' } }),
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      'src/a.ts': 'export const a = 1;\n',
      'src/a.test.ts': "import { a } from './a.ts';\n",
      'scripts/loose.js': 'console.log(1);\n',
      'lib/util.py': 'def f():\n    return 1\n',
      'tests/test_util.py': 'from lib.util import f\n',
    });
    try {
      const { definition, notCovered } = await defaultDefinition(
        input(root, ['src/a.ts', 'scripts/loose.js', 'lib/util.py'], 'npm test --'),
      );
      expect(definition.checks.map((check) => ('command' in check ? check.command : ''))).toEqual([
        "npx --no-install tsc --noEmit -p '.'",
        "npm test -- 'src/a.test.ts'",
        "python3 -m pytest -q 'tests/test_util.py'",
      ]);
      expect(notCovered).toEqual(['the changed Python files are not typechecked (the project configures no mypy)']);
      const bare = await tree({ 'x.ts': 'export {};\n' });
      try {
        const nothing = await defaultDefinition(input(bare, ['x.ts']));
        expect(nothing.definition.checks).toEqual([]);
        expect(nothing.notCovered).toEqual([
          'x.ts: no typecheck reaches it (no typecheck script, and no tsconfig.json with TypeScript installed)',
          'no test reaches the changed files (the selection follows relative imports, test_<module>.py and test scripts that name a changed file)',
        ]);
      } finally {
        await rm(bare, { recursive: true, force: true });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

const session = (projectId: string): AgentSession => ({
  id: 's-gate',
  projectId,
  profile: 'code',
  mode: 'ask',
  parentId: null,
  subagent: null,
  title: '',
  status: 'idle',
  ledger: ledgerFor('s-gate', projectId, null, null),
  createdAt: 0,
  updatedAt: 0,
});

describe('the session verifier under the switches (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let dir: string;

  const call = async (method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<Record<string, unknown>>();
  };
  const verifierNow = async (replyId: string) => {
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    return sessionVerifier(
      services,
      principal,
      { id: 's-gate', projectId },
      replyId,
      null,
      harnessFilesFor(services, principal, projectId),
    );
  };
  const setSwitches = (switches: Record<string, boolean | null>) =>
    call('PATCH', `/v1/code/projects/${projectId}/quality`, { switches });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-default-done-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const project = await call('POST', '/v1/code/projects', { name: 'Gate', source: { kind: 'empty' } });
    projectId = String(project['id']);
    dir = (await folderOfProject(t.built.services, projectId)) ?? '';
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('runs a plain test script the task wrote that names a changed file (a program run through child_process)', async () => {
    // test 1 of the local-model runs (2026-11-26): `test.mjs` runs `wordfreq.mjs` as a process, never imports it.
    const root = await tree({
      'wordfreq.mjs': "console.log('the 1');\n",
      'test.mjs':
        "import assert from 'node:assert';\nimport { execFileSync } from 'node:child_process';\n" +
        "const out = execFileSync('node', ['wordfreq.mjs']).toString();\nassert.equal(out.trim(), 'the 1');\n",
      'runner.test.mjs': "import { test } from 'node:test';\nimport './other.mjs';\ntest('x', () => {});\n",
      'other.mjs': 'export const x = 1;\n',
      'unrelated/test.js': "console.log('names nothing that changed');\n",
    });
    const done = await defaultDefinition(input(root, ['wordfreq.mjs', 'test.mjs', 'unrelated/test.js']));
    const scripts = done.definition.checks.flatMap((check) =>
      check.kind === 'tests' && check.id.startsWith('script ') ? [check.command] : [],
    );
    expect(scripts).toEqual(["cd '.' && node 'test.mjs'"]);
    expect(done.notCovered.join(' ')).not.toContain('no test reaches');
    // The check really passes where the code is right (run as the verifier would, from the tree's root).
    await run('sh', ['-c', scripts[0] ?? 'false'], { cwd: root });
    // A runner's test (node:test) is never run as a plain script; one naming no changed file is not one either.
    const runner = await defaultDefinition(input(root, ['other.mjs', 'runner.test.mjs']));
    expect(runner.definition.checks.some((check) => check.id.startsWith('script '))).toBe(false);
    await rm(root, { recursive: true, force: true });
  });

  it('no definition and defaultDone off: no verifier, as before round two; on: the implicit one, marked to close', async () => {
    await setSwitches({ defaultDone: false });
    expect(await verifierNow('r1')).toBeNull();
    await setSwitches({ defaultDone: null, stopGate: false });
    const reporting = await verifierNow('r2');
    expect(reporting).not.toBeNull();
    expect(closeGateOf(reporting)).toBeNull();
    await setSwitches({ stopGate: null });
    const closing = await verifierNow('r3');
    expect(closeGateOf(closing)).not.toBeNull();
    const report = (await closing?.({
      session: session(projectId),
      changedPaths: ['notes.md'],
      signal: new AbortController().signal,
    })) as VerifierReportWithDone | null;
    expect(report?.definitionVersion).toBe(0);
    expect(report?.agrees).toBe(true);
    expect(report?.checksSkipped[0]).toEqual({ name: 'definition of done', reason: DEFAULT_DONE_LIMITS });
  });

  it('end to end through the real test-job service: a planted red is returned, green is done, an old red is unverified, a harness change is red', async () => {
    expect(dir).not.toBe('');
    const git = (...args: string[]) =>
      run('git', ['-C', dir, ...args], {
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@t',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@t',
        },
      });
    // The "typecheck": fails, naming each file, when any src/*.ts says BAD.
    const check = [
      "import { readdirSync, readFileSync } from 'node:fs';",
      "const bad = readdirSync('src').filter((f) => readFileSync('src/' + f, 'utf8').includes('BAD'));",
      "for (const f of bad) console.log('src/' + f + '(1,1): error TS9999: BAD in ' + f);",
      'process.exit(bad.length === 0 ? 0 : 2);',
    ].join('\n');
    const pkg = JSON.stringify({ scripts: { typecheck: 'node check.mjs' } });
    await writeFile(path.join(dir, 'package.json'), pkg);
    await writeFile(path.join(dir, 'check.mjs'), check);
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 1;\n');
    await git('init', '-q').catch(() => undefined);
    await git('add', '-A');
    await git('commit', '-q', '-m', 'start', '--no-verify');
    const signal = new AbortController().signal;
    const judgeNow = async (replyId: string, changedPaths: readonly string[]) => {
      const verifier = await verifierNow(replyId);
      if (verifier === null || closeGateOf(verifier) === null) throw new Error('no closing verifier');
      return judgeDone({
        ports: fakePorts({ model: scriptedModel([]) }),
        harness: { ...resolveHarness({ dataFolder: '.cuck' }), verifier },
        session: session(projectId),
        changedPaths,
        signal,
      });
    };
    // A red the change made (green on the tree before it): sent back, and the check really ran.
    await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 1; // BAD\n');
    const planted = await judgeNow('r4', ['src/a.ts']);
    expect(planted?.state).toBe('returned');
    expect(planted?.state === 'returned' ? planted.reasons.join('\n') : '').toContain(
      'done command "typecheck ." failed',
    );
    // Fixed: green, done.
    await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 2;\n');
    expect((await judgeNow('r5', ['src/a.ts']))?.state).toBe('done');
    // An old red (src/b.ts was already BAD before the change): never the change's to fix, never "done" either.
    await writeFile(path.join(dir, 'src/b.ts'), 'export const b = 1; // BAD\n');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'an old red', '--no-verify');
    await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 3;\n');
    const old = await judgeNow('r6', ['src/a.ts']);
    expect(old?.state).toBe('unverified');
    expect(old?.state === 'unverified' ? old.reasons.join('\n') : '').toContain('already red before this change');
    // The same old red, plus a new one the change made in the same check: returned (the failures are compared).
    await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 4; // BAD\n');
    const both = await judgeNow('r7', ['src/a.ts']);
    expect(both?.state).toBe('returned');
    expect(both?.state === 'returned' ? both.reasons.join('\n') : '').toContain('new since before the change');
    // A harness change (the typecheck script turned into a no-op) is red, whatever the checks then say.
    await writeFile(path.join(dir, 'src/b.ts'), 'export const b = 1;\n');
    await writeFile(path.join(dir, 'src/a.ts'), 'export const a = 5;\n');
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { typecheck: 'node -e 0' } }));
    const gamed = await judgeNow('r8', ['src/a.ts', 'src/b.ts', 'package.json']);
    expect(gamed?.state).toBe('returned');
    expect(gamed?.state === 'returned' ? gamed.reasons[0] : '').toContain('harness change: package.json');
  }, 240_000);
});
