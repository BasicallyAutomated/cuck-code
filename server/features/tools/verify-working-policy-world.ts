/**
 * verify-working-policy's world (A4g.14): a real git repository with four small modules' tests, the git service over
 * it, a real background test-job service (snapshots as checkpoint commits, the import-graph selection, a hub
 * admission queue) running real `node --test`, and a session of the REAL agent runtime with a scripted model whose
 * `run_tests` goes through the server's own TESTS port (server/features/lanes/tool-ports.ts › `testsToolPort`). The
 * project's working policy comes from its stored settings, read by the server's own `projectView`.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { brand } from '../../../brand/brand.config.ts';
import { appFolderOf, projectFolderOf } from '../../../brand/derive.ts';
import { createRuntime } from '../../../packages/agent-runtime/src/runtime.ts';
import { CODE_PROFILE } from '../../../packages/agent-runtime/src/profiles/index.ts';
import type { StartingContextItem } from '../../../packages/agent-runtime/src/loop/context.ts';
import type { TestPolicy, TestSelection } from '../../../packages/agent-runtime/src/policy/working-policy.ts';
import { done, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import {
  attachHostExtension,
  fileSystemInstructionSource,
  TESTS,
  type InstructionSource,
} from '../../../packages/agent-runtime/src/tools/index.ts';
import { GitCheckpoints } from '../../../packages/tool-host/src/node/checkpoints.ts';
import { NodeFs } from '../../../packages/tool-host/src/node/index.ts';
import { projectView } from '../code/projects-service.ts';
import { Admission } from '../fleet/admission.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { testsToolPort } from '../lanes/tool-ports.ts';
import type { CuckLane } from '../lanes/store.ts';
import { toolHostExecutor } from '../test-runs/executor.ts';
import { admissionPlacement } from '../test-runs/placement.ts';
import { TestJobService, type TestJobView } from '../test-runs/service.ts';
import { instructionSections } from './session.ts';

/** The server's app folder (whose `rules/*.md` count as rules files), as the brand derives it. */
export const APP_FOLDER = appFolderOf(brand.app.name);

const ENV = { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: '1' };
const COMMAND = 'node --test --test-reporter=tap';

const test = (name: string, module: string, call: string, expected: string): string =>
  `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ${name} } from './${module}';\ntest('${name}', () => { assert.equal(${call}, ${expected}); });\n`;

const BASE: Readonly<Record<string, string>> = {
  'package.json': '{ "type": "module" }\n',
  'AGENTS.md': '# Sample\n\nSmall modules, one test each.\n',
  'src/add.mjs': 'export const add = (a, b) => a + b;\n',
  'src/add.test.mjs': test('add', 'add.mjs', 'add(2, 3)', '5'),
  'src/mul.mjs': 'export const mul = (a, b) => a * b;\n',
  'src/mul.test.mjs': test('mul', 'mul.mjs', 'mul(2, 3)', '6'),
};

/** The change the session makes: a module, its unit test, and the change's own named proof. */
const CHANGE: Readonly<Record<string, string>> = {
  'src/clamp.mjs': 'export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));\n',
  'src/clamp.test.mjs': test('clamp', 'clamp.mjs', 'clamp(15, 0, 10)', '10'),
  'src/clamp.proof.test.mjs': test('clamp', 'clamp.mjs', 'clamp(-5, 0, 10)', '0'),
};

type Job = TestJobView & { readonly selection?: TestSelection & { readonly overridden: boolean } };

export interface PolicyRun {
  readonly context: readonly StartingContextItem[];
  readonly system: string;
  readonly jobs: { readonly change: Job; readonly merge: Job; readonly gate: Job };
}

export interface PolicyWorld {
  readonly instructions: InstructionSource;
  session(policy: TestPolicy): Promise<PolicyRun>;
  dispose(): Promise<void>;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...ENV, GIT_AUTHOR_NAME: 'F', GIT_AUTHOR_EMAIL: 'f@x', GIT_COMMITTER_NAME: 'F', GIT_COMMITTER_EMAIL: 'f@x' },
  }).trim();
}

/** The project as the server reads it from its row: `settings.testPolicy` is the stored setting. */
function project(policy: TestPolicy) {
  const now = new Date(0);
  const row = {
    id: 'project-policy',
    scope: 'personal' as const,
    org_id: null,
    owner_id: 'user-1',
    created_by: 'user-1',
    name: 'Policy sample',
    description: '',
    permission_mode: 'ask' as const,
    settings: { testCommand: COMMAND, testPolicy: policy },
    branch: 'main',
    created_at: now,
    updated_at: now,
    last_opened_at: null,
  };
  // The row as the database hands it over: kysely types `id` and `description` as `Generated` (phantom insert
  // types), which a selected row has already filled in, so the plain row is cast through unknown.
  return projectView(row as unknown as Parameters<typeof projectView>[0]);
}

const call = (id: string, step: string) =>
  [{ type: 'tool_use', id, name: 'run_tests', input: { step } } as const, done('tool_use')] as const;

/** A structured wait: the job's own status ends it, never a guess at how long is enough. */
async function settled(tests: TestJobService, id: string): Promise<TestJobView> {
  const deadline = Date.now() + 120_000;
  for (;;) {
    const view = await tests.view(id);
    if (view.status !== 'queued' && view.status !== 'running') return view;
    if (Date.now() > deadline) throw new Error(`test job ${id} did not finish`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export async function policyWorld(): Promise<PolicyWorld> {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-policy-')));
  const root = path.join(base, 'repo');
  await mkdir(path.join(root, 'src'), { recursive: true });
  for (const [file, content] of Object.entries(BASE)) await writeFile(path.join(root, file), content);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'chore: first');
  await mkdir(path.join(base, 'trees'));
  for (const [file, content] of Object.entries(CHANGE)) await writeFile(path.join(root, file), content);
  const instructions = fileSystemInstructionSource(await NodeFs.create(root));
  const service = new CuckGitService({
    runner: localGitRunner({ env: ENV }),
    repoRoot: root,
    worktreesDir: path.join(base, 'trees'),
    person: { name: 'Ada', email: 'ada@example.test' },
    runHooks: false,
  });
  const lane: CuckLane = {
    id: 'lane-policy',
    projectId: 'project-policy',
    title: 'clamp',
    branch: 'main',
    base: 'main',
    baseCommit: git(root, 'rev-parse', 'HEAD'),
    tree: { path: root, machineId: null },
    workers: [],
    openedBy: null,
    mode: 'ask',
    claims: [],
    status: 'active',
    dependsOn: [],
    lastTest: null,
    createdAt: 0,
    updatedAt: 0,
    endedAt: null,
    treeRemoved: false,
    version: 1,
  };
  const testService = (sessionId: string): TestJobService => {
    const admission = new Admission({
      machineId: 'hub',
      label: 'hub',
      reservation: { memoryBytes: 64 * 1024 ** 3, cores: 16, maxJobs: 2 },
      probe: () =>
        Promise.resolve({ someAvg10: 0, fullAvg10: 0, availableBytes: 64 * 1024 ** 3, totalBytes: 128 * 1024 ** 3 }),
    });
    const checkpoints = new GitCheckpoints({ root, sessionId, env: ENV });
    return new TestJobService({
      git: service,
      dataFolder: projectFolderOf(brand.app),
      placement: admissionPlacement(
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
      ),
      executor: toolHostExecutor(),
      checkpoint: async (_worktree, label) => {
        const made = await checkpoints.create(
          { label, createdAt: Date.now(), files: [] },
          new AbortController().signal,
        );
        return (await checkpoints.commitOf(made.checkpointId, new AbortController().signal)) ?? '';
      },
      resources: { memoryBytes: 512 * 1024 ** 2, cpus: 1 },
    });
  };

  return {
    instructions,
    async session(policy) {
      const settings = project(policy).settings;
      const tests = testService(`policy-${policy}`);
      const model = scriptedModel([
        call('t1', 'change'),
        call('t2', 'merge'),
        call('t3', 'gate'),
        [{ type: 'text.delta', text: 'Changed, merged, gated.' }, done('end_turn')],
      ]);
      const ports = fakePorts({ model });
      attachHostExtension(
        ports,
        TESTS,
        testsToolPort({
          tests,
          sessionLane: () => Promise.resolve(lane),
          command: () => Promise.resolve(settings.testCommand),
          policy: () => Promise.resolve(settings.testPolicy),
        }),
      );
      const runtime = createRuntime(ports, CODE_PROFILE, {
        jsonSchemaOf: () => ({ type: 'object' }),
        sections: instructionSections(
          () => Promise.resolve(instructions),
          APP_FOLDER,
          () => Promise.resolve(settings.testPolicy),
        ),
      });
      const session = await runtime.createSession({
        projectId: 'project-policy',
        title: 'clamp',
        mode: 'ask',
        ceiling: { max: 'auto', reason: 'keys' },
      });
      const signal = new AbortController().signal;
      const context = (await runtime.startingContext(session.id, signal)).items;
      const turn = await runtime.runTurn(
        session.id,
        'Add clamp, then merge it, then run the gate.',
        { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
        signal,
      );
      const listings = turn.steps.flatMap((step) =>
        step.kind === 'tool' && step.outcome.ok ? [step.outcome.value as Job] : [],
      );
      const [change, merge, gate] = await Promise.all(
        listings.map(async (listing): Promise<Job> => {
          const view = await settled(tests, listing.id);
          return listing.selection === undefined ? view : { ...view, selection: listing.selection };
        }),
      );
      if (change === undefined || merge === undefined || gate === undefined)
        throw new Error(
          `the session ran ${String(listings.length)} test steps, not 3 (turn ${turn.status}: ${String(turn.error)})`,
        );
      return { context, system: model.requests[0]?.system ?? '', jobs: { change, merge, gate } };
    },
    dispose: () => rm(base, { recursive: true, force: true }),
  };
}
