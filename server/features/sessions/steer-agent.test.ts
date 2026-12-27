/**
 * Proof (2026-11-29), on this app's
 * own agent (the Cuck Code harness): LOCAL mode (SQLite), the real turn engine, the real routes, a scripted model.
 *
 *   A  a message sent while the model works lands at the next step boundary, after the round's tool result and before
 *      the next call, exactly once: the reply shows it there (`steer`, delivered), the turn keeps it, and the next
 *      turn's history carries it once; the reply is one turn (nothing was started for it)
 *   B  one sent during the last answer misses the turn: the reply says it was carried, and the server starts the next
 *      reply with it (under the id the page gave), on its own
 *   C  one sent before the person stops the reply is returned, and starts nothing
 *   D  with no reply running the steer answers `idle` (the page sends it as a message)
 *   E  settings mid-turn: a model picked while it runs is used by the next turn, never by the running one; a harness
 *      switch (Ultracode here) is kept as pending and applied when the reply ends
 *
 * Negative control: with the change stashed (this file kept), the steer route does not exist (A–D fail) and the
 * runs-on change mid-turn is refused (E fails).
 */
import type { ModelEvent, ModelMessage, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  CodeSession,
  CodeSessionRunsOn,
  CursorPage,
  Message,
  SteerCodeMessageResult,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { cancelReply, reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const STEER = 'Also say BANANA at the end';
const FIRST_MODEL = 'openai/first-model';

const done = (stopReason: 'end_turn' | 'tool_use' | 'cancelled', modelId: string | null): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: modelId ?? 'default-model',
  tier: 'standard',
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

/** What a call answers: a read (a tool step) or words (the end); `hold` keeps it waiting until the test lets it go. */
interface Plan {
  readonly answer: 'read' | 'words';
  readonly hold?: Promise<void>;
}

/** Each model call as sent, and the plans the next calls follow. */
const calls: { readonly messages: readonly ModelMessage[]; readonly modelId: string | null }[] = [];
const plans: Plan[] = [];

const model: ModelPort = {
  async *stream(request) {
    // Only the turn's own calls (they offer tools) follow the plans; any other call of the app's just answers.
    const turnCall = request.tools.length > 0;
    if (turnCall) calls.push({ messages: structuredClone(request.messages), modelId: request.modelId });
    const plan = (turnCall ? plans.shift() : undefined) ?? { answer: 'words' };
    if (plan.hold !== undefined) {
      const stopped = new Promise<void>((resolve) => {
        request.signal.addEventListener(
          'abort',
          () => {
            resolve();
          },
          { once: true },
        );
      });
      await Promise.race([plan.hold, stopped]);
      if (request.signal.aborted) {
        yield done('cancelled', request.modelId);
        return;
      }
    }
    if (plan.answer === 'read') {
      yield { type: 'tool_use', id: `c${String(calls.length)}`, name: 'read_file', input: { path: 'a.md' } };
      yield done('tool_use', request.modelId);
      return;
    }
    yield { type: 'text.delta', text: 'ok' };
    yield done('end_turn', request.modelId);
  },
};

/** A promise the test resolves (a model call it holds). */
function gate(): { readonly hold: Promise<void>; readonly open: () => void } {
  let open = (): void => undefined;
  const hold = new Promise<void>((resolve) => (open = resolve));
  return { hold, open };
}

/** Every text the person's messages of a call carry. */
const personTexts = (messages: readonly ModelMessage[]): string[] =>
  messages
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])));

const until = async (check: () => boolean | Promise<boolean>, what: string): Promise<void> => {
  const deadline = Date.now() + 15_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe('messages and settings sent while a reply runs (this app’s agent)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-steer-agent-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'hello' } }),
          dispose: () => Promise.resolve(),
        }),
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Steer', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  /** A session on a picked model (so no router call runs before the turn's own). */
  const start = async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { modelId: FIRST_MODEL });
    return session;
  };

  /** A reply run in the background, its events collected. */
  async function send(sessionId: string, content: string) {
    const runKey = `r-${randomBytes(4).toString('hex')}`;
    const events: StreamEvent[] = [];
    const principal = await localPrincipal(t.handle.db, new Date());
    const finished = (async () => {
      for await (const event of reply(
        t.built.services,
        principal,
        sessionId,
        runKey,
        content,
        new AbortController().signal,
      ))
        events.push(event);
    })();
    return { runKey, events, finished };
  }

  const steer = (sessionId: string, id: string, next: string, content = STEER) =>
    call<SteerCodeMessageResult>('POST', `/v1/code/sessions/${sessionId}/steers`, {
      clientMessageId: id,
      assistantClientMessageId: next,
      content,
    });

  const steerParts = (events: readonly StreamEvent[]) =>
    events.flatMap((event) => (event.type === 'message.part' && event.part.type === 'steer' ? [event.part] : []));

  const messages = async (sessionId: string) =>
    (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data;

  it('A: lands at the next step boundary, after the tool result, once, in the same turn', async () => {
    calls.length = 0;
    const first = gate();
    plans.push({ answer: 'read', hold: first.hold }, { answer: 'words' });
    const session = await start();
    const running = await send(session.id, 'read a.md');
    await until(() => calls.length === 1, 'the first model call');
    expect(await steer(session.id, 'steer-a', 'next-a')).toEqual({ status: 'queued', replyId: running.runKey });
    first.open();
    await running.finished;
    // Two calls: the steer was NOT in the first, and is in the second, after the read's result.
    expect(calls).toHaveLength(2);
    expect(personTexts(calls[0]?.messages ?? []).some((text) => text.includes(STEER))).toBe(false);
    const last = calls[1]?.messages.at(-1);
    expect(last?.role).toBe('user');
    expect(last?.content[0]?.type).toBe('tool_result');
    // In the message carrying the round's results, after them (round two may add its recitation after it).
    expect(last?.content.some((part) => part.type === 'text' && part.text.includes(STEER))).toBe(true);
    expect(personTexts(calls[1]?.messages ?? []).filter((text) => text.includes(STEER))).toHaveLength(1);
    // The reply shows it where it landed (after the model step and the tool step), once.
    const parts = steerParts(running.events);
    expect(parts).toEqual([expect.objectContaining({ id: 'steer-a', status: 'delivered', afterStep: 2, text: STEER })]);
    // Saved there: the reloaded reply has it after the read's result; and no reply was started for it.
    await until(async () => (await messages(session.id)).length === 2, 'the saved turn');
    const saved = await messages(session.id);
    expect(saved).toHaveLength(2);
    const types = (saved[1]?.parts ?? []).map((part) => part.type);
    expect(types.indexOf('steer')).toBeGreaterThan(types.indexOf('tool_result'));
    // The next turn's history carries it once, where it landed.
    plans.push({ answer: 'words' });
    const next = await send(session.id, 'thanks');
    await next.finished;
    expect(personTexts(calls[2]?.messages ?? []).filter((text) => text.includes(STEER))).toHaveLength(1);
  }, 30_000);

  it('B: one sent during the last answer is carried: the server starts the next reply with it', async () => {
    calls.length = 0;
    const last = gate();
    plans.push({ answer: 'read' }, { answer: 'words', hold: last.hold }, { answer: 'words' });
    const session = await start();
    const running = await send(session.id, 'read a.md');
    await until(() => calls.length === 2, 'the last model call');
    expect((await steer(session.id, 'steer-b', 'next-b')).status).toBe('queued');
    last.open();
    await running.finished;
    expect(steerParts(running.events)).toEqual([
      expect.objectContaining({ id: 'steer-b', status: 'carried', nextReplyId: 'next-b' }),
    ]);
    // The next reply starts by itself, with the person's words as its message, under the page's id.
    await until(async () => (await messages(session.id)).length === 4, 'the carried reply');
    const saved = await messages(session.id);
    expect(saved[2]).toMatchObject({ role: 'user', content: STEER });
    expect(saved[3]?.replyId).toBe('next-b');
    expect(calls).toHaveLength(3);
    expect(personTexts(calls[2]?.messages.slice(-1) ?? [])).toContain(STEER);
  }, 30_000);

  it('C: one sent before the person stops the reply is returned, and starts nothing', async () => {
    calls.length = 0;
    const held = gate();
    plans.push({ answer: 'read', hold: held.hold });
    const session = await start();
    const running = await send(session.id, 'read a.md');
    await until(() => calls.length === 1, 'the model call');
    expect((await steer(session.id, 'steer-c', 'next-c')).status).toBe('queued');
    cancelReply(t.built.services, session.id, running.runKey);
    await running.finished;
    expect(steerParts(running.events)).toEqual([expect.objectContaining({ id: 'steer-c', status: 'returned' })]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls).toHaveLength(1);
    expect((await messages(session.id)).filter((message) => message.role === 'user')).toHaveLength(1);
  }, 30_000);

  it('D: with no reply running, a steer answers idle', async () => {
    const session = await start();
    expect(await steer(session.id, 'steer-d', 'next-d')).toEqual({ status: 'idle', replyId: null });
  });

  it('E: settings changed mid-turn apply to the next turn; the running one keeps its own', async () => {
    calls.length = 0;
    const held = gate();
    plans.push({ answer: 'read', hold: held.hold }, { answer: 'words' });
    const session = await start();
    const running = await send(session.id, 'read a.md');
    await until(() => calls.length === 1, 'the model call');
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { modelId: 'openai/next-model' });
    const answered = await call<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${session.id}/runs-on`, {
      peer: null,
      ultracode: true,
    });
    expect(answered.ultracode).toBe(false);
    expect(answered.pending).toEqual({ ultracode: true });
    held.open();
    await running.finished;
    // The running turn kept its model on both calls.
    expect(calls.map((request) => request.modelId)).toEqual([FIRST_MODEL, FIRST_MODEL]);
    // Applied once the reply ended: nothing waits, and the switch is on.
    await until(async () => {
      const now = await call<CodeSessionRunsOn>('GET', `/v1/code/sessions/${session.id}/runs-on`);
      return now.pending === undefined && now.ultracode === true;
    }, 'the pending switch');
    plans.push({ answer: 'words' });
    const next = await send(session.id, 'again');
    await next.finished;
    expect(calls[2]?.modelId).toBe('openai/next-model');
  }, 30_000);
});
