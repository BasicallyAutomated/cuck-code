/**
 * Clear (`/clear`, design notes 2026-12-02 § C; ./clear.ts) on this app's own agent, through the real server and
 * a scripted model: the next turn sends no earlier turn and no compaction summary of them, the old messages stay in
 * the transcript (all before `clearedAt`, the divider's place), the count starts again, and the first turn after it
 * is no new version of the session's first message.
 */
import type { ModelEvent, ModelMessage, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { localEngineOf } from '../engine/local.ts';
import { setSessionHosting } from './hosting.ts';
import { reply } from './service.ts';

const done = (modelId: string | null): ModelEvent => ({
  type: 'done',
  stopReason: 'end_turn',
  modelId: modelId ?? 'default-model',
  tier: 'standard',
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

/** Every turn call's messages, as sent (the turn's own calls offer tools; any other call just answers). */
const requests: (readonly ModelMessage[])[] = [];
const model: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- a stream that answers at once
  async *stream(request) {
    if (request.tools.length > 0) requests.push(structuredClone(request.messages));
    yield { type: 'text.delta', text: 'ok' };
    yield done(request.modelId);
  },
};

describe('clear on this app’s own agent', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'clear-agent-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: join(root, 'projects') });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'hello' } }),
          dispose: () => Promise.resolve(),
        }),
    });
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
  async function turn(sessionId: string, content: string): Promise<void> {
    const principal = await localPrincipal(t.handle.db, new Date());
    const events = reply(
      t.built.services,
      principal,
      sessionId,
      `r-${randomBytes(4).toString('hex')}`,
      content,
      new AbortController().signal,
    );
    for (let next = await events.next(); next.done !== true; next = await events.next());
  }
  const texts = (sent: readonly ModelMessage[]): string => JSON.stringify(sent);
  const messages = async (sessionId: string) =>
    (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data;

  it('the next turn after a clear sends no earlier turn and no summary; the old messages stay before the divider', async () => {
    const projectId = (
      await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Clear', source: { kind: 'empty' } })
    ).id;
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    await call('PATCH', `/v1/code/sessions/${session.id}`, { modelId: 'openai/scripted' });
    for (const words of ['q-one', 'q-two']) await turn(session.id, words);
    const last = (await messages(session.id)).filter((message) => message.role === 'assistant').at(-1);
    const journal = localEngineOf(t.built.services)?.journalFor(session.id) ?? null;
    if (journal === null || last === undefined) throw new Error('no journal or turns');
    await journal.append(
      { kind: 'compaction', sessionId: session.id, throughTurnId: last.id, summary: 'SUMMARY-OF-BOTH', shrunk: [] },
      Date.now(),
    );
    await turn(session.id, 'q-check');
    expect(texts(requests.at(-1) ?? [])).toContain('SUMMARY-OF-BOTH');

    const cleared = await call<CodeSession>('POST', `/v1/code/sessions/${session.id}/clear`);
    expect(cleared.clearedAt).toEqual(expect.any(String));
    expect(cleared.messageCount).toBe(0);
    // Kept, not deleted: every old message is still in the transcript, all before the divider.
    const old = await messages(session.id);
    expect(old).toHaveLength(6);
    for (const message of old) expect(message.createdAt <= (cleared.clearedAt ?? '')).toBe(true);

    await turn(session.id, 'q-fresh');
    const sent = texts(requests.at(-1) ?? []);
    expect(sent).toContain('q-fresh');
    for (const gone of ['q-one', 'q-two', 'q-check', 'SUMMARY-OF-BOTH']) expect(sent).not.toContain(gone);
    const after = await messages(session.id);
    expect(after).toHaveLength(8);
    // The first message after the clear has no versions: it is not another version of the session's first one.
    expect(after.find((message) => message.content === 'q-fresh')?.versions).toBeUndefined();
    expect(after.find((message) => message.content === 'q-one')?.versions).toBeUndefined();
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).messageCount).toBe(2);
  }, 60_000);

  it('is refused for an archived session', async () => {
    const projectId = (
      await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Clear 2', source: { kind: 'empty' } })
    ).id;
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    await call('PATCH', `/v1/code/sessions/${session.id}`, { archived: true });
    await call('POST', `/v1/code/sessions/${session.id}/clear`, undefined, 409);
  });
});
