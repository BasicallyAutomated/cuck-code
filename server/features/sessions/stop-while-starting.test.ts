/**
 * Proof (2026-12-08, the owner, a Claude Code chat). Through the REAL server and the stand-in
 * `claude` (../engines/testing/stand-in-claude.ts, `SLOW <ms>`: a turn that holds that long, ignores Claude Code's
 * interrupt, and writes `turns.jsonl` only if it lives to its end), the person's Stop (`cancelCodeMessage`, as the page
 * sends it):
 *
 *   A  pressed the moment the message is sent (the reply not started yet: the page names it by its own id) ends the
 *      reply `stopped` at once, and Claude Code never runs the turn;
 *   B  pressed while Claude Code is still starting (the reply exists, nothing said yet) ends it `stopped` at once;
 *   C  pressed while it works (a turn that ignores the interrupt) ends it `stopped` within the bound, the process forced.
 *
 * Negative control (main before this fix): A and B run the whole `SLOW` turn and end completed (the Stop was dropped:
 * no turn was registered yet, or the run's signal had aborted before `claude` started, so nothing ever stopped it, and
 * every later Stop aborted an already aborted signal).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';

/** How long the stand-in's turn holds: far past what a Stop may take. */
const SLOW_MS = 12_000;
/** A Stop ends the reply within this (the engine's interrupt bound, then the forced end, with room for a slow box). */
const STOP_WITHIN_MS = 6_000;

interface Reply {
  readonly runKey: string;
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('Stop on a Claude Code reply while it starts and while it works', () => {
  let world: World;
  let base = '';
  let bin = '';
  let folder = '';

  const fetchJson = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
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
    const answer = await fetchJson(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json as T;
  };

  /** One reply, read as its stream arrives (the SSE of `sendCodeMessage`). */
  const send = (sessionId: string, content: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const done = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null || response.status !== 200) throw new Error(`send: ${String(response.status)}`);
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
    return { runKey, events, done };
  };
  /** The reply's end, or a failure once `ms` passed without it. */
  const endWithin = async (reply: Reply, ms: number): Promise<number> => {
    const from = Date.now();
    await Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error(`the reply did not end within ${String(ms)} ms of the Stop`));
        }, ms).unref();
      }),
    ]);
    return Date.now() - from;
  };
  const stopped = (reply: Reply): boolean => reply.events.some((event) => event.type === 'message.stopped');
  const completed = (reply: Reply): boolean => reply.events.some((event) => event.type === 'message.completed');
  /** Waits, by polling what the stream has said, for `check` (the reply's own events, never a fixed wait). */
  const until = async (what: string, check: () => boolean): Promise<void> => {
    const deadline = Date.now() + 15_000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  /** The person's Stop, as the page sends it (by the reply's own id, which the page names before the server does). */
  const stop = async (sessionId: string, reply: Reply): Promise<void> => {
    const answer = await fetchJson('POST', `/v1/code/sessions/${sessionId}/messages/${reply.runKey}/cancel`);
    expect(answer.status).toBeLessThan(300);
  };
  const newSession = async (): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  /** Turns the stand-in held to their end (it writes one line only then). */
  const finishedTurns = (): number => {
    const file = join(folder, 'turns.jsonl');
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-stop-start-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    folder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
    rmSync(join(folder, 'turns.jsonl'), { force: true });
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('A: Stop pressed the moment the message is sent ends the reply stopped; Claude Code never runs the turn', async () => {
    const sessionId = await newSession();
    const before = finishedTurns();
    const reply = send(sessionId, `SLOW ${String(SLOW_MS)}`);
    await stop(sessionId, reply);
    await endWithin(reply, STOP_WITHIN_MS);
    expect(completed(reply)).toBe(false);
    expect(stopped(reply)).toBe(true);
    expect(finishedTurns()).toBe(before);
  }, 60_000);

  it('B: Stop while Claude Code is still starting ends the reply stopped at once', async () => {
    const sessionId = await newSession();
    const before = finishedTurns();
    const reply = send(sessionId, `SLOW ${String(SLOW_MS)}`);
    await until('the reply', () => reply.events.some((event) => event.type === 'message.created'));
    await stop(sessionId, reply);
    await endWithin(reply, STOP_WITHIN_MS);
    expect(completed(reply)).toBe(false);
    expect(stopped(reply)).toBe(true);
    expect(finishedTurns()).toBe(before);
  }, 60_000);

  it('C: Stop while it works on a turn that ignores the interrupt ends the reply stopped within the bound', async () => {
    const sessionId = await newSession();
    const before = finishedTurns();
    rmSync(join(folder, 'seen.json'), { force: true });
    const reply = send(sessionId, `SLOW ${String(SLOW_MS)}`);
    // Working: the stand-in process is up (it writes `seen.json` as it starts) and holds its turn.
    await until('the run working', () => existsSync(join(folder, 'seen.json')));
    await stop(sessionId, reply);
    await endWithin(reply, STOP_WITHIN_MS);
    expect(stopped(reply)).toBe(true);
    expect(finishedTurns()).toBe(before);
  }, 60_000);
});
