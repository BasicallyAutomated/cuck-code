/**
 * Proof (2026-11-20), and. Through the REAL server (its database, its
 * routes, its sessions, ../engines/run.ts), the scripted stand-in `claude` (../engines/testing/stand-in-claude.ts) and
 * no vendor key.
 *
 *   1 ONE MEMORY      an engine run starts with the person's fixed block (a pinned note) as `--append-system-prompt`;
 *                     its MCP server lists the memory tools; `remember` through it lands as a note of this app's; the
 *                     project's SessionStart hook reads the same block (`claude-context`)
 *   2 TRANSCRIPTS     a terminal's transcript under the account's folder becomes a session of the project, its turns
 *                     read as they finish, idempotently, and queued for the memory learner; an engine run's own file
 *                     is not read twice; Claude Code lists and reads this app's sessions through MCP, the person's
 *                     other projects' too (2026-11-30), and a session that is not theirs is refused
 *   3 SWITCHING       the resume answer names the account's folder and the Claude Code session; a message in the
 *                     terminal's session here resumes that very Claude Code session (Continue here)
 *   4 CREW+WATERFALL  a crew subagent runs as a Claude Code engine run on the project's account, billed to it; at the
 *                     account's usage limit, `api` runs it on the agent at once and the next turns go to the API with
 *                     the notice; `stop` (the default) stops and says so; never another Claude account
 *
 * Negative control: on the base (cc/claudesub 7b6a5240) every check fails (no block, no memory tools, no reader, no
 * resume answer, no crew routing, no waterfall).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentRuntime, SubagentSpec, Turn } from '@cuckcode/agent-runtime';
import type {
  AiAccount,
  CodeSession,
  CodeSessionRunsOn,
  CursorPage,
  Message,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { pgSessionStore } from './store.ts';

const TURN_MS = 30_000;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('Claude Code and this app share memory, transcripts and work', () => {
  let world: World;
  let base = '';
  let bin = '';
  let xFolder = '';
  let yFolder = '';
  let p1Folder = '';
  let engineSession = '';
  let cliSession = '';
  let cliEngineId = '';
  const pinned = `pinned-note-${randomBytes(4).toString('hex')}`;

  const call = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await call(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json as T;
  };
  const send = (sessionId: string, content: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const done = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
      if (response.status !== 200) {
        const error = JSON.parse(await response.text()) as Extract<StreamEvent, { type: 'message.error' }>['error'];
        events.push({ type: 'message.error', messageId: runKey, error });
        return;
      }
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
          newline = buffer.indexOf('\n');
        }
      }
    })();
    return { events, done };
  };
  const finish = async (content: string, sessionId: string): Promise<Reply> => {
    const reply = send(sessionId, content);
    await Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return reply;
  };
  const textOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const errorOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.error' ? [JSON.stringify(event.error)] : [])).join(' ');
  /** A new session; a Claude Code one only when the person switches it on (2026-11-24). */
  const newSession = async (projectId: string, claudeCode = true): Promise<string> => {
    const id = (await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server' })).id;
    if (claudeCode) await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const seen = (folder: string) =>
    JSON.parse(readFileSync(join(folder, 'seen.json'), 'utf8')) as {
      appendSystemPrompt: string | null;
      resume: string | null;
      signedInAs: string | null;
    };
  const turnsOf = async (sessionId: string): Promise<number> =>
    (await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=100`)).data.filter(
      (message) => message.role === 'user',
    ).length;
  /** A terminal's Claude Code transcript under X's folder, as the real binary writes it (settled: old enough). */
  const cliLine = (type: 'user' | 'assistant', content: unknown, at: number) =>
    `${JSON.stringify({
      parentUuid: null,
      isSidechain: false,
      cwd: p1Folder,
      sessionId: cliEngineId,
      type,
      message: type === 'user' ? { role: 'user', content } : { role: 'assistant', model: 'claude-x', content },
      uuid: randomUUID(),
      timestamp: new Date(at).toISOString(),
    })}\n`;
  const cliFile = (): string =>
    join(xFolder, 'projects', p1Folder.replace(/[^a-zA-Z0-9]/g, '-'), `${cliEngineId}.jsonl`);
  const settle = (file: string): void => {
    const old = new Date(Date.now() - 60_000);
    utimesSync(file, old, old);
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-bridge-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    xFolder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
    yFolder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.y.id)).config;
    // A pinned note of the person's: the fixed block carries it at every turn.
    await ok('POST', '/v1/memory/items', { text: pinned, kind: 'fact', scope: 'person', pinned: true });
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('1: one memory — the block, the tools, a remember, and the hook’s context', async () => {
    engineSession = await newSession(world.projects.p1);
    const listed = await finish('TOOLS', engineSession);
    expect(errorOf(listed)).toBe('');
    const tools = JSON.parse(readFileSync(join(xFolder, 'tools.json'), 'utf8')) as string[];
    for (const name of [
      'recall_memory',
      'remember',
      'correct',
      'forget',
      'read_project_document',
      'update_project_document',
      'list_sessions',
      'read_session',
    ])
      expect(tools).toContain(name);
    // The opening prompt carries the fixed block (the pinned note) and names the memory tools.
    const prompt = seen(xFolder).appendSystemPrompt ?? '';
    expect(prompt).toContain(pinned);
    expect(prompt).toContain('recall_memory');
    // A remember through the run's MCP server lands as a note of this app's.
    const fact = `bridge-fact-${randomBytes(4).toString('hex')}`;
    const remembered = await finish(`REMEMBER ${fact}`, engineSession);
    expect(textOf(remembered)).toContain('remember: {');
    const notes = await ok<{ memories: { text: string }[] }>('GET', `/v1/memory/items?q=${fact}`);
    expect(notes.memories.map((note) => note.text)).toContain(fact);
    // The project's SessionStart hook reads the same block.
    const context = await ok<{ context: string | null }>(
      'GET',
      `/v1/code/projects/${world.projects.p1}/claude-context`,
    );
    expect(context.context ?? '').toContain(pinned);
  }, 90_000);

  it('2: a terminal’s transcript becomes a session here, read once, learned from; MCP reads sessions', async () => {
    const launch = await ok<{ configFolder: string; projectFolder: string; account: { id: string } }>(
      'GET',
      `/v1/ai-claude-accounts/${world.projects.p1}/launch`,
    );
    expect(launch.configFolder).toBe(xFolder);
    p1Folder = launch.projectFolder;
    mkdirSync(p1Folder, { recursive: true });
    cliEngineId = randomUUID();
    const start = Date.now() - 120_000;
    const file = cliFile();
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(
      file,
      cliLine('user', 'fix the parser in the terminal', start) +
        cliLine(
          'assistant',
          [{ type: 'tool_use', id: 'toolu_a', name: 'Edit', input: { file_path: 'src/parse.ts' } }],
          start + 1,
        ) +
        cliLine(
          'user',
          [{ type: 'tool_result', tool_use_id: 'toolu_a', content: 'edited', is_error: false }],
          start + 2,
        ) +
        cliLine('assistant', [{ type: 'text', text: 'parser fixed from the terminal' }], start + 3) +
        cliLine('user', 'now add a test', start + 4) +
        cliLine('assistant', [{ type: 'text', text: 'test added from the terminal' }], start + 5),
    );
    settle(file);
    const synced = await ok<{ sessions: { sessionId: string; turns: number; created: boolean }[] }>(
      'POST',
      `/v1/code/projects/${world.projects.p1}/claude-code-sessions/sync`,
      {},
    );
    // (The app's own pass every few seconds may have read it first: then the session is found by its title.)
    const created = synced.sessions.find((entry) => entry.created);
    cliSession =
      created?.sessionId ??
      (await ok<CursorPage<CodeSession>>('GET', `/v1/code/projects/${world.projects.p1}/sessions?limit=50`)).data.find(
        (entry) => entry.title === 'fix the parser in the terminal',
      )?.id ??
      '';
    expect(cliSession).not.toBe('');
    expect(await turnsOf(cliSession)).toBe(2);
    const page = await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${cliSession}/messages?limit=50`);
    expect(page.data.some((m) => m.role === 'assistant' && m.content.includes('parser fixed from the terminal'))).toBe(
      true,
    );
    const runsOn = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${cliSession}/runs-on`);
    expect(runsOn.claudeCode).toMatchObject({ startedIn: 'terminal', engineSessionId: cliEngineId });
    // Queued for the memory learner, like any session.
    const jobs = await sql<{ n: number }>`
      select count(*) as n from jobs where type = 'memory.extract' and dedupe_key like ${`%:extract:session:${cliSession}`}
    `.execute(world.t.handle.db);
    expect(Number(jobs.rows[0]?.n)).toBe(1);
    // Read again: nothing new. A turn added later: one more turn, in the same session.
    expect(
      (
        await ok<{ sessions: unknown[] }>(
          'POST',
          `/v1/code/projects/${world.projects.p1}/claude-code-sessions/sync`,
          {},
        )
      ).sessions,
    ).toEqual([]);
    writeFileSync(
      file,
      cliLine('user', 'one more', start + 6) +
        cliLine('assistant', [{ type: 'text', text: 'done once more' }], start + 7),
      { flag: 'a' },
    );
    settle(file);
    await ok('POST', `/v1/code/projects/${world.projects.p1}/claude-code-sessions/sync`, {});
    expect(await turnsOf(cliSession)).toBe(3);
    // The engine session's own file (test 1) is not read again: its two turns stay two, and no session was made of it.
    const before = (
      await ok<CursorPage<CodeSession>>('GET', `/v1/code/projects/${world.projects.p1}/sessions?limit=50`)
    ).data.length;
    await ok('POST', `/v1/code/projects/${world.projects.p1}/claude-code-sessions/sync`, {});
    expect(await turnsOf(engineSession)).toBe(2);
    expect(
      (await ok<CursorPage<CodeSession>>('GET', `/v1/code/projects/${world.projects.p1}/sessions?limit=50`)).data
        .length,
    ).toBe(before);
    // Claude Code lists and reads this app's sessions through MCP: its project's, and (2026-11-30) the person's
    // in their other projects as well (the cross-project rule; ./verify-message-any-session.test.ts proves what is
    // withheld); another person's is never there.
    const listed = await finish('SESSIONS', engineSession);
    expect(textOf(listed)).toContain(cliSession);
    const read = await finish(`READ ${cliSession}`, engineSession);
    expect(textOf(read)).toContain('fix the parser in the terminal');
    const other = await newSession(world.projects.p2);
    const across = await finish(`READ ${other}`, engineSession);
    expect(textOf(across)).not.toContain('read_session: error');
    expect(textOf(across)).toContain(other);
    const nobody = await finish(`READ ${randomUUID()}`, engineSession);
    expect(textOf(nobody)).toContain('read_session: error');
  }, 90_000);

  it('3: switching — the resume answer, and Continue here resumes the very Claude Code session', async () => {
    const resume = await ok<{
      configFolder: string;
      engineSessionId: string;
      command: string;
      account: { id: string };
    }>('GET', `/v1/code/sessions/${cliSession}/claude-code`);
    expect(resume).toMatchObject({ configFolder: xFolder, engineSessionId: cliEngineId, account: { id: world.x.id } });
    expect(resume.command).toMatch(new RegExp(`claude --resume ${cliSession}$`));
    // The app's own engine session resolves too, to the file Claude Code keeps it in.
    const own = await ok<{ engineSessionId: string; startedIn: string }>(
      'GET',
      `/v1/code/sessions/${engineSession}/claude-code`,
    );
    expect(own.startedIn).toBe('app');
    expect(
      existsSync(join(xFolder, 'projects', p1Folder.replace(/[^a-zA-Z0-9]/g, '-'), `${own.engineSessionId}.jsonl`)),
    ).toBe(true);
    // Continue here: a message in the terminal's session runs Claude Code resuming that session, as X.
    const here = await finish('hello from the app', cliSession);
    expect(errorOf(here)).toBe('');
    expect(textOf(here)).toContain('echo: hello from the app (as acct-X)');
    expect(seen(xFolder).resume).toBe(cliEngineId);
  }, 90_000);

  it('4: crew on Claude Code (the parent chooses it, its model and effort), and the waterfall when the account runs out', async () => {
    const { crewOnClaudeCode } = await import('./crew-on-claude-code.ts');
    const services = world.t.built.services;
    const principal = await localPrincipal(services.db, services.now());
    const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
    const store = pgSessionStore({ services, owner, newId: randomUUID });
    const root = await store.getSession(await newSession(world.projects.p1, false));
    if (root === null) throw new Error('no root session');
    // The orchestrator answers on the agent; its subagents run on the account.
    await ok('PUT', `/v1/ai-claude-accounts/${world.projects.p1}/sessions`, { useForSessions: false });
    const inner: string[] = [];
    const fake = {
      runTurn: (sessionId: string, input: string): Promise<Turn> => {
        inner.push(input);
        return Promise.resolve({
          id: randomUUID(),
          sessionId,
          status: 'done',
          input,
          steps: [],
          startedAt: 0,
          endedAt: 0,
          error: null,
        });
      },
    } as unknown as AgentRuntime;
    const crew = crewOnClaudeCode(services, principal, root, 'run-crew', fake);
    // The parent chose a Claude Code session for it (start_subagent's claudeCode), with a model and an effort.
    const chosen: SubagentSpec = {
      role: 'coder',
      title: 'helper',
      task: 'help',
      budget: { maxCostUsd: null, maxSteps: null, maxWallMs: null },
      mode: 'ask',
      lane: null,
      tier: null,
      claudeCode: { model: 'sonnet', effort: 'low' },
    };
    const subagent = async (spec: SubagentSpec | null = chosen) =>
      store.createSession({
        projectId: world.projects.p1,
        profile: 'code',
        mode: 'ask',
        title: 'helper',
        parentId: root.id,
        subagent: spec,
      });
    const io = { emit: () => undefined, askPerson: () => Promise.resolve('deny' as const) } as unknown as Parameters<
      AgentRuntime['runTurn']
    >[2];
    const yTurns = () =>
      existsSync(join(yFolder, 'turns.jsonl'))
        ? readFileSync(join(yFolder, 'turns.jsonl'), 'utf8').split('\n').length
        : 0;
    const yBefore = yTurns();

    const first = await subagent();
    const done = await crew.runTurn(first.id, 'SLOW 10', io, new AbortController().signal);
    expect(done.status).toBe('done');
    expect(done.steps.at(-1)).toMatchObject({ kind: 'model' });
    expect(JSON.stringify(done.steps)).toContain('slow: done (as acct-X)');
    expect(inner).toEqual([]);
    // The parent's model and effort reached `claude` (2026-11-28: they never did; every run took the account's default).
    expect(JSON.parse(readFileSync(join(xFolder, 'seen.json'), 'utf8'))).toMatchObject({
      model: 'sonnet',
      effort: 'low',
    });
    // A subagent its parent did not start on Claude Code runs on this app's agent, though the project has an account
    // (2026-11-28: a local model's crew went to the subscription unasked, its card naming the ladder's model).
    await crew.runTurn((await subagent(null)).id, 'unnamed', io, new AbortController().signal);
    expect(inner).toEqual(['unnamed']);
    // A Claude Code session's own crew keeps Claude Code as its default (no model or effort: the account's own).
    const onClaude = crewOnClaudeCode(services, principal, root, 'run-crew-2', fake, { byDefault: true });
    const byDefault = await onClaude.runTurn((await subagent(null)).id, 'SLOW 10', io, new AbortController().signal);
    expect(byDefault.status).toBe('done');
    expect(inner).toEqual(['unnamed']);
    expect(JSON.parse(readFileSync(join(xFolder, 'seen.json'), 'utf8'))).toMatchObject({ model: null, effort: null });
    inner.length = 0;
    // On the ledger under the subagent's own context (it rolls up to the root session), Billed to X.
    const rows = await sql<{ account_label: string | null; reported_by: string | null; context_kind: string }>`
      select account_label, reported_by, context_kind from ai_ledger where context like ${`%"subagentId":"${first.id}"%`}
    `.execute(world.t.handle.db);
    expect(rows.rows[0]).toMatchObject({
      account_label: 'acct-X',
      reported_by: 'claude-code',
      context_kind: 'subagent',
    });

    // X runs out. Default (stop): the subagent stops and says so; nothing ran on the agent.
    writeFileSync(join(xFolder, 'usage-limit'), String(Math.floor(Date.now() / 1000) + 7200));
    const stopped = await crew.runTurn((await subagent()).id, 'task two', io, new AbortController().signal);
    expect(stopped.status).toBe('failed');
    expect(stopped.error).toContain('ran out');
    expect(stopped.error).toContain('stop and tell you');
    expect(inner).toEqual([]);

    // Continue on the API: the task runs on the agent at once, and so do the next ones (no `claude` run at all).
    await sql`update ai_accounts set status = 'active', limited_until = null where id = ${world.x.id}`.execute(
      world.t.handle.db,
    );
    await ok('PUT', `/v1/ai-claude-accounts/${world.projects.p1}/sessions`, { whenOut: 'api' });
    const waterfall = await crew.runTurn((await subagent()).id, 'task three', io, new AbortController().signal);
    expect(waterfall.status).toBe('done');
    expect(inner).toEqual(['task three']);
    rmSync(join(xFolder, 'seen.json'));
    await crew.runTurn((await subagent()).id, 'task four', io, new AbortController().signal);
    expect(inner).toEqual(['task three', 'task four']);
    expect(existsSync(join(xFolder, 'seen.json'))).toBe(false); // no `claude` ran while X is out
    expect(yTurns()).toBe(yBefore); // never another Claude account

    // A session's own turns: the next one goes to the API with the notice, and "Runs on" says so.
    await ok('PUT', `/v1/ai-claude-accounts/${world.projects.p1}/sessions`, { useForSessions: true });
    const session = await newSession(world.projects.p1);
    const next = await finish('hello while out', session);
    expect(textOf(next)).toContain('Claude account acct-X ran out; continuing on the API');
    expect(existsSync(join(xFolder, 'seen.json'))).toBe(false);
    const runsOn = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${session}/runs-on`);
    expect(runsOn.engine).toMatchObject({ kind: 'agent', ranOut: { account: { id: world.x.id } } });
    // The turn that runs it out, with `api`: it says it continues on the API.
    await sql`update ai_accounts set status = 'active', limited_until = null where id = ${world.x.id}`.execute(
      world.t.handle.db,
    );
    const out = await finish('hello at the limit', await newSession(world.projects.p1));
    expect(errorOf(out)).toContain('ran out');
    expect(errorOf(out)).toContain('continuing on the API');
    rmSync(join(xFolder, 'usage-limit'));
    const account = await ok<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts');
    expect(account.accounts.find((row) => row.id === world.x.id)?.status.kind).toBe('limited');
  }, 120_000);
});
