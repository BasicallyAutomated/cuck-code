/**
 * verify-evaluations-ask (A4b.10, local mode on SQLite): a chain or ladder save never starts the evaluation suite by
 * itself; a person asks for it ("Evaluate these models"), seeing the count and the calls first; "Restore the default"
 * never evaluates; `EVALUATIONS_AUTO_RUN=true` brings back the old run-on-save.
 *
 *   save       a chain save and a ladder save queue no `evaluations.run` job; the list offers the moved models, with
 *              `callsPerModel` = the suite's task count and `autoRun` false
 *   ask        `runModelEvaluations { changed: true }` queues exactly one job, without `force` (the job runs the moved
 *              models under their own triggers); `changed` with a model id is refused
 *   restore    an empty chain or ladder queues nothing, with the setting off AND on
 *   setting    with EVALUATIONS_AUTO_RUN on, a save queues the job as before (the positive control: the job counter
 *              sees a queued job, so the "nothing queued" legs are not vacuous)
 *   mutant     `evaluatesOnSave` that ignores the setting or the restore is caught
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelChainList, ModelEvaluations } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { STANDARD_SUITE } from './suite.ts';
import { EVALUATIONS_RUN_JOB, evaluatesOnSave, type EvaluationJobPayload } from './trigger.ts';

const TOKEN = 'local-evaluations-ask-token-0123456789ab';
const LADDER = [
  { id: 'haiku-low', modelId: 'anthropic/claude-haiku-5-5', effort: 'low', description: 'Small work.', examples: [] },
  {
    id: 'sonnet-medium',
    modelId: 'anthropic/claude-sonnet-5-5',
    effort: 'medium',
    description: 'Most work.',
    examples: [],
  },
] as const;

interface Rig {
  readonly t: TestServer;
  readonly root: string;
}

async function rig(env: Readonly<Record<string, string>>): Promise<Rig> {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-evals-ask-'));
  const t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, ...env }, LOCAL_MODULES);
  return { t, root };
}

async function ok<T>(t: TestServer, method: string, url: string, body?: unknown): Promise<T> {
  const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
}

/** The queued evaluation jobs' payloads, taken off the queue. */
async function takeJobs(t: TestServer): Promise<EvaluationJobPayload[]> {
  const rows = await sql<{ payload: EvaluationJobPayload | string }>`
    select payload from jobs where type = ${EVALUATIONS_RUN_JOB} and status = 'pending' order by created_at`.execute(
    t.handle.db,
  );
  await sql`update jobs set status = 'done' where type = ${EVALUATIONS_RUN_JOB}`.execute(t.handle.db);
  return rows.rows.map((row) =>
    typeof row.payload === 'string' ? (JSON.parse(row.payload) as EvaluationJobPayload) : row.payload,
  );
}

/**
 * A saved chain of two models for the first job (a place change for both). A default chain is built from the vendors
 * the person has an account for, and this rig has none, so the chain is written out rather than reordered.
 */
async function reorderedChain(t: TestServer) {
  const { chains } = await ok<ModelChainList>(t, 'GET', '/v1/models/chains');
  const first = chains[0];
  if (first === undefined) throw new Error('no chain listed');
  const entries = [...LADDER].reverse().map((rung) => ({ modelId: rung.modelId, requires: [] }));
  return { role: first.role, featureKey: first.featureKey, entries };
}

describe('verify-evaluations-ask (A4b.10): a save never evaluates by itself', () => {
  let off: Rig;
  let on: Rig;
  beforeAll(async () => {
    off = await rig({});
    on = await rig({ EVALUATIONS_AUTO_RUN: 'true' });
  }, 60_000);
  afterAll(async () => {
    for (const r of [off, on]) {
      await r.t.close();
      await rm(r.root, { recursive: true, force: true });
    }
  });

  it('save: a chain save and a ladder save queue nothing; the list offers the moved models with the calls', async () => {
    const { t } = off;
    const chain = await reorderedChain(t);
    await ok(t, 'PUT', '/v1/models/chains', chain);
    expect(await takeJobs(t), 'a chain save queued an evaluation').toEqual([]);
    await ok(t, 'PUT', '/v1/models/ladder', { entries: LADDER });
    expect(await takeJobs(t), 'a ladder save queued an evaluation').toEqual([]);
    const view = await ok<ModelEvaluations>(t, 'GET', '/v1/models/evaluations');
    expect(view.autoRun).toBe(false);
    expect(view.callsPerModel).toBe(STANDARD_SUITE.tasks.length);
    for (const entry of chain.entries) expect(view.pending).toContain(entry.modelId);
    expect(view.pending).toContain('anthropic/claude-haiku-5-5');
  });

  it('ask: "Evaluate these models" queues one job for the moved models; with a model id it is refused', async () => {
    const { t } = off;
    const refused = await t.request('POST', '/v1/models/evaluations/run', {
      token: TOKEN,
      body: { changed: true, modelId: 'anthropic/claude-haiku-5-5' },
    });
    expect(refused.statusCode).toBe(400);
    expect(await takeJobs(t)).toEqual([]);
    await ok(t, 'POST', '/v1/models/evaluations/run', { changed: true });
    expect(await takeJobs(t)).toEqual([{ orgId: LOCAL_ORG_ID, userId: LOCAL_USER_ID }]);
  });

  it('restore: an empty chain or ladder queues nothing, with the setting off and on', async () => {
    for (const { t } of [off, on]) {
      const chain = await reorderedChain(t);
      await ok(t, 'PUT', '/v1/models/chains', chain);
      await takeJobs(t);
      await ok(t, 'PUT', '/v1/models/chains', { role: chain.role, featureKey: chain.featureKey, entries: [] });
      expect(await takeJobs(t), 'Restore the default queued an evaluation').toEqual([]);
      await ok(t, 'PUT', '/v1/models/ladder', { entries: [] });
      expect(await takeJobs(t), 'restoring the ladder queued an evaluation').toEqual([]);
    }
  });

  it('setting: with EVALUATIONS_AUTO_RUN on, a chain or ladder save queues the job as before', async () => {
    const { t } = on;
    const view = await ok<ModelEvaluations>(t, 'GET', '/v1/models/evaluations');
    expect(view.autoRun).toBe(true);
    await ok(t, 'PUT', '/v1/models/chains', await reorderedChain(t));
    expect(await takeJobs(t)).toEqual([{ orgId: LOCAL_ORG_ID, userId: LOCAL_USER_ID }]);
    await ok(t, 'PUT', '/v1/models/ladder', { entries: LADDER });
    expect(await takeJobs(t)).toEqual([{ orgId: LOCAL_ORG_ID, userId: LOCAL_USER_ID }]);
  });

  it('mutant: a rule that ignores the setting or the restore is caught', () => {
    const rule = evaluatesOnSave;
    const ignoresSetting = (_config: { readonly EVALUATIONS_AUTO_RUN: boolean }, entries: readonly unknown[]) =>
      entries.length > 0;
    const ignoresRestore = (config: { readonly EVALUATIONS_AUTO_RUN: boolean }) => config.EVALUATIONS_AUTO_RUN;
    const cases: [boolean, readonly unknown[], boolean][] = [
      [false, [1], false],
      [true, [1], true],
      [true, [], false],
      [false, [], false],
    ];
    for (const [auto, entries, want] of cases) expect(rule({ EVALUATIONS_AUTO_RUN: auto }, entries)).toBe(want);
    const catches = (candidate: typeof evaluatesOnSave) =>
      cases.some(([auto, entries, want]) => candidate({ EVALUATIONS_AUTO_RUN: auto }, entries) !== want);
    expect(catches(ignoresSetting), 'mutant caught: run on every save').toBe(true);
    expect(catches(ignoresRestore), 'mutant caught: run on restore').toBe(true);
  });
});
