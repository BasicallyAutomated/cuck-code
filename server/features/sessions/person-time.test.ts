/**
 * This app's agent answers in the person's time (2026-12-12): once Settings › time zone is set, every turn's prompt starts with their
 * zone and the time now there (../../core/time-zone.ts); before, the model had only the server's UTC.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, Settings } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { serverToolSets } from '../tools/index.ts';
import { setSessionHosting } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

describe('the agent is told the person’s time (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];

  /** "work in Alpha" → `work_in_project`; a tool result → its text back; anything else → "Plain answer." */
  const model: ModelPort = {
    async *stream(request) {
      requests.push(request);
      await Promise.resolve();
      const last = request.messages.at(-1);
      const result = last?.content.find((part) => part.type === 'tool_result');
      if (result?.type === 'tool_result') {
        yield { type: 'text.delta', text: `Tool said: ${JSON.stringify(result.content).slice(0, 400)}` };
        yield done('end_turn');
        return;
      }
      yield { type: 'text.delta', text: 'Plain answer.' };
      yield done('end_turn');
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-person-time-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, CUCK_QUALITY_ARM: 'tierA' }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      // The server's own folders (work_in_project is one), as the app's hosting offers them.
      toolSets: (principal) => serverToolSets(t.built.services, principal),
      toolHost: () => {
        return Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() });
      },
    });
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  async function ask(sessionId: string, content: string): Promise<void> {
    const principal = await localPrincipal(t.handle.db, new Date());
    for await (const event of reply(
      t.built.services,
      principal,
      sessionId,
      randomUUID(),
      content,
      new AbortController().signal,
    )) {
      if (event.type === 'message.error') throw new Error('the reply failed');
    }
  }

  it('tells this app’s agent the person’s zone and local time once it is set, and nothing about it before', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'What time is it' });
    requests.length = 0;
    await ask(chat.id, 'hello');
    expect(requests[0]?.system).not.toContain('time zone is');
    const saved = await call<Settings>('PATCH', '/v1/settings', { region: { timeZone: 'America/Chicago' } });
    expect(saved.region.timeZone).toBe('America/Chicago');
    requests.length = 0;
    await ask(chat.id, 'what time is it');
    expect(requests[0]?.system).toContain("The person's time zone is America/Chicago.");
    expect(requests[0]?.system).toMatch(/at \d{1,2}:\d\d [AP]M C[SD]T/u);
  });

  it('keeps a zone it does not know out of the prompt', async () => {
    await call('PATCH', '/v1/settings', { region: { timeZone: 'Mars/Olympus' } });
    const chat = await call<CodeSession>('POST', '/v1/code/chats', {});
    requests.length = 0;
    await ask(chat.id, 'hello');
    expect(requests[0]?.system).not.toContain('Mars/Olympus');
  });
});
