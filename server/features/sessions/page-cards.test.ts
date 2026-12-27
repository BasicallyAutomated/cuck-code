/**
 * A page of history reads its own replies' cards only (2026-12-21). Every
 * page request read the whole session's card events (338 MB and 4.9 s in the longest session) and its whole engine
 * journal (134 MB in another); now a page reads its turns' runs through the (session_id, run_key) index, and the
 * journal's compaction records only. What it shows must not change:
 *
 *  - each turn's card is on its own reply, on whichever page the turn lands;
 *  - a turn resumed after a restart (two runs, one turn id) shows its card's newest form, as before (the whole-session
 *    read kept the later run's);
 *  - the whole-message route (`getCodeSessionMessage`) carries the same card.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Turn } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sessionsDb } from './store.ts';

const TOKEN = randomBytes(24).toString('hex');
/** The turns' ids (the page cursor keys on them: uuids), by name. */
const TURN = { a: randomUUID(), b: randomUUID(), c: randomUUID() } as const;
const NAME: Record<string, string> = { [TURN.a]: 'turn-a', [TURN.b]: 'turn-b', [TURN.c]: 'turn-c' };

type Status = 'pending' | 'allowed';
const card = (id: string, status: Status) => ({
  type: 'permission_request',
  id,
  action: 'edit',
  tool: 'edit_file',
  target: `${id}.ts`,
  cwd: null,
  sessionRule: 'edit_file',
  options: ['allow_once', 'deny'],
  status,
  decision: status === 'allowed' ? 'allow_once' : null,
});

/** The cards on a page's replies, by turn id: each card's id and status. */
const cardsOn = (messages: readonly Message[]): Record<string, string[]> =>
  Object.fromEntries(
    messages
      .filter((message) => message.role === 'assistant')
      .map((message) => [
        NAME[message.id] ?? message.id,
        (message.parts ?? [])
          .filter((part) => part.type === 'permission_request')
          .map((part) => `${(part as { id: string }).id}:${(part as { status: string }).status}`),
      ]),
  );

describe('a page of history and its replies’ cards', () => {
  let t: TestServer;
  let root: string;
  let session: CodeSession;
  const t0 = Date.UTC(2026, 11, 1);

  async function call<T>(method: string, url: string): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN });
    expect(response.statusCode, response.body.slice(0, 500)).toBe(200);
    return response.json<T>();
  }

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-page-cards-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const project = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Cards', source: { kind: 'empty' } },
    });
    session = (
      await t.request('POST', `/v1/code/projects/${project.json<{ id: string }>().id}/sessions`, {
        token: TOKEN,
        body: { toolHost: 'server', permissionMode: 'ask' },
      })
    ).json<CodeSession>();
    const userId = (await localPrincipal(t.handle.db, new Date())).userId;
    const db = sessionsDb(t.handle.db);
    // Three turns, a card each; the middle one resumed after a restart: its card's newest form is in its second run.
    const plan = [
      { id: TURN.a, runs: [{ key: 'run-a', cards: [card('card-a', 'allowed')] }] },
      {
        id: TURN.b,
        runs: [
          { key: 'run-b1', cards: [card('card-b', 'pending')] },
          { key: 'run-b2', cards: [card('card-b', 'allowed')] },
        ],
      },
      { id: TURN.c, runs: [{ key: 'run-c', cards: [card('card-c', 'pending')] }] },
    ];
    for (const [index, step] of plan.entries()) {
      const startedAt = t0 + index * 60_000;
      const turn: Turn = {
        id: step.id,
        sessionId: session.id,
        status: 'done',
        input: `Edit ${NAME[step.id] ?? step.id}`,
        steps: [
          { kind: 'model', index: 0, text: 'Done.', toolCalls: [], stopReason: 'end_turn', modelId: 'm', tier: null },
        ],
        startedAt,
        endedAt: startedAt + 1000,
        error: null,
      };
      await db
        .insertInto('agent_turns')
        .values({
          id: turn.id,
          session_id: session.id,
          user_id: userId,
          status: 'done',
          turn: JSON.stringify(turn),
          started_at: new Date(startedAt),
          updated_at: new Date(startedAt),
        })
        .execute();
      for (const run of step.runs) {
        const events = [
          { type: 'turn.started', turnId: step.id, sessionId: session.id },
          ...run.cards.map((part) => ({ type: 'part', turnId: step.id, part, afterStep: 0 })),
        ];
        await db
          .insertInto('agent_turn_events')
          .values(
            events.map((event, at) => ({
              run_key: run.key,
              session_id: session.id,
              seq: at + 1,
              user_id: userId,
              event: JSON.stringify(event),
              created_at: new Date(startedAt + at),
            })),
          )
          .execute();
      }
    }
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('each page of one turn carries that turn’s card; the resumed turn shows its newest form', async () => {
    const pageUrl = (query: string) => `/v1/code/sessions/${session.id}/messages?${query}`;
    const newest = await call<CursorPage<Message>>('GET', pageUrl('limit=2'));
    expect(cardsOn(newest.data)).toEqual({ 'turn-c': ['card-c:pending'] });
    expect(newest.prevCursor).not.toBeNull();
    const middle = await call<CursorPage<Message>>('GET', pageUrl(`limit=2&before=${newest.prevCursor ?? ''}`));
    expect(cardsOn(middle.data)).toEqual({ 'turn-b': ['card-b:allowed'] });
    const oldest = await call<CursorPage<Message>>('GET', pageUrl(`limit=2&before=${middle.prevCursor ?? ''}`));
    expect(cardsOn(oldest.data)).toEqual({ 'turn-a': ['card-a:allowed'] });
    // One page of all three: the same cards.
    const whole = await call<CursorPage<Message>>('GET', pageUrl('limit=40'));
    expect(cardsOn(whole.data)).toEqual({
      'turn-a': ['card-a:allowed'],
      'turn-b': ['card-b:allowed'],
      'turn-c': ['card-c:pending'],
    });
  });

  it('the whole message carries its own card, by turn id and by reply id', async () => {
    const byTurn = await call<Message>('GET', `/v1/code/sessions/${session.id}/messages/${TURN.b}`);
    expect(cardsOn([byTurn])).toEqual({ 'turn-b': ['card-b:allowed'] });
    const byReply = await call<Message>('GET', `/v1/code/sessions/${session.id}/messages/run-a`);
    expect(cardsOn([byReply])).toEqual({ 'turn-a': ['card-a:allowed'] });
  });
});
