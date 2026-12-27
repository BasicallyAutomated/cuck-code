/**
 * Proof (2026-11-20): a session of a project with a Claude account runs its turns on the
 * UNMODIFIED `claude` binary as that account, through the REAL server (its SQLite database, its routes, its sessions
 * service and ../engines/run.ts `startEngineRun`), with the scripted stand-in binary (../engines/testing/
 * stand-in-claude.ts) and no vendor key. The stand-in records the config folder it ran under, its pid and its times.
 *
 *   A  P1 → X: the turn runs on Claude Code as X (the stand-in signed in from X's folder, `CLAUDE_CONFIG_DIR` = X's),
 *      its text streams into the reply and is saved with the turn, "Runs on" says Claude Code (X), and the ledger row
 *      is the engine's REPORTED cost under X's label, not billed (a subscription)
 *   B  a permission prompt of the run is the session's card, answered through the session, and the run goes on
 *   C  this app's own tools reach the run over its own MCP server (`list_machines` is there and answers)
 *   D  P3 has no Claude account: the session runs on this app's agent (no `claude` run at all), as before
 *   E  P5 → W, never signed in: the turn fails saying W is signed out, and nothing ran on the API instead
 *   F  the per-project choice: P1 set to the app's agent runs there, and back on the account runs on X again
 *   G  AT THE SAME TIME: P1 (X), P2 (Y) and P6 (X again) each run a turn that holds 1.5 s, all started together:
 *      the three turns overlap in time, each in its own process, P2's under Y's folder only and P1's and P6's under
 *      X's folder only (two processes of one account, each its own run)
 *
 * Negative control: the same file on the base before this lane (93961221) fails A (the turn ran on the in-hub agent:
 * no `claude` run, no "echo") and G.
 */
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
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
import type {
  AiAccount,
  CodeProject,
  CodeSession,
  CodeSessionRunsOn,
  CursorPage,
  Message,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { CLAUDE_CODE_MODELS } from '../../../src/api/contract/index.ts';
import { MCP_TOOLS } from '../mcp/catalogue.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { GONE_FRESH_TEXT, REWOUND_FRESH_TEXT } from './on-claude-code.ts';

const TURN_MS = 30_000;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('a project’s sessions run on Claude Code as its Claude account', () => {
  let world: World;
  let base = '';
  let bin = '';
  const projects: Record<string, string> = {};
  let w: AiAccount;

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
  /** A new session; a Claude Code one only when the person switches it on (2026-11-24). */
  const newSession = async (project: string, claudeCode = true): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${projects[project] ?? ''}/sessions`, { toolHost: 'server' })
    ).id;
    if (claudeCode) await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const folderOf = async (account: AiAccount) =>
    (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, account.id)).config;
  const turnsIn = (configDir: string) => {
    const file = join(configDir, 'turns.jsonl');
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as {
            pid: number;
            configDir: string;
            account: string;
            cwd: string;
            start: number;
            end: number;
          },
      );
  };
  const ledgerOf = (sessionId: string) =>
    sql<{ account_label: string | null; reported_by: string | null; billed: number | boolean; feature: string }>`
      select account_label, reported_by, billed, feature from ai_ledger where session_id = ${sessionId}
    `
      .execute(world.t.handle.db)
      .then((result) => result.rows);

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-sessions-bin-')));
    const claude = await standInBinary(bin, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    projects['p1'] = world.projects.p1;
    projects['p2'] = world.projects.p2;
    projects['p3'] = world.projects.p3;
    const project = async (name: string) =>
      (await ok<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
    projects['p5'] = await project('P5');
    projects['p6'] = await project('P6');
    // W: a subscription nobody signed in (its folder holds no sign-in).
    w = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-W',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    await ok('PUT', `/v1/ai-claude-accounts/${projects['p5']}`, { accountId: w.id });
    // P6 runs as X too: one account, two projects.
    await ok('PUT', `/v1/ai-claude-accounts/${projects['p6']}`, { accountId: world.x.id });
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(bin, { recursive: true, force: true });
  });

  it('A: P1’s turn runs on Claude Code as X, into the session, billed to X', async () => {
    const sessionId = await newSession('p1');
    const reply = await finish(send(sessionId, 'hello there'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('echo: hello there (as acct-X)');
    const seen = JSON.parse(readFileSync(join(await folderOf(world.x), 'seen.json'), 'utf8')) as {
      configDir: string;
      signedInAs: string;
      promptTool: string;
    };
    expect(seen.configDir).toBe(await folderOf(world.x));
    expect(seen.signedInAs).toBe('acct-X');
    expect(seen.promptTool).toBe('mcp__gate__approve');
    // Saved with the turn (the page reads it back).
    const page = await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
    expect(page.data.some((m) => m.role === 'assistant' && m.content.includes('echo: hello there (as acct-X)'))).toBe(
      true,
    );
    const runsOn = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${sessionId}/runs-on`);
    // With the model Claude Code said it ran on (its init), so an alias or the default shows what it is (A5.94).
    expect(runsOn.engine).toEqual({
      kind: 'claude-code',
      account: { id: world.x.id, label: 'acct-X' },
      models: CLAUDE_CODE_MODELS,
      reportedModel: 'claude-stand-in',
    });
    const rows = await ledgerOf(sessionId);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({
      account_label: 'acct-X',
      reported_by: 'claude-code',
      feature: 'engine.claude-code',
    });
    expect(Boolean(rows[0]?.billed)).toBe(false);
  }, 60_000);

  it('B: the run’s permission prompt is the session’s card, answered there', async () => {
    const sessionId = await newSession('p1');
    const reply = send(sessionId, 'PERMISSION please');
    const pending = (): string | null => {
      for (const event of reply.events)
        if (
          event.type === 'message.part' &&
          event.part.type === 'permission_request' &&
          event.part.status === 'pending'
        )
          return event.part.id;
      return null;
    };
    let card = pending();
    for (let i = 0; i < 200 && card === null; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      card = pending();
    }
    expect(card).not.toBeNull();
    await ok('POST', `/v1/code/sessions/${sessionId}/permissions/${card ?? ''}`, { decision: 'allow_once' });
    await finish(reply);
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('done: removed build');
  }, 60_000);

  it('B2: a plan card carries the whole plan, and approving it moves the session from Plan to Ask', async () => {
    // 2026-11-28, live on the Studiovfx account: the plan was approved and carried out, but the session stayed in
    // Plan (the hook was dropped on the way to the relay), so the next message would plan again.
    const sessionId = await newSession('p1');
    await ok('PATCH', `/v1/code/sessions/${sessionId}`, { permissionMode: 'plan' });
    const reply = send(sessionId, 'EXITPLAN please');
    const pending = (): { id: string; plan?: string } | null => {
      for (const event of reply.events)
        if (
          event.type === 'message.part' &&
          event.part.type === 'permission_request' &&
          event.part.status === 'pending'
        )
          return event.part;
      return null;
    };
    let card = pending();
    for (let i = 0; i < 200 && card === null; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      card = pending();
    }
    expect(card?.plan).toContain('# Plan: tidy the build');
    await ok('POST', `/v1/code/sessions/${sessionId}/permissions/${card?.id ?? ''}`, { decision: 'allow_once' });
    await finish(reply);
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('plan approved');
    const session = await ok<{ permissionMode: string }>('GET', `/v1/code/sessions/${sessionId}`);
    expect(session.permissionMode).toBe('ask');
  }, 60_000);

  it('C: this app’s own tools reach the run through its MCP server', async () => {
    const sessionId = await newSession('p1');
    const reply = await finish(send(sessionId, 'TOOLS'));
    expect(errorOf(reply)).toBe('');
    // Every tool `/mcp` serves, in its order (./claude-tools.ts: 2026-11-20, one memory; 2026-11-22, everything
    // `/mcp` has), then this app's agent tools, the machines among them (./engine-run-tools.ts, 2026-11-22).
    const text = textOf(reply);
    expect(text).toContain(`tools: ${MCP_TOOLS.map((tool) => tool.name).join(',')},`);
    const names = (/^tools: ([^ ]+) \|/.exec(text)?.[1] ?? '').split(',');
    expect(names).toEqual(expect.arrayContaining(['list_machines', 'run_on_machine']));
    expect(text).toContain(' | list_machines: {"machines":');
  }, 60_000);

  it('D: a project with no Claude account runs on this app’s agent, as before', async () => {
    const sessionId = await newSession('p3');
    const before = turnsIn(await folderOf(world.x)).length + turnsIn(await folderOf(world.y)).length;
    const runsOn = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${sessionId}/runs-on`);
    expect(runsOn.engine).toEqual({ kind: 'agent' });
    const reply = await finish(send(sessionId, 'SLOW 10'));
    expect(textOf(reply)).not.toContain('slow: done');
    expect(turnsIn(await folderOf(world.x)).length + turnsIn(await folderOf(world.y)).length).toBe(before);
    expect((await ledgerOf(sessionId)).some((row) => row.reported_by === 'claude-code')).toBe(false);
  }, 60_000);

  it('E: a signed-out account says so, and nothing runs on the API instead', async () => {
    const sessionId = await newSession('p5');
    const reply = await finish(send(sessionId, 'hello'));
    expect(errorOf(reply)).toContain('acct-W is signed out of Claude Code');
    expect(errorOf(reply)).toContain('Nothing ran on the API instead');
    // Said in the reply as it streams, not only in the saved turn (2026-11-28: live it read as the general error).
    expect(textOf(reply)).toContain('acct-W is signed out of Claude Code');
    expect(await ledgerOf(sessionId)).toEqual([]);
  }, 60_000);

  it('F: a new session runs on the agent until the switch is on, and back when it is off', async () => {
    const sessionId = await newSession('p1', false);
    expect((await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${sessionId}/runs-on`)).engine).toEqual({
      kind: 'agent',
    });
    expect(textOf(await finish(send(sessionId, 'hello')))).not.toContain('echo:');
    const on = await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: null,
      claudeCode: true,
    });
    expect(on.engine.kind).toBe('claude-code');
    expect(textOf(await finish(send(sessionId, 'hello again')))).toContain('echo: hello again (as acct-X)');
    const off = await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: null,
      claudeCode: false,
    });
    expect(off.engine).toEqual({ kind: 'agent' });
    // A Qwen message on a Claude Code session runs natively too.
  }, 60_000);

  it('G: two projects on two accounts, and one account on two projects, run turns at the same time', async () => {
    const x = await folderOf(world.x);
    const y = await folderOf(world.y);
    const [s1, s2, s6] = await Promise.all([newSession('p1'), newSession('p2'), newSession('p6')]);
    const beforeX = turnsIn(x).length;
    const beforeY = turnsIn(y).length;
    const replies = [send(s1, 'SLOW 1500'), send(s2, 'SLOW 1500'), send(s6, 'SLOW 1500')];
    await Promise.all(replies.map(finish));
    for (const reply of replies) expect(errorOf(reply)).toBe('');
    expect(textOf(replies[0] as Reply)).toContain('slow: done (as acct-X)');
    expect(textOf(replies[1] as Reply)).toContain('slow: done (as acct-Y)');
    expect(textOf(replies[2] as Reply)).toContain('slow: done (as acct-X)');
    const onX = turnsIn(x).slice(beforeX);
    const onY = turnsIn(y).slice(beforeY);
    // X ran two turns (P1, P6), Y one (P2); each run only under its own account's folder.
    expect(onX.length).toBe(2);
    expect(onY.length).toBe(1);
    for (const turn of onX) expect(turn).toMatchObject({ configDir: x, account: 'acct-X' });
    for (const turn of onY) expect(turn).toMatchObject({ configDir: y, account: 'acct-Y' });
    // Three separate processes, in three project folders.
    const all = [...onX, ...onY];
    expect(new Set(all.map((turn) => turn.pid)).size).toBe(3);
    expect(new Set(all.map((turn) => turn.cwd)).size).toBe(3);
    // At the same time: every turn started before any of them ended.
    expect(Math.max(...all.map((turn) => turn.start))).toBeLessThan(Math.min(...all.map((turn) => turn.end)));
    // Each session's cost is on the ledger under its own account.
    expect((await ledgerOf(s2))[0]?.account_label).toBe('acct-Y');
    expect((await ledgerOf(s6))[0]?.account_label).toBe('acct-X');
  }, 60_000);

  it('J: a resume that first reports a stopped background task still answers the message', async () => {
    const sessionId = await newSession('p1');
    // Claude Code's notice of a task the last run's end stopped, then a result of no model turn (2026-11-28: the
    // turn ended on it, and the reply to the person's answers came back empty).
    writeFileSync(join(await folderOf(world.x), 'pending-notice'), '');
    const reply = await finish(send(sessionId, 'hello again'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('echo: hello again');
  }, 60_000);

  it('J2: a resume that first reports three stopped tasks (each a queued, echoed notice) still answers the message', async () => {
    const sessionId = await newSession('p1');
    // 2026-11-29: the second notice's empty result was taken for the answer, the engine was stopped, and the
    // person's message never reached it.
    writeFileSync(join(await folderOf(world.x), 'pending-notice'), '3');
    const reply = await finish(send(sessionId, 'hello after three'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('echo: hello after three');
  }, 60_000);

  it('J3: the same when the notices come as plain queued messages (origin task-notification, no echo)', async () => {
    const sessionId = await newSession('p1');
    // 2026-11-29, live: a resume after a usage limit stopped three workflows; each notice a plain queued message
    // answered by a result of no model turn. The turn ended in 3 s with no steps, the message unread.
    writeFileSync(join(await folderOf(world.x), 'pending-notice'), '4 plain');
    const reply = await finish(send(sessionId, 'hello after four'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('echo: hello after four');
  }, 60_000);

  it('J4: the same when the later notices reach only the transcript (stdout shows only their empty results)', async () => {
    const sessionId = await newSession('p1');
    // 2026-11-29, live: five workflows stopped by a restart; their notices were queued transcript-only, so only their
    // results of no model turn reached stdout, and the first ended the turn before the message was read.
    writeFileSync(join(await folderOf(world.x), 'pending-notice'), '5 silent');
    const reply = await finish(send(sessionId, 'hello after five'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('echo: hello after five');
  }, 60_000);

  it('K: a background agent of the run reports back within the same turn, which ends after it', async () => {
    const sessionId = await newSession('p1');
    const reply = await finish(send(sessionId, 'BACKGROUND 800'));
    expect(errorOf(reply)).toBe('');
    // Before: the turn ended at the first answer, and the process (with the agent) was stopped.
    expect(textOf(reply)).toContain('agent started');
    expect(textOf(reply)).toContain('agent done');
  }, 60_000);

  /** What the stand-in Claude Code was last started with, under an account's folder. */
  const seenIn = async (account: AiAccount) =>
    JSON.parse(readFileSync(join(await folderOf(account), 'seen.json'), 'utf8')) as {
      readonly settings: string | null;
      readonly pid: number;
    };
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('H: the session’s Ultracode reaches Claude Code’s arguments, and only when it is on', async () => {
    const off = await newSession('p1');
    expect(errorOf(await finish(send(off, 'hello')))).toBe('');
    // The run's settings carry its delivery hooks either way (2026-11-29, ../engines/claude-code.ts › deliveryHooks):
    // Ultracode is its own key in them, there only when the switch is on.
    const settingsOf = async (): Promise<Record<string, unknown>> =>
      JSON.parse((await seenIn(world.x)).settings ?? '{}') as Record<string, unknown>;
    expect(await settingsOf()).not.toHaveProperty('ultracode');
    const on = await newSession('p1');
    await ok('PATCH', `/v1/code/sessions/${on}/runs-on`, { peer: null, claudeCode: true, ultracode: true });
    expect(errorOf(await finish(send(on, 'hello')))).toBe('');
    // 2026-11-28: the run layer rebuilt the request without it, so the switch never reached `claude`.
    expect((await settingsOf())['ultracode']).toBe(true);
  }, 60_000);

  // 2026-12-13 (Chat One): the usage limit's answer came from a conversation of Claude Code's own, which then
  // replaced the chat's; the next reply carried that empty one and started from a summary. Negative control: before,
  // the chat's resume row named the limit's new session after this turn.
  it('I0: a turn the usage limit stopped never replaces the chat’s Claude Code conversation', async () => {
    const sessionId = await newSession('p1');
    await finish(send(sessionId, 'hello'));
    const resumeOf = async () =>
      (
        await sql<{ engine_session_id: string }>`select engine_session_id from engine_claude_sessions
          where session_id = ${sessionId} and account_id = ${world.x.id}`.execute(world.t.handle.db)
      ).rows[0]?.engine_session_id ?? null;
    const before = await resumeOf();
    expect(before).not.toBeNull();
    const folder = await folderOf(world.x);
    writeFileSync(join(folder, 'usage-limit'), String(Math.floor(Date.now() / 1000) + 7200));
    writeFileSync(join(folder, 'usage-limit-new-session'), '');
    try {
      const reply = await finish(send(sessionId, 'continue'));
      expect(errorOf(reply)).not.toBe('');
      expect(await resumeOf()).toBe(before);
    } finally {
      rmSync(join(folder, 'usage-limit'), { force: true });
      rmSync(join(folder, 'usage-limit-new-session'), { force: true });
      // The account is usable again for the next test (the stand-in's reset is two hours away).
      await sql`update ai_accounts set status = 'active', limited_until = null, limited_reason = null
        where id = ${world.x.id}`.execute(world.t.handle.db);
    }
  }, 60_000);

  // 2026-12-15: a new chat whose first turn hit the usage
  // limit came back as a second chat, from a terminal, titled with the turn's whole context. The limit's conversation
  // was dropped from the chat (I0), so the transcript reader knew its file as nobody's and took it for a terminal's.
  it('I1: a conversation the usage limit stopped never comes back as a chat of its own', async () => {
    const chatsOf = async (): Promise<number> =>
      Number(
        (
          await sql<{
            n: string;
          }>`select count(*) as n from agent_sessions where project_id = ${projects['p1'] ?? ''}`.execute(
            world.t.handle.db,
          )
        ).rows[0]?.n ?? 0,
      );
    const sessionId = await newSession('p1');
    const folder = await folderOf(world.x);
    writeFileSync(join(folder, 'usage-limit'), String(Math.floor(Date.now() / 1000) + 7200));
    try {
      expect(errorOf(await finish(send(sessionId, 'hello')))).not.toBe('');
    } finally {
      rmSync(join(folder, 'usage-limit'), { force: true });
      await sql`update ai_accounts set status = 'active', limited_until = null, limited_reason = null
        where id = ${world.x.id}`.execute(world.t.handle.db);
    }
    // Every transcript under the account, settled (the reader leaves a file written in the last moments for later).
    const past = new Date(Date.now() - 60_000);
    const projectsDir = join(folder, 'projects');
    for (const dir of readdirSync(projectsDir))
      for (const name of readdirSync(join(projectsDir, dir)))
        if (name.endsWith('.jsonl')) utimesSync(join(projectsDir, dir, name), past, past);
    const before = await chatsOf();
    await ok('POST', `/v1/code/projects/${projects['p1'] ?? ''}/claude-code-sessions/sync`, {});
    expect(await chatsOf()).toBe(before);
  }, 60_000);

  // 2026-12-15 (Sample-app): Claude Code had deleted the chat's
  // conversation as unused; the next turn resumed it anyway and failed ("the turn failed"), and the Resend after it said
  // the chat was rewound. Negative control: before, the run was started with --resume of the missing conversation.
  it('I2: a chat whose conversation file is gone starts fresh, and says why', async () => {
    const sessionId = await newSession('p1');
    expect(errorOf(await finish(send(sessionId, 'hello')))).toBe('');
    const before = (
      await sql<{ engine_session_id: string }>`select engine_session_id from engine_claude_sessions
        where session_id = ${sessionId} and account_id = ${world.x.id}`.execute(world.t.handle.db)
    ).rows[0]?.engine_session_id;
    expect(before).toBeDefined();
    const projectsDir = join(await folderOf(world.x), 'projects');
    for (const dir of readdirSync(projectsDir))
      rmSync(join(projectsDir, dir, `${before ?? ''}.jsonl`), { force: true });
    const reply = await finish(send(sessionId, 'continue'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain(GONE_FRESH_TEXT);
    expect(textOf(reply)).not.toContain(REWOUND_FRESH_TEXT);
    expect((await seenIn(world.x)) as unknown as { resume: string | null }).toMatchObject({ resume: null });
  }, 60_000);

  // Last: it leaves account X marked out until the stand-in's reset.
  it('I: a turn that hit the usage limit ends its Claude Code process with it', async () => {
    const limit = join(await folderOf(world.x), 'usage-limit');
    writeFileSync(limit, String(Math.floor(Date.now() / 1000) + 7200));
    try {
      const sessionId = await newSession('p1');
      const reply = await finish(send(sessionId, 'hello'));
      expect(errorOf(reply)).not.toBe('');
      const { pid } = await seenIn(world.x);
      // The real Claude Code waits on its input after a failed answer; the run must stop it, not leave it holding the
      // session (2026-11-28: one sat 23 minutes beside the next turn's run).
      const until = Date.now() + 10_000;
      while (alive(pid) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
      expect(alive(pid)).toBe(false);
    } finally {
      rmSync(limit, { force: true });
    }
  }, 60_000);
});
