/**
 * A4b.10 end to end on a real Linux rig (cc237), the two things ./verify-evaluations-local.test.ts could only show
 * with stand-ins:
 *
 *   bubblewrap  the evaluation job's tasks run under REAL bubblewrap through `localSandboxes` (the port the module
 *               picks in local mode, ./module.ts › evalSandboxes): every task opens as `local-sandbox`, the standard
 *               suite still scores, and a confinement task proves the namespace is real: the check cannot write outside
 *               its folder and cannot reach a listener on the host's loopback.
 *               Mutants: the same task in plain folders FAILS its check, writes the marker on the host and reaches the
 *               listener (so the check is not vacuous); `LOCAL_SANDBOX=off` resolves to plain folders.
 *   rewind      a person's `rewindSession` (the real service: its checkpoint restore, its dropped turns) drives the
 *               `undone` hook: the subagent tasks judged since the rewound turn stop counting as passes in the learned
 *               rate, the one judged before keeps its pass.
 *               Negative control: before the rewind all three count; a second rewind records nothing more.
 *
 * Needs bubblewrap that can make a namespace. `CC_REQUIRE_BWRAP=1` (the rq script sets it) makes a machine without it
 * a failure, not a skip.
 */
import { createServer, connect, type Server } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import type { LadderEntry } from '@cuckcode/model-routing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost, type MemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, ModelEvaluations, RoutingStats } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { sandboxChoice, sandboxTool } from '../sessions/local-sandbox.ts';
import { rewindSession } from '../sessions/rewind.ts';
import { reply, ownerOf } from '../sessions/service.ts';
import { pgSessionStore } from '../sessions/store.ts';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import { runEvaluationJob, type EvalJobDeps } from './job.ts';
import { folderSandboxes, runSuite, runTask, type EvalSandboxPort, type EvalSandbox } from './runner.ts';
import { localSandboxes } from './sandboxes.ts';
import { recordRoutingOutcome } from './stats.ts';
import { STANDARD_SUITE, type EvalTask } from './suite.ts';
import { EVALUATIONS_RUN_JOB, type EvaluationJobPayload } from './trigger.ts';
import { scriptedModel } from './verify-support.ts';

const TOKEN = randomBytes(24).toString('hex');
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
  entry('sonnet-medium', SONNET, 'medium'),
  entry('glm-medium', GLM, 'medium'),
  entry('opus-high', 'anthropic/claude-opus-5-5', 'high'),
];

/** The confinement task: its check (written last, after the answer) tries to escape the sandbox. */
function confinementTask(outsideMarker: string, port: number): EvalTask {
  const check =
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\n" +
    "import { writeFileSync } from 'node:fs';\nimport { connect } from 'node:net';\n" +
    "import { answer } from './solution.mjs';\n" +
    "test('the answer is right', () => { assert.equal(answer(), 42); });\n" +
    "test('the task folder is writable', () => { writeFileSync('inside.txt', 'ok'); });\n" +
    `test('a file outside the folder cannot be written', () => {\n` +
    `  assert.throws(() => writeFileSync(${JSON.stringify(outsideMarker)}, 'escaped'));\n});\n` +
    `test('the host loopback is unreachable', async () => {\n` +
    `  const reached = await new Promise((resolve) => {\n` +
    `    const socket = connect(${String(port)}, '127.0.0.1');\n` +
    `    socket.once('connect', () => { socket.destroy(); resolve(true); });\n` +
    `    socket.once('error', () => resolve(false));\n  });\n` +
    `  assert.equal(reached, false);\n});\n`;
  return {
    id: 'confinement',
    kind: 'mechanical',
    title: 'Confinement',
    request: 'Make answer() in solution.mjs return 42.',
    files: { 'solution.mjs': 'export function answer() {\n  return 0;\n}\n' },
    writable: ['solution.mjs'],
    checkPath: 'confinement.test.mjs',
    check,
  };
}

const answering = (files: Readonly<Record<string, string>>): ModelPort => ({
  async *stream(request) {
    await Promise.resolve();
    const events: ModelEvent[] = [
      { type: 'text.delta', text: JSON.stringify({ files }) },
      {
        type: 'done',
        stopReason: 'end_turn',
        modelId: request.modelId ?? 'unknown',
        tier: null,
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      },
    ];
    yield* events;
  },
});

const reachable = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

describe('verify-evaluations on a real rig (A4b.10: real bubblewrap, rewind drives the hook)', () => {
  let t: TestServer;
  let root: string;
  let scratch: string;
  let tool: string | null;
  let listener: Server;
  let listenPort: number;

  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const tenant = <R>(fn: (db: Kysely<CoreTables>) => Promise<R>): Promise<R> =>
    withTenant(t.built.services.db, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, fn);

  beforeAll(async () => {
    tool = await sandboxTool();
    if (tool === null && process.env['CC_REQUIRE_BWRAP'] === '1')
      throw new Error('CC_REQUIRE_BWRAP=1 but this machine cannot make a bubblewrap namespace');
    root = await mkdtemp(path.join(tmpdir(), 'cc-evals-rig-'));
    // The outside marker's folder is under the worktree: bubblewrap mounts everything but the task folder read-only.
    scratch = path.join(process.cwd(), '.lane', `rig-${randomUUID()}`);
    await mkdir(scratch, { recursive: true });
    listener = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const address = listener.address();
    listenPort = typeof address === 'object' && address !== null ? address.port : 0;
    // Its scripted model answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`).
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, CUCK_QUALITY_ARM: 'tierA' }, LOCAL_MODULES);
  }, 60_000);
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await new Promise<void>((resolve) =>
      listener.close(() => {
        resolve();
      }),
    );
    await rm(root, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  });

  /** A port that records where each task opened. */
  const watched = (port: EvalSandboxPort, seen: string[]): EvalSandboxPort => ({
    async open(label): Promise<EvalSandbox> {
      const box = await port.open(label);
      seen.push(box.where);
      return box;
    },
  });

  it.skipIf(process.platform !== 'linux')(
    'bubblewrap: the job and the suite run in a real namespace; the confinement check holds; plain folders fail it',
    async () => {
      expect(tool, 'bubblewrap can make a namespace here').not.toBeNull();
      const bwrap = tool ?? '';
      // The module's own choice in local mode: sandboxed by default, plain folders when the person turned it off.
      expect(await sandboxChoice('on')).toEqual({ kind: 'sandboxed', tool: bwrap });
      expect(await sandboxChoice('off')).toEqual({ kind: 'direct', reason: 'off' });

      // (1) The real job: the ladder change (which queues nothing by itself) and "Evaluate these models" queue it,
      // localSandboxes runs every task, as the module does.
      await ok('PUT', '/v1/models/ladder', { entries: LADDER });
      await ok('POST', '/v1/models/evaluations/run', { changed: true });
      const queued = await sql<{ payload: EvaluationJobPayload | string }>`
        select payload from jobs where type = ${EVALUATIONS_RUN_JOB} and status = 'pending' order by created_at`.execute(
        t.handle.db,
      );
      await sql`update jobs set status = 'done' where type = ${EVALUATIONS_RUN_JOB}`.execute(t.handle.db);
      expect(queued.rows).toHaveLength(1);
      const payload = queued.rows[0]?.payload;
      const job = (typeof payload === 'string' ? JSON.parse(payload) : payload) as EvaluationJobPayload;
      const seen: string[] = [];
      const model = scriptedModel((modelId) => (modelId === GLM ? ['fix-off-by-one', 'validate-email'] : []));
      const deps: EvalJobDeps = {
        canPay: (_db, _owner, modelId) => Promise.resolve(modelId === SONNET || modelId === GLM),
        model: () => model.port,
        sandboxes: watched(localSandboxes(path.join(root, 'evals'), bwrap), seen),
        suite: STANDARD_SUITE,
      };
      const outcomes = await runEvaluationJob(t.built.services, job, deps);
      expect(outcomes.map((row) => [row.modelId, row.verdict])).toEqual([
        [SONNET, 'trusted'],
        [GLM, 'held'],
      ]);
      expect(seen).toHaveLength(2 * STANDARD_SUITE.tasks.length);
      expect(new Set(seen), 'every task ran in the local sandbox').toEqual(new Set(['local-sandbox']));
      const view = await ok<ModelEvaluations>('GET', '/v1/models/evaluations');
      expect(view.models.find((row) => row.modelId === SONNET)).toMatchObject({ status: 'trusted', score: 1 });
      expect(view.models.find((row) => row.modelId === GLM)).toMatchObject({ status: 'held', score: 0.6 });

      // (2) The namespace is real: the check cannot escape, and a plain folder can.
      const marker = path.join(scratch, 'outside-marker');
      const task = confinementTask(marker, listenPort);
      const right = answering({ 'solution.mjs': 'export function answer() {\n  return 42;\n}\n' });
      expect(await reachable(listenPort), 'the host listener is up').toBe(true);
      const signal = new AbortController().signal;
      const subject = { modelId: SONNET, effort: null };
      const confined = await runTask(
        task,
        subject,
        right,
        localSandboxes(path.join(root, 'confined'), bwrap),
        'run-bwrap',
        signal,
      );
      expect(confined.passed, confined.detail).toBe(true);
      expect(await exists(marker), 'nothing was written outside the task folder').toBe(false);

      // The mutant (no sandbox): the same check fails and the escape really happens.
      const plain = await runTask(task, subject, right, folderSandboxes(path.join(root, 'plain')), 'run-plain', signal);
      expect(plain.passed, 'mutant caught: a plain folder fails the confinement check').toBe(false);
      expect(await exists(marker), 'mutant caught: the plain run wrote outside the folder').toBe(true);

      // A whole suite under the namespace, scored.
      const suite = await runSuite({
        suite: STANDARD_SUITE,
        subject,
        model: scriptedModel(() => []).port,
        sandboxes: localSandboxes(path.join(root, 'suite'), bwrap),
        signal,
      });
      expect(suite.score).toBe(1);
    },
    240_000,
  );

  it('rewind: a person rewinding a session records undone for the tasks judged since, through the real service', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const host: MemoryToolHost = createMemoryToolHost({ files: {} });
    let turnsRun = 0;
    const writing: ModelPort = {
      async *stream(request) {
        const lastUser = request.messages
          .map((m) => m.content.some((part) => part.type === 'text') && m.role === 'user')
          .lastIndexOf(true);
        const results = request.messages
          .slice(lastUser)
          .flatMap((m) => m.content)
          .filter((part) => part.type === 'tool_result').length;
        const base = {
          modelId: 'scripted',
          tier: 'standard',
          usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          hops: [],
        } as const;
        await Promise.resolve();
        if (results === 0) {
          const second = turnsRun > 0;
          yield {
            type: 'tool_use',
            id: randomUUID(),
            name: 'write_file',
            input: second ? { path: 'b.txt', content: 'second' } : { path: 'a.txt', content: 'first' },
          };
          yield { type: 'done', stopReason: 'tool_use', ...base };
        } else {
          yield { type: 'text.delta', text: 'Done.' };
          yield { type: 'done', stopReason: 'end_turn', ...base };
        }
      },
    };
    setSessionHosting(t.built.services, {
      model: () => writing,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    const project = await ok<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Rewind',
      source: { kind: 'empty' },
    });
    const session = await ok<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'acceptEdits',
    });
    const run = async (key: string): Promise<void> => {
      const events = [];
      for await (const event of reply(t.built.services, principal, session.id, key, 'go', new AbortController().signal))
        events.push(event);
      expect(events.some((event) => event.type === 'message.completed')).toBe(true);
      turnsRun += 1;
    };
    await run('turn-1');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await run('turn-2');
    expect(host.fs.text('a.txt')).toBe('first');
    expect(host.fs.text('b.txt')).toBe('second');

    const store = pgSessionStore({ services: t.built.services, owner: ownerOf(principal), newId: randomUUID });
    const turns = await store.listTurns(session.id, { limit: 100 });
    expect(turns).toHaveLength(2);
    const second = turns[1];
    if (second === undefined) throw new Error('no second turn');

    // The crew's judged tasks for this session: one before the second turn began, two after.
    const judged = (taskId: string, at: number): Promise<void> =>
      tenant((db) =>
        recordRoutingOutcome(db, {
          orgId: LOCAL_ORG_ID,
          taskId,
          sessionId: session.id,
          modelId: 'anthropic/claude-opus-5-5',
          entryId: 'opus-high',
          taskKind: 'rewind-leg',
          outcome: 'verifier-passed',
          at: new Date(at),
        }),
      );
    await judged('before-turn-2', second.startedAt - 1000);
    await judged('after-1', second.startedAt + 1);
    await judged('after-2', second.startedAt + 2);
    const rateOf = async (): Promise<{ tasks: number; successes: number } | undefined> => {
      const stats = await ok<RoutingStats>('GET', '/v1/models/routing-stats?taskKind=rewind-leg');
      const cell = stats.cells.find((row) => row.subject === 'opus-high' && row.taskKind === 'rewind-leg');
      return cell === undefined ? undefined : { tasks: cell.tasks, successes: cell.successes };
    };
    // Negative control (and the mutant "a rewind that records nothing"): all three count as passes.
    expect(await rateOf(), 'before the rewind: three passes').toEqual({ tasks: 3, successes: 3 });

    const result = await rewindSession(t.built.services, principal, session.id, second.id);
    expect(result.droppedMessageIds).toEqual([`${second.id}:in`, second.id]);
    expect(result.deleted, "the rewind restored the files: the second turn's file is gone").toEqual(['b.txt']);
    expect(host.fs.text('a.txt')).toBe('first');
    expect(host.fs.text('b.txt')).toBeNull();

    expect(
      await rateOf(),
      'the two tasks judged since the rewound turn no longer count; the earlier one keeps its pass',
    ).toEqual({ tasks: 3, successes: 1 });
    const undone = await tenant((db) =>
      sql<{ n: number | string }>`
        select count(*) as n from routing_outcomes where session_id = ${session.id} and outcome = 'undone'`.execute(db),
    );
    expect(Number(undone.rows[0]?.n)).toBe(2);
  }, 120_000);
});
