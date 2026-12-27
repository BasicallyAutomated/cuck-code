/**
 * A5.5 proof through the REGISTERED module: the app built with LOCAL_MODULES on SQLite (the one person), a scripted
 * model and a memory tool host as the only stand-ins (../sessions/hosting.ts › setSessionHosting). Every schedule is
 * made through the contract endpoint and every run carried out by the real work queue.
 *
 *   S  a schedule fires once per slot with no client: two ticks at once and a third later queue ONE run (one
 *      `code_schedule_runs` row, one queued run); the queue carries it out as a NEW session in the schedule's mode
 *      whose turn answers the prompt
 *   D  after downtime (five hourly slots missed) the next ticks fire ONE run, for the latest slot only
 *   T  the schedule tools come from the runtime's `schedules` port: a session's turn is offered `schedule_create` and
 *      the schedule it makes is a row of this module, in the session's mode held to Accept edits
 *   L  `/loop` stops at its condition (the agent's LOOP-DONE line) and at the app's maximum (25, whatever is asked)
 *
 * Mutants, each caught: `claimed` (firing without winning the claim: two runs for one slot) and `catch-up` (a wiring
 * that fires every missed slot after downtime: more than one run).
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  ApprovalRequest,
  CodeSchedule,
  CodeSchedules,
  CodeSession,
  CodeSessionLoop,
  CursorPage,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { latestCronSlot, type CronSpec } from './cron.ts';
import { HARD_MAX_ITERATIONS } from './loop.ts';
import { loopSettled } from './loops.ts';
import { schedulesDb } from './repo.ts';
import type { ScheduleDeps } from './service.ts';
import { configureSchedules } from './state.ts';
import { tickSchedulesNow } from './tick.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

const lastUserText = (request: ModelRequest): string => {
  const user = request.messages.filter((m) => m.role === 'user').at(-1);
  return (user?.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
};

/** What the scripted model was offered, per call. */
const offered: (readonly string[])[] = [];

/**
 * The scripted model: `MAKE-SCHEDULE` calls `schedule_create` once; a loop run says LOOP-DONE from the run the
 * prompt names (`stop at run N`); anything else answers `Scheduled answer.`
 */
const model: ModelPort = {
  async *stream(request) {
    offered.push(request.tools.map((tool) => tool.name));
    const prompt = lastUserText(request);
    const results = request.messages.flatMap((m) => m.content).filter((part) => part.type === 'tool_result');
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (prompt.includes('MAKE-SCHEDULE') && results.length === 0) {
      yield {
        type: 'tool_use',
        id: `c-${String(offered.length)}`,
        name: 'schedule_create',
        input: { prompt: 'check the nightly build', cron: '0 3 * * *' },
      };
      yield done('tool_use');
      return;
    }
    const run = /This is run (\d+) of at most/.exec(prompt);
    const stopAt = /stop at run (\d+)/.exec(prompt);
    if (run !== null && stopAt !== null && Number(run[1]) >= Number(stopAt[1])) {
      yield { type: 'text.delta', text: 'It holds now.\nLOOP-DONE' };
    } else yield { type: 'text.delta', text: 'Scheduled answer.' };
    yield done('end_turn');
  },
};

/** Every passed slot after `last`, earliest first: the catch-up mutant fires them one by one. */
const catchUp: NonNullable<ScheduleDeps['decide']>['slot'] = (spec: CronSpec, now, last, createdAt) => {
  let slot = latestCronSlot(spec, now);
  if (slot === null || slot < createdAt || (last !== null && slot <= last)) return null;
  for (;;) {
    const earlier = latestCronSlot(spec, slot - MINUTE);
    if (earlier === null || earlier < createdAt || (last !== null && earlier <= last)) return slot;
    slot = earlier;
  }
};

describe('verify-schedules (the registered module, local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };
  const drain = async () => {
    const state = workQueueOf(t.built.services);
    for (let round = 0; round < 100; round += 1) {
      await state.runner?.tick();
      await new Promise((resolve) => setTimeout(resolve, 30));
      const busy = await state.queue.list({ projectId, states: ['queued', 'resumed', 'running'], limit: 10 });
      if (busy.length === 0) return;
    }
    const left = await workQueueOf(t.built.services).queue.list({ projectId, limit: 20 });
    throw new Error(
      `the queue did not drain: ${JSON.stringify(left.map((row) => [row.state, row.checkpoint, row.error, row.parked]))}`,
    );
  };
  const db = () => schedulesDb(t.handle.db);
  const runsOf = (scheduleId: string) =>
    db().selectFrom('code_schedule_runs').selectAll().where('schedule_id', '=', scheduleId).orderBy('slot').execute();
  const queuedOf = (scheduleId: string) =>
    db().selectFrom('work_runs').selectAll().where('dedupe_key', 'like', `${scheduleId}:slot:%`).execute();
  const makeHourly = (prompt: string) =>
    call<CodeSchedule>('POST', `/v1/code/projects/${projectId}/schedules`, { prompt, cron: '0 * * * *', mode: 'plan' });
  /** To 30 seconds past the next hour. */
  const toNextHour = () => {
    const now = t.now().getTime();
    t.advance(HOUR - (now % HOUR) + 30_000);
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-verify-schedules-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    // The module's own timer stays out of the way: every tick here is the proof's.
    configureSchedules(t.built.services, { tickMs: 24 * HOUR });
    const host = createMemoryToolHost({ files: {} });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Sched', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('S: fires once per slot with no client, as a new session in the schedule’s mode', async () => {
    const schedule = await makeHourly('summarise the overnight failures');
    toNextHour();
    await Promise.all([tickSchedulesNow(t.built.services), tickSchedulesNow(t.built.services)]);
    // The clock moves only once nothing runs (a run's lease is on the same clock).
    await drain();
    t.advance(2 * MINUTE);
    await tickSchedulesNow(t.built.services);
    await drain();
    const runs = await runsOf(schedule.id);
    expect(runs.length, 'one fired slot').toBe(1);
    expect((await queuedOf(schedule.id)).length, 'one queued run').toBe(1);
    const listed = await call<CodeSchedules>('GET', `/v1/code/projects/${projectId}/schedules`);
    const run = listed.runs.find((row) => row.scheduleId === schedule.id);
    expect(run?.sessionId, 'the run started a session').toBeTruthy();
    const session = await call<CodeSession>('GET', `/v1/code/sessions/${run?.sessionId ?? ''}`);
    expect(session.permissionMode).toBe('plan');
    const turn = await db()
      .selectFrom('work_runs')
      .select(['state', 'result'])
      .where('dedupe_key', '=', `schedule-run:${run?.id ?? ''}:turn`)
      .executeTakeFirstOrThrow();
    expect(turn).toEqual({ state: 'done', result: 'Scheduled answer.' });
    expect(listed.schedules.find((row) => row.id === schedule.id)?.runs).toBe(1);
  });

  it('D: after downtime only the latest slot fires', async () => {
    const schedule = await makeHourly('after downtime');
    toNextHour();
    await tickSchedulesNow(t.built.services);
    await drain();
    t.advance(5 * HOUR);
    await Promise.all([tickSchedulesNow(t.built.services), tickSchedulesNow(t.built.services)]);
    await tickSchedulesNow(t.built.services);
    await drain();
    const runs = await runsOf(schedule.id);
    expect(runs.length, 'the first slot and ONE after the downtime').toBe(2);
    const latest = Math.floor(t.now().getTime() / HOUR) * HOUR;
    expect(Number(runs[1]?.slot)).toBe(latest);
  });

  it('mutant claimed: firing without winning the claim is caught (two runs for one slot)', async () => {
    const schedule = await makeHourly('mutant claimed');
    configureSchedules(t.built.services, { decide: { claimed: () => true } });
    try {
      toNextHour();
      await Promise.all([tickSchedulesNow(t.built.services), tickSchedulesNow(t.built.services)]);
    } finally {
      configureSchedules(t.built.services, { decide: {} });
    }
    expect((await runsOf(schedule.id)).length, 'the mutant fires a slot twice').toBeGreaterThan(1);
    await drain();
  });

  it('mutant catch-up: a wiring that fires every missed slot after downtime is caught', async () => {
    const schedule = await makeHourly('mutant catch-up');
    toNextHour();
    await tickSchedulesNow(t.built.services);
    await drain();
    configureSchedules(t.built.services, { decide: { slot: catchUp } });
    try {
      t.advance(5 * HOUR);
      await tickSchedulesNow(t.built.services);
      await tickSchedulesNow(t.built.services);
    } finally {
      configureSchedules(t.built.services, { decide: {} });
    }
    expect((await runsOf(schedule.id)).length, 'the mutant fires more than one run after downtime').toBeGreaterThan(2);
    await drain();
  });

  it('T: the schedule tools come from the runtime’s schedules port', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'acceptEdits',
    });
    offered.length = 0;
    await call('POST', `/v1/code/sessions/${session.id}/loop`, { text: '/loop 1 times MAKE-SCHEDULE' });
    // schedule_create runs something later: the person allows it on its card (filed as an approval).
    for (let round = 0; round < 200; round += 1) {
      const page = await call<CursorPage<ApprovalRequest>>('GET', '/v1/approvals?state=all&source=agent&limit=50');
      const card = page.data.find((approval) => approval.status === 'pending');
      if (card !== undefined) {
        await call('POST', `/v1/approvals/${card.id}/decision`, { actionId: 'allow_once', argsHash: card.argsHash });
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const settled = await loopSettled(t.built.services, session.id);
    expect(settled.loop?.stoppedBy, settled.loop?.detail ?? '').toBe('max');
    expect(
      offered.some((names) => names.includes('schedule_create')),
      'schedule_create offered',
    ).toBe(true);
    const made = await db()
      .selectFrom('code_schedules')
      .selectAll()
      .where('project_id', '=', projectId)
      .where('prompt', '=', 'check the nightly build')
      .executeTakeFirst();
    expect(made?.cron).toBe('0 3 * * *');
    expect(made?.mode, 'the schedule runs in the session’s mode').toBe('acceptEdits');
  });

  it('L: /loop stops at its condition and at the app’s maximum', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'plan',
    });
    const started = await call<CodeSessionLoop>('POST', `/v1/code/sessions/${session.id}/loop`, {
      text: '/loop 10 times until the tests pass: fix one test, stop at run 3',
    });
    expect(started.loop?.state).toBe('running');
    await call('POST', `/v1/code/sessions/${session.id}/loop`, { text: '/loop again' }, 409);
    const byCondition = await loopSettled(t.built.services, session.id);
    expect(byCondition.loop).toMatchObject({ stoppedBy: 'condition', iterations: 3, state: 'done' });
    await call('POST', `/v1/code/sessions/${session.id}/loop`, { text: '/loop 1000 times keep going' });
    const byMax = await loopSettled(t.built.services, session.id);
    expect(byMax.loop).toMatchObject({ stoppedBy: 'max', iterations: HARD_MAX_ITERATIONS, maxIterations: 25 });
    expect((await call<CodeSessionLoop>('GET', `/v1/code/sessions/${session.id}/loop`)).loop?.iterations).toBe(25);
    await call('POST', `/v1/code/sessions/${session.id}/loop`, { text: '/loop' }, 400);
  }, 120_000);
});
