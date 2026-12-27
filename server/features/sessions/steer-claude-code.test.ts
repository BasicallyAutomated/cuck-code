/**
 * Proof, on Claude Code (2026-11-29): through the REAL server (its database, routes and sessions service) and the scripted stand-in `claude`
 * (../engines/testing/stand-in-claude.ts), which reproduces what Claude Code 2.1.318 measured on 2026-11-29 does with a
 * second stream-JSON message written to its stdin while it works (`--replay-user-messages`):
 *
 *   - written during a tool step, it is taken at the next tool boundary and echoed right after that tool's result, and
 *     the same answer covers it (one `result`);
 *   - written during the last answer, it is a turn of its own right after that answer's `result` (an `init`, its echo,
 *     its answer, a second `result`).
 *
 *   A  mid-step: the steer reaches the running `claude`, lands at the next boundary, its answer is in the SAME reply,
 *      the reply did not end early (one result on the ledger), nothing else was started
 *   B  during the last answer: the relay HOLDS the reply past the first result until Claude Code has answered the steer
 *      (two results, one reply), and the reply shows the steer between the two answers
 *   C  the settings mid-turn on Claude Code: the harness switch to Cuck Code waits for the reply to end
 *   D  the person's words (declare-test-update-refuses-persons-words, 2026-12-11/15): a message that landed mid-turn
 *      counts as theirs for declare_test_update while the reply still runs, and after it ended
 *
 * Negative control: with the change stashed (this file kept) the steer route does not exist (A, B fail) and the
 * harness switch mid-answer is refused (C fails); with only the relay's hold removed (../engines/run.ts `steerPending`
 * forced false), B ends the reply at the first result and the steer is carried to a new reply instead.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeSession,
  CodeSessionRunsOn,
  CursorPage,
  Message,
  SteerCodeMessageResult,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { principalFor } from '../../core/auth/person.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { personWordsFor } from '../test-guard/follow.ts';
import { quoteMatches } from '../test-guard/person-words.ts';

const TURN_MS = 30_000;
const STEER = 'Also say BANANA at the end';

interface Reply {
  readonly runKey: string;
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('messages sent while a Claude Code reply runs', () => {
  let world: World;
  let base = '';
  let bin = '';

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
  const steerParts = (reply: Reply) =>
    reply.events.flatMap((event) => (event.type === 'message.part' && event.part.type === 'steer' ? [event.part] : []));
  /** Waits for the reply's stream to carry an event `match` accepts. */
  const until = async (reply: Reply, match: (event: StreamEvent) => boolean, what: string): Promise<void> => {
    const deadline = Date.now() + 15_000;
    while (!reply.events.some(match)) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const steer = (sessionId: string, id: string) =>
    ok<SteerCodeMessageResult>('POST', `/v1/code/sessions/${sessionId}/steers`, {
      clientMessageId: id,
      assistantClientMessageId: `${id}-next`,
      content: STEER,
    });
  const newSession = async (): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const results = (sessionId: string) =>
    sql<{ n: number | string }>`select count(*) as n from ai_ledger where session_id = ${sessionId}`
      .execute(world.t.handle.db)
      .then((result) => Number(result.rows[0]?.n ?? 0));
  const messages = async (sessionId: string) =>
    (await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data;

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-steer-bin-')));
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

  it('A: sent during a tool step, it lands at the next boundary and is answered in the same reply', async () => {
    const sessionId = await newSession();
    const reply = send(sessionId, 'STEPS 3 300');
    // The first Bash step is running.
    await until(reply, (event) => event.type === 'message.part' && event.part.type === 'tool_call', 'a tool call');
    expect(await steer(sessionId, 'steer-a')).toEqual({ status: 'queued', replyId: reply.runKey });
    await finish(reply);
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain(`steps: 3 done | heard: ${STEER}`);
    const parts = steerParts(reply);
    expect(parts).toEqual([expect.objectContaining({ id: 'steer-a', status: 'delivered', text: STEER })]);
    expect(parts[0]?.afterStep).toBeGreaterThan(0);
    // One answer: one result reported, and the reply was the session's only one.
    expect(await results(sessionId)).toBe(1);
    expect(await messages(sessionId)).toHaveLength(2);
  }, 60_000);

  it('B: sent during the last answer, the reply holds past the first result until it is answered', async () => {
    const sessionId = await newSession();
    const reply = send(sessionId, 'STEPS 1 800');
    // Its one step is over: the last answer is being written now (800 ms), past the last tool boundary.
    await until(reply, (event) => event.type === 'message.part' && event.part.type === 'tool_result', 'the step');
    expect((await steer(sessionId, 'steer-b')).status).toBe('queued');
    await finish(reply);
    expect(errorOf(reply)).toBe('');
    const text = textOf(reply);
    expect(text).toContain('steps: 1 done');
    expect(text).not.toContain('heard:');
    // Claude Code answered it as a turn of its own, inside this same reply.
    expect(text).toContain(`echo: ${STEER} (as acct-X)`);
    expect(steerParts(reply)).toEqual([expect.objectContaining({ id: 'steer-b', status: 'delivered' })]);
    expect(await results(sessionId)).toBe(2);
    const saved = await messages(sessionId);
    expect(saved).toHaveLength(2);
    // Saved between the two answers: the first answer's words, then the steer, then the second answer's.
    const reply1 = saved[1];
    const steerAt = reply1?.parts?.findIndex((part) => part.type === 'steer') ?? -1;
    expect(steerAt).toBeGreaterThanOrEqual(0);
    expect(reply1?.content.indexOf('steps: 1 done')).toBeLessThan(reply1?.content.indexOf('echo:') ?? -1);
  }, 60_000);

  it('C: switching the harness mid-answer waits for the reply to end, then applies', async () => {
    const sessionId = await newSession();
    const reply = send(sessionId, 'STEPS 2 400');
    await until(reply, (event) => event.type === 'message.part' && event.part.type === 'tool_call', 'a tool call');
    const answered = await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: null,
      claudeCode: false,
    });
    // The running reply stays on Claude Code; the change waits.
    expect(answered.engine.kind).toBe('claude-code');
    expect(answered.pending).toEqual({ claudeCode: false, harness: 'cuck-code' });
    await finish(reply);
    expect(textOf(reply)).toContain('steps: 2 done');
    const deadline = Date.now() + 10_000;
    let now = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${sessionId}/runs-on`);
    while (now.pending !== undefined && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      now = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${sessionId}/runs-on`);
    }
    expect(now.pending).toBeUndefined();
    expect(now.engine).toEqual({ kind: 'agent' });
  }, 60_000);

  it('D: a message that landed mid-turn is the person’s own words, while the reply runs and after it', async () => {
    const sessionId = await newSession();
    const principal = await principalFor(world.t.handle.db, world.alice.userId, world.t.now());
    if (principal === null) throw new Error('no principal');
    const words = () => personWordsFor(world.t.built.services, principal, sessionId);
    const reply = send(sessionId, 'STEPS 4 300');
    await until(reply, (event) => event.type === 'message.part' && event.part.type === 'tool_call', 'a tool call');
    expect((await steer(sessionId, 'steer-d')).status).toBe('queued');
    await until(
      reply,
      (event) => event.type === 'message.part' && event.part.type === 'steer' && event.part.status === 'delivered',
      'the steer to land',
    );
    // Still running: the turn's own input and the message that landed in it are both the person's.
    expect(reply.events.some((event) => event.type === 'message.completed')).toBe(false);
    expect(await words()).toEqual(expect.arrayContaining(['STEPS 4 300', STEER]));
    expect(quoteMatches('say BANANA at the end', await words())).toBe(true);
    await finish(reply);
    expect(await words()).toEqual(expect.arrayContaining(['STEPS 4 300', STEER]));
    // Negative control: words nobody sent still do not count.
    expect(quoteMatches('say CHERRY at the end', await words())).toBe(false);
  }, 60_000);
});
