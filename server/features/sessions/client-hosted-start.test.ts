/**
 * A client-hosted session's reply reaches the client before its turn has started (baseline reds of the CLI's local
 * mode: `cuck --server local -p` hung with no output). Its instruction files are read through the person's machine
 * (./instructions.ts, since 452f942d8) while the turn is prepared, before `turn.started`; the reply's stream held
 * every event until that one, so the client never saw the `tool.request` it had to answer, and the turn never started.
 *
 * The real local engine (`startServer(config, LOCAL_MODULES)`, SQLite) with a scripted model: a message to a session
 * whose tools run on the client streams the instruction read as a `tool.request`; answered (no such file), the turn
 * runs and the reply completes with the model's words.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';

const TOKEN = randomBytes(24).toString('hex');

const model: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- a scripted stream answers at once
  async *stream() {
    yield { type: 'text.delta', text: 'hello from the model' };
    const done: ModelEvent = {
      type: 'done',
      stopReason: 'end_turn',
      modelId: 'scripted',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
    yield done;
  },
};

describe('a client-hosted session’s first tool request reaches the client before its turn starts', () => {
  let dir: string;
  let server: RunningServer;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (response.status !== 200 && response.status !== 204)
      throw new Error(`${method} ${path}: ${String(response.status)} ${text}`);
    return (text === '' ? null : JSON.parse(text)) as T;
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'client-hosted-start-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LLM_FAKE_DELAY_MS: '5',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    server = await startServer(config, LOCAL_MODULES);
    // The client is the tool host: the server's own host is never opened for this session.
    setSessionHosting(server.built.services, {
      model: () => model,
      toolHost: () => Promise.reject(new Error('a client-hosted session opens no server tool host')),
    });
  }, 60_000);

  afterAll(async () => {
    setSessionHosting(server.built.services, null);
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('streams the instruction read as a tool.request; answered, the reply completes', async () => {
    const project = await call<CodeProject>('POST', '/v1/code/projects', {
      name: 'On my machine',
      source: { kind: 'empty' },
    });
    const session = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'client',
      permissionMode: 'acceptEdits',
    });
    const abort = new AbortController();
    const timer = setTimeout(() => {
      abort.abort();
    }, 20_000);
    const seen: StreamEvent[] = [];
    try {
      const response = await fetch(`${server.url}/v1/code/sessions/${session.id}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content: 'hi' }),
        signal: abort.signal,
      });
      expect(response.status).toBe(200);
      if (response.body === null) throw new Error('no stream');
      const decoder = new TextDecoder();
      let buffer = '';
      let ended = false;
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
          if (!line.startsWith('data: ')) continue;
          const event = JSON.parse(line.slice(6)) as StreamEvent;
          seen.push(event);
          // The client's answer: none of the files it is asked for are on this machine.
          if (event.type === 'tool.request')
            await call('POST', `/v1/code/sessions/${session.id}/tool-results`, {
              callId: event.call.id,
              result: { ok: false, error: { code: 'not_found', message: 'no such file' } },
            });
          if (event.type === 'message.completed' || event.type === 'message.error' || event.type === 'message.stopped')
            ended = true;
        }
        if (ended) break;
      }
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
    const types = seen.map((event) => event.type);
    expect(types, 'the stream stalled before the turn started').toContain('tool.request');
    expect(types.indexOf('message.created')).toBeLessThan(types.indexOf('tool.request'));
    const last = seen.at(-1);
    expect(last?.type).toBe('message.completed');
    expect(last?.type === 'message.completed' ? last.message.content : '').toContain('hello from the model');
  }, 60_000);
});
