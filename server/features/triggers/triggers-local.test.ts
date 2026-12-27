/**
 * Triggers in LOCAL mode (L.6; SQLite, the app's one person, webhooks signed with the app secret): a webhook trigger
 * shows its secret once and keeps only a preview; a webhook signed with it is taken (202) and its run makes the
 * notification output exactly once; a bad signature (401), missing headers (400) and the same webhook id again (409)
 * fire nothing; a schedule fires its passed slot once however often the tick runs; deleting a trigger removes it.
 * The webhook taken after a relaunch is ../work-queue/verify-local-queue.test.ts's; the old hosted build's checks and mutants
 * are ./verify-triggers-*.test.ts's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppNotification,
  CodeAutomations,
  CreatedCodeTrigger,
  CursorPage,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';
import { triggersOf } from './state.ts';
import { signOutgoing } from './signing.ts';
import { tickTriggers } from './tick.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;

describe('triggers (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const automations = () => call<CodeAutomations>('GET', `/v1/code/projects/${projectId}/automations`);
  /** Runs the queue until nothing is left to claim (the firings' automation runs). */
  const drain = async () => {
    const state = workQueueOf(t.built.services);
    for (let round = 0; round < 20; round += 1) {
      await state.runner?.tick();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const busy = await state.queue.list({ projectId, states: ['queued', 'resumed', 'running'], limit: 10 });
      if (busy.length === 0) return;
    }
    throw new Error('the queue did not drain');
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-triggers-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Hooks', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('takes a signed webhook once and refuses the rest', async () => {
    const created = await call<CreatedCodeTrigger>('POST', `/v1/code/projects/${projectId}/automations`, {
      name: 'Deploy hook',
      source: { kind: 'webhook' },
      action: { prompt: null, mode: 'plan', outputs: [{ kind: 'notification' }] },
      startIn: 'live',
    });
    expect(created.secret.startsWith('whsec_')).toBe(true);
    expect(created.trigger.secretPreview).toBe(created.secret.slice(-4));
    const hookUrl = created.hookUrl ?? '';
    const post = (headers: Record<string, string>, body: string) =>
      t.request('POST', hookUrl, { headers: { ...headers, 'content-type': 'application/json' }, body });
    const body = '{"build":"green"}';
    const id = `msg_${randomUUID()}`;
    const forged = signOutgoing(`whsec_${randomBytes(24).toString('base64')}`, id, body, t.now().getTime());
    expect((await post(forged, body)).statusCode, 'a bad signature').toBe(401);
    expect((await post({}, body)).statusCode, 'no signature headers').toBe(400);
    const signed = signOutgoing(created.secret, id, body, t.now().getTime());
    const taken = await post(signed, body);
    expect(taken.statusCode, taken.body).toBe(202);
    expect((await post(signed, body)).statusCode, 'the same webhook id again').toBe(409);
    await drain();
    const after = await automations();
    expect(after.outputs.map((output) => output.kind)).toEqual(['notification']);
    const notes = await call<CursorPage<AppNotification>>('GET', '/v1/notifications?limit=20');
    expect(notes.data.filter((note) => note.title === 'Deploy hook').length).toBe(1);
  });

  it('fires a schedule slot once, and deletes a trigger', async () => {
    const created = await call<CreatedCodeTrigger>('POST', `/v1/code/projects/${projectId}/automations`, {
      name: 'Every five',
      source: { kind: 'schedule', cadence: { kind: 'every', minutes: 5 } },
      action: { prompt: null, mode: 'plan', outputs: [{ kind: 'report' }] },
      startIn: 'live',
    });
    t.advance(6 * MINUTE);
    const signal = new AbortController().signal;
    expect((await tickTriggers(t.built.services, signal)).fired).toBe(1);
    expect((await tickTriggers(t.built.services, signal)).fired, 'the same slot again').toBe(0);
    await drain();
    expect((await automations()).outputs.filter((output) => output.triggerId === created.trigger.id).length).toBe(1);
    const deleted = await t.request('DELETE', `/v1/code/automations/${created.trigger.id}`, { token: TOKEN });
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect((await automations()).triggers.map((trigger) => trigger.id)).not.toContain(created.trigger.id);
  });

  it("runs a monitor's command check in the sandbox (the project folder writable, nothing else)", async () => {
    const principal = await localPrincipal(t.handle.db, t.now());
    // An empty project's folder is made when something first writes into it.
    const project = await openForCode(t.handle.db, t.built.services, principal, projectId, 'read');
    await mkdir(project.dir, { recursive: true });
    const outside = path.join(root, 'outside-monitor.txt');
    const result = await triggersOf(t.built.services).probes.command(
      principal,
      projectId,
      `touch inside-monitor.txt && (touch ${outside} || true)`,
      new AbortController().signal,
    );
    expect(result.exitCode, result.output).toBe(0);
    // Sandboxed by default where this machine can make the sandbox; directly otherwise (and then it writes outside).
    expect(existsSync(path.join(project.dir, 'inside-monitor.txt'))).toBe(true);
    expect(existsSync(outside)).toBe((await sandboxTool()) === null);
  });
});
