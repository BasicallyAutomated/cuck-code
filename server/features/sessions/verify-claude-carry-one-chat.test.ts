/**
 * Proof (2026-12-01: switching a Claude Code chat to another Claude account made a DUPLICATE chat): the chat's
 * conversation, copied to the new account (./claude-account-carry.ts), was found by the transcript reader
 * (./claude-transcripts.ts) before the switch recorded it there, matched no chat, and became a new session whose
 * turns went on there. Through the REAL server (its SQLite database, its routes, ../engines/run.ts) and the scripted
 * stand-in `claude` (`HISTORY` answers what the conversation it resumed remembers), no vendor key.
 *
 *   A  ORDER   the carry records the resume id for the new account BEFORE its copy is a transcript the reader reads
 *   B  SWITCH  the reader finds a chat's conversation under the account it is switched to before the switch recorded
 *              it (the old carry's order): still ONE chat; the switch's turns, with the reader passing all along, run
 *              as the new account, resume the same conversation and land in that chat
 *   C  REPAIR  a duplicate the old order made is folded back once: its turns read in after it was made move to the
 *              chat (one the chat already has stays out), the conversation's file and resume id are the chat's, the
 *              duplicate is closed; a second pass changes nothing
 *
 * Negative control: A and B fail with the fix's two source files reverted (the carry saving after its copy; the reader
 * looking the conversation up for its own account only): B then makes a second session of P1.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql, type RawBuilder } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Turn } from '@cuckcode/agent-runtime';
import type { CodeSession, GetCodeSessionClaudeCodeResult, StreamEvent } from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { carryResume } from './claude-account-carry.ts';
import { foldAdoptedDuplicates } from './claude-duplicate-repair.ts';
import { pgSessionStore } from './store.ts';

const TURN_MS = 30_000;

describe('A: the carry records the resume id before the reader can find its copy', () => {
  it('no transcript of that name is in the new account’s folder until the id is saved', async () => {
    const root = mkdtempSync(join(tmpdir(), 'carry-order-'));
    const configOf = (account: string) => join(root, account, 'config');
    mkdirSync(join(configOf('old'), 'projects', '-w'), { recursive: true });
    writeFileSync(join(configOf('old'), 'projects', '-w', 's1.jsonl'), '{"cwd":"/w"}\n');
    const copy = join(configOf('new'), 'projects', '-w', 's1.jsonl');
    const seenAtSave: string[][] = [];
    const carried = await carryResume(
      {
        others: () => Promise.resolve([{ accountId: 'old', engineSessionId: 's1' }]),
        configOf,
        save: () => {
          const folder = join(configOf('new'), 'projects', '-w');
          seenAtSave.push(existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.jsonl')) : []);
          return Promise.resolve();
        },
      },
      'new',
    );
    expect(carried).toBe('s1');
    expect(seenAtSave).toEqual([[]]);
    expect(existsSync(copy)).toBe(true);
    expect(readdirSync(dirname(copy))).toEqual(['s1.jsonl']);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('a chat switched to another Claude account stays one chat', () => {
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
  const turn = async (sessionId: string, content: string): Promise<string> => {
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
    await Promise.race([
      done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  };
  const newSession = async (projectId: string): Promise<string> => {
    const id = (await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server' })).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const sync = (projectId: string) => ok('POST', `/v1/code/projects/${projectId}/claude-code-sessions/sync`, {});
  const configOf = async (account: { readonly id: string }): Promise<string> =>
    (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, account.id)).config;
  const conversationOf = async (sessionId: string): Promise<string> =>
    (await ok<GetCodeSessionClaudeCodeResult>('GET', `/v1/code/sessions/${sessionId}/claude-code`)).engineSessionId;
  const transcriptOf = async (account: { readonly id: string }, id: string): Promise<string> => {
    const projects = join(await configOf(account), 'projects');
    const folder = readdirSync(projects).find((name) => existsSync(join(projects, name, `${id}.jsonl`)));
    if (folder === undefined) throw new Error(`no transcript ${id}`);
    return join(projects, folder, `${id}.jsonl`);
  };
  /** The conversation copied to `account` (what the carry's copy is), settled: old enough for the reader to take. */
  const copyTo = async (from: string, account: { readonly id: string }, id: string): Promise<string> => {
    const to = join(await configOf(account), 'projects', basename(dirname(from)), `${id}.jsonl`);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    const old = new Date(Date.now() - 60_000);
    utimesSync(to, old, old);
    return to;
  };
  const q = async <T>(query: RawBuilder<T>): Promise<T[]> => (await query.execute(world.t.handle.db)).rows;
  const sessionsOf = async (projectId: string) =>
    (
      await q(sql<{ id: string; status: string }>`
        select id, status from agent_sessions where project_id = ${projectId} order by created_at`)
    ).map((row) => `${row.id}:${row.status}`);
  /** The session's saved turns, oldest first (the column comes back parsed, or as text). */
  const turnsOf = async (sessionId: string) =>
    (
      await q(sql<{ id: string; turn: unknown }>`
        select id, turn from agent_turns where session_id = ${sessionId} order by started_at, id`)
    ).map((row) => ({ id: row.id, turn: (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as Turn }));

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-carry-one-chat-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('B: the copy found before the switch recorded it is the chat’s; the switch’s turns land in that chat', async () => {
    const p1 = world.projects.p1;
    const chat = await newSession(p1);
    expect(await turn(chat, 'alpha one')).toContain('echo: alpha one (as acct-X)');
    const conversation = await conversationOf(chat);
    const before = await sessionsOf(p1);
    expect(before).toEqual([`${chat}:idle`]);

    // The conversation shows under Y before anything recorded it there, and the reader passes.
    const copy = await copyTo(await transcriptOf(world.x, conversation), world.y, conversation);
    await sync(p1);
    expect(await sessionsOf(p1)).toEqual(before);
    const row = await q(sql<{ session_id: string | null }>`
      select session_id from engine_claude_transcripts where path = ${copy}`);
    expect(row.map((r) => r.session_id)).toEqual([chat]);

    // The switch, with the reader passing all along: Y resumes the same conversation, in the same chat.
    expect((await fetchJson('PATCH', `/v1/code/sessions/${chat}`, { claudeAccountId: world.y.id })).status).toBe(200);
    const watching = { on: true };
    const watcher = (async () => {
      while (watching.on) {
        await sync(p1);
        await sleep(20);
      }
    })();
    try {
      expect(await turn(chat, 'HISTORY')).toContain('history: alpha one (as acct-Y)');
      expect(await turn(chat, 'beta two')).toContain('echo: beta two (as acct-Y)');
    } finally {
      watching.on = false;
      await watcher;
    }
    await sync(p1);
    expect(await sessionsOf(p1)).toEqual(before);
    const turns = await turnsOf(chat);
    expect(turns.map((t) => t.turn.input)).toEqual(['alpha one', 'HISTORY', 'beta two']);
    expect(await conversationOf(chat)).toBe(conversation);
  }, 120_000);

  it('C: a duplicate the old order made is folded back into the chat, once', async () => {
    const services = world.t.built.services;
    const owner = { userId: world.actor.userId, orgId: world.actor.orgId };
    const store = pgSessionStore({ services, owner, newId: randomUUID });
    const db = world.t.handle.db;
    const p2 = world.projects.p2;
    const chat = await newSession(p2);
    expect(await turn(chat, 'one')).toContain('echo: one (as acct-Y)');
    const conversation = await conversationOf(chat);
    const startOf = (row: { turn: Turn } | undefined) => row?.turn.startedAt ?? 0;
    const firstAt = startOf((await turnsOf(chat))[0]);

    // What the old order made when the chat was switched to X: the copy under X adopted as a new session (the chat's
    // history read into it again), and the switch's resume id saved for the chat after it.
    const copy = await copyTo(await transcriptOf(world.y, conversation), world.x, conversation);
    await sleep(5);
    const duplicate = await store.createSession({
      projectId: p2,
      profile: 'code',
      mode: 'ask',
      title: '<turn-context from="Cuck Code"> Background…',
      parentId: null,
      subagent: null,
    });
    const wrapped = (words: string) => `<turn-context from="Cuck Code">\nBackground\n</turn-context>\n\n${words}`;
    const save = async (words: string, startedAt: number): Promise<string> => {
      const id = randomUUID();
      await store.saveTurn({
        id,
        sessionId: duplicate.id,
        status: 'done',
        input: wrapped(words),
        steps: [],
        startedAt,
        endedAt: startedAt + 10,
        error: null,
      });
      return id;
    };
    const history = await save('one', firstAt + 1);
    const at = () => new Date().toISOString();
    await sql`insert into engine_claude_sessions (session_id, account_id, engine_session_id, updated_at)
      values (${duplicate.id}, ${world.x.id}, ${conversation}, ${at()})`.execute(db);
    await sql`insert into engine_claude_transcripts
      (path, user_id, account_id, engine_session_id, session_id, project_id, origin, byte_offset, updated_at)
      values (${copy}, ${owner.userId}, ${world.x.id}, ${conversation}, ${duplicate.id}, ${p2}, 'terminal', 0, ${at()})
    `.execute(db);
    await sql`insert into engine_claude_sessions (session_id, account_id, engine_session_id, updated_at)
      values (${chat}, ${world.x.id}, ${conversation}, ${at()})`.execute(db);
    // The chat's next turn, as X: its relay saves it in the chat, and the duplicate read it in again.
    expect((await fetchJson('PATCH', `/v1/code/sessions/${chat}`, { claudeAccountId: world.x.id })).status).toBe(200);
    expect(await turn(chat, 'two')).toContain('echo: two (as acct-X)');
    const twoAgain = await save('two', startOf((await turnsOf(chat))[1]) + 500);
    // And one only the duplicate has (the reader took it while the chat's own run was cut off).
    const three = await save('three', Date.now() + 1_000);

    expect(await foldAdoptedDuplicates(services)).toBe(1);
    const turns = await turnsOf(chat);
    expect(turns.map((t) => t.turn.input)).toEqual(['one', 'two', wrapped('three')]);
    expect(turns[2]?.id).toBe(three);
    expect(turns[2]?.turn.sessionId).toBe(chat);
    // What the chat already had stays with the duplicate, which is closed.
    const left = (await turnsOf(duplicate.id)).map((t) => t.id);
    expect(left).toContain(history);
    expect(left).toContain(twoAgain);
    expect(left).not.toContain(three);
    expect(await sessionsOf(p2)).toEqual([`${chat}:idle`, `${duplicate.id}:closed`]);
    const ids = await q(sql<{ session_id: string; account_id: string }>`
      select session_id, account_id from engine_claude_sessions where engine_session_id = ${conversation}`);
    expect(ids.every((r) => r.session_id === chat)).toBe(true);
    expect(ids.map((r) => r.account_id).sort()).toEqual([world.x.id, world.y.id].sort());
    const files = await q(sql<{ session_id: string | null; origin: string }>`
      select session_id, origin from engine_claude_transcripts where engine_session_id = ${conversation}`);
    expect(files.length).toBe(2);
    expect(files.every((r) => r.session_id === chat && r.origin === 'app')).toBe(true);

    // Once: a second pass finds nothing, and the chat goes on in itself.
    expect(await foldAdoptedDuplicates(services)).toBe(0);
    expect((await turnsOf(chat)).map((t) => t.id)).toEqual(turns.map((t) => t.id));
    expect(await turn(chat, 'HISTORY')).toContain('history: one / two (as acct-X)');
    await sync(p2);
    expect(await sessionsOf(p2)).toEqual([`${chat}:idle`, `${duplicate.id}:closed`]);
  }, 120_000);
});
