/**
 * verify-lanes' world (A2.21–A2.23): a real git repository with two little test suites, the git service
 * over it, lanes, the merge queue, the coordination log, background test jobs placed through a real hub admission
 * queue, and two registered agents. Each check builds a fresh one (`makeWorld`) and removes it (`world.dispose()`).
 * The implementations are injectable so the mutants (./lanes-mutants.ts) can swap exactly one.
 */
import { brand } from '../../../brand/brand.config.ts';
import { projectFolderOf } from '../../../brand/derive.ts';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GitCheckpoints } from '../../../packages/tool-host/src/node/checkpoints.ts';
import { CoordinationService } from '../../../server/features/coordination/service.ts';
import { Admission } from '../../../server/features/fleet/admission.ts';
import { localGitRunner } from '../../../server/features/git/runner.ts';
import { CuckGitService, type CuckGitServiceOptions } from '../../../server/features/git/service.ts';
import { Integrator } from '../../../server/features/lanes/integrator/integrator.ts';
import { TrivialConflictPolicy } from '../../../server/features/lanes/integrator/policy.ts';
import { MergeQueue, type ConflictPolicy, type MergeGate } from '../../../server/features/lanes/queue.ts';
import { LaneService, type LaneServiceOptions } from '../../../server/features/lanes/service.ts';
import { MemoryLaneStore } from '../../../server/features/lanes/store.ts';
import { toolHostExecutor } from '../../../server/features/test-runs/executor.ts';
import { admissionPlacement } from '../../../server/features/test-runs/placement.ts';
import { TestJobService, type TestJobServiceOptions } from '../../../server/features/test-runs/service.ts';

export const TEST_COMMAND = 'node --test --test-reporter=tap';
export const PROJECT = 'project-1';

const FILES: Readonly<Record<string, string>> = {
  'package.json': '{ "type": "module" }\n',
  'src/math.mjs': 'export const add = (a, b) => a + b;\n',
  'src/math.test.mjs':
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './math.mjs';\ntest('adds', () => { assert.equal(add(2, 3), 5); });\n",
  'src/words.mjs': "export const shout = (s) => s.toUpperCase() + '!';\n",
  'src/words.test.mjs':
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { shout } from './words.mjs';\ntest('shouts', () => { assert.equal(shout('hi'), 'HI!'); });\n",
};

export const ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: os.tmpdir(),
  GIT_CONFIG_NOSYSTEM: '1',
};

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...ENV, GIT_AUTHOR_NAME: 'F', GIT_AUTHOR_EMAIL: 'f@x', GIT_COMMITTER_NAME: 'F', GIT_COMMITTER_EMAIL: 'f@x' },
  });
}

export interface Implementations {
  readonly Git: new (options: CuckGitServiceOptions) => CuckGitService;
  readonly Lanes: new (options: LaneServiceOptions) => LaneService;
  readonly Queue: typeof MergeQueue;
  readonly Coordination: typeof CoordinationService;
  readonly Tests: new (options: TestJobServiceOptions) => TestJobService;
  readonly Policy: new () => ConflictPolicy;
  readonly Integrator: typeof Integrator;
}

export const REAL: Implementations = {
  Git: CuckGitService,
  Lanes: LaneService,
  Queue: MergeQueue,
  Coordination: CoordinationService,
  Tests: TestJobService,
  Policy: TrivialConflictPolicy,
  Integrator,
};

export interface World {
  readonly root: string;
  readonly git: CuckGitService;
  readonly lanes: LaneService;
  readonly store: MemoryLaneStore;
  readonly coordination: CoordinationService;
  readonly tests: TestJobService;
  /** The merge queue; `withPolicy` gives it the integrator's conflict policy (`impl.Policy`). */
  readonly queue: (gate: MergeGate, withPolicy?: boolean) => MergeQueue;
  readonly chatter: { a: string; b: string; exchanges: number }[];
  dispose(): Promise<void>;
}

export async function makeWorld(
  impl: Implementations = REAL,
  options: { readonly maxExchanges?: number } = {},
): Promise<World> {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-lanes-')));
  const root = path.join(base, 'repo');
  await mkdir(path.join(root, 'src'), { recursive: true });
  for (const [file, content] of Object.entries(FILES)) await writeFile(path.join(root, file), content);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'chore: first');
  await mkdir(path.join(base, 'trees'));
  const runner = localGitRunner({ env: ENV });
  const service = new impl.Git({
    runner,
    repoRoot: root,
    worktreesDir: path.join(base, 'trees'),
    person: { name: 'Ada', email: 'ada@example.test' },
    runHooks: false,
  });
  const chatter: World['chatter'] = [];
  const coordination = new impl.Coordination({
    visibility: { canSee: () => Promise.resolve(true) },
    chatter: { maxExchanges: options.maxExchanges ?? 4 },
    onChatter: (event) => chatter.push({ ...event }),
  });
  const store = new MemoryLaneStore();
  const lanes = new impl.Lanes({ store, git: service, coordination, cleanupAfterMs: 0 });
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
  const checkpointsBySession = new Map<string, GitCheckpoints>();
  const tests = new impl.Tests({
    git: service,
    dataFolder: projectFolderOf(brand.app),
    placement,
    executor: toolHostExecutor(),
    // The snapshot of a dirty tree: a checkpoint commit under refs/cuck/checkpoints/<lane tree>/<n>.
    checkpoint: async (worktree, label) => {
      let store = checkpointsBySession.get(worktree);
      if (store === undefined) {
        store = new GitCheckpoints({
          root: worktree,
          sessionId: `t${String(checkpointsBySession.size + 1)}`,
          env: ENV,
        });
        checkpointsBySession.set(worktree, store);
      }
      const made = await store.create({ label, createdAt: Date.now(), files: [] }, new AbortController().signal);
      return (await store.commitOf(made.checkpointId, new AbortController().signal)) ?? '';
    },
    onResult: (event) => {
      if (event.sessionId !== null) {
        coordination.deliverEvent(event.sessionId, { source: 'tests', laneId: event.laneId, text: event.text });
      }
      if (event.laneId !== null) void lanes.recordTest(event.laneId, { status: event.status, commit: event.commit });
    },
    resources: { memoryBytes: 1024 ** 3, cpus: 1 },
  });
  return {
    root,
    git: service,
    lanes,
    store,
    coordination,
    tests,
    queue: (gate, withPolicy = false) =>
      new impl.Queue({ lanes, store, coordination, gate, ...(withPolicy ? { conflicts: new impl.Policy() } : {}) }),
    chatter,
    dispose: async () => {
      admission.close();
      await rm(base, { recursive: true, force: true });
    },
  };
}

/** Two agents of one person, A and B, each on its own lane. */
export async function twoLanes(world: World, claims: { readonly a: readonly string[]; readonly b: readonly string[] }) {
  const a = await world.lanes.open({
    projectId: PROJECT,
    title: 'math',
    branch: 'lane/math',
    claims: claims.a,
    mode: 'acceptEdits',
    workers: [{ kind: 'session', id: 'sa', name: 'math-agent' }],
    openedBy: 'sa',
  });
  const b = await world.lanes.open({
    projectId: PROJECT,
    title: 'words',
    branch: 'lane/words',
    claims: claims.b,
    mode: 'acceptEdits',
    workers: [{ kind: 'session', id: 'sb', name: 'words-agent' }],
    openedBy: 'sb',
  });
  world.coordination.register({
    sessionId: 'sa',
    name: 'math-agent',
    projectId: PROJECT,
    laneId: a.lane.id,
    machineId: 'hub',
    doingNow: null,
    personId: 'ada',
  });
  world.coordination.register({
    sessionId: 'sb',
    name: 'words-agent',
    projectId: PROJECT,
    laneId: b.lane.id,
    machineId: 'hub',
    doingNow: null,
    personId: 'ada',
  });
  return { a: a.lane, b: b.lane, overlapsOfB: b.overlaps };
}
