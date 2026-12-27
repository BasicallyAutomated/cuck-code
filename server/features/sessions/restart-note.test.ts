/**
 * A restart (an update) that cuts a reply off sends nothing in the person's name (2026-12-01: after an update he
 * came back to a dead chat holding a long resume message he never sent). The reply ends stopped, with a note saying a
 * restart interrupted it, and he carries on himself:
 *
 *  - the turn a restart left running ends, and the session reads back the person's one message and the reply STOPPED
 *    with the restart's reason (no error, no second message from them); its replayed end is a stop, not a failure;
 *  - a supervisor's status check queued before the restart never starts after it (it is dropped, its reply never
 *    asked), while one queued since does (negative control);
 *  - a supervisor turn reads back as the supervisor's note, and its goal is the person's, never an earlier check.
 */
import type { RuntimeEvent } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CursorPage, Message, StreamEvent } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { nudgeMessage } from '../supervisor/effects.ts';
import type { WorkRunRow } from '../work-queue/repo.ts';
import { turnExecutor } from '../work-queue/turns.ts';
import { sessionsDb } from './store.ts';
import { recoverOrphanedTurns } from './sweep.ts';
import { goalUnder } from './system-notes.ts';
import { messagesOf, streamEventsOf } from './view.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('a restart that interrupts a reply', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-restart-note-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const response = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Restart', source: { kind: 'empty' } },
    });
    projectId = response.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('ends the reply stopped with a restart note, and sends nothing in the person’s name', async () => {
    const sessionId = (
      await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
        token: TOKEN,
        body: { toolHost: 'server', permissionMode: 'ask' },
      })
    ).json<CodeSession>().id;
    const db = sessionsDb(t.handle.db);
    const userId = (await localPrincipal(t.handle.db, new Date())).userId;
    const old = new Date(Date.now() - 60 * 60_000);
    const turnId = '44444444-4444-4444-8444-444444444444';
    const runKey = 'run-cut-by-restart';
    await db
      .insertInto('agent_turn_events')
      .values({
        run_key: runKey,
        session_id: sessionId,
        seq: 1,
        user_id: userId,
        event: JSON.stringify({ type: 'turn.started', turnId }),
        created_at: old,
      })
      .execute();
    await db
      .insertInto('agent_turns')
      .values({
        id: turnId,
        session_id: sessionId,
        user_id: userId,
        status: 'running',
        turn: JSON.stringify({
          id: turnId,
          sessionId,
          status: 'running',
          input: 'Fix the login page',
          steps: [],
          startedAt: old.getTime(),
          endedAt: null,
          error: null,
        }),
        started_at: old,
        updated_at: old,
      })
      .execute();

    // The start after the restart: nobody runs that turn any more.
    expect(await recoverOrphanedTurns(t.built.services, () => false, 0)).toBe(1);

    const page = (await t.request('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`, { token: TOKEN })).json<
      CursorPage<Message>
    >();
    // The person's one message, and the reply: nothing was added in their name.
    expect(page.data.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(page.data[0]?.content).toBe('Fix the login page');
    const cut = page.data[1];
    expect(cut?.status).toBe('stopped');
    expect(cut?.error?.code).toBe('stream_interrupted');
    expect(cut?.error?.message).toMatch(/restart/i);
    expect(cut?.error?.message).toMatch(/update/i);

    // A page re-attaching replays the reply's end: a stop with the note, not a failure.
    const ended = await db
      .selectFrom('agent_turn_events')
      .select('event')
      .where('run_key', '=', runKey)
      .orderBy('seq', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();
    const replayed: StreamEvent[] = streamEventsOf(JSON.parse(ended.event) as RuntimeEvent, {
      seq: 0,
      parts: [],
      position: 2,
      messageId: 'reply',
    });
    expect(replayed.map((event) => event.type)).toContain('message.stopped');
    expect(replayed.map((event) => event.type)).not.toContain('message.error');
  });

  it('drops a supervisor check queued before the restart; one queued since still runs', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const asked: string[] = [];
    // A reply that ends at once: only whether it was asked for counts.
    async function* endsAtOnce(): AsyncGenerator<StreamEvent> {
      await Promise.resolve();
      yield* [];
    }
    const execute = turnExecutor(t.built.services, (_services, _principal, _sessionId, _key, content) => {
      asked.push(content);
      return endsAtOnce();
    });
    const row = (enqueuedAt: Date): WorkRunRow =>
      ({
        id: `run-${String(enqueuedAt.getTime())}`,
        work: { kind: 'turn', sessionId: 'session-x', input: 'Status check from the supervisor: stuck.' },
        checkpoint: null,
        dedupe_key: 'supervisor:nudge:event',
        enqueued_at: enqueuedAt,
      }) as unknown as WorkRunRow;
    const context = (enqueuedAt: Date) => ({
      row: row(enqueuedAt),
      principal,
      signal: new AbortController().signal,
      advance: () => Promise.resolve(),
      setResult: () => Promise.resolve(),
    });
    await expect(execute(context(new Date('2000-01-01T00:00:00Z')))).rejects.toThrow(/restart/);
    expect(asked).toEqual([]);
    await execute(context(new Date(Date.now() + 1000)));
    expect(asked).toEqual(['Status check from the supervisor: stuck.']);
  });

  it('reads the supervisor’s turn as its note, and restates the person’s goal, never its own check', () => {
    const check = nudgeMessage(nudgeMessage('Fix the login page', 'stuck'), 'looping');
    const [user] = messagesOf(
      { id: 't', sessionId: 's', status: 'done', input: check, steps: [], startedAt: 0, endedAt: 1, error: null },
      0,
    );
    expect(user.author).toEqual({ kind: 'system', id: 'supervisor' });
    expect(goalUnder(check)).toBe('Fix the login page');
    expect(goalUnder('[deploy] a → b: live.\n\nShip it')).toBe('Ship it');
  });
});
