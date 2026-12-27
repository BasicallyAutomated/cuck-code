/**
 * A5.11 proof through the REGISTERED modules: the app built with LOCAL_MODULES on SQLite (the one person), signed
 * webhooks as the events, the real work queue carrying out each firing through the triggers' executor, a scripted
 * model and a memory tool host the only stand-ins. Every automation is made through the contract endpoint.
 *
 *   Z  a new automation starts in shadow: its firing makes NO output (no output row, no notification) and the report
 *      lists what it would have made (`would-only`)
 *   P  in shadow its session decides in plan mode, whatever the automation's own mode (Accept edits here)
 *   A  what people did is recorded beside it: the same effects read `same`, with full agreement
 *   R  promotion: an agent session is refused, an automation with nothing seen is refused, a PERSON promotes, and
 *      from then on its firings make their outputs
 *   L  made live by the person who creates it, it acts from its first event
 *
 * Mutants, each caught: `acts-in-shadow` (the rule lets a shadow automation act: its outputs are made),
 * `ungated` (the wiring mutant: the executor skips the gate, so a shadow automation reaches the executor's effect)
 * and `anyone-promotes` (a session promotes).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelPort } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  AppNotification,
  CodeAutomations,
  CodeSession,
  CodeShadowReport,
  CodeShadowReports,
  CreatedCodeTrigger,
  CursorPage,
} from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { triggersDb } from '../triggers/repo.ts';
import { signOutgoing } from '../triggers/signing.ts';
import { configureTriggers } from '../triggers/state.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { promoteAs } from './routes.ts';
import { configureShadow } from './state.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const model: ModelPort = {
  async *stream() {
    await new Promise((resolve) => setTimeout(resolve, 2));
    yield { type: 'text.delta', text: 'I would page the owner.' };
    yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
  },
};
const OUTPUTS = [{ kind: 'notification' }, { kind: 'task', title: 'Look at the failed deploy' }] as const;
const WOULD = [
  { kind: 'notification', target: 'owner' },
  { kind: 'task', target: 'Look at the failed deploy' },
];

describe('verify-shadow-mode (the registered modules, local mode, sqlite)', () => {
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
    throw new Error('the queue did not drain');
  };
  const make = (name: string, extra: Record<string, unknown> = {}) =>
    call<CreatedCodeTrigger>('POST', `/v1/code/projects/${projectId}/automations`, {
      name,
      source: { kind: 'webhook' },
      action: { prompt: null, mode: 'plan', outputs: OUTPUTS },
      ...extra,
    });
  /** One signed webhook to `made` (its event key `webhook:<id>`), carried out to the end. */
  const fire = async (made: CreatedCodeTrigger): Promise<string> => {
    const id = `msg_${randomUUID()}`;
    const body = '{"deploy":"failed"}';
    const response = await t.request('POST', made.hookUrl ?? '', {
      headers: { ...signOutgoing(made.secret, id, body, t.now().getTime()), 'content-type': 'application/json' },
      body,
    });
    expect(response.statusCode, response.body).toBe(202);
    await drain();
    const firing = await triggersDb(t.handle.db)
      .selectFrom('automation_firings')
      .select(['event_key'])
      .where('trigger_id', '=', made.trigger.id)
      .orderBy('fired_at', 'desc')
      .executeTakeFirstOrThrow();
    return firing.event_key;
  };
  const outputsOf = async (triggerId: string) =>
    (await call<CodeAutomations>('GET', `/v1/code/projects/${projectId}/automations`)).outputs.filter(
      (output) => output.triggerId === triggerId,
    );
  const notesFor = async (name: string) =>
    (await call<CursorPage<AppNotification>>('GET', '/v1/notifications?limit=100')).data.filter(
      (note) => note.title === name,
    );
  const reportOf = async (triggerId: string): Promise<CodeShadowReport> => {
    const all = await call<CodeShadowReports>('GET', `/v1/code/projects/${projectId}/shadow`);
    const found = all.automations.find((report) => report.triggerId === triggerId);
    if (found === undefined) throw new Error('no report');
    return found;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-verify-shadow-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const host = createMemoryToolHost({ files: {} });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Shadow', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('Z, A: a new automation decides in shadow and makes nothing; what people did is compared', async () => {
    const made = await make('Shadow hook');
    const key = await fire(made);
    expect(await outputsOf(made.trigger.id), 'no output row').toEqual([]);
    expect(await notesFor('Shadow hook'), 'no notification').toEqual([]);
    const seen = await reportOf(made.trigger.id);
    expect(seen.mode).toBe('shadow');
    expect(seen.rows).toEqual([{ eventKey: key, wouldHave: WOULD, actual: null, verdict: 'would-only' }]);
    const compared = await call<CodeShadowReport>('POST', `/v1/code/automations/${made.trigger.id}/shadow/actual`, {
      eventKey: key,
      effects: [...WOULD].reverse(),
    });
    expect(compared.rows[0]?.verdict).toBe('same');
    expect(compared.agreement).toBe(1);
  });

  it('P: in shadow its session decides in plan mode', async () => {
    const made = await make('Shadow with a prompt', {
      action: { prompt: 'fix the deploy', mode: 'acceptEdits', outputs: OUTPUTS },
    });
    await fire(made);
    const firing = await triggersDb(t.handle.db)
      .selectFrom('automation_firings')
      .select(['session_id'])
      .where('trigger_id', '=', made.trigger.id)
      .executeTakeFirstOrThrow();
    const session = await call<CodeSession>('GET', `/v1/code/sessions/${firing.session_id ?? ''}`);
    expect(session.permissionMode).toBe('plan');
    expect(await outputsOf(made.trigger.id)).toEqual([]);
  });

  it('R: only a person promotes, and only after something was seen; then it acts', async () => {
    const fresh = await make('Never fired');
    await call('POST', `/v1/code/automations/${fresh.trigger.id}/promote`, undefined, 409);
    const made = await make('Promoted hook');
    await fire(made);
    const principal = await localPrincipal(t.handle.db, t.now());
    const asSession = promoteAs(t.built.services, t.handle.db, principal, made.trigger.id, {
      kind: 'session',
      id: 'session-1',
    });
    await expect(asSession).rejects.toBeInstanceOf(HttpError);
    expect((await reportOf(made.trigger.id)).mode).toBe('shadow');
    const promoted = await call<CodeShadowReport>('POST', `/v1/code/automations/${made.trigger.id}/promote`);
    expect(promoted.mode).toBe('live');
    expect(promoted.promotedAt).not.toBeNull();
    await fire(made);
    expect((await outputsOf(made.trigger.id)).map((output) => output.kind).sort()).toEqual(['notification', 'task']);
    expect((await notesFor('Promoted hook')).length).toBe(1);
  });

  it('L: made live by its person, it acts from its first event', async () => {
    const made = await make('Live hook', { startIn: 'live' });
    await fire(made);
    expect((await outputsOf(made.trigger.id)).length).toBe(2);
    expect((await reportOf(made.trigger.id)).mode).toBe('live');
  });

  it('mutant acts-in-shadow: a rule that lets a shadow automation act is caught', async () => {
    const made = await make('Mutant acts');
    configureShadow(t.built.services, { decide: { acts: () => true } });
    try {
      await fire(made);
    } finally {
      configureShadow(t.built.services, { decide: {} });
    }
    expect((await outputsOf(made.trigger.id)).length, 'the mutant makes outputs in shadow').toBeGreaterThan(0);
  });

  it('mutant ungated: an executor that skips the gate is caught (a shadow automation reaches its effect)', async () => {
    const made = await make('Mutant ungated');
    configureTriggers(t.built.services, { decide: { ungated: true } });
    try {
      await fire(made);
    } finally {
      configureTriggers(t.built.services, { decide: {} });
    }
    expect((await outputsOf(made.trigger.id)).length, 'the mutant makes outputs in shadow').toBeGreaterThan(0);
    expect((await notesFor('Mutant ungated')).length).toBe(1);
  });

  it('mutant anyone-promotes: a session promoting is caught', async () => {
    const made = await make('Mutant promote');
    await fire(made);
    const principal = await localPrincipal(t.handle.db, t.now());
    configureShadow(t.built.services, { decide: { mayPromote: () => true } });
    try {
      const promoted = await promoteAs(t.built.services, t.handle.db, principal, made.trigger.id, {
        kind: 'session',
        id: 'session-1',
      });
      expect(promoted.mode, 'the mutant lets a session promote').toBe('live');
    } finally {
      configureShadow(t.built.services, { decide: {} });
    }
  });
});
