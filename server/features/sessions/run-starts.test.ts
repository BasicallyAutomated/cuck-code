/**
 * Opening a chat reads a few rows per reply, never the session's whole history (2026-12-25; the engine log: one page of the longest chat held the event loop 24 to 95 s).
 * Rows examined are counted, not timed: SQLite calls `like` once for every event a text filter reads.
 *
 * And the property: whatever a session saved, the starts are the ones a read of its every event finds.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Turn } from '@cuckcode/agent-runtime';
import fc from 'fast-check';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { runStartsOf } from './run-starts.ts';
import { sessionsDb } from './store.ts';

const TOKEN = randomBytes(24).toString('hex');
const RUNS = 12;
const EVENTS = 300;

let examined = 0;
/** Every connection's `like`, counted (the prefix patterns this module's queries use, and `%` at the end only). */
function countLikes(): void {
  const prepare = Reflect.get<DatabaseSync, 'prepare'>(DatabaseSync.prototype, 'prepare');
  const counted = new WeakSet<DatabaseSync>();
  vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, text: string) {
    if (!counted.has(this)) {
      counted.add(this);
      this.function('like', { deterministic: true }, (pattern, value) => {
        examined += 1;
        return String(value).toLowerCase().startsWith(String(pattern).replace(/%$/, '').toLowerCase()) ? 1 : 0;
      });
    }
    return prepare.call(this, text);
  });
}

describe('a session’s run starts', () => {
  let t: TestServer;
  let userId: string;
  let projectId: string;

  const newSession = async (): Promise<string> => {
    const answer = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server', permissionMode: 'ask' },
    });
    return answer.json<CodeSession>().id;
  };
  const saveEvents = async (sessionId: string, runKey: string, events: readonly string[]): Promise<void> => {
    if (events.length === 0) return;
    await sessionsDb(t.handle.db)
      .insertInto('agent_turn_events')
      .values(
        events.map((event, at) => ({
          run_key: runKey,
          session_id: sessionId,
          seq: at + 1,
          user_id: userId,
          event,
          created_at: new Date(),
        })),
      )
      .execute();
  };

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    userId = (await localPrincipal(t.handle.db, new Date())).userId;
    const project = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Long', source: { kind: 'empty' } },
    });
    projectId = project.json<{ id: string }>().id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await t.close();
  });

  it('a page of a long chat examines a few events per reply, not every one', async () => {
    const sessionId = await newSession();
    const turnIds: string[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const id = randomUUID();
      turnIds.push(id);
      const startedAt = Date.UTC(2026, 11, 1) + run * 60_000;
      const turn: Turn = {
        id,
        sessionId,
        status: 'done',
        input: `Ask ${String(run)}`,
        steps: [
          { kind: 'model', index: 0, text: 'Done.', toolCalls: [], stopReason: 'end_turn', modelId: 'm', tier: null },
        ],
        startedAt,
        endedAt: startedAt + 1000,
        error: null,
      };
      await sessionsDb(t.handle.db)
        .insertInto('agent_turns')
        .values({
          id,
          session_id: sessionId,
          user_id: userId,
          status: 'done',
          turn: JSON.stringify(turn),
          started_at: new Date(startedAt),
          updated_at: new Date(startedAt),
        })
        .execute();
      await saveEvents(sessionId, `run-${String(run).padStart(3, '0')}`, [
        JSON.stringify({ type: 'turn.started', turnId: id, sessionId }),
        ...Array.from({ length: EVENTS }, () => JSON.stringify({ type: 'text.delta', text: 'word ' })),
      ]);
    }
    countLikes();
    examined = 0;
    const answer = await t.request('GET', `/v1/code/sessions/${sessionId}/messages?limit=2`, { token: TOKEN });
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
    const page = answer.json<CursorPage<Message>>();
    expect(page.data.map((message) => message.id)).toEqual([`${turnIds.at(-1) ?? ''}:in`, turnIds.at(-1)]);
    expect(page.data[1]?.replyId).toBe('run-011');
    // The counter works, and the page read its own reply's events (two patterns each), not the other eleven's.
    expect(examined).toBeGreaterThan(0);
    expect(examined).toBeLessThan(EVENTS * 3);
  });

  it('finds what a read of the session’s every event finds', async () => {
    const start = fc.uuid().map((turnId) => JSON.stringify({ type: 'turn.started', turnId, sessionId: 's' }));
    const other = fc.constantFrom('{"type":"text.delta","text":"turn.started"}', '{"type":"step"}', '{"type":"turn.st');
    const run = fc
      .tuple(fc.array(other, { maxLength: 3 }), fc.option(start), fc.array(other, { maxLength: 4 }))
      .map(([before, begun, after]) => [...before, ...(begun === null ? [] : [begun]), ...after]);
    await fc.assert(
      fc.asyncProperty(fc.array(run, { maxLength: 6 }), async (runs) => {
        const sessionId = await newSession();
        const other = await newSession();
        for (const events of runs) await saveEvents(sessionId, randomUUID(), events);
        await saveEvents(other, randomUUID(), ['{"type":"turn.started","turnId":"not-ours"}']);
        const db = t.handle.db;
        const { rows } = await sql<{ run_key: string; event: string }>`
          select run_key, event from agent_turn_events where session_id = ${sessionId} order by run_key, seq`.execute(
          db,
        );
        const wanted = rows
          .filter((row) => row.event.startsWith('{"type":"turn.started"'))
          .map((row) => [row.run_key, (JSON.parse(row.event) as { turnId: string }).turnId]);
        const found = await runStartsOf(db, sessionId);
        expect(found.map((entry) => [entry.runKey, entry.turnId])).toEqual(wanted);
      }),
      { numRuns: 25 },
    );
  });
});
