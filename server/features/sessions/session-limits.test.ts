/**
 * What a session may use (2026-11-26; migration 0013, ./limits.ts): `updateCodeSession { commands,
 * machinesOff }` saves how its commands run and the machines turned off for it, the session's read, the list and a
 * new session return them, a bad mode is refused, and the stored list is cleaned (distinct, strings, capped). A
 * subagent takes its parent's (`effectiveLimitsOf`). LOCAL mode (SQLite) through the real routes.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CursorPage } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { cleanMachinesOff } from './limits.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('session limits (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let project: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-session-limits-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    project = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Limits', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  it('a new session has the defaults; the settings save and come back on every read', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${project}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: 'limits',
    });
    expect(session.commands).toBeNull();
    expect(session.machinesOff).toEqual([]);
    expect(typeof session.sandboxAvailable).toBe('boolean');

    const saved = await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, {
      commands: 'free',
      machinesOff: ['hub-pi', 'hub-pi', 'm_desk'],
    });
    expect(saved.commands).toBe('free');
    expect(saved.machinesOff).toEqual(['hub-pi', 'm_desk']);
    const read = await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`);
    expect(read).toMatchObject({ commands: 'free', machinesOff: ['hub-pi', 'm_desk'] });
    const listed = await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${project}/sessions?limit=50`);
    expect(listed.data.find((one) => one.id === session.id)).toMatchObject({ commands: 'free' });

    // A change of one leaves the other; null is back to the default.
    const back = await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { commands: null });
    expect(back).toMatchObject({ commands: null, machinesOff: ['hub-pi', 'm_desk'] });
    await call('PATCH', `/v1/code/sessions/${session.id}`, { commands: 'anything' }, 400);
  });

  it('cleans a stored list', () => {
    expect(cleanMachinesOff('["a","a",7,"",null,"b"]')).toEqual(['a', 'b']);
    expect(cleanMachinesOff('not json')).toEqual([]);
    expect(cleanMachinesOff({})).toEqual([]);
  });
});
