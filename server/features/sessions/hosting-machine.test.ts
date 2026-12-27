/**
 * Local mode's session hosting places a turn's tools on the SSH machine the session was moved to (./on-machine.ts).
 * The walk against a real sshd found the local hosting without `machineHost`: a session moved onto a machine ran its
 * tools in the project's own folder here, silently. This pins the wiring: the default hosting carries `machineHost`,
 * it is the machine path (a session placed nowhere answers null, so `turnHost` falls through to the project's host),
 * and a session placed on a machine that is gone is refused, never run here.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { defaultHosting } from './hosting.ts';
import { sessionsDb } from './store.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('local hosting: a session on an SSH machine', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let sessionId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-hosting-machine-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const created = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Machine', source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBe(200);
    projectId = created.json<{ id: string }>().id;
    const session = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server' },
    });
    expect(session.statusCode, session.body).toBe(200);
    sessionId = session.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('wires machineHost into the default (local) hosting', async () => {
    const hosting = defaultHosting(t.built.services);
    expect(hosting.machineHost).toBeTypeOf('function');
    const principal = await localPrincipal(t.handle.db, new Date());
    // Placed nowhere: null, so the turn uses the project's own host.
    await expect(hosting.machineHost?.(principal, projectId, sessionId)).resolves.toBeNull();
  });

  it('refuses a turn placed on a machine that is not there, instead of running it here', async () => {
    await sessionsDb(t.handle.db)
      .updateTable('agent_sessions')
      .set({
        runs_on: JSON.stringify({ kind: 'machine', machineId: 'ssh-missing', name: 'gone', folder: '/srv/gone' }),
      })
      .where('id', '=', sessionId)
      .execute();
    const principal = await localPrincipal(t.handle.db, new Date());
    await expect(defaultHosting(t.built.services).machineHost?.(principal, projectId, sessionId)).rejects.toThrow();
  });
});
