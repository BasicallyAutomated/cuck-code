/**
 * Proof (2026-11-29): terminal mode on a Cuck Code session. Through the REAL server (its SQLite database, its
 * routes, its sessions service, the code module's live terminals) holding its app folder like the serve image does,
 * and this app's REAL CLI, built for the proof (`packages/cli/build.ts`), on a real TTY (script(1)), with no vendor
 * key (the app's own test model answers). P3 has no Claude account: its sessions run on Cuck Code.
 *
 *   A  the session opens in the CLI (`--server local --resume <session>`), attached to THIS engine, with the
 *      session's history shown first
 *   B  one writer: a message from the chat is refused (`session_in_terminal`) while the CLI's own message, which names
 *      the terminal with its writer secret, becomes the session's turn; the session's mode is kept (the CLI used to
 *      set its own on resume)
 *   C  Ctrl+D at the CLI's empty prompt ends it, and the session takes the chat's messages again
 *
 * Negative controls, each a mutant the check that names it catches: the CLI not sending the writer secret (its engine
 * client's `writerFetch`: B, the CLI's own message is refused), the resume setting the CLI's mode again (`keepsOwnMode`
 * false: B, the session is in Ask), no history from the server (`transcript: []`: A) and the chat's message let
 * through while the CLI writes (B: 200). With the terminal routes stashed it fails at A (404).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApiErrorBody,
  CodeSession,
  CodeSessionTerminal,
  CursorPage,
  Message,
  RealtimeEvent,
} from '../../../src/api/contract/index.ts';
import { stripAnsi } from '../../../packages/cli/src/terminal/colors.ts';
import { findScript } from '../../../packages/tool-host/src/node/pty.ts';
import { openAppEngine, type AppEngine } from '../../core/app-folder/engine.ts';
import { appSecretDir } from '../../core/secrets/app-secret.ts';
import { liveOf } from '../code/module.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { cuckTerminalSeams } from './terminal/cuck.ts';

const REPO = realpathSync(join(import.meta.dirname, '../../..'));
const SIZE = { cols: 120, rows: 40 };
const CTRL_D = '\u0004';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function buildCli(outdir: string): Promise<string> {
  const child = spawn(process.execPath, [join(REPO, 'packages/cli/build.ts'), '--outdir', outdir], {
    cwd: REPO,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk: Buffer) => (log += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (log += chunk.toString('utf8')));
  const code = await new Promise<number | null>((resolve) => child.on('close', resolve));
  if (code !== 0) throw new Error(`the CLI did not build (${String(code)}):\n${log}`);
  return join(outdir, 'cli.js');
}

describe.skipIf(findScript() === null)('terminal mode on a Cuck Code session', () => {
  let world: World;
  let base = '';
  let scratch = '';
  let holder: AppEngine | null = null;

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
  const send = async (sessionId: string, content: string): Promise<number> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    });
    const text = await response.text();
    if (response.status === 409)
      expect((JSON.parse(text) as { error: ApiErrorBody }).error.code).toBe('session_in_terminal');
    return response.status;
  };
  const live = () => liveOf(world.t.built.services);
  const screenOf = (terminal: NonNullable<CodeSessionTerminal['terminal']>): string => {
    let text = '';
    live().attachTerminal(terminal.projectId, world.alice.userId, terminal.id, 0, (event: RealtimeEvent) => {
      if (event.type === 'code.terminal.output') text += event.data;
    });
    return stripAnsi(text);
  };
  /** The terminal open now (its screen goes into a failure's message). */
  let shown: NonNullable<CodeSessionTerminal['terminal']> | null = null;
  const until = async (what: string, check: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return;
      await wait(100);
    }
    throw new Error(`timed out waiting for ${what}; the terminal shows:\n${shown === null ? '' : screenOf(shown)}`);
  };
  const messagesOf = async (sessionId: string) =>
    (await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=100`)).data;

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'session-terminal-cuck-')));
    const cli = await buildCli(join(scratch, 'dist'));
    world = await makeWorld({ LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    // This process holds the server's app folder, as `serve` does: the CLI's `--server local` attaches to it.
    const dir = appSecretDir(world.t.config);
    if (dir === null) throw new Error('the test server has no app folder');
    const version = (JSON.parse(readFileSync(join(REPO, 'packages/cli/package.json'), 'utf8')) as { version: string })
      .version;
    const port = bound.port;
    holder = await openAppEngine({
      dir,
      version,
      boot: () =>
        Promise.resolve({
          port,
          // A launch token's shape (64 hex digits): the test server itself asks for none on loopback.
          token: randomBytes(32).toString('hex'),
          modules: ['sessions', 'code'],
          stop: () => Promise.resolve(),
        }),
    });
    cuckTerminalSeams.cliEntry = cli;
  }, 600_000);

  afterAll(async () => {
    cuckTerminalSeams.cliEntry = null;
    if (holder?.role === 'holder') await holder.stop();
    await world.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('A–C: the CLI resumes the session, writes as its one writer, keeps its mode, and gives it back', async () => {
    const sessionId = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p3}/sessions`, { toolHost: 'server' })
    ).id;
    expect(await send(sessionId, 'an earlier question')).toBe(200);
    await ok('PATCH', `/v1/code/sessions/${sessionId}`, { permissionMode: 'plan' });
    const before = await ok<CodeSessionTerminal>('GET', `/v1/code/sessions/${sessionId}/terminal`);
    expect(before).toMatchObject({ harness: 'cuck', available: true, terminal: null });

    // A: the CLI, resumed on this very session of this engine, its history first.
    const opened = await ok<CodeSessionTerminal>('POST', `/v1/code/sessions/${sessionId}/terminal`, SIZE);
    const terminal = opened.terminal;
    if (terminal === null) throw new Error('no terminal');
    shown = terminal;
    expect(opened.harness).toBe('cuck');
    await until('the history and the prompt', () => {
      const screen = screenOf(terminal);
      return screen.includes('an earlier question') && screen.includes('Ask, or /help');
    });

    // B: the chat is refused; the CLI's own message is the session's turn; the session stays in Plan.
    expect(await send(sessionId, 'from the chat')).toBe(409);
    await live().input(terminal.projectId, world.alice.userId, terminal.id, 'from the cli');
    await wait(200);
    await live().input(terminal.projectId, world.alice.userId, terminal.id, '\r');
    await until('the CLI’s message in the session', async () =>
      (await messagesOf(sessionId)).some((m) => m.role === 'user' && m.content.includes('from the cli')),
    );
    expect((await messagesOf(sessionId)).some((m) => m.content.includes('from the chat'))).toBe(false);
    const session = await ok<CodeSession>('GET', `/v1/code/sessions/${sessionId}`);
    expect(session.permissionMode).toBe('plan');

    // C: Ctrl+D at the empty prompt ends the CLI; the chat writes again.
    await until('the reply to end', async () => {
      const now = await ok<CodeSession>('GET', `/v1/code/sessions/${sessionId}`);
      return now.answeringReplyId === undefined;
    });
    await wait(500);
    await live().input(terminal.projectId, world.alice.userId, terminal.id, CTRL_D);
    await until('the terminal to end', async () => {
      const state = await ok<CodeSessionTerminal>('GET', `/v1/code/sessions/${sessionId}/terminal`);
      return state.terminal === null;
    });
    expect(await send(sessionId, 'back in the chat')).toBe(200);
  }, 120_000);
});
