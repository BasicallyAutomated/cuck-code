/**
 * Proof (2026-12-01, a lead chat on Claude Code: three times its background agents were killed partway): the turn
 * already held for them (its answer carried `more`, ../engines/run.ts), and each time the page's Stop
 * (`cancelCodeMessage`, in the server log 20 to 26 minutes into the hold, or 2 s after the lead resumed two agents)
 * aborted the turn and stopped `claude`, every agent with it; the person's next message only asked how it was going.
 * Through the REAL server and the stand-in `claude` (../engines/testing/stand-in-claude.ts, `BACKGROUND <ms>`: an agent
 * that works beside the main agent and dies with the process, writing `agent-finished` only if it lives to its end):
 *
 *   A  the answer is in, the agent works: Stop leaves it working (the reply says so), a message sent next is delivered
 *      (a steer, answered in the same reply), and the reply ends once the agent reported back; nothing was interrupted
 *   B  a second Stop stops everything: the reply ends stopped and the agent never finishes
 *   C  Stop while the main agent answers (a steer's long answer) with the agent out: only the answer is interrupted
 *      (Claude Code's `interrupt` control request), the agent finishes and reports back in the same reply
 *
 * Negative control (buildbox, 2026-12-01): with the Stop route back on `cancelReply` (as on main), A and B time out waiting
 * for the Stop’s note (the first Stop already ended the reply and killed the agent) and C ends the reply stopped.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, SteerCodeMessageResult, StreamEvent } from '../../../src/api/contract/index.ts';
import { backgroundSparedText } from '../engines/run.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';

const TURN_MS = 30_000;
const STEER = 'how is it going?';

interface Reply {
  readonly runKey: string;
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('Stop while a Claude Code reply’s background agents work', () => {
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
  const finish = async (reply: Reply): Promise<Reply> => {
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
  const stopped = (reply: Reply): boolean => reply.events.some((event) => event.type === 'message.stopped');
  const steerParts = (reply: Reply) =>
    reply.events.flatMap((event) => (event.type === 'message.part' && event.part.type === 'steer' ? [event.part] : []));
  const until = async (what: string, check: () => boolean): Promise<void> => {
    const deadline = Date.now() + 15_000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  /** The person's Stop, as the page sends it. */
  const stop = async (sessionId: string, reply: Reply): Promise<void> => {
    const answer = await fetchJson('POST', `/v1/code/sessions/${sessionId}/messages/${reply.runKey}/cancel`);
    expect(answer.status).toBeLessThan(300);
  };
  const steer = (sessionId: string, id: string, content: string) =>
    ok<SteerCodeMessageResult>('POST', `/v1/code/sessions/${sessionId}/steers`, {
      clientMessageId: id,
      assistantClientMessageId: `${id}-next`,
      content,
    });
  const newSession = async (): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const agentFinished = (): boolean => existsSync(join(folder, 'agent-finished'));
  const fresh = (): void => {
    rmSync(join(folder, 'agent-finished'), { force: true });
    rmSync(join(folder, 'interrupts.jsonl'), { force: true });
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-bg-stop-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    folder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  // 2026-12-13, and a follow-up right after Stop met. The person's Stop now stops everything at once; the agents stay resumable.
  it('A: Stop after the answer stops the reply and its agent at once, and a message sent next is answered', async () => {
    fresh();
    const sessionId = await newSession();
    const reply = send(sessionId, 'BACKGROUND 2500');
    await until('the answer', () => textOf(reply).includes('agent started'));
    await stop(sessionId, reply);
    await finish(reply);
    expect(stopped(reply)).toBe(true);
    expect(textOf(reply)).not.toContain(backgroundSparedText(1));
    // Past the agent's end: it went with the process; the reply never answered again.
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    expect(agentFinished()).toBe(false);
    expect(textOf(reply)).not.toContain('agent done');
    const next = await finish(send(sessionId, STEER));
    expect(errorOf(next)).toBe('');
    expect(textOf(next)).toContain(`echo: ${STEER} (as acct-X)`);
  }, 60_000);

  it('B: one Stop is enough: a second one finds the reply already ended', async () => {
    fresh();
    const sessionId = await newSession();
    const reply = send(sessionId, 'BACKGROUND 2500');
    await until('the answer', () => textOf(reply).includes('agent started'));
    await stop(sessionId, reply);
    await finish(reply);
    expect(stopped(reply)).toBe(true);
    await stop(sessionId, reply);
    expect(agentFinished()).toBe(false);
  }, 60_000);

  it('C: Stop while the main agent answers stops the answer and the agent; neither goes on', async () => {
    fresh();
    const sessionId = await newSession();
    const reply = send(sessionId, 'BACKGROUND 4000');
    await until('the answer', () => textOf(reply).includes('agent started'));
    expect((await steer(sessionId, 'steer-c', 'STEPS 8 300')).status).toBe('queued');
    await until('the steer landing', () => steerParts(reply).some((part) => part.status === 'delivered'));
    await until('a step of its answer', () =>
      reply.events.some((event) => event.type === 'message.part' && event.part.type === 'tool_call'),
    );
    await stop(sessionId, reply);
    await finish(reply);
    expect(stopped(reply)).toBe(true);
    const text = textOf(reply);
    expect(text).not.toContain('steps: 8 done');
    await new Promise((resolve) => setTimeout(resolve, 4_500));
    expect(agentFinished()).toBe(false);
    expect(text).not.toContain('agent done');
  }, 60_000);
});
