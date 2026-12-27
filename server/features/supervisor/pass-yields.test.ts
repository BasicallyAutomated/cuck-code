/**
 * The minute's pass never holds the event loop as one block (2026-12-01, apphost: the engine froze 2.0–3.4 s about
 * once a minute while a session of 1.2M saved events ran; the pass counted every one of them as JSON, and the driver
 * is synchronous, so nothing else ran until the whole pass was done). Against the real database:
 *
 *  - while a pass reads two running sessions, the event loop gets turns (timers, sockets, requests run);
 *  - progress is read as whether there was any, not how many: the read stops at the first matching event;
 *  - the running turn's run is still found by its saved `turn.started` among the session's other runs.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { SessionTables } from '../sessions/store.ts';
import { DEFAULT_THRESHOLDS } from './rules.ts';
import { supervise } from './service.ts';
import { sessionSnapshot, watchedSessions } from './snapshot.ts';

const MINUTE = 60_000;

describe('the supervisor’s pass gives the event loop turns', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-supervisor-yields-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const project = await t.request('POST', '/v1/code/projects', {
      body: { name: 'Yields', source: { kind: 'empty' } },
    });
    expect(project.statusCode, project.body).toBe(200);
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const db = () => t.built.services.db.$extendTables<SessionTables>();
  const now = () => t.now().getTime();

  /** A running session whose running turn saved its start, three messages and an edit under `runKey`. */
  async function runningSession(runKey: string): Promise<{ sessionId: string; turnId: string }> {
    const made = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      body: { toolHost: 'server', permissionMode: 'acceptEdits' },
    });
    expect(made.statusCode, made.body).toBe(200);
    const sessionId = made.json<{ id: string }>().id;
    await db().updateTable('agent_sessions').set({ status: 'running' }).where('id', '=', sessionId).execute();
    const turnId = randomUUID();
    const startedAt = new Date(now() - 2 * MINUTE);
    await db()
      .insertInto('agent_turns')
      .values({
        id: turnId,
        session_id: sessionId,
        user_id: t.local.userId,
        status: 'running',
        turn: JSON.stringify({ id: turnId, sessionId, status: 'running', input: 'Work', steps: [], startedAt: 0 }),
        started_at: startedAt,
        updated_at: startedAt,
        rewound_at: null,
      })
      .execute();
    // An earlier run of the session (another turn's), then the running turn's own.
    const runs: [string, string, unknown[]][] = [
      [
        `${runKey}-earlier`,
        randomUUID(),
        [
          { type: 'text.delta', text: 'before' },
          { type: 'step', step: { kind: 'tool', call: { name: 'read_file', input: { path: 'a.ts' } } } },
        ],
      ],
      [
        runKey,
        turnId,
        [
          { type: 'text.delta', text: 'a' },
          { type: 'text.delta', text: 'b' },
          { type: 'text.delta', text: 'c' },
          { type: 'step', step: { kind: 'tool', call: { name: 'fs.edit', input: { path: 'a.ts' } } } },
        ],
      ],
    ];
    for (const [key, turn, events] of runs) {
      const all = [{ type: 'turn.started', turnId: turn, sessionId }, ...events];
      for (const [index, event] of all.entries()) {
        await db()
          .insertInto('agent_turn_events')
          .values({
            run_key: key,
            session_id: sessionId,
            seq: index + 1,
            user_id: t.local.userId,
            event: JSON.stringify(event),
            created_at: new Date(now() - MINUTE),
          })
          .execute();
      }
    }
    return { sessionId, turnId };
  }

  it('lets timers run while it reads the sessions, one at a time', async () => {
    await runningSession('run-a');
    await runningSession('run-b');
    let turns = 0;
    let spinning = true;
    const spin = () => {
      if (!spinning) return;
      turns += 1;
      setImmediate(spin);
    };
    setImmediate(spin);
    await new Promise((resolve) => setImmediate(resolve));
    const before = turns;
    const report = await supervise(t.built.services);
    const during = turns - before;
    spinning = false;
    expect(report.watched).toBeGreaterThanOrEqual(2);
    // The driver is synchronous: without a yield, not one turn of the loop happens during the whole pass.
    expect(during).toBeGreaterThanOrEqual(report.watched);
  });

  it('reads whether there was progress, not how much, and finds the running turn’s run by its start', async () => {
    const { sessionId } = await runningSession('run-c');
    const row = (await watchedSessions(t.built.services)).find((candidate) => candidate.id === sessionId);
    if (row === undefined) throw new Error('the session is not watched');
    const snapshot = await sessionSnapshot(t.built.services, row, DEFAULT_THRESHOLDS);
    expect(snapshot.toolSteps.map((step) => step.name)).toEqual(['fs.edit']);
    expect(snapshot.progressInWindow).toBe(1);
    expect(snapshot.progressAllTime).toBe(1);
  });
});
