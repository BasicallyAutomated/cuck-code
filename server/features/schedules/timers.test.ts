/**
 * A chat's timers (2026-12-11; ./timers.ts).
 * A timer goes off by queuing a turn in its own chat; a repeating one does not pile up while its last turn waits; it
 * ends after `times`, a cancelled one never goes off, and a worker is refused.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { startSession } from '../sessions/service.ts';
import { queueHarness } from '../work-queue/verify-queue.test-support.ts';
import { timerAccess } from './timer-access.ts';
import { fireDueTimers, listTimers } from './timers.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;

describe('a chat’s timers', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let principal: Principal;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-timers-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, [
      ...LOCAL_MODULES,
      queueHarness({ options: { concurrency: 0 } }),
    ]);
    projectId = (
      await t.request('POST', '/v1/code/projects', {
        token: TOKEN,
        body: { name: 'Timers', source: { kind: 'empty' } },
      })
    ).json<{ id: string }>().id;
    principal = await localPrincipal(t.handle.db, new Date());
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const turnsOf = async (sessionId: string) =>
    (await sql<{ work: unknown; state: string }>`select work, state from work_runs`.execute(t.handle.db)).rows
      .map((row) => ({
        ...((typeof row.work === 'string' ? JSON.parse(row.work) : row.work) as { sessionId: string; input: string }),
        state: row.state,
      }))
      .filter((work) => work.sessionId === sessionId);
  const signal = new AbortController().signal;

  it('goes off once, in its own chat, 30 minutes on', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'a' });
    const access = timerAccess(t.built.services, principal);
    const set = await access.set(session, { message: 'check on worker X', inMinutes: 30 }, signal);
    expect(set.ok).toBe(true);
    const start = t.now().getTime();
    expect(await fireDueTimers(t.built.services, start + 29 * MINUTE)).toBe(0);
    expect(await fireDueTimers(t.built.services, start + 31 * MINUTE)).toBe(1);
    const turns = await turnsOf(session.id);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.input).toContain('check on worker X');
    expect((await listTimers(t.built.services, session.id))[0]?.state).toBe('ended');
    expect(await fireDueTimers(t.built.services, start + 90 * MINUTE)).toBe(0);
  });

  it('repeats every 5 minutes without piling up while its turn waits, and ends after `times`', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'b' });
    const access = timerAccess(t.built.services, principal);
    await access.set(session, { message: 'read the temperature', inMinutes: 5, everyMinutes: 5, times: 2 }, signal);
    const start = t.now().getTime();
    expect(await fireDueTimers(t.built.services, start + 6 * MINUTE)).toBe(1);
    // Its first turn still queued (the chat busy): the next slot is skipped, not piled up.
    expect(await fireDueTimers(t.built.services, start + 11 * MINUTE)).toBe(0);
    await sql`update work_runs set state = 'done' where dedupe_key like 'timer:%'`.execute(t.handle.db);
    expect(await fireDueTimers(t.built.services, start + 16 * MINUTE)).toBe(1);
    expect((await turnsOf(session.id)).map((turn) => turn.input.includes('2 of 2'))).toEqual([false, true]);
    expect((await listTimers(t.built.services, session.id))[0]?.state).toBe('ended');
  });

  it('is listed and cancelled; a cancelled timer never goes off', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'c' });
    const access = timerAccess(t.built.services, principal);
    const set = await access.set(session, { message: 'ping', inMinutes: 1, everyMinutes: 1, label: 'pinger' }, signal);
    const listed = await access.list(session, signal);
    expect(listed.ok && listed.value.map((timer) => timer.label)).toEqual(['pinger']);
    const id = set.ok ? set.value.id : '';
    expect((await access.cancel(session, id, signal)).ok).toBe(true);
    expect((await access.cancel(session, id, signal)).ok).toBe(false);
    expect(await fireDueTimers(t.built.services, t.now().getTime() + 10 * MINUTE)).toBe(0);
    expect(await turnsOf(session.id)).toEqual([]);
  });

  it('shows the person a chat’s timers and lets them cancel one (the chat’s settings)', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'd' });
    const set = await timerAccess(t.built.services, principal).set(
      session,
      { message: 'check the temperature', inMinutes: 5, everyMinutes: 5, label: 'temperature' },
      signal,
    );
    const id = set.ok ? set.value.id : '';
    const listed = await t.request('GET', `/v1/code/sessions/${session.id}/timers`, { token: TOKEN });
    expect(listed.statusCode).toBe(200);
    expect(listed.json<{ timers: { label: string; everyMinutes: number; state: string }[] }>().timers).toMatchObject([
      { label: 'temperature', everyMinutes: 5, state: 'running' },
    ]);
    const cancelled = await t.request('DELETE', `/v1/code/sessions/${session.id}/timers/${id}`, { token: TOKEN });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json<{ timers: { state: string }[] }>().timers[0]?.state).toBe('cancelled');
    expect(
      (await t.request('DELETE', `/v1/code/sessions/${session.id}/timers/${id}`, { token: TOKEN })).statusCode,
    ).toBe(404);
  });

  it('refuses a worker', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'w' });
    const answer = await timerAccess(t.built.services, principal).set(
      { ...session, parentId: 'parent-1' },
      { message: 'x', inMinutes: 1 },
      signal,
    );
    expect(answer.ok).toBe(false);
  });
});
