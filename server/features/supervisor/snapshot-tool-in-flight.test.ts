/**
 * The supervisor's snapshot carries the tool call in flight (`toolRunningSince`, `toolTimeoutMs`), read from the live
 * registry's `running_tool` activity, so a long silent call is not called a stall (backlog supervisor-false-stall).
 * Negative control: with no call in flight both fields are null.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import { asOwner } from '../sessions/store.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';
import { sessionSnapshot, watchedSessions } from './snapshot.ts';

describe('the snapshot’s in-flight tool call', () => {
  let t: TestServer;
  let root: string;
  let sessionId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-snapshot-inflight-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const project = await t.request('POST', '/v1/code/projects', { body: { name: 'P', source: { kind: 'empty' } } });
    const made = await t.request('POST', `/v1/code/projects/${project.json<{ id: string }>().id}/sessions`, {
      body: { toolHost: 'server', permissionMode: 'acceptEdits' },
    });
    sessionId = made.json<{ id: string }>().id;
    await asOwner(t.built.services, { userId: t.local.userId, orgId: null }, (db) =>
      db.updateTable('agent_sessions').set({ status: 'running' }).where('id', '=', sessionId).execute(),
    );
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const snapshot = async () => {
    const row = (await watchedSessions(t.built.services)).find((candidate) => candidate.id === sessionId);
    if (row === undefined) throw new Error('the session is not watched');
    return sessionSnapshot(t.built.services, row, DEFAULT_THRESHOLDS);
  };

  it('says since when a call runs and how long it may, and nothing once none does', async () => {
    expect(await snapshot()).toMatchObject({ toolRunningSince: null, toolTimeoutMs: null });
    const live = liveTurnsOf(t.built.services);
    const run = randomUUID();
    live.open(run, sessionId, { userId: t.local.userId, orgId: null });
    live.emit(run, {
      type: 'activity',
      turnId: run,
      activity: { kind: 'running_tool', at: 5_000, callId: 'c1', tool: 'run_tests', target: 'all', timeoutMs: 120_000 },
    });
    expect(await snapshot()).toMatchObject({ toolRunningSince: 5_000, toolTimeoutMs: 120_000 });
    live.end(run);
    expect(await snapshot()).toMatchObject({ toolRunningSince: null, toolTimeoutMs: null });
  });
});
