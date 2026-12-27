/**
 * A Chat tab chat can run on Claude Code (2026-11-30), through
 * the real server, its routes and the scripted stand-in `claude` (../engines/testing/stand-in-claude.ts), no vendor key:
 *
 *  1. a new assistant conversation has no agent session; `startConversationAgent` starts one before anything is sent
 *     (projectless, as the first reply would), and asked again answers the same session;
 *  2. that session is put on Claude Code with the Harness menu's own request (`setCodeSessionRunsOn { harness }`), and
 *     the chat's FIRST message, sent the Chat tab's way (`POST /v1/conversations/:id/messages`), is answered by the
 *     Claude Code engine as the person's default Claude account; its reply is stored in the conversation;
 *  3. that run worked in the chat's own empty private folder (../sessions/engine-files.ts › `chatFolderOf`): never
 *     under the projects root, never the server's own folder, no project listed for it;
 *  4. a conversation that is not there gets no agent (not found);
 *  5. its Claude Code run is lent the person's other chats (list_agents, send_message, list_sessions, read_session,
 *     get_session), memory, machines and the other projects' files read-only (2026-11-30: a projectless chat has
 *     every tool of a project chat that needs no folder).
 *
 * Negative control: on main (03057b72b) there is no `startConversationAgent` route, so step 1 answers 404 and a
 * Chat tab chat cannot be put on a harness before its first reply (which then runs on this app's agent).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeProject,
  CodeSessionRunsOn,
  Conversation,
  ConversationContext,
  CursorPage,
  Message,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { claudeFolderNameOf } from '../sessions/claude-transcript-move.ts';
import { chatFolderOf } from '../sessions/engine-files.ts';

describe('a Chat tab chat on Claude Code', () => {
  let world: World;
  let base = '';
  let bin = '';
  let xFolder = '';

  const call = async (method: string, url: string, body?: unknown): Promise<{ status: number; text: string }> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, text: await response.text() };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const { status, text } = await call(method, url, body);
    if (status !== 200) throw new Error(`${method} ${url}: ${String(status)} ${text}`);
    return (text === '' ? null : JSON.parse(text)) as T;
  };
  /** The Chat tab's send: the reply's streamed words. */
  const say = async (conversationId: string, content: string): Promise<string> => {
    const response = await fetch(`${base}/v1/conversations/${conversationId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content }),
    });
    expect(response.status).toBe(200);
    const events: StreamEvent[] = [];
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of response.body ?? []) {
      buffer += decoder.decode(chunk, { stream: true });
      for (const line of buffer.split('\n'))
        if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
      buffer = buffer.slice(buffer.lastIndexOf('\n') + 1);
    }
    const failed = events.find((event) => event.type === 'message.error');
    if (failed !== undefined) throw new Error(`the reply failed: ${JSON.stringify(failed)}`);
    return events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  };
  /** The transcript files the stand-in wrote under the account's `projects/<folder named for the cwd>`. */
  const transcriptsFor = (cwd: string): string[] => {
    const folder = join(xFolder, 'projects', claudeFolderNameOf(realpathSync(cwd)));
    return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.jsonl')) : [];
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'chat-harness-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    xFolder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
    // A chat has no project: the person's default Claude account answers it.
    await ok('PUT', '/v1/ai-claude-default', { accountId: world.x.id });
  }, 120_000);
  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('1-3: picked before the first message, Claude Code answers that message in the chat’s own folder', async () => {
    const conversation = await ok<Conversation>('POST', '/v1/conversations', {});
    const before = await ok<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    expect(before.agent?.sessionId).toBeNull();

    const started = await ok<ConversationContext>('POST', `/v1/conversations/${conversation.id}/agent`);
    const sessionId = started.agent?.sessionId ?? null;
    expect(sessionId).not.toBeNull();
    expect(started.agent?.projectless).toBe(true);
    const again = await ok<ConversationContext>('POST', `/v1/conversations/${conversation.id}/agent`);
    expect(again.agent?.sessionId).toBe(sessionId);
    if (sessionId === null) return;

    const runsOn = await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: null,
      harness: 'claude-code',
    });
    expect(runsOn.engine.kind).toBe('claude-code');

    const folder = chatFolderOf(world.t.built.services, sessionId);
    expect(existsSync(folder)).toBe(false);
    const words = `hello from the chat tab ${randomBytes(3).toString('hex')}`;
    expect(await say(conversation.id, words)).toContain(`echo: ${words} (as acct-X)`);

    // The run's working folder: the chat's own, made on this turn, empty, outside every project and the server's.
    expect(existsSync(folder)).toBe(true);
    expect(readdirSync(folder)).toEqual([]);
    expect(resolve(folder).startsWith(resolve(world.projectsRoot))).toBe(false);
    expect(resolve(folder)).not.toBe(resolve(process.cwd()));
    expect(transcriptsFor(folder)).toHaveLength(1);
    expect(transcriptsFor(process.cwd())).toHaveLength(0);
    const projects = await ok<{ data: CodeProject[] }>('GET', '/v1/code/projects?limit=50');
    for (const project of projects.data) expect(folder.includes(project.id)).toBe(false);

    // The reply is the conversation's, and the session is still the one the chat started.
    const messages = await ok<CursorPage<Message>>('GET', `/v1/conversations/${conversation.id}/messages?limit=50`);
    expect(messages.data.filter((message) => message.role === 'assistant').at(-1)?.content).toContain(`echo: ${words}`);
    const after = await ok<ConversationContext>('GET', `/v1/conversations/${conversation.id}/context`);
    expect(after.agent?.sessionId).toBe(sessionId);

    // Its Claude Code run is lent the person's other chats and the rest a project chat has without a folder: the
    // agents directory (list_agents, send_message), the sessions (list_sessions, read_session, get_session), memory.
    const tools = await say(conversation.id, 'TOOLS');
    for (const name of [
      'list_agents',
      'send_message',
      'list_sessions',
      'read_session',
      'get_session',
      'recall_memory',
      'list_machines',
      'read_other_project_file',
    ])
      expect(tools, name).toContain(name);
  }, 60_000);

  it('4: an unknown conversation gets no agent', async () => {
    expect((await call('POST', `/v1/conversations/${randomUUID()}/agent`)).status).toBe(404);
  });
});
