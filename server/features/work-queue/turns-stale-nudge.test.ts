/**
 * A supervisor nudge queued while a turn ran must not start a status-check turn once that turn has ended (backlog
 * notification-turn-spam, nudge-spam): the trouble it was about is over. One queued after the last turn ended runs.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sessionsDb } from '../sessions/store.ts';
import type { WorkRunRow } from './repo.ts';
import { turnExecutor } from './turns.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('a queued supervisor nudge whose turn already ended', () => {
  let t: TestServer;
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-stale-nudge-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('is dropped; a nudge queued after the turn ended still runs', async () => {
    const projectId = (
      await t.request('POST', '/v1/code/projects', { token: TOKEN, body: { name: 'Stale', source: { kind: 'empty' } } })
    ).json<{ id: string }>().id;
    const sessionId = (
      await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
        token: TOKEN,
        body: { toolHost: 'server', permissionMode: 'ask' },
      })
    ).json<CodeSession>().id;
    const principal = await localPrincipal(t.handle.db, new Date());
    const queuedAt = new Date(Date.now() + 60_000);
    const endedAt = new Date(queuedAt.getTime() + 5_000);
    const turnId = '55555555-5555-4555-8555-555555555555';
    await sessionsDb(t.handle.db)
      .insertInto('agent_turns')
      .values({
        id: turnId,
        session_id: sessionId,
        user_id: principal.userId,
        status: 'done',
        turn: JSON.stringify({ id: turnId, sessionId, status: 'done', input: 'x', steps: [] }),
        started_at: new Date(queuedAt.getTime() - 60_000),
        updated_at: endedAt,
      })
      .execute();

    const asked: string[] = [];
    async function* endsAtOnce(): AsyncGenerator<StreamEvent> {
      await Promise.resolve();
      yield* [];
    }
    const execute = turnExecutor(t.built.services, (_s, _p, _id, _key, content) => {
      asked.push(content);
      return endsAtOnce();
    });
    const context = (enqueuedAt: Date) => ({
      row: {
        id: `run-${String(enqueuedAt.getTime())}`,
        work: { kind: 'turn', sessionId, input: 'Status check from the supervisor: stuck.' },
        checkpoint: null,
        dedupe_key: 'supervisor:nudge:event',
        enqueued_at: enqueuedAt,
      } as unknown as WorkRunRow,
      principal,
      signal: new AbortController().signal,
      advance: () => Promise.resolve(),
      setResult: () => Promise.resolve(),
    });
    await expect(execute(context(queuedAt))).rejects.toThrow(/ended/);
    expect(asked).toEqual([]);
    await execute(context(new Date(endedAt.getTime() + 1000)));
    expect(asked).toHaveLength(1);
  });
});
