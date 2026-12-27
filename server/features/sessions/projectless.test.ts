/**
 * Projectless chats (2026-11-24; ./projectless-runtime.ts, ./projectless.ts), in local mode on SQLite through the
 * real routes, with a scripted model and a counting tool host:
 *
 *  1. a new chat has no project: no Scratch project is made, no project is listed, no folder is written, the chats
 *     container cannot be opened as a project, and the session says `projectless` with no toolsets;
 *  2. its turn is offered no file, shell or git tool and opens no tool host; a file tool the model names anyway is
 *     answered with;
 *  3. two chats stay separate (each its own history), both listed under Chats, and only to their person;
 *  4. keeps its history, leaves the Chats list, and the next turn has the project's file tools
 *     and tool host.
 *
 * Negative control: with the projectless branch removed (a chat started through the Scratch route), step 1 finds a
 * Scratch project and step 2 finds `write_file` offered.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  CodeProject,
  CodeSession,
  CursorPage,
  ListProjectlessChatsResult,
  Message,
  ScratchProjectList,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { listProjectlessChats, moveProjectlessChat } from './projectless.ts';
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

const FILE_TOOLS = ['read_file', 'write_file', 'edit_file', 'run_command', 'git_status', 'git_commit'];

describe('projectless chats (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  const requests: ModelRequest[] = [];
  let hostsOpened = 0;

  /** "write a file" → `write_file`; a tool result → its text back; anything else → "Plain answer." */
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
      if (asked.includes('write a file')) {
        yield { type: 'tool_use', id: `c-${randomUUID()}`, name: 'write_file', input: { path: 'a.md', content: 'x' } };
        yield done('tool_use');
        return;
      }
      yield { type: 'text.delta', text: 'Plain answer.' };
      yield done('end_turn');
    },
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-projectless-'));
    // Its scripted model answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`).
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, CUCK_QUALITY_ARM: 'tierA' }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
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

  /** One reply to its end; answers nothing (a chat's turn here asks nobody). */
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
  const historyOf = async (id: string): Promise<readonly Message[]> =>
    (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${id}/messages?limit=50`)).data;
  const offered = (request: ModelRequest | undefined): string[] => (request?.tools ?? []).map((tool) => tool.name);

  let first: CodeSession;
  let second: CodeSession;

  it('starts a chat with no project: no Scratch project, nothing listed, no folder, the container unopenable', async () => {
    const before = await readdir(root);
    first = await call<CodeSession>('POST', '/v1/code/chats', { title: 'Trip ideas' });
    expect(first.projectless).toBe(true);
    expect(first.toolsets).toEqual([]);
    expect((await call<ScratchProjectList>('GET', '/v1/code/scratch/projects')).projects).toEqual([]);
    expect((await call<CursorPage<CodeProject>>('GET', '/v1/code/projects?limit=50')).data).toEqual([]);
    expect(await readdir(root)).toEqual(before);
    await call('GET', `/v1/code/projects/${first.projectId}`, undefined, 404);
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${first.id}`)).projectless).toBe(true);
  });

  it('offers no file, shell or git tool, opens no tool host, and answers a file tool with "no folder"', async () => {
    requests.length = 0;
    await ask(first.id, 'Please write a file for me');
    const tools = offered(requests[0]);
    for (const name of FILE_TOOLS) expect(tools).not.toContain(name);
    expect(tools).toContain('web_search');
    expect(hostsOpened).toBe(0);
    const answer = (await historyOf(first.id)).filter((m) => m.role === 'assistant').at(-1);
    expect(answer?.content).toContain('no folder');
    expect(answer?.content).toContain('Move into a project');
  });

  it('keeps two chats apart, lists both under Chats, and only to their person', async () => {
    second = await call<CodeSession>('POST', '/v1/code/chats', {});
    expect(second.id).not.toBe(first.id);
    expect(second.projectId).toBe(first.projectId);
    await ask(second.id, 'hello');
    expect((await historyOf(second.id)).map((m) => m.content)).toContain('Plain answer.');
    expect((await historyOf(first.id)).map((m) => m.content)).not.toContain('Plain answer.');
    const listed = await call<ListProjectlessChatsResult>('GET', '/v1/code/chats');
    expect(listed.chats.map((chat) => chat.id)).toEqual(expect.arrayContaining([first.id, second.id]));
    expect(listed.chats.every((chat) => chat.projectless === true)).toBe(true);
    // The session picker's list (by project) reads the container's chats too, each said to be projectless.
    const picker = await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${first.projectId}/sessions?limit=50`);
    expect(picker.data.every((chat) => chat.projectless === true)).toBe(true);

    // Somebody else: none of these chats, and none of their sessions.
    const me = await localPrincipal(t.handle.db, new Date());
    const other = { ...me, userId: randomUUID() };
    expect((await listProjectlessChats(t.built.services, other)).chats).toEqual([]);
    await expect(
      moveProjectlessChat(t.built.services, other, first.id, { to: 'new', name: 'Not mine' }),
    ).rejects.toThrow(/does not exist/);
  });

  it('moves a chat into a new project with its history, out of Chats, and then it has file tools', async () => {
    const kept = await historyOf(first.id);
    const moved = await call<CodeSession>('POST', `/v1/code/chats/${first.id}/move`, {
      to: 'new',
      name: 'Trip planner',
    });
    expect(moved.id).toBe(first.id);
    expect(moved.projectless).toBeUndefined();
    expect(moved.projectId).not.toBe(first.projectId);
    const projects = (await call<CursorPage<CodeProject>>('GET', '/v1/code/projects?limit=50')).data;
    expect(projects.map((project) => project.id)).toEqual([moved.projectId]);
    expect((await historyOf(first.id)).map((m) => m.id)).toEqual(kept.map((m) => m.id));
    expect((await call<ListProjectlessChatsResult>('GET', '/v1/code/chats')).chats.map((c) => c.id)).toEqual([
      second.id,
    ]);
    // Accept edits: the write runs without a prompt (nobody answers one here).
    await call<CodeSession>('PATCH', `/v1/code/sessions/${first.id}`, { permissionMode: 'acceptEdits' });
    requests.length = 0;
    await ask(first.id, 'Please write a file for me');
    expect(offered(requests[0])).toContain('write_file');
    expect(hostsOpened).toBeGreaterThan(0);
    // Moving it again is refused: it is a project's session now.
    await call('POST', `/v1/code/chats/${first.id}/move`, { to: 'new', name: 'Again' }, 409);
  });

  it('moves a chat into an existing project', async () => {
    const target = await call<CodeProject>('POST', '/v1/code/projects', {
      name: 'Existing',
      source: { kind: 'empty' },
    });
    const moved = await call<CodeSession>('POST', `/v1/code/chats/${second.id}/move`, {
      to: 'project',
      projectId: target.id,
    });
    expect(moved.projectId).toBe(target.id);
    expect((await historyOf(second.id)).map((m) => m.content)).toContain('Plain answer.');
    expect((await call<ListProjectlessChatsResult>('GET', '/v1/code/chats')).chats).toEqual([]);
  });
});
