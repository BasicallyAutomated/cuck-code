/**
 * The supervisor's protections, each one a switch (backlog supervisor-behavior-configurable, the owner). Every one is on by default; a project's switch beats its
 * organisation's (the app's, in local mode). Off, a protection does nothing and its events say nothing; on, it behaves
 * as before. One check per protection, at the one place it fires:
 *
 *  - the pass's mechanical checks (./checks.ts): loops, stalls, unanswered prompts, spend, a stuck queue;
 *  - the progress check (the cheap model's judgment, ./service.ts);
 *  - a workflow's converge loop that never settles (./workflow-loops.ts, under loops);
 *  - inside the turn: test protection and repro first (the turn's quality switches, ../quality/wiring.ts), the loop
 *    breaker's repeats and overthinking (../sessions/service.ts), the unfinished-work stop gate.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentSession } from '@cuckcode/agent-runtime';
import { QUALITY_DEFAULTS } from '@cuckcode/agent-runtime/quality';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CodeSupervisorStatus, SupervisorProtectionValues } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { projectSwitches, qualityHooksFor } from '../quality/wiring.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { queueHarness } from '../work-queue/verify-queue.test-support.ts';
import { mechanicalSignal, type TargetSnapshot } from './checks.ts';
import { ALL_PROTECTIONS_ON, chatProtectionLayer, turnLoopBreaker } from './protections.ts';
import { DEFAULT_THRESHOLDS, SUPERVISOR_RULES } from './rules.ts';
import { supervise, superviseTarget } from './service.ts';
import { configureSupervisor } from './state.ts';
import { superviseStuckLoops } from './workflow-loops.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;
const now = 1000 * MINUTE;
const off = (key: keyof SupervisorProtectionValues): SupervisorProtectionValues => ({
  ...ALL_PROTECTIONS_ON,
  [key]: false,
});

const base: TargetSnapshot = {
  key: 'session:s',
  target: { kind: 'session', sessionId: 's' },
  owner: { userId: 'u', orgId: null },
  projectId: 'p',
  sessionId: 's',
  title: 't',
  goal: 'g',
  running: true,
  lastEventAt: now - MINUTE,
  waitingOnPerson: false,
  toolSteps: [],
  prompts: [],
  windowSpendUsd: 0,
  progressInWindow: 1,
  progressAllTime: 1,
  queuedSince: null,
  modelId: null,
  tier: null,
};

const step = { name: 'fs.edit', key: '{"path":"a.ts"}', error: null, at: now - MINUTE };
/** One snapshot per mechanical check, each showing only that check's trouble. */
const TROUBLE = {
  loops: { ...base, toolSteps: Array.from({ length: DEFAULT_THRESHOLDS.loopRepeats }, () => step) },
  stalls: { ...base, lastEventAt: now - (DEFAULT_THRESHOLDS.stalledMinutes + 1) * MINUTE },
  unansweredPrompts: {
    ...base,
    prompts: [{ id: 'p1', askedAt: now - (DEFAULT_THRESHOLDS.unansweredMinutes + 1) * MINUTE, decidedAt: null }],
  },
  spend: { ...base, windowSpendUsd: DEFAULT_THRESHOLDS.burnUsd + 1, progressInWindow: 0 },
  stuckQueue: {
    ...base,
    running: false,
    queuedSince: now - (DEFAULT_THRESHOLDS.queueStuckMinutes + 1) * MINUTE,
  },
} as const satisfies Partial<Record<keyof SupervisorProtectionValues, TargetSnapshot>>;
const SIGNAL = {
  loops: 'looping',
  stalls: 'stalled',
  unansweredPrompts: 'unanswered_prompt',
  spend: 'budget_burn',
  stuckQueue: 'queue_stuck',
} as const;

describe('the mechanical checks, one switch each', () => {
  for (const key of Object.keys(TROUBLE) as (keyof typeof TROUBLE)[]) {
    it(`${key}: on finds ${SIGNAL[key]}, off finds nothing`, () => {
      const check = (protections: SupervisorProtectionValues) =>
        mechanicalSignal(TROUBLE[key], DEFAULT_THRESHOLDS, now, SUPERVISOR_RULES, protections);
      expect(mechanicalSignal(TROUBLE[key], DEFAULT_THRESHOLDS, now)?.kind).toBe(SIGNAL[key]);
      expect(check(ALL_PROTECTIONS_ON)?.kind).toBe(SIGNAL[key]);
      expect(check(off(key))).toBeNull();
    });
  }
});

describe('the protections, stored and enforced (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const protect = (scope: 'project' | 'organization', protections: Partial<SupervisorProtectionValues>) =>
    call<CodeSupervisorStatus>('PUT', `/v1/code/projects/${projectId}/supervisor/protections`, {
      scope,
      protections,
    });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-protections-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, [
      ...LOCAL_MODULES,
      queueHarness({ options: { concurrency: 0 } }),
    ]);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Guard', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('starts all on, and a project’s switch beats the app’s', async () => {
    const start = await call<CodeSupervisorStatus>('GET', `/v1/code/projects/${projectId}/supervisor`);
    expect(start.protections).toEqual({ organization: {}, project: {}, effective: ALL_PROTECTIONS_ON });
    await protect('organization', { spend: false, stalls: false });
    const status = await protect('project', { stalls: true, loops: false });
    expect(status.protections.organization).toEqual({ spend: false, stalls: false });
    expect(status.protections.project).toEqual({ stalls: true, loops: false });
    expect(status.protections.effective).toEqual({ ...ALL_PROTECTIONS_ON, spend: false, loops: false });
    // The thresholds are a layer of their own: saving them leaves the protections as they were.
    const thresholds = await call<CodeSupervisorStatus>('PUT', `/v1/code/projects/${projectId}/supervisor/thresholds`, {
      scope: 'project',
      thresholds: { stalledMinutes: 9 },
    });
    expect(thresholds.protections.effective).toEqual(status.protections.effective);
    await protect('organization', {});
    expect((await protect('project', {})).protections.effective).toEqual(ALL_PROTECTIONS_ON);
  });

  it('stuck queue: off, a queued run that waits too long is left alone; on, it is flagged', async () => {
    const run = await workQueueOf(t.built.services).queue.enqueue({
      owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
      projectId,
      work: { kind: 'subagent', sessionId: randomUUID(), parentSessionId: randomUUID() },
      ledger: { kind: 'project', projectId },
      budget: { maxCostUsd: null, maxWallMs: null },
    });
    await sql`update work_runs set enqueued_at = ${new Date(t.now().getTime() - 20 * MINUTE)} where id = ${run.id}`.execute(
      t.handle.db,
    );
    await protect('project', { stuckQueue: false });
    const quiet = await supervise(t.built.services);
    expect(quiet.steps.some((taken) => taken.key === `run:${run.id}`)).toBe(false);
    await protect('project', {});
    const flagged = await supervise(t.built.services);
    expect(flagged.steps.find((taken) => taken.key === `run:${run.id}`)?.signal.kind).toBe('queue_stuck');
  });

  it('progress check: off, the cheap model is never asked; on, its verdict is a step', async () => {
    const asked: string[] = [];
    const none = () => Promise.resolve(null);
    configureSupervisor(t.built.services, {
      judgment: {
        judge: (request) => {
          asked.push(request.goal);
          return Promise.resolve({ verdict: 'drifting', reason: 'it renames variables' });
        },
      },
      effects: { nudge: none, restart: none, strongerModel: none, pause: none, reassign: none },
    });
    const at = t.now().getTime();
    const snapshot = (key: string): TargetSnapshot => ({
      ...base,
      key,
      owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
      projectId,
      goal: 'Fix the rounding bug',
      lastEventAt: at,
      turnStartedAt: at - 30 * MINUTE,
      toolSteps: [{ ...step, at }],
    });
    const quiet = await superviseTarget(
      t.built.services,
      snapshot(`session:${randomUUID()}`),
      DEFAULT_THRESHOLDS,
      off('progressCheck'),
    );
    expect(quiet).toBeNull();
    expect(asked).toEqual([]);
    const taken = await superviseTarget(
      t.built.services,
      snapshot(`session:${randomUUID()}`),
      DEFAULT_THRESHOLDS,
      ALL_PROTECTIONS_ON,
    );
    expect(taken?.signal.kind).toBe('drifting');
    expect(asked).toEqual(['Fix the rounding bug']);
  });

  it('loops: off, a workflow whose converge loop never settled is not held; on, it is', async () => {
    const run = (workflowId: string) => ({
      owner: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID },
      projectId,
      workflowId,
      workflowName: 'Converge',
      runId: randomUUID(),
      loops: [{ id: 'fix', rounds: 5, max: 5 }],
    });
    await protect('project', { loops: false });
    expect(await superviseStuckLoops(t.built.services, run(randomUUID()))).toBeNull();
    await protect('project', {});
    expect((await superviseStuckLoops(t.built.services, run(randomUUID())))?.signal.kind).toBe('looping');
  });

  it('test protection and repro first: off turns the turn’s switches off; on leaves them as they were', async () => {
    const principal = await localPrincipal(t.built.services.db, new Date());
    await protect('project', { testProtection: false, reproFirst: false });
    expect(await projectSwitches(t.built.services, principal, projectId)).toEqual({
      ...QUALITY_DEFAULTS,
      testProtect: false,
      assertionFlags: false,
      reproFirst: false,
    });
    await protect('project', {});
    expect(await projectSwitches(t.built.services, principal, projectId)).toEqual(QUALITY_DEFAULTS);
  });

  it('loop and thought-loop protection: the turn’s loop breaker follows them', async () => {
    const principal = await localPrincipal(t.built.services.db, new Date());
    const breaker = turnLoopBreaker(t.built.services, principal);
    const session = { id: 's', projectId } as unknown as AgentSession;
    expect(await breaker(session)).toMatchObject({ repeats: true, overthinking: true });
    await protect('project', { loops: false });
    expect(await breaker(session)).toMatchObject({ repeats: false, overthinking: true });
    await protect('project', { loops: false, thoughtLoops: false });
    expect(await breaker(session)).toBeNull();
    await protect('project', {});
  });

  it('unfinished work: off, the stop gate passes a reply that ends on a step it did not take', async () => {
    const principal = await localPrincipal(t.built.services.db, new Date());
    const gate = qualityHooksFor(t.built.services, principal).stopGates.find((each) => each.id === 'unfinished');
    const input = (turnId: string) =>
      ({
        turnId,
        lastText: 'I read the loop. Let me check the registry.',
        returns: 0,
        signal: new AbortController().signal,
        session: { id: 's', projectId },
        steps: [],
        changedPaths: [],
        task: 'x',
      }) as never;
    await protect('project', { unfinishedWork: false });
    expect((await gate?.atStop(input('t1')))?.verdict).toBe('pass');
    await protect('project', {});
    expect((await gate?.atStop(input('t2')))?.verdict).toBe('return');
  });

  it('a chat’s own switches: over the project’s, for its turns, its subagents and the watch; other chats follow the project', async () => {
    const principal = await localPrincipal(t.built.services.db, new Date());
    const chat = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      title: 'Mine',
      toolHost: 'server',
    });
    const other = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      title: 'Other',
      toolHost: 'server',
    });
    expect(chat.protections).toEqual({});

    const saved = await call<CodeSession>('PATCH', `/v1/code/sessions/${chat.id}`, {
      protections: { testProtection: false, loops: false, stalls: false },
    });
    expect(saved.protections).toEqual({ testProtection: false, loops: false, stalls: false });
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${chat.id}`)).protections).toEqual(saved.protections);

    // Its turns: test protection off; the other chat keeps the project's (all on).
    expect((await projectSwitches(t.built.services, principal, projectId, chat.id)).testProtect).toBe(false);
    expect((await projectSwitches(t.built.services, principal, projectId, other.id)).testProtect).toBe(true);
    const breaker = turnLoopBreaker(t.built.services, principal);
    expect(await breaker({ id: chat.id, projectId } as unknown as AgentSession)).toMatchObject({ repeats: false });
    expect(await breaker({ id: other.id, projectId } as unknown as AgentSession)).toMatchObject({ repeats: true });

    // A subagent works for it: it follows the chat's switch unless it set its own.
    const child = randomUUID();
    await sql`insert into agent_sessions (id, user_id, org_id, project_id, parent_id, profile, mode, title, status, ledger, created_at, updated_at)
      select ${child}, user_id, org_id, project_id, ${chat.id}, profile, mode, 'child', status, ledger, created_at, updated_at
      from agent_sessions where id = ${chat.id}`.execute(t.handle.db);
    expect((await projectSwitches(t.built.services, principal, projectId, child)).testProtect).toBe(false);
    // The watch reads the same layer for a running chat (./service.ts › supervise).
    expect(await chatProtectionLayer(t.built.services.db, child)).toEqual({
      testProtection: false,
      loops: false,
      stalls: false,
    });
    expect(await chatProtectionLayer(t.built.services.db, other.id)).toEqual({});

    // The project turns a switch off: the chat follows it until it sets its own.
    await protect('project', { reproFirst: false });
    expect((await projectSwitches(t.built.services, principal, projectId, chat.id)).reproFirst).toBe(false);
    await call('PATCH', `/v1/code/sessions/${chat.id}`, { protections: { reproFirst: true } });
    expect((await projectSwitches(t.built.services, principal, projectId, chat.id)).reproFirst).toBe(true);
    expect((await projectSwitches(t.built.services, principal, projectId, chat.id)).testProtect).toBe(true);
    await protect('project', {});
  });
});
