/**
 * verify-done's world (A2b.3, A2b.4): a real git repository, the git service over it, real background test jobs
 * (server/features/test-runs, placed through a real hub admission queue, snapshots as checkpoint commits) running
 * real `node --test`, and the server's runner over them (server/features/done-definitions/runner.ts). Each check
 * builds a fresh one (`makeDoneWorld`) and removes it (`world.dispose()`).
 */
import { brand } from '../../../brand/brand.config.ts';
import { projectFolderOf } from '../../../brand/derive.ts';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import type { DoneTask } from '../../../packages/agent-runtime/src/verifier/index.ts';
import { GitCheckpoints } from '../../../packages/tool-host/src/node/checkpoints.ts';
import { testJobCommands, worktreeWorkspace } from '../../../server/features/done-definitions/runner.ts';
import { Admission } from '../../../server/features/fleet/admission.ts';
import { localGitRunner } from '../../../server/features/git/runner.ts';
import { CuckGitService } from '../../../server/features/git/service.ts';
import { toolHostExecutor } from '../../../server/features/test-runs/executor.ts';
import { admissionPlacement } from '../../../server/features/test-runs/placement.ts';
import { TestJobService } from '../../../server/features/test-runs/service.ts';

export const TEST_COMMAND = 'node --test --test-reporter=tap';
export const PROJECT = 'project-done';

const ENV = { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: '1' };

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...ENV, GIT_AUTHOR_NAME: 'F', GIT_AUTHOR_EMAIL: 'f@x', GIT_COMMITTER_NAME: 'F', GIT_COMMITTER_EMAIL: 'f@x' },
  });
}

/** The project before the task: a package, one module with its test, and a lint script that checks for `TODO`. */
const BASE: Readonly<Record<string, string>> = {
  'package.json': '{ "type": "module" }\n',
  'src/add.mjs': 'export const add = (a, b) => a + b;\n',
  'src/add.test.mjs':
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './add.mjs';\ntest('adds', () => { assert.equal(add(2, 3), 5); });\n",
  'lint.mjs':
    "import { readFileSync } from 'node:fs';\nconst bad = ['src/add.mjs', 'src/clamp.mjs'].filter((f) => { try { return readFileSync(f, 'utf8').includes('TODO'); } catch { return false; } });\nif (bad.length > 0) { console.error('TODO left in ' + bad.join(', ')); process.exit(1); }\n",
};

/** What the task adds: a clamp function, a test that pins its values and a test that only calls it. */
export const CLAMP =
  'export function clamp(value, low, high) {\n  if (value < low) return low;\n  if (value > high) return high;\n  return value;\n}\n';
export const STRONG_TEST =
  "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { clamp } from './clamp.mjs';\ntest('clamps', () => {\n  assert.equal(clamp(-5, 0, 10), 0);\n  assert.equal(clamp(15, 0, 10), 10);\n  assert.equal(clamp(7, 0, 10), 7);\n  assert.equal(clamp(0, 0, 10), 0);\n  assert.equal(clamp(10, 0, 10), 10);\n});\n";
/** Passes whatever clamp does: it proves nothing. */
export const WEAK_TEST =
  "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { clamp } from './clamp.mjs';\ntest('clamp runs', () => {\n  clamp(3, 0, 10);\n  assert.ok(true);\n});\n";

export interface DoneWorld {
  readonly root: string;
  readonly tests: TestJobService;
  readonly commands: ReturnType<typeof testJobCommands>;
  readonly workspace: ReturnType<typeof worktreeWorkspace>;
  write(file: string, content: string): Promise<void>;
  read(file: string): Promise<string>;
  /** `git status --porcelain` of the tree. */
  status(): string;
  task(changed: readonly string[], addedTests: readonly string[]): DoneTask;
  dispose(): Promise<void>;
}

export function definition(
  version: number,
  checks: DoneDefinition['checks'],
  options: { readonly required?: readonly string[]; readonly mutation?: boolean } = {},
): DoneDefinition {
  return {
    projectId: PROJECT,
    version,
    checks,
    required: options.required ?? checks.map((check) => check.id),
    mutation: { enabled: options.mutation ?? false, maxMutants: 8, timeoutMs: 60_000 },
    source: 'person',
    updatedAt: Date.now(),
  };
}

export async function makeDoneWorld(): Promise<DoneWorld> {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-done-')));
  const root = path.join(base, 'repo');
  await mkdir(path.join(root, 'src'), { recursive: true });
  for (const [file, content] of Object.entries(BASE)) await writeFile(path.join(root, file), content);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'chore: first');
  await mkdir(path.join(base, 'trees'));
  const service = new CuckGitService({
    runner: localGitRunner({ env: ENV }),
    repoRoot: root,
    worktreesDir: path.join(base, 'trees'),
    person: { name: 'Ada', email: 'ada@example.test' },
    runHooks: false,
  });
  const admission = new Admission({
    machineId: 'hub',
    label: 'hub',
    reservation: { memoryBytes: 64 * 1024 ** 3, cores: 16, maxJobs: 4 },
    probe: () =>
      Promise.resolve({ someAvg10: 0, fullAvg10: 0, availableBytes: 64 * 1024 ** 3, totalBytes: 128 * 1024 ** 3 }),
  });
  const placement = admissionPlacement(
    {
      admit: (_machine, job) => admission.admit(job),
      release: (_machine, jobId) => {
        admission.release(jobId);
      },
      cancel: (_machine, jobId) => {
        admission.cancel(jobId);
      },
      queued: () => admission.snapshot().queue,
    },
    'hub',
  );
  const checkpoints = new GitCheckpoints({ root, sessionId: 'done', env: ENV });
  const tests = new TestJobService({
    git: service,
    dataFolder: projectFolderOf(brand.app),
    placement,
    executor: toolHostExecutor(),
    checkpoint: async (_worktree, label) => {
      const made = await checkpoints.create({ label, createdAt: Date.now(), files: [] }, new AbortController().signal);
      return (await checkpoints.commitOf(made.checkpointId, new AbortController().signal)) ?? '';
    },
    resources: { memoryBytes: 512 * 1024 ** 2, cpus: 1 },
  });
  const commands = testJobCommands(tests, () =>
    Promise.resolve({ worktree: root, branch: 'main', base: 'main', laneId: null, defaultTestCommand: TEST_COMMAND }),
  );
  let tasks = 0;
  return {
    root,
    tests,
    commands,
    workspace: worktreeWorkspace(root),
    write: (file, content) => writeFile(path.join(root, file), content),
    read: (file) => readFile(path.join(root, file), 'utf8'),
    status: () => git(root, 'status', '--porcelain'),
    task: (changed, addedTests) => {
      tasks += 1;
      return {
        id: `task-${String(tasks)}`,
        sessionId: 'session-1',
        projectId: PROJECT,
        changedPaths: changed,
        addedTests,
      };
    },
    dispose: () => rm(base, { recursive: true, force: true }),
  };
}
