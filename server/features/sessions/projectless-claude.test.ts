/**
 * A projectless chat can run as a Claude Code session (2026-11-24), through the real server, its routes and the
 * scripted stand-in `claude` (../engines/testing/stand-in-claude.ts), no vendor key:
 *
 *  1. the Claude Code switch works in a chat with no project: the run's working folder is the chat's OWN empty folder
 *     (./engine-files.ts › `chatFolderOf`), made on the first turn, never a project and never under the projects root,
 *     with no project listed for it;
 *  2. the conversation the chat had before (its native turns) is carried into the first Claude Code turn (the handoff
 *     section, ./claude-handoff.ts);
 *  3. closing the chat removes its folder;
 *  4. copies the account's transcript into the project folder's name with its cwd rewritten and
 *     the next turn resumes it THERE (the stand-in appends to the same transcript, its cwd the project's folder), and
 *     the chat's own folder is gone.
 *
 * Negative control: with the transcript copy removed (./projectless.ts › `carryClaudeTranscripts`), step 4's resumed
 * turn starts a new session (no transcript with the first message in the project's folder).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { claudeFolderNameOf } from './claude-transcript-move.ts';
import { chatFolderOf } from './engine-files.ts';
import { pgSessionStore } from './store.ts';
import { ownerOf } from './service.ts';
import { localPrincipal } from '../auth/local.ts';

describe('a projectless chat on Claude Code', () => {
  let world: World;
  let base = '';
  let bin = '';
  let xFolder = '';

  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`${method} ${url}: ${String(response.status)} ${text}`);
    return (text === '' ? null : JSON.parse(text)) as T;
  };
  const say = async (sessionId: string, content: string): Promise<string> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    });
    const events: StreamEvent[] = [];
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of response.body ?? []) {
      buffer += decoder.decode(chunk, { stream: true });
      for (const line of buffer.split('\n'))
        if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
      buffer = buffer.slice(buffer.lastIndexOf('\n') + 1);
    }
    return events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  };
  const preambles = (): string[] =>
    readFileSync(join(xFolder, 'preambles.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string);
  /** The transcript files the stand-in wrote under the account's `projects/<folder named for the cwd>`. */
  const transcriptsFor = (cwd: string): string[] =>
    readdirSync(join(xFolder, 'projects', claudeFolderNameOf(realpathSync(cwd)))).filter((name) =>
      name.endsWith('.jsonl'),
    );
  const newChat = async (): Promise<CodeSession> => {
    const chat = await ok<CodeSession>('POST', '/v1/code/chats', {});
    await ok('PATCH', `/v1/code/sessions/${chat.id}/runs-on`, { peer: null, claudeCode: true });
    return chat;
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'projectless-claude-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    xFolder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
    // The chats container has no Claude account of its own: the person's app default answers it.
    await ok('PUT', '/v1/ai-claude-default', { accountId: world.x.id });
  }, 120_000);
  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('1+2: runs in its own empty folder, with its earlier turns handed over once; closing removes the folder', async () => {
    const chat = await newChat();
    const services = world.t.built.services;
    const principal = await localPrincipal(world.t.handle.db, new Date());
    // A turn the chat had before Claude Code (this app's own agent).
    const marker = `earlier-${randomBytes(3).toString('hex')}`;
    await pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID }).saveTurn({
      id: randomUUID(),
      sessionId: chat.id,
      status: 'done',
      input: `remember ${marker}`,
      steps: [],
      startedAt: Date.now() - 1000,
      endedAt: Date.now() - 500,
      error: null,
    });
    const folder = chatFolderOf(services, chat.id);
    expect(existsSync(folder)).toBe(false);
    expect(await say(chat.id, 'hello there')).toContain('echo: hello there (as acct-X)');
    expect(existsSync(folder)).toBe(true);
    expect(readdirSync(folder)).toEqual([]);
    expect(existsSync(join(folder, '.git'))).toBe(false);
    expect(folder.startsWith(world.projectsRoot)).toBe(false);
    expect(transcriptsFor(folder)).toHaveLength(1);
    expect(preambles().at(-1)).toContain(marker);
    // Never a project.
    const projects = await ok<{ data: CodeProject[] }>('GET', '/v1/code/projects?limit=50');
    expect(projects.data.map((project) => project.name)).not.toContain('Chats');
    // The second (resumed) turn does not repeat the handoff.
    await say(chat.id, 'and again');
    expect(preambles().at(-1)).not.toContain(marker);
    await ok('PATCH', `/v1/code/sessions/${chat.id}`, { status: 'closed' });
    expect(existsSync(folder)).toBe(false);
  }, 60_000);

  it('4: moved into a project, its Claude Code transcript follows and the next turn resumes there', async () => {
    const chat = await newChat();
    const services = world.t.built.services;
    const folder = chatFolderOf(services, chat.id);
    await say(chat.id, 'first words here');
    const oldFile = join(xFolder, 'projects', claudeFolderNameOf(realpathSync(folder)));
    const [transcript] = readdirSync(oldFile);
    expect(transcript).toBeDefined();
    const launch = await ok<{ projectFolder: string }>('GET', `/v1/ai-claude-accounts/${world.projects.p1}/launch`);
    const target = launch.projectFolder;
    await ok('POST', `/v1/code/chats/${chat.id}/move`, { to: 'project', projectId: world.projects.p1 });
    expect(existsSync(folder)).toBe(false);
    const moved = join(xFolder, 'projects', claudeFolderNameOf(realpathSync(target)), transcript ?? '');
    expect(existsSync(moved)).toBe(true);
    const lines = readFileSync(moved, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { cwd?: string });
    expect(lines.length).toBeGreaterThan(0);
    // Every line that carries a cwd now names the project (the stand-in's `cost-state` lines have none, like the real one's).
    const withCwd = lines.filter((line) => line.cwd !== undefined);
    expect(withCwd.length).toBeGreaterThan(0);
    for (const line of withCwd) expect(line.cwd).toBe(realpathSync(target));
    // The next turn resumes the same session in the project's folder (the transcript grows; no new session file).
    const before = readFileSync(moved, 'utf8').length;
    expect(await say(chat.id, 'now in the project')).toContain('echo: now in the project');
    expect(readFileSync(moved, 'utf8')).toContain('first words here');
    expect(readFileSync(moved, 'utf8').length).toBeGreaterThan(before);
    expect(transcriptsFor(target)).toEqual([transcript]);
  }, 60_000);
});
