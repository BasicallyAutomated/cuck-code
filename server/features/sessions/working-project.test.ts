/**
 * A chat with no project works in a project (2026-12-11; ./working-project.ts), in local mode on SQLite
 * through the real routes, with a scripted model and a counting tool host:
 *
 *  1. the person points the chat at a project (`workingProjectId`): it stays in the Chat tab (listed under Chats, its
 *     own container), its read names the project, and its next turn has that project's file tools, a tool host, and
 *     is told where it works; pointed at none again, it has no folder;
 *  2. its agent's `work_in_project` does the same and queues the next reply to continue there;
 *  3. a project's own chat is refused (it works in its project), and is not offered `work_in_project`.
 *
 * Negative control: before, `workingProjectId` was refused by the request schema (400) and a projectless chat's turn
 * was never offered `write_file`.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeProject, CodeSession, ListProjectlessChatsResult } from '../../../src/api/contract/index.ts';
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

describe('a chat with no project works in a project (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];
  let hostsOpened = 0;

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
      const asked = (last?.content ?? []).map((part) => (part.type === 'text' ? part.text : '')).join(' ');
      if (asked.includes('work in Alpha')) {
        const input = { project: 'Alpha', reason: 'the person asked for a change there' };
        yield { type: 'tool_use', id: `c-${randomUUID()}`, name: 'work_in_project', input };
        yield done('tool_use');
        return;
      }
      yield { type: 'text.delta', text: 'Plain answer.' };
      yield done('end_turn');
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-working-project-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, CUCK_QUALITY_ARM: 'tierA' }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      // The server's own folders (work_in_project is one), as the app's hosting offers them.
      toolSets: (principal) => serverToolSets(t.built.services, principal),
      toolHost: () => {
        hostsOpened += 1;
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
  const offered = (request: ModelRequest | undefined): string[] => (request?.tools ?? []).map((tool) => tool.name);

  let alpha: CodeProject;
  let chat: CodeSession;

  it('the person points it at a project: it stays in Chats, and its next turn has that project’s tools', async () => {
    alpha = await call<CodeProject>('POST', '/v1/code/projects', { name: 'Alpha', source: { kind: 'empty' } });
    chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Fix things' });
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${chat.id}`)).workingProject).toBeNull();
    requests.length = 0;
    await ask(chat.id, 'hello');
    expect(offered(requests[0])).not.toContain('write_file');
    expect(offered(requests[0])).toContain('work_in_project');

    const set = await call<CodeSession>('PATCH', `/v1/code/sessions/${chat.id}`, {
      workingProjectId: alpha.id,
      permissionMode: 'acceptEdits',
    });
    expect(set.workingProject).toEqual({ id: alpha.id, name: 'Alpha' });
    expect(set.projectless).toBe(true);
    expect(set.projectId).toBe(chat.projectId);
    expect((await call<ListProjectlessChatsResult>('GET', '/v1/code/chats')).chats.map((c) => c.id)).toEqual([
      chat.id,
    ]);

    requests.length = 0;
    const before = hostsOpened;
    await ask(chat.id, 'Please write a file for me');
    expect(offered(requests[0])).toContain('write_file');
    expect(offered(requests[0])).toContain('run_command');
    expect(offered(requests[0])).toContain('work_in_project');
    expect(requests[0]?.system).toContain('works in the project Alpha');
    expect(hostsOpened).toBeGreaterThan(before);

    await call<CodeSession>('PATCH', `/v1/code/sessions/${chat.id}`, { workingProjectId: null });
    requests.length = 0;
    await ask(chat.id, 'hello again');
    expect(offered(requests[0])).not.toContain('write_file');
  });

  it('its agent’s work_in_project points it there and queues the next reply to continue', async () => {
    await ask(chat.id, 'please work in Alpha and fix the readme');
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${chat.id}`)).workingProject).toEqual({
      id: alpha.id,
      name: 'Alpha',
    });
    const queued = (await sql<{ work: unknown }>`select work from work_runs`.execute(t.handle.db)).rows.map((row) =>
      typeof row.work === 'string' ? row.work : JSON.stringify(row.work),
    );
    expect(queued.some((work) => work.includes(chat.id) && work.includes('Continue in Alpha'))).toBe(true);
  });

  it('a project’s own chat is refused and is not offered work_in_project', async () => {
    const own = await call<CodeSession>('POST', `/v1/code/projects/${alpha.id}/sessions`, { toolHost: 'server' });
    await call('PATCH', `/v1/code/sessions/${own.id}`, { workingProjectId: alpha.id }, 400);
    requests.length = 0;
    await ask(own.id, 'hello');
    expect(offered(requests[0])).toContain('write_file');
    expect(offered(requests[0])).not.toContain('work_in_project');
  });
});
