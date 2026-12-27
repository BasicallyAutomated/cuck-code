/**
 * A chat with no project makes a new project (2026-12-11): it is offered
 * create_project and import_project, and create_project makes an empty project, listed with the person's projects,
 * that the chat can then work in. Negative control: before, no create_project was offered.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeProject, CodeSession, CursorPage } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { serverToolSets } from '../tools/index.ts';
import { setSessionHosting } from '../sessions/hosting.ts';
import { reply } from '../sessions/service.ts';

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

describe('create_project from a chat with no project (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];

  /** "make a project" → `create_project` Gamma; a tool result → its text back; anything else → "Plain answer." */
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
      if (asked.includes('make a project')) {
        yield { type: 'tool_use', id: `c-${randomUUID()}`, name: 'create_project', input: { name: 'Gamma' } };
        yield done('tool_use');
        return;
      }
      yield { type: 'text.delta', text: 'Plain answer.' };
      yield done('end_turn');
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-create-project-'));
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
  const offered = (request: ModelRequest | undefined): string[] => (request?.tools ?? []).map((tool) => tool.name);

  it('is offered create_project and import_project, and create_project makes an empty project in the list', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Start something' });
    // Accept edits: making a project runs without a prompt (nobody answers one here).
    await call<CodeSession>('PATCH', `/v1/code/sessions/${chat.id}`, { permissionMode: 'acceptEdits' });
    requests.length = 0;
    await ask(chat.id, 'please make a project for the new game');
    expect(offered(requests[0])).toContain('create_project');
    expect(offered(requests[0])).toContain('import_project');
    const projects = (await call<CursorPage<CodeProject>>('GET', '/v1/code/projects?limit=50')).data;
    const gamma = projects.find((project) => project.name === 'Gamma');
    expect(gamma).toBeDefined();
    // Its answer named the project, so the chat can work in it next.
    const answered = JSON.stringify(requests.at(-1)?.messages.at(-1));
    expect(answered).toContain(gamma?.id ?? 'missing');
    // And it can: the person (or work_in_project) points the chat at it.
    const set = await call<CodeSession>('PATCH', `/v1/code/sessions/${chat.id}`, { workingProjectId: gamma?.id });
    expect(set.workingProject?.name).toBe('Gamma');
  });
});
