/**
 * A project that names no test command is tested with the tree's own runner everywhere, not only by run_tests
 * (issues 2026-12-14 targeted-tests-vitest-initsuite-crash, the callers left after it). The merge gate (a definition
 * of done whose `tests` check names no command), the Code tab's "Run tests" and a definition of done's `tests` check
 * used to fall back to `node --test '**\/*.test.ts'`: every test file under plain node, so a vitest file crashed at
 * describe() (`Cannot read properties of undefined (reading 'config')`) and a green tree could not merge. Now they run
 * the tree's own runner (../test-runs/commands.ts › testRunPlan): vitest here.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeTestRun } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { testJobCommands } from '../done-definitions/runner.ts';
import { LOCAL_MODULES } from '../index.ts';
import { gateFor } from '../lanes/merge-back.ts';
import { projectTestJobs } from '../lanes/tool-ports.ts';
import type { LaneService } from '../lanes/service.ts';
import type { CuckLane } from '../lanes/store.ts';

const run = promisify(execFile);
const TOKEN = randomBytes(24).toString('hex');
const REPO_MODULES = path.resolve(import.meta.dirname, '../../../node_modules');

const git = (dir: string, ...args: string[]) =>
  run('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { cwd: dir });

async function write(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
}

/** The folder of the project just made (the one repository under its folder). */
async function projectDir(root: string): Promise<string> {
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.name === '.git') return entry.parentPath;
  }
  throw new Error('no project folder');
}

/** A vitest project with no test script: the root names vitest and nothing else says how to run its tests. */
const VITEST_APP = {
  '.gitignore': 'node_modules\n',
  'package.json': JSON.stringify({ name: 'v', type: 'module', private: true, devDependencies: { vitest: '5' } }),
  'vitest.config.ts': "import { defineConfig } from 'vitest/config';\nexport default defineConfig({});\n",
  'src/a.ts': 'export const a = (): number => 1;\n',
  'src/a.test.ts':
    "import { describe, expect, it } from 'vitest';\nimport { a } from './a.ts';\n" +
    "describe('a', () => {\n  it('is one', () => {\n    expect(a()).toBe(1);\n  });\n});\n",
};

describe('a project with no test command, outside run_tests', () => {
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-no-test-command-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LOCAL_SANDBOX: 'off' }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function project(
    name: string,
    extra: Readonly<Record<string, string>> = {},
  ): Promise<{ id: string; dir: string }> {
    const before = new Set(await readdir(root));
    const made = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name, source: { kind: 'empty' } },
    });
    expect(made.statusCode, made.body).toBe(200);
    const id = made.json<{ id: string }>().id;
    const fresh = (await readdir(root)).filter((entry) => !before.has(entry));
    const dir = await projectDir(path.join(root, fresh[0] ?? ''));
    await write(dir, { ...VITEST_APP, ...extra });
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-qm', 'fixture');
    await symlink(REPO_MODULES, path.join(dir, 'node_modules'), 'dir');
    return { id, dir };
  }

  it('the merge gate runs a `tests` check that names no command with vitest, never every file under plain node', async () => {
    const { id, dir } = await project('Gate app');
    const saved = await t.request('PUT', `/v1/code/projects/${id}/done`, {
      token: TOKEN,
      body: {
        checks: [{ kind: 'tests', id: 'tests', command: null, filter: null }],
        required: ['tests'],
        mutation: { enabled: false, maxMutants: 5, timeoutMs: 60_000 },
        baseVersion: null,
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    const opened = await openForCode(services.db, services, principal, id, 'work');
    const snapshot = path.join(root, `snapshot-${randomBytes(4).toString('hex')}`);
    // The lanes' snapshot is a detached checkout of the commit, without the dependencies (the gate lends them).
    const lanes = {
      git: {
        snapshot: async (commit: string) => {
          await git(dir, 'worktree', 'add', '-q', '--detach', snapshot, commit);
          return snapshot;
        },
        dropSnapshot: async (at: string) => {
          await git(dir, 'worktree', 'remove', '--force', at);
        },
      },
    } as unknown as LaneService;
    const lane = { tree: { machineId: null, path: dir }, treeRemoved: false } as unknown as CuckLane;
    const head = (await git(dir, 'rev-parse', 'HEAD')).stdout.trim();
    const verdict = await gateFor(services, opened, lanes)(head, lane);
    expect(verdict.summary).not.toContain("reading 'config'");
    expect(verdict.summary).not.toContain('node --test');
    expect(verdict.summary).toContain('vitest');
    expect(verdict.passed).toBe(true);
  }, 120_000);

  it('the Code tab’s Run tests runs the tree’s vitest tests with vitest, never every file under plain node', async () => {
    const { id } = await project('Code tab app');
    const started = await t.request('POST', `/v1/code/projects/${id}/test-runs`, { token: TOKEN, body: {} });
    expect(started.statusCode, started.body).toBe(200);
    let current = started.json<CodeTestRun>();
    const deadline = Date.now() + 100_000;
    while (current.status === 'running') {
      if (Date.now() > deadline) throw new Error('the test run did not finish');
      await new Promise((resolve) => setTimeout(resolve, 100));
      const polled = await t.request('GET', `/v1/code/projects/${id}/test-runs/${current.id}`, { token: TOKEN });
      current = polled.json<CodeTestRun>();
    }
    expect(current.command).not.toContain('node --test');
    expect(current.command).toContain('vitest');
    expect(current.status).toBe('passed');
    expect(current.summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
  }, 120_000);

  it('a definition-of-done `tests` check on given files runs just them with vitest when the project names no command', async () => {
    const { id, dir } = await project('Done app', {
      'src/b.test.ts':
        "import { describe, it } from 'vitest';\n" +
        "describe('b', () => {\n  it('is not asked for', () => {\n    throw new Error('a test not asked for ran');\n  });\n});\n",
    });
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    const opened = await openForCode(services.db, services, principal, id, 'work');
    const tests = await projectTestJobs(services, opened);
    const commands = testJobCommands(tests, () =>
      Promise.resolve({
        worktree: dir,
        branch: 'HEAD',
        base: 'HEAD',
        laneId: null,
        defaultTestCommand: opened.settings.testCommand,
      }),
    );
    const outcome = await commands.run({
      task: { id: 'task', sessionId: 'session', projectId: id, changedPaths: ['src/a.ts'], addedTests: [] },
      command: null,
      files: ['src/a.test.ts'],
      expectExit: 0,
      label: 'tests',
      timeoutMs: null,
      signal: new AbortController().signal,
    });
    expect(outcome.detail).toMatch(/^1 of 1 passed/);
    expect(outcome.status).toBe('passed');
  }, 120_000);
});
