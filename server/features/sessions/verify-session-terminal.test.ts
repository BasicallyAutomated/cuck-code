/**
 * Proof (2026-11-29): terminal mode on a Claude Code session. Through the REAL server (its SQLite database, its
 * routes, its sessions service, the code module's live terminals) with the scripted stand-in `claude`
 * (../engines/testing/stand-in-claude.ts, interactive: no `-p`) on a real TTY (script(1)), and no vendor key. P1 runs
 * on Claude Code as X.
 *
 *   A  RESUME   a session that ran a turn opens in Claude Code's terminal: the interactive `claude` runs with
 *               `--resume <that session's Claude Code id>`, X's config folder (`CLAUDE_CONFIG_DIR`), the project's
 *               folder as its working folder, the session's mode, this app's tools over its `--mcp-config`, no host
 *               credential and the engine-run marker
 *   B  ONE WRITER while it is open a message is refused (`session_in_terminal`, 409), and so is a change of harness;
 *               opening it again answers the same terminal
 *   C  BACK     what the person does in the terminal (a line typed, then `/exit`) comes back into the chat: the turn is
 *               in the session's messages once the terminal ends, and Claude Code is marked to have seen it (the next
 *               turn here hands it to Claude Code again as nothing: its preamble does not carry it)
 *   D  FRESH    a session with no Claude Code session yet starts one (`--session-id <new id>`, no `--resume`), and its
 *               first turn is read from its file's first line
 *   E  RUNNING  opening is refused while a reply runs
 *
 * Negative controls: with this lane's change stashed (only this file and the stand-in kept) every check fails (the
 * terminal routes answer 404). Each mutant fails the check that names it: the reader not marking terminal turns seen
 * (C: the next turn's preamble carries the terminal's turn again); a fresh file read from its end (D: its first turn
 * never reaches the chat); no refusal of the chat's message (B: 200); no refusal of a change of harness (B: 200);
 * always a new Claude Code session (A: no `--resume`); no last read after the program ends (C and D: the turn is not
 * in the chat when the session is let go of).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApiErrorBody,
  CodeSession,
  CodeSessionTerminal,
  CursorPage,
  GetCodeSessionClaudeCodeResult,
  Message,
  RealtimeEvent,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { findScript } from '../../../packages/tool-host/src/node/pty.ts';
import { liveOf } from '../code/module.ts';
import { ENGINE_RUN_MARKER } from '../engines/claude-code.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';

const TURN_MS = 30_000;
const SIZE = { cols: 100, rows: 30 };

interface Seen {
  readonly configDir: string;
  readonly mode: string | null;
  readonly resume: string | null;
  readonly sessionId: string | null;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly variables: readonly string[];
  readonly signedInAs: string | null;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(findScript() === null)('terminal mode on a Claude Code session', () => {
  let world: World;
  let base = '';
  let bin = '';

  const request = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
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
    const answer = await request(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json as T;
  };
  /** One reply to its end (the SSE of `sendCodeMessage`), or the refusal before its stream opened. */
  const send = async (sessionId: string, content: string): Promise<{ status: number; events: StreamEvent[] }> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    });
    const text = await response.text();
    if (response.status !== 200) {
      const error = (JSON.parse(text) as { error: ApiErrorBody }).error;
      return { status: response.status, events: [{ type: 'message.error', messageId: runKey, error }] };
    }
    const events = text
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as StreamEvent);
    return { status: response.status, events };
  };
  const newSession = async (): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const xFolder = async () => (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
  const seenNow = async (): Promise<Seen> =>
    JSON.parse(readFileSync(join(await xFolder(), 'seen.json'), 'utf8')) as Seen;
  const live = () => liveOf(world.t.built.services);
  /** What the terminal printed so far (its replay from the start). */
  const screenOf = (terminal: NonNullable<CodeSessionTerminal['terminal']>): string => {
    let text = '';
    live().attachTerminal(terminal.projectId, world.alice.userId, terminal.id, 0, (event: RealtimeEvent) => {
      if (event.type === 'code.terminal.output') text += event.data;
    });
    return text;
  };
  const until = async (what: string, check: () => boolean | Promise<boolean>): Promise<void> => {
    for (let at = 0; at < 300; at += 1) {
      if (await check()) return;
      await wait(50);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const type = async (terminal: NonNullable<CodeSessionTerminal['terminal']>, line: string): Promise<void> => {
    await live().input(terminal.projectId, world.alice.userId, terminal.id, `${line}\r`);
  };
  const messagesOf = async (sessionId: string) =>
    (await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=100`)).data;
  const preambles = async (): Promise<string[]> => {
    const file = join(await xFolder(), 'preambles.jsonl');
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string);
  };
  /** Opens the session's terminal and waits for the stand-in's banner. */
  const openTerminal = async (sessionId: string) => {
    const opened = await ok<CodeSessionTerminal>('POST', `/v1/code/sessions/${sessionId}/terminal`, SIZE);
    const terminal = opened.terminal;
    if (terminal === null) throw new Error('no terminal');
    await until('the banner', () => screenOf(terminal).includes('stand-in claude'));
    return { opened, terminal };
  };
  /** `/exit`, then the session's state once its turns are read in (the read waits for them). */
  const exitTerminal = async (sessionId: string, terminal: NonNullable<CodeSessionTerminal['terminal']>) => {
    await type(terminal, '/exit');
    await until('the program’s end', () => screenOf(terminal).includes('bye'));
    let state = await ok<CodeSessionTerminal>('GET', `/v1/code/sessions/${sessionId}/terminal`);
    for (let at = 0; at < 100 && state.terminal !== null; at += 1) {
      await wait(50);
      state = await ok<CodeSessionTerminal>('GET', `/v1/code/sessions/${sessionId}/terminal`);
    }
    return state;
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'session-terminal-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('A–C: a session that ran a turn resumes it in Claude Code’s terminal, one writer, its turn back in the chat', async () => {
    const sessionId = await newSession();
    const first = await send(sessionId, 'hello there');
    expect(first.status).toBe(200);
    const side = await ok<GetCodeSessionClaudeCodeResult>('GET', `/v1/code/sessions/${sessionId}/claude-code`);
    const before = await ok<CodeSessionTerminal>('GET', `/v1/code/sessions/${sessionId}/terminal`);
    expect(before).toMatchObject({ sessionId, harness: 'claude-code', available: true, terminal: null });

    // A: the real interactive Claude Code, resumed on the session's own Claude Code session, as X, in the project.
    const { opened, terminal } = await openTerminal(sessionId);
    expect(opened.harness).toBe('claude-code');
    expect(terminal.shell).toBe('claude');
    const seen = await seenNow();
    expect(seen.argv).not.toContain('-p');
    expect(seen.resume).toBe(side.engineSessionId);
    expect(seen.sessionId).toBeNull();
    expect(seen.configDir).toBe(await xFolder());
    expect(seen.signedInAs).toBe('acct-X');
    expect(realpathSync(seen.cwd)).toBe(realpathSync(side.projectFolder));
    expect(seen.mode).toBe('default');
    expect(seen.argv).toContain('--mcp-config');
    expect(seen.variables).toEqual(
      expect.arrayContaining(['CLAUDE_CONFIG_DIR', 'DISABLE_AUTOUPDATER', ENGINE_RUN_MARKER]),
    );
    expect(seen.variables).not.toContain('ANTHROPIC_API_KEY');
    expect(seen.variables).not.toContain('DATABASE_URL');
    // This app's tools reach it over its own MCP server.
    await type(terminal, 'TOOLS');
    await until('the tools', () => /tools: [a-z_,]*remember/.test(screenOf(terminal)));

    // B: one writer: the chat's message and a change of harness are refused; opening again is the same terminal.
    const refused = await send(sessionId, 'from the chat');
    expect(refused.status).toBe(409);
    const error = refused.events[0]?.type === 'message.error' ? refused.events[0].error : null;
    expect(error?.code).toBe('session_in_terminal');
    const harness = await request('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, { peer: null, claudeCode: false });
    expect(harness.status).toBe(409);
    expect((harness.json as { error: ApiErrorBody }).error.code).toBe('session_in_terminal');
    const again = await ok<CodeSessionTerminal>('POST', `/v1/code/sessions/${sessionId}/terminal`, SIZE);
    expect(again.terminal?.id).toBe(terminal.id);

    // C: a turn in the terminal, then /exit: the turn is in the chat, and Claude Code has seen it.
    await type(terminal, 'from the terminal');
    await until('the answer', () => screenOf(terminal).includes('echo: from the terminal (as acct-X)'));
    const ended = await exitTerminal(sessionId, terminal);
    expect(ended.terminal).toBeNull();
    const messages = await messagesOf(sessionId);
    expect(messages.some((m) => m.role === 'user' && m.content === 'from the terminal')).toBe(true);
    expect(
      messages.some((m) => m.role === 'assistant' && m.content.includes('echo: from the terminal (as acct-X)')),
    ).toBe(true);
    const seenRow = await sql<{ value: string }>`
      select value from engine_claude_handoff where session_id = ${sessionId} and kind = 'seen'
    `.execute(world.t.handle.db);
    expect(seenRow.rows).toHaveLength(1);
    // The chat takes messages again, and its next Claude Code turn is not handed the terminal's turn as unseen.
    const after = await send(sessionId, 'back in the chat');
    expect(after.status).toBe(200);
    expect(after.events.some((e) => e.type === 'message.delta' && e.delta.includes('echo: back in the chat'))).toBe(
      true,
    );
    const preamble = (await preambles()).at(-1) ?? '';
    expect(preamble).not.toContain('from the terminal');
  }, 90_000);

  it('D: a session with no Claude Code session yet starts one, and its first turn comes into the chat', async () => {
    const sessionId = await newSession();
    const { terminal } = await openTerminal(sessionId);
    const seen = await seenNow();
    expect(seen.resume).toBeNull();
    expect(seen.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    const side = await ok<GetCodeSessionClaudeCodeResult>('GET', `/v1/code/sessions/${sessionId}/claude-code`);
    expect(side.engineSessionId).toBe(seen.sessionId);
    await type(terminal, 'a first line');
    await until('the answer', () => screenOf(terminal).includes('echo: a first line (as acct-X)'));
    const ended = await exitTerminal(sessionId, terminal);
    expect(ended.terminal).toBeNull();
    const messages = await messagesOf(sessionId);
    expect(messages.some((m) => m.role === 'user' && m.content === 'a first line')).toBe(true);
  }, 90_000);

  it('E: opening is refused while a reply runs', async () => {
    const sessionId = await newSession();
    const reply = send(sessionId, 'SLOW 3000');
    await until('the reply to start', async () => {
      const session = await ok<CodeSession>('GET', `/v1/code/sessions/${sessionId}`);
      return session.answeringReplyId !== undefined;
    });
    const opened = await request('POST', `/v1/code/sessions/${sessionId}/terminal`, SIZE);
    expect(opened.status).toBe(409);
    await Promise.race([reply, wait(TURN_MS)]);
    const state = await ok<CodeSessionTerminal>('GET', `/v1/code/sessions/${sessionId}/terminal`);
    expect(state.terminal).toBeNull();
  }, 60_000);
});
