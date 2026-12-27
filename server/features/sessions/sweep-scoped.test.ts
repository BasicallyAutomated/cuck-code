/**
 * The two-minute sweep settles the cards of the turns IT ended, and reads no other session's events (2026-12-01: its
 * repair scanned every saved event's text, 4.9M rows, freezing the engine 8–19 s on each pass until the hub dropped
 * the app's link):
 *
 *  - a turn it ends as orphaned gets its pending card expired in the same pass;
 *  - a pending card of a turn that ended some other way, in a session the pass ended nothing in, is not touched by it.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sessionsDb } from './store.ts';
import { recoverOrphanedTurns } from './sweep.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('the orphaned-turn sweep is scoped to the turns it ends', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-sweep-scoped-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const response = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Sweep', source: { kind: 'empty' } },
    });
    projectId = response.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const newSession = async (): Promise<string> =>
    (
      await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
        token: TOKEN,
        body: { toolHost: 'server', permissionMode: 'ask' },
      })
    ).json<CodeSession>().id;

  /** A turn with a pending permission card in its saved events; `status` is its row's, last saved an hour ago. */
  const seed = async (sessionId: string, runKey: string, turnId: string, status: 'running' | 'stopped') => {
    const db = sessionsDb(t.handle.db);
    const userId = (await localPrincipal(t.handle.db, new Date())).userId;
    const old = new Date(Date.now() - 60 * 60_000);
    const card = {
      type: 'permission_request',
      id: `card-${runKey}`,
      action: 'execute',
      tool: 'cmd.run',
      target: 'x',
      cwd: null,
      sessionRule: '',
      options: ['allow_once', 'deny'],
      status: 'pending',
      decision: null,
    };
    const events = [
      { type: 'turn.started', turnId },
      { type: 'part', turnId: runKey, part: card },
    ];
    for (const [index, event] of events.entries())
      await db
        .insertInto('agent_turn_events')
        .values({
          run_key: runKey,
          session_id: sessionId,
          seq: index + 1,
          user_id: userId,
          event: JSON.stringify(event),
          created_at: old,
        })
        .execute();
    await db
      .insertInto('agent_turns')
      .values({
        id: turnId,
        session_id: sessionId,
        user_id: userId,
        status,
        turn: JSON.stringify({ id: turnId, sessionId, status, input: 'x', steps: [] }),
        started_at: old,
        updated_at: old,
      })
      .execute();
  };

  const cardStatuses = async (runKey: string): Promise<string[]> => {
    const rows = await sessionsDb(t.handle.db)
      .selectFrom('agent_turn_events')
      .select('event')
      .where('run_key', '=', runKey)
      .orderBy('seq')
      .execute();
    return rows
      .map((row) => JSON.parse(row.event) as { type: string; part?: { type: string; status: string } })
      .filter((event) => event.part?.type === 'permission_request')
      .map((event) => event.part?.status ?? '');
  };

  it('expires the card of a turn it ends, and leaves another session’s events alone', async () => {
    const elsewhere = await newSession();
    const orphanedIn = await newSession();
    await seed(elsewhere, 'run-ended-elsewhere', '44444444-4444-4444-8444-444444444444', 'stopped');
    await seed(orphanedIn, 'run-orphaned', '55555555-5555-4555-8555-555555555555', 'running');

    expect(await recoverOrphanedTurns(t.built.services, () => false)).toBe(1);

    // The orphaned turn's card is settled in the same pass (a card appended after the pending one).
    expect(await cardStatuses('run-orphaned')).toEqual(['pending', 'expired']);
    // The pass ended nothing in the other session: its events were not read, let alone changed.
    expect(await cardStatuses('run-ended-elsewhere')).toEqual(['pending']);
  });
});
