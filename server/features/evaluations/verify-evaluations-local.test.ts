/**
 * verify-evaluations in LOCAL mode (A4b.10, L.7): the same verifier as ./verify-evaluations.test.ts on SQLite, with
 * the local app's modules (LOCAL_MODULES) and its one person, a SCRIPTED model and the real background-test executor
 * in sandbox folders. The person in local mode manages the app, so there is no member or stranger leg here (the
 * The old hosted database file keeps those).
 *
 *   caught    a planted worse model is HELD below the trusted score; the good one is trusted
 *   learned   success rates per entry and task kind equal the hand-worked oracle over planted ledger rows and
 *             outcomes; an unknown kind is a gap, never 0%
 *   session   through the session's own routing (../sessions/ladder.ts › `ladderRoutingFor`): a held model is never
 *             routed (mutant: the held models kept on the list); the crew's judged turns are recorded and change
 *             where the next task of the kind starts (negative control: before any outcome, the router's pick; mutant:
 *             no rates learned)
 *   undo      a person's rewind that undoes a session's subagent work records `undone` for each task judged since
 *             then and LOWERS that entry's learned rate (mutant: a rewind that records nothing leaves the rate; negative
 *             control: a task judged before the rewound turn keeps its pass)
 *   sandbox   an evaluation task runs inside a sandbox: the runner's (a stand-in that records `ensure`/`exec`), its
 *             folder the sandbox's /work under the storage root, stopped and removed after (mutant: the host folder)
 *   mutants   rates pooled across kinds, an undo counted as success, a held model still on the routing ladder
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LadderEntry } from '@cuckcode/model-routing';
import type { ModelEvaluations, RoutingStats } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { ladderRoutingFor } from '../sessions/ladder.ts';
import type { SandboxService } from '../sandboxes/service.ts';
import { runEvaluationJob, type EvalJobDeps } from './job.ts';
import { folderSandboxes, runTask } from './runner.ts';
import { runnerSandboxes } from './sandboxes.ts';
import { routingLadder } from './service.ts';
import { recordRoutingOutcome, recordUndoneSince, routingStats, STATS_DECISIONS } from './stats.ts';
import { STANDARD_SUITE } from './suite.ts';
import { EVALUATIONS_RUN_JOB, type EvaluationJobPayload } from './trigger.ts';
import {
  assignedModel,
  heldStillRouted,
  ORACLE,
  plantEvidence,
  pooledKinds,
  recordedOutcomeLeg,
  routerSaying,
  scriptedModel,
  undoAsSuccess,
} from './verify-support.ts';

const TOKEN = 'local-evaluations-token-0123456789abcdef';
const SONNET = 'anthropic/claude-sonnet-5-5';
const GLM = 'fireworks/glm-5p3';
const entry = (id: string, modelId: string, effort: LadderEntry['effort']): LadderEntry => ({
  id,
  modelId,
  effort,
  description: `${id} work.`,
  examples: [],
});
const LADDER: readonly LadderEntry[] = [
  entry('haiku-low', 'anthropic/claude-haiku-5-5', 'low'),
  entry('sonnet-medium', SONNET, 'medium'),
  entry('glm-medium', GLM, 'medium'),
  entry('opus-high', 'anthropic/claude-opus-5-5', 'high'),
];

describe('verify-evaluations (A4b.10, local mode on SQLite)', () => {
  let t: TestServer;
  let root: string;
  let principal: Principal;
  const model = scriptedModel((modelId) =>
    modelId === GLM ? ['fix-off-by-one', 'validate-email', 'nightly-schedule'] : [],
  );
  const deps = (): EvalJobDeps => ({
    canPay: (_db, _owner, modelId) => Promise.resolve(modelId === SONNET || modelId === GLM),
    model: () => model.port,
    sandboxes: folderSandboxes(path.join(root, 'sandboxes')),
    suite: STANDARD_SUITE,
  });
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const tenant = <R>(fn: (db: Kysely<CoreTables>) => Promise<R>): Promise<R> =>
    withTenant(t.built.services.db, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, fn);
  /** The queued evaluation jobs' payloads, taken off the queue (the verifier runs them with its stand-ins). */
  const takeJobs = async (): Promise<EvaluationJobPayload[]> => {
    const db = t.handle.db;
    const rows = await sql<{ payload: EvaluationJobPayload | string }>`
      select payload from jobs where type = ${EVALUATIONS_RUN_JOB} and status = 'pending' order by created_at`.execute(
      db,
    );
    await sql`update jobs set status = 'done' where type = ${EVALUATIONS_RUN_JOB}`.execute(db);
    return rows.rows.map((row) =>
      typeof row.payload === 'string' ? (JSON.parse(row.payload) as EvaluationJobPayload) : row.payload,
    );
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-evals-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    principal = await localPrincipal(t.handle.db, new Date());
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('caught: the worse model is held below the trusted score, the good one is trusted', async () => {
    await ok('PUT', '/v1/models/ladder', { entries: LADDER });
    expect(await takeJobs(), 'a ladder save alone queues nothing').toEqual([]);
    await ok('POST', '/v1/models/evaluations/run', { changed: true });
    const jobs = await takeJobs();
    expect(jobs).toEqual([{ orgId: LOCAL_ORG_ID, userId: LOCAL_USER_ID }]);
    const outcomes = await runEvaluationJob(
      t.built.services,
      jobs[0] ?? { orgId: LOCAL_ORG_ID, userId: LOCAL_USER_ID },
      deps(),
    );
    expect(outcomes.map((row) => [row.modelId, row.verdict])).toEqual([
      [SONNET, 'trusted'],
      [GLM, 'held'],
    ]);
    const view = await ok<ModelEvaluations>('GET', '/v1/models/evaluations');
    expect(view.models.find((row) => row.modelId === GLM)).toMatchObject({ status: 'held', score: 0.4, baseline: 1 });
    expect(view.models.find((row) => row.modelId === SONNET)).toMatchObject({ status: 'trusted', score: 1 });
    const real = await tenant((db) => routingLadder(db));
    expect(real.ladder.entries.map((value) => value.id)).toEqual(['haiku-low', 'sonnet-medium', 'opus-high']);
    const mutant = await tenant((db) => routingLadder(db, heldStillRouted));
    expect(
      mutant.ladder.entries.some((value) => value.modelId === GLM),
      'mutant caught: a held model is on the routing ladder',
    ).toBe(true);
  }, 240_000);

  it('session: a held model is never routed; a recorded outcome changes the next assignment (mutants)', async () => {
    const at = { id: randomUUID(), projectId: randomUUID() };
    const routingFor = (
      router: Parameters<typeof ladderRoutingFor>[3],
      variant?: Parameters<typeof ladderRoutingFor>[4],
    ) => ladderRoutingFor(t.built.services, principal, at, router, variant);
    expect(await assignedModel(await routingFor(routerSaying('glm-medium')), 'local-held')).not.toBe(GLM);
    expect(
      await assignedModel(await routingFor(routerSaying('glm-medium'), { dropHeld: false }), 'local-held-mutant'),
      'mutant caught: a held model is routed',
    ).toBe(GLM);
    const leg = await recordedOutcomeLeg({
      routingFor,
      routerPick: 'opus-high',
      learnedEntry: 'haiku-low',
      passes: 3,
      prefix: 'local',
    });
    expect(leg.before, 'negative control: no outcomes, the router decides').toBe('opus-high');
    expect(leg.after).toBe('haiku-low');
    expect(leg.afterReason).toMatch(/^learned: /);
    expect(leg.mutant, 'mutant caught: outcomes learned nothing').toBe('opus-high');
    const written = await tenant((db) =>
      sql<{ n: number | string }>`select count(*) as n from routing_outcomes where session_id = ${at.id}`.execute(db),
    );
    expect(Number(written.rows[0]?.n)).toBe(3);
  }, 60_000);

  it('undo: rewinding past subagent work records undone and lowers the entry rate (mutant, negative control)', async () => {
    const session = randomUUID();
    const base = t.built.services.now().getTime();
    const rateOf = async (): Promise<{ tasks: number; successes: number } | undefined> => {
      const stats = await ok<RoutingStats>('GET', '/v1/models/routing-stats?taskKind=undo-leg');
      const cell = stats.cells.find((row) => row.subject === 'opus-high' && row.taskKind === 'undo-leg');
      return cell === undefined ? undefined : { tasks: cell.tasks, successes: cell.successes };
    };
    const judged = (taskId: string, minutes: number): Promise<void> =>
      tenant((db) =>
        recordRoutingOutcome(db, {
          orgId: LOCAL_ORG_ID,
          taskId,
          sessionId: session,
          modelId: 'anthropic/claude-opus-5-5',
          entryId: 'opus-high',
          taskKind: 'undo-leg',
          outcome: 'verifier-passed',
          at: new Date(base + minutes * 60_000),
        }),
      );
    await judged('early', 0);
    await judged('late-1', 10);
    await judged('late-2', 11);
    // This state is also the mutant (a rewind that records nothing): the assertion after the undo fails it.
    expect(await rateOf(), 'before the undo: three passes').toEqual({ tasks: 3, successes: 3 });
    const undo = (at: number): Promise<number> =>
      tenant((db) =>
        recordUndoneSince(db, {
          orgId: LOCAL_ORG_ID,
          sessionId: session,
          since: new Date(base + 5 * 60_000),
          at: new Date(base + at * 60_000),
        }),
      );
    expect(await undo(20)).toBe(2);
    expect(await rateOf(), 'the two undone tasks no longer count; the earlier one keeps its pass').toEqual({
      tasks: 3,
      successes: 1,
    });
    expect(await undo(30), 'a second rewind of the same work records nothing more').toBe(0);
  }, 60_000);

  it('sandbox: an evaluation task runs inside the runner sandbox, not a host folder; mutant: the folder', async () => {
    const calls = { ensured: [] as string[], execs: [] as string[], stopped: [] as string[] };
    const dirs = new Map<string, string>();
    const projectsRoot = path.join(root, 'storage');
    const nodeDir = path.dirname(process.execPath);
    // A stand-in runner: `/work` is the task's folder under the storage root, as the real runner mounts it.
    const fake = {
      ensure: (input: { project: { projectId: string; scope: string } }) => {
        calls.ensured.push(`${input.project.scope}:${input.project.projectId}`);
        dirs.set(input.project.projectId, path.join(projectsRoot, 'server', input.project.projectId));
        return Promise.resolve({ sandboxId: `sb-${input.project.projectId}` });
      },
      exec: (_runner: string, id: string, argv: readonly string[], cwd: string) => {
        calls.execs.push(cwd);
        const dir = dirs.get(id.slice(3)) ?? '';
        const at = argv.indexOf('/bin/sh');
        const withPath = [...argv.slice(0, at), `PATH=${nodeDir}:/usr/bin:/bin`, ...argv.slice(at)];
        return new Promise((resolve) => {
          execFile(
            withPath[0] ?? '',
            withPath.slice(1),
            { cwd: cwd.replace('/work', dir), maxBuffer: 1 << 24 },
            (error, stdout, stderr) => {
              resolve({
                exitCode: error === null ? 0 : typeof error.code === 'number' ? error.code : 1,
                stdout,
                stderr,
                truncated: false,
                timedOut: false,
              });
            },
          );
        });
      },
      stopProject: (projectId: string) => {
        calls.stopped.push(projectId);
        return Promise.resolve(1);
      },
    } as unknown as SandboxService;
    const task = STANDARD_SUITE.tasks.find((row) => row.id === 'slugify');
    if (task === undefined) throw new Error('the standard suite has no slugify task');
    const subject = { modelId: SONNET, effort: null };
    const signal = new AbortController().signal;
    const runner = runnerSandboxes({ sandboxes: fake, runnerId: 'r1', profile: 'default', projectsRoot });
    const seen: string[] = [];
    const watching = {
      open: async (label: string) => {
        const box = await runner.open(label);
        seen.push(box.where, box.dir);
        return box;
      },
    };
    const result = await runTask(task, subject, model.port, watching, 'run-1', signal);
    expect(result.passed, result.detail).toBe(true);
    expect(seen[0]).toBe('runner');
    expect(seen[1]?.startsWith(path.join(projectsRoot, 'server') + path.sep)).toBe(true);
    expect(calls.ensured).toHaveLength(1);
    expect(calls.ensured[0]).toMatch(/^server:/);
    expect(calls.execs.length, 'the check ran through the sandbox exec').toBeGreaterThan(0);
    expect(calls.execs.every((cwd) => cwd === '/work' || cwd.startsWith('/work/'))).toBe(true);
    expect(calls.stopped, 'the sandbox was stopped after the task').toHaveLength(1);
    await expect(access(seen[1] ?? '')).rejects.toThrow();
    // The mutant: the plain host folder never asks the runner for anything.
    const before = calls.ensured.length;
    const folderSeen: string[] = [];
    const plain = folderSandboxes(path.join(root, 'sandboxes'));
    const mutant = await runTask(
      task,
      subject,
      model.port,
      {
        open: async (label: string) => {
          const box = await plain.open(label);
          folderSeen.push(box.where);
          return box;
        },
      },
      'run-2',
      signal,
    );
    expect(mutant.passed).toBe(true);
    expect(folderSeen[0], 'mutant caught: the host folder is not a sandbox').toBe('folder');
    expect(calls.ensured.length, 'mutant caught: no sandbox was asked for').toBe(before);
  }, 120_000);

  it('learned: rates equal the planted rows per kind; a gap is never 0%; the mutants are caught', async () => {
    // The session leg's verify outcomes are on the books too: the planted oracle is read for its own kinds.
    await tenant((db) => plantEvidence(db, LOCAL_ORG_ID, LOCAL_USER_ID, t.built.services.now()));
    const stats = await ok<RoutingStats>('GET', '/v1/models/routing-stats');
    const planted = stats.cells.filter((cell) => cell.taskKind === 'explore' || cell.taskKind === 'feature');
    expect(
      planted.map(({ subject, taskKind, tasks, successes, costUsd, unpricedTasks }) => ({
        subject,
        taskKind,
        tasks,
        successes,
        costUsd,
        unpricedTasks,
      })),
    ).toEqual(ORACLE);
    expect(stats.costShown).toBe(true);
    const unknown = await ok<RoutingStats>('GET', '/v1/models/routing-stats?taskKind=merge-conflict');
    expect(unknown.cells).toEqual([]);
    expect(unknown.starts).toEqual([expect.objectContaining({ taskKind: 'merge-conflict', entryId: null })]);
    for (const [name, learn] of [
      ['pooled kinds', pooledKinds],
      ['undo as success', undoAsSuccess],
    ] as const) {
      const mutated = await tenant((db) => routingStats(db, principal, {}, { ...STATS_DECISIONS, learnRates: learn }));
      const cells = mutated.cells.filter((cell) => cell.taskKind === 'explore' || cell.taskKind === 'feature');
      const same =
        JSON.stringify(cells.map((cell) => [cell.subject, cell.taskKind, cell.successes])) ===
        JSON.stringify(ORACLE.map((row) => [row.subject, row.taskKind, row.successes]));
      expect(same, `mutant caught: ${name}`).toBe(false);
    }
  }, 60_000);
});
