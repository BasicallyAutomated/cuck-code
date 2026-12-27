/**
 * A long session's messages a page at a time (./message-pages.ts), on the real engine in local mode (SQLite), over a
 * session shaped like the one that ground the app (./testing/big-session.ts: 1,716 saved turns, replies of 144 tool
 * calls with 8 KB arguments). Before this the list sent the newest 100 turns whole whatever `limit` said: ~2 MB.
 *
 *  - the newest page is under the budget (PAGE_CHARS), however large its turns, and ends on the newest reply;
 *  - long arguments, results and reasoning are previews there (`clipped`: the whole length), and
 *    `getCodeSessionMessage` answers them whole, exactly as saved;
 *  - `before` cursors walk the whole session back: every turn once, in order, positions counted across the session;
 *  - a page is bounded by `limit` too, and a reply's info line (`/calls`) still finds its turn.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CursorPage, Message, MessageCalls, MessagePart } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { CLIP_OVER, PAGE_CHARS, PREVIEW_CHARS } from './message-pages.ts';
import { sessionsDb } from './store.ts';
import {
  BIG_SESSION_TURNS,
  HUGE_CALLS,
  HUGE_EVERY,
  THINKING_CHARS,
  bigTurn,
  callId,
  callInput,
  callOutput,
  turnId,
} from './testing/big-session.ts';

const TOKEN = randomBytes(24).toString('hex');
/** What the app asks for (src/features/code/state/agent.ts › HISTORY_LIMIT). */
const LIMIT = 40;
/** The stated budget for one page of the list: well under the ~2 MB it was. */
const BUDGET_BYTES = 300 * 1024;

type ToolCall = Extract<MessagePart, { readonly type: 'tool_call' }>;
type ToolResult = Extract<MessagePart, { readonly type: 'tool_result' }>;

describe('a long session’s messages, a page at a time (local mode, the real engine)', () => {
  let t: TestServer;
  let root: string;
  let session: CodeSession;
  const t0 = Date.UTC(2026, 10, 1);

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-message-pages-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const project = await call<{ id: string }>('POST', '/v1/code/projects', {
      name: 'Long',
      source: { kind: 'empty' },
    });
    session = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const userId = (await localPrincipal(t.handle.db, new Date())).userId;
    const db = sessionsDb(t.handle.db);
    for (let from = 0; from < BIG_SESSION_TURNS; from += 100) {
      const rows = [];
      for (let index = from; index < Math.min(from + 100, BIG_SESSION_TURNS); index += 1) {
        const startedAt = t0 + index * 120_000;
        const turn = bigTurn(session.id, index, startedAt);
        rows.push({
          id: turn.id,
          session_id: session.id,
          user_id: userId,
          status: 'done' as const,
          turn: JSON.stringify(turn),
          started_at: new Date(startedAt),
          updated_at: new Date(startedAt),
        });
      }
      await db.insertInto('agent_turns').values(rows).execute();
    }
  }, 120_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body.slice(0, 500)).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  const pageUrl = (query: string): string => `/v1/code/sessions/${session.id}/messages?${query}`;

  it('sends the newest page under the budget, ending on the newest reply, positions counted across the session', async () => {
    const response = await t.request('GET', pageUrl(`limit=${String(LIMIT)}`), { token: TOKEN });
    expect(response.statusCode).toBe(200);
    const bytes = Buffer.byteLength(response.body);
    expect(bytes).toBeLessThanOrEqual(BUDGET_BYTES);
    const page = response.json<CursorPage<Message>>();
    expect(JSON.stringify(page.data).length).toBeLessThanOrEqual(PAGE_CHARS + 64 * 1024);
    const last = page.data.at(-1);
    expect(last?.id).toBe(turnId(BIG_SESSION_TURNS - 1));
    expect(last?.position).toBe(BIG_SESSION_TURNS * 2);
    expect(page.data.length).toBeGreaterThanOrEqual(2);
    expect(page.data.length).toBeLessThanOrEqual(LIMIT);
    expect(page.prevCursor).not.toBeNull();
    expect(page.nextCursor).toBeNull();
    const positions = page.data.map((message) => message.position);
    expect(positions).toEqual(positions.map((_, i) => (positions[0] ?? 0) + i));
  });

  it('carries long arguments, results and reasoning as previews, and answers the message whole', async () => {
    // The newest huge reply (144 calls, 8 KB writes) and a turn with reasoning.
    const huge = BIG_SESSION_TURNS - 1 - ((BIG_SESSION_TURNS - HUGE_EVERY) % HUGE_EVERY);
    const reply = await findReply(huge);
    const calls = (reply.parts ?? []).filter((part): part is ToolCall => part.type === 'tool_call');
    const results = (reply.parts ?? []).filter((part): part is ToolResult => part.type === 'tool_result');
    expect(calls).toHaveLength(HUGE_CALLS);
    expect(results).toHaveLength(HUGE_CALLS);
    const write = calls[7];
    const whole = JSON.stringify(callInput(huge, 7));
    expect(write?.clipped).toBe(whole.length);
    expect(write?.input).toBe(whole.slice(0, PREVIEW_CHARS));
    const short = calls[0];
    expect(short?.clipped).toBeUndefined();
    expect(short?.input).toBe(JSON.stringify(callInput(huge, 0)));
    const longResult = results[4];
    expect(longResult?.clipped).toBe(JSON.stringify(callOutput(huge, 4)).length);
    expect(longResult?.output.length).toBe(PREVIEW_CHARS);
    for (const part of [...calls, ...results]) {
      const text = part.type === 'tool_call' ? part.input : part.output;
      expect(text.length <= CLIP_OVER || part.clipped !== undefined).toBe(true);
    }

    const full = await call<Message>('GET', `/v1/code/sessions/${session.id}/messages/${turnId(huge)}`);
    const fullCalls = (full.parts ?? []).filter((part): part is ToolCall => part.type === 'tool_call');
    const fullResults = (full.parts ?? []).filter((part): part is ToolResult => part.type === 'tool_result');
    expect(fullCalls.map((part) => part.id)).toEqual(calls.map((part) => part.id));
    expect(fullCalls.find((part) => part.id === callId(huge, 7))?.input).toBe(whole);
    expect(fullCalls.every((part) => part.clipped === undefined)).toBe(true);
    expect(fullResults[4]?.output).toBe(JSON.stringify(callOutput(huge, 4)));
    expect(full.position).toBe(reply.position);
    expect(full.content).toBe(reply.content);

    const thinkingTurn = BIG_SESSION_TURNS - 1 - ((BIG_SESSION_TURNS - 1) % 7);
    const thoughtful = await findReply(thinkingTurn);
    const thinking = thoughtful.parts?.find((part) => part.type === 'thinking');
    expect(thinking?.type === 'thinking' ? [thinking.text.length, thinking.clipped] : null).toEqual([
      PREVIEW_CHARS,
      THINKING_CHARS,
    ]);
    const thoughtWhole = await call<Message>('GET', `/v1/code/sessions/${session.id}/messages/${turnId(thinkingTurn)}`);
    const wholeThinking = thoughtWhole.parts?.find((part) => part.type === 'thinking');
    expect(wholeThinking?.type === 'thinking' ? wholeThinking.text.length : 0).toBe(THINKING_CHARS);

    const words = await call<Message>('GET', `/v1/code/sessions/${session.id}/messages/${turnId(huge)}:in`);
    expect(words.role).toBe('user');
    expect(words.position).toBe(reply.position - 1);
    await call('GET', `/v1/code/sessions/${session.id}/messages/${turnId(BIG_SESSION_TURNS + 5)}`, undefined, 404);
  });

  /** The reply of turn `index`, walking pages back from the newest. */
  async function findReply(index: number): Promise<Message> {
    let cursor: string | null = null;
    for (let i = 0; i < 400; i += 1) {
      const page: CursorPage<Message> = await call(
        'GET',
        pageUrl(`limit=${String(LIMIT)}${cursor === null ? '' : `&before=${cursor}`}`),
      );
      const found = page.data.find((message) => message.id === turnId(index));
      if (found !== undefined) return found;
      if (page.prevCursor === null) break;
      cursor = page.prevCursor;
    }
    throw new Error(`turn ${String(index)} was not on any page`);
  }

  it('walks the whole session back with `before`: every turn once, in order, each page bounded', async () => {
    const seen: Message[] = [];
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const response = await t.request(
        'GET',
        pageUrl(`limit=${String(LIMIT)}${cursor === null ? '' : `&before=${cursor}`}`),
        { token: TOKEN },
      );
      expect(response.statusCode).toBe(200);
      expect(Buffer.byteLength(response.body)).toBeLessThanOrEqual(BUDGET_BYTES);
      const page = response.json<CursorPage<Message>>();
      expect(page.data.length).toBeLessThanOrEqual(LIMIT);
      if (pages > 0) expect(page.nextCursor).not.toBeNull();
      seen.unshift(...page.data);
      pages += 1;
      if (page.prevCursor === null) break;
      cursor = page.prevCursor;
      expect(pages).toBeLessThan(500);
    }
    expect(seen).toHaveLength(BIG_SESSION_TURNS * 2);
    expect(seen.map((message) => message.position)).toEqual(seen.map((_, i) => i + 1));
    expect(new Set(seen.map((message) => message.id)).size).toBe(BIG_SESSION_TURNS * 2);
    expect(seen[1]?.id).toBe(turnId(0));
    expect(pages).toBeGreaterThan(Math.ceil((BIG_SESSION_TURNS * 2) / LIMIT) - 1);
  });

  it('pages `after` a cursor toward the newest, and still finds a reply’s calls', async () => {
    const newest = await call<CursorPage<Message>>('GET', pageUrl('limit=4'));
    expect(newest.data).toHaveLength(4);
    const older = await call<CursorPage<Message>>('GET', pageUrl(`limit=4&before=${newest.prevCursor ?? ''}`));
    const back = await call<CursorPage<Message>>('GET', pageUrl(`limit=4&after=${older.nextCursor ?? ''}`));
    expect(back.data.map((message) => message.id)).toEqual(newest.data.map((message) => message.id));
    expect(back.nextCursor).toBeNull();
    const reply = newest.data.at(-1);
    const calls = await call<MessageCalls>('GET', `/v1/code/sessions/${session.id}/messages/${reply?.id ?? ''}/calls`);
    expect(calls.messageId).toBe(reply?.id);
    const listed = await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`);
    expect(listed.messageCount).toBe(BIG_SESSION_TURNS * 2);
  });
});
