/**
 * Every reader of a turn's saved events draws the turn the same before and after its reasoning is squashed
 * (./thinking-squash-live.ts), through the real routes (local mode, SQLite) and a real turn: two model calls that
 * reason a few characters at a time, with words, a `read_file` call and its result between them.
 *
 *  R1  the reply replayed from its saved events (re-sending its reply id: ./service.ts › reply), with and without
 *      `liveActivity`; re-attached with `snapshot`; and resumed after a count (`resumeAfter`, the hub's offset): the same
 *      stream events, one for one;
 *  R2  the session's message page (the transcript, what a fork, an export and the supervisor's reads start from);
 *  R3  the readers that pick rows by type (cards, reply ids, rewind's start, the sweep, progress, the supervisor, the
 *      app link): every row that is not a reasoning delta is the same, seq, event and created_at; the session's
 *      latest event time is unchanged;
 *  R4  a released turn is squashed by itself; a running one is not touched, by the hook or by hand.
 *
 * Negative control (run by hand): with the view's cut back removed (./view.ts › `thinkingPiecesOf`), R1 fails.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { savedPlacedCards } from './cards.ts';
import { setSessionHosting } from './hosting.ts';
import { liveTurnsOf } from './live.ts';
import { ownerOf, replyIdsOf, reply } from './service.ts';
import { sessionsDb } from './store.ts';
import { squashFinishedRun, thinkingSquashSeams, type SquashResult } from './thinking-squash-live.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** Reasoning a few characters at a time, some with a line break. */
const reasoning = (count: number, label: string): ModelEvent[] =>
  Array.from({ length: count }, (_, index) => ({
    type: 'thinking.delta',
    text: `${label}${String(index)}${index % 17 === 16 ? '\n' : ' '}`,
  }));

/** Held between its reasoning and its answer while `gate` is set (R4's running turn). */
const hold: { gate: Promise<void> | null; reasoned: (() => void) | null } = { gate: null, reasoned: null };

const model: ModelPort = {
  async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
    const answered = request.messages.flatMap((message) => message.content).some((part) => part.type === 'tool_result');
    if (!answered) {
      yield* reasoning(150, 'a');
      yield { type: 'text.delta', text: 'Reading it. ' };
      yield { type: 'tool_use', id: `call-${randomUUID()}`, name: 'read_file', input: { path: 'a.md' } };
      yield { type: 'done', stopReason: 'tool_use', modelId: 'stand-in', tier: 'standard', usage, hops: [] };
      return;
    }
    yield* reasoning(80, 'b');
    hold.reasoned?.();
    if (hold.gate !== null) await hold.gate;
    yield { type: 'text.delta', text: 'Read it.' };
    yield { type: 'done', stopReason: 'end_turn', modelId: 'stand-in', tier: 'standard', usage, hops: [] };
  },
};

describe('a squashed turn reads the same everywhere', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-thinking-squash-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'green' } }),
          dispose: () => Promise.resolve(),
        }),
    });
    const project = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Squash', source: { kind: 'empty' } },
    });
    projectId = project.json<{ id: string }>().id;
  });
  afterAll(async () => {
    thinkingSquashSeams.onRelease = true;
    thinkingSquashSeams.squashed = null;
    setSessionHosting(t.built.services, null);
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

  /** The reply's stream events (its head's clock time left out: it is the moment of the read). */
  async function stream(
    sessionId: string,
    runKey: string,
    options: { resumeAfter?: number; liveActivity?: boolean; snapshot?: boolean } = {},
  ): Promise<StreamEvent[]> {
    const principal = await localPrincipal(t.handle.db, new Date());
    const out: StreamEvent[] = [];
    for await (const event of reply(
      t.built.services,
      principal,
      sessionId,
      runKey,
      'Read a.md',
      new AbortController().signal,
      options.resumeAfter ?? 0,
      {},
      [],
      null,
      options.liveActivity ?? false,
      options.snapshot ?? false,
    ))
      out.push(event.type === 'message.created' ? { ...event, message: { ...event.message, createdAt: '' } } : event);
    return out;
  }

  const rowsOf = (runKey: string) =>
    sessionsDb(t.handle.db)
      .selectFrom('agent_turn_events')
      .select(['seq', 'event', 'created_at'])
      .where('run_key', '=', runKey)
      .orderBy('seq')
      .execute();

  /** Everything each reader draws of the session and its reply. */
  async function readings(sessionId: string, runKey: string) {
    const replayed = await stream(sessionId, runKey);
    const resumed = [];
    for (const after of [1, 7, Math.floor(replayed.length / 2), replayed.length - 2])
      resumed.push(await stream(sessionId, runKey, { resumeAfter: after }));
    const owner = ownerOf(await localPrincipal(t.handle.db, new Date()));
    const rows = await rowsOf(runKey);
    const latest = await sessionsDb(t.handle.db)
      .selectFrom('agent_turn_events')
      .select((eb) => eb.fn.max('created_at').as('at'))
      .where('session_id', '=', sessionId)
      .executeTakeFirst();
    return {
      replayed,
      activity: await stream(sessionId, runKey, { liveActivity: true }),
      snapshot: await stream(sessionId, runKey, { snapshot: true }),
      resumed,
      page: (
        await t.request('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`, { token: TOKEN })
      ).json<unknown>(),
      cards: [...(await savedPlacedCards(t.built.services, owner, sessionId))],
      replyIds: [...(await replyIdsOf(t.built.services, owner, sessionId))],
      others: rows.filter((row) => !row.event.startsWith('{"type":"thinking.delta"')),
      latest: latest?.at,
    };
  }

  it('R1–R3: replays, re-attaches, resumes, the transcript and every typed read are the same after the squash', async () => {
    thinkingSquashSeams.onRelease = false;
    const sessionId = await newSession();
    const runKey = `r-${randomUUID()}`;
    const first = await stream(sessionId, runKey);
    expect(first.some((event) => event.type === 'message.completed')).toBe(true);
    await liveTurnsOf(t.built.services).settled(runKey);
    const before = await readings(sessionId, runKey);
    const rowsBefore = (await rowsOf(runKey)).length;

    const result = await squashFinishedRun(t.built.services, sessionId, runKey);
    const rowsAfter = (await rowsOf(runKey)).length;
    expect(result.rows).toBeGreaterThan(200);
    expect(rowsAfter).toBe(rowsBefore - result.rows);

    const after = await readings(sessionId, runKey);
    expect(after).toEqual(before);
    // The replay the person saw live is what they read later too (the first stream and the saved one agree).
    expect(after.replayed.filter((event) => event.type === 'message.part')).toEqual(
      first.filter((event) => event.type === 'message.part'),
    );
    // A second squash finds nothing.
    expect(await squashFinishedRun(t.built.services, sessionId, runKey)).toEqual({ rows: 0, bytes: 0 });
  });

  it('R4: a released turn is squashed by itself; a running one is not, by the hook or by hand', async () => {
    thinkingSquashSeams.onRelease = true;
    const sessionId = await newSession();
    const runKey = `r-${randomUUID()}`;
    let release: () => void = () => undefined;
    hold.gate = new Promise((resolve) => (release = resolve));
    const reasoned = new Promise<void>((resolve) => (hold.reasoned = resolve));
    const outcome = new Promise<SquashResult>((resolve) => {
      thinkingSquashSeams.squashed = (key, result) => {
        if (key === runKey) resolve(result);
      };
    });
    const running = stream(sessionId, runKey);
    await reasoned;
    await liveTurnsOf(t.built.services).settled(runKey);
    const mid = await rowsOf(runKey);
    expect(mid.filter((row) => row.event.startsWith('{"type":"thinking.delta"')).length).toBeGreaterThan(200);
    expect(await squashFinishedRun(t.built.services, sessionId, runKey)).toEqual({ rows: 0, bytes: 0 });
    expect(await rowsOf(runKey)).toEqual(mid);

    release();
    hold.gate = null;
    hold.reasoned = null;
    await running;
    const result = await outcome;
    expect(result.rows).toBeGreaterThan(200);
    const deltas = (await rowsOf(runKey)).filter((row) => row.event.startsWith('{"type":"thinking.delta"'));
    expect(deltas.length).toBeLessThan(10);
  });
});
