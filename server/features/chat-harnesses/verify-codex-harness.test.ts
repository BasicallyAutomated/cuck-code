/**
 * Proof of the Codex harness end to end, through the REAL server (its SQLite, routes, the sessions service and its
 * dispatch, ../engines/run.ts), with the scripted stand-in `codex` (../engines/testing/stand-in-codex.ts: the
 * app-server's protocol as the real 0.171.0 speaks it) and a fixture Codex folder; no vendor is called.
 *
 *   A  the list shows Codex available: installed, the person's ChatGPT plan signed in by Codex's own answer, its models;
 *      Import › Another coding app lists Codex with the project its rollouts name
 *   B  a chat converted to Codex runs its turn on `codex app-server` as the plan: its words stream into the reply, "Runs
 *      on" names the plan, and its thread is kept (`engine_harness_sessions`, harness `codex`)
 *   C  converted away and back with the conversation carried, the next turn resumes that same thread (the stand-in
 *      refuses a thread it has no rollout for), and the rollout holds both turns
 *   D  a message sent while Codex works is steered into the running turn: delivered there (a `steer` part), heard by
 *      Codex in the same answer, and no second reply is started
 *   E  negative controls: with Codex signed out the turn fails saying to sign in, and nothing else answers; a message
 *      sent once the reply is over is not steered (it starts its own reply)
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  ChatHarnessList,
  CodeSession,
  CodeSessionRunsOn,
  CursorPage,
  HarnessImportSourceList,
  Message,
  SteerCodeMessageResult,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { accountFolders, ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';

const TURN_MS = 30_000;
const STEER = 'Also say BANANA at the end';

interface Reply {
  readonly runKey: string;
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('Codex as a chat harness', () => {
  let world: World;
  let base = '';
  let scratch = '';
  let plan: AiAccount;
  let auth = '';
  let shop = '';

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
  const newSession = async (): Promise<string> =>
    (await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p3}/sessions`, { toolHost: 'server' })).id;
  const toCodex = (sessionId: string) =>
    ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, { peer: null, harness: 'codex' });
  const threadsOf = (sessionId: string) =>
    sql<{ engine_session_id: string; harness: string; account_id: string }>`
      select engine_session_id, harness, account_id from engine_harness_sessions where session_id = ${sessionId}
    `
      .execute(world.t.handle.db)
      .then((result) => result.rows);
  const messages = async (sessionId: string) =>
    (await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data;
  /** Every file under the plan's own CODEX_HOME's sessions folder. */
  const rollouts = async (
    dir = join(accountFolders(world.accountsRoot, world.actor.orgId, plan.id).config, 'sessions'),
  ): Promise<string[]> => {
    const out: string[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await rollouts(path)));
      else out.push(path);
    }
    return out;
  };

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'codex-harness-')));
    const codex = await standInBinary(scratch, 'codex');
    // A Codex folder of the person's own (Import › Another coding app): one rollout, its chat in the shop.
    const codexHome = join(scratch, '.codex');
    shop = join(scratch, 'work', 'shop');
    mkdirSync(join(shop, '.git'), { recursive: true });
    writeFileSync(join(shop, 'AGENTS.md'), '# Shop\n');
    const day = join(codexHome, 'sessions', '2026', '11', '29');
    mkdirSync(day, { recursive: true });
    const thread = '01a229d0-0000-7000-8000-000000000001';
    writeFileSync(
      join(day, `rollout-2026-11-29T10-00-00-${thread}.jsonl`),
      `${[
        JSON.stringify({ timestamp: '2026-11-29T10:00:00Z', type: 'session_meta', payload: { id: thread, cwd: shop } }),
        JSON.stringify({
          timestamp: '2026-11-29T10:00:01Z',
          type: 'response_item',
          payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'add a cart' }] },
        }),
        JSON.stringify({ timestamp: '2026-11-29T10:00:02Z', type: 'event_msg', payload: { type: 'task_complete' } }),
      ].join('\n')}\n`,
    );
    world = await makeWorld({ CODEX_BINARY: codex, CODEX_DATA_DIR: codexHome, LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    // The person's ChatGPT plan, added as Settings › Harnesses adds it, and signed in as Codex's own login leaves it.
    plan = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'gpt-plan',
      kind: 'chatgpt-subscription',
      vendor: 'openai-compatible',
      scope: 'person',
    });
    const folders = await ensureAccountFolders(world.accountsRoot, world.actor.orgId, plan.id);
    auth = join(folders.config, 'auth.json');
    writeFileSync(auth, JSON.stringify({ auth_mode: 'chatgpt', stand_in: true }));
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('A: lists Codex as available on the signed-in plan, and as a coding app to import from', async () => {
    const list = await ok<ChatHarnessList>('GET', '/v1/chat-harnesses');
    const codex = list.harnesses.find((harness) => harness.id === 'codex');
    expect(codex?.availability).toEqual({ state: 'available' });
    expect(codex?.install).toEqual({ installed: true, version: '0.171.0' });
    expect(codex?.accounts).toContainEqual(
      expect.objectContaining({ id: plan.id, label: 'gpt-plan', signIn: 'terminal', state: 'signed-in' }),
    );
    expect(codex?.signIn).toContainEqual({
      kind: 'terminal',
      accountKind: 'chatgpt-subscription',
      vendor: 'openai-compatible',
    });
    expect(codex?.models[0]?.id).toBe('gpt-6.2-sol');
    const sources = await ok<HarnessImportSourceList>('GET', '/v1/code/harness-import-sources');
    const source = sources.sources.find((entry) => entry.id === 'codex');
    expect(source?.availability).toEqual({ state: 'available' });
    expect(source?.projects).toEqual([
      expect.objectContaining({ key: shop, name: 'shop', chats: 1, importable: true }),
    ]);
  });

  let thread = '';
  let converted = '';

  it('B: a chat converted to Codex runs its turn there, as the plan, and keeps its thread', async () => {
    converted = await newSession();
    const runsOn = await toCodex(converted);
    expect(runsOn.harness).toBe('codex');
    expect(runsOn.engine).toMatchObject({
      kind: 'harness',
      harness: 'codex',
      account: { id: plan.id, label: 'gpt-plan' },
    });
    const reply = await finish(send(converted, 'first words'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('echo: ');
    expect(textOf(reply)).toContain('first words');
    const kept = await threadsOf(converted);
    expect(kept).toEqual([expect.objectContaining({ harness: 'codex', account_id: plan.id })]);
    thread = kept[0]?.engine_session_id ?? '';
    expect(thread).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('C: converted away and back with the conversation carried, it resumes the same thread', async () => {
    await ok('PATCH', `/v1/code/sessions/${converted}/runs-on`, { peer: null, harness: 'cuck-code' });
    const back = await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${converted}/runs-on`, {
      peer: null,
      harness: 'codex',
      carryConversation: true,
    });
    expect(back.carryConversation).toBe(true);
    const reply = await finish(send(converted, 'and again'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('and again');
    expect((await threadsOf(converted)).map((row) => row.engine_session_id)).toEqual([thread]);
    const file = (await rollouts()).find((path) => path.endsWith(`${thread}.jsonl`));
    const text = await readFile(file ?? '', 'utf8');
    expect(text).toContain('first words');
    expect(text).toContain('and again');
  });

  it('D: a message sent while Codex works is steered into the running turn', async () => {
    const sessionId = await newSession();
    await toCodex(sessionId);
    const reply = send(sessionId, 'SLOW one');
    // The reply has started (its turn is registered): Codex is working on it for 1.5 s.
    const deadline = Date.now() + 15_000;
    while (!reply.events.some((event) => event.type === 'message.created' || event.type === 'message.accepted')) {
      if (Date.now() > deadline) throw new Error('the reply did not start');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(
      await ok<SteerCodeMessageResult>('POST', `/v1/code/sessions/${sessionId}/steers`, {
        clientMessageId: 'steer-d',
        assistantClientMessageId: 'steer-d-next',
        content: STEER,
      }),
    ).toEqual({ status: 'queued', replyId: reply.runKey });
    await finish(reply);
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain(`heard: ${STEER}`);
    expect(steerParts(reply)).toEqual([expect.objectContaining({ id: 'steer-d', status: 'delivered', text: STEER })]);
    // One reply: the steer was answered inside it, no second one was started.
    expect(await messages(sessionId)).toHaveLength(2);
  }, 60_000);

  it('E: signed out, a Codex turn fails saying so; a message after the reply is not steered (negative controls)', async () => {
    const sessionId = await newSession();
    await toCodex(sessionId);
    const done = await finish(send(sessionId, 'quick'));
    expect(errorOf(done)).toBe('');
    const late = await ok<SteerCodeMessageResult>('POST', `/v1/code/sessions/${sessionId}/steers`, {
      clientMessageId: 'steer-late',
      assistantClientMessageId: 'steer-late-next',
      content: STEER,
    });
    expect(late.status).toBe('idle');
    await rm(auth);
    const refused = await finish(send(sessionId, 'are you there'));
    // Said in the reply or as its error, whichever the refusal reaches first; Codex's own answer never comes.
    expect(`${textOf(refused)} ${errorOf(refused)}`).toContain('signed in to Codex here');
    expect(textOf(refused)).not.toContain('echo:');
  }, 60_000);
});
