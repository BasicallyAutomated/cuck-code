/**
 * Repro (backlog mid-reply-messages-vanish-on-leave): a message sent while a reply runs and not yet landed is readable
 * with the session (`pendingSteers`), so a page that left the chat and came back can show it still queued; it leaves
 * the list once it lands, and is never listed twice.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const done = (stopReason: 'end_turn' | 'tool_use', modelId: string): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId,
  tier: 'standard',
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

let calls = 0;
let release: () => void = () => undefined;
const held = (): Promise<void> => new Promise<void>((resolve) => (release = resolve));
let firstHold: Promise<void> = Promise.resolve();

const model: ModelPort = {
  async *stream(request) {
    if (request.tools.length > 0) {
      calls += 1;
      if (calls === 1) {
        await firstHold;
        yield { type: 'tool_use', id: 'c1', name: 'read_file', input: { path: 'a.md' } };
        yield done('tool_use', request.modelId ?? 'm');
        return;
      }
    }
    yield { type: 'text.delta', text: 'ok' };
    yield done('end_turn', request.modelId ?? 'm');
  },
};

describe('a queued message is readable with the session', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-steer-pending-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'hello' } }),
          dispose: () => Promise.resolve(),
        }),
    });
    const created = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Pending', source: { kind: 'empty' } },
    });
    projectId = created.json<{ id: string }>().id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const get = async (sessionId: string) =>
    (await t.request('GET', `/v1/code/sessions/${sessionId}`, { token: TOKEN })).json<CodeSession>();

  it('lists it while it waits and not once it landed', async () => {
    const started = await t.request('POST', `/v1/code/projects/${projectId}/sessions`, {
      token: TOKEN,
      body: { toolHost: 'server', permissionMode: 'ask' },
    });
    const session = started.json<CodeSession>();
    await t.request('PATCH', `/v1/code/sessions/${session.id}`, { token: TOKEN, body: { modelId: 'openai/m' } });
    firstHold = held();
    const principal = await localPrincipal(t.handle.db, new Date());
    const finished = (async () => {
      const stream = reply(t.built.services, principal, session.id, 'run-1', 'read a.md', new AbortController().signal);
      while (!(await stream.next()).done) {
        // drain the reply
      }
    })();
    const deadline = Date.now() + 15_000;
    while (calls < 1 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    const sent = await t.request('POST', `/v1/code/sessions/${session.id}/steers`, {
      token: TOKEN,
      body: { clientMessageId: 'steer-1', assistantClientMessageId: 'next-1', content: 'also BANANA' },
    });
    expect(sent.statusCode, sent.body).toBe(200);
    // Same id again: the same message, listed once.
    await t.request('POST', `/v1/code/sessions/${session.id}/steers`, {
      token: TOKEN,
      body: { clientMessageId: 'steer-1', assistantClientMessageId: 'next-1', content: 'also BANANA' },
    });
    const waiting = await get(session.id);
    expect(waiting.pendingSteers).toEqual([
      expect.objectContaining({ id: 'steer-1', text: 'also BANANA', replyId: 'next-1' }),
    ]);
    release();
    await finished;
    expect((await get(session.id)).pendingSteers).toBeUndefined();
  }, 30_000);
});
