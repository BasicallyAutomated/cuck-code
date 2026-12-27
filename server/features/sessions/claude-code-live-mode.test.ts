/**
 * Proof (2026-12-01, chat "Chat Two" on Claude Code): its reply started with `--permission-mode plan`; the
 * person approved the plan, the gate answered a bare allow, so Claude Code fell to its `default` mode, and this app
 * moved the chat to Ask; the chat was then switched to Auto, which only the NEXT reply would have taken. Every Edit,
 * `ls` and `remember` of that reply came back as a card. Through the REAL server and the stand-in `claude`
 * (../engines/testing/stand-in-claude.ts: it notes each `set_permission_mode` control request in `modes.jsonl` and the
 * prompt tool's answer to its plan in `plan-answers.jsonl`):
 *
 *   A  the chat's mode switched while a reply runs reaches the running `claude` at once (`set_permission_mode`)
 *   B  a chat put in Plan from Auto-edit: the approved plan's answer sets Claude Code back to `acceptEdits`
 *      (`updatedPermissions` setMode, destination session), and the chat goes back to Auto-edit, not Ask
 *
 * Negative control: on main, A times out with no `modes.jsonl` line, and B's answer has no `updatedPermissions` and
 * the chat ends in Ask.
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

const TURN_MS = 30_000;

interface Reply {
  readonly runKey: string;
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('a Claude Code chat’s mode reaches its running claude', () => {
  let world: World;
  let base = '';
  let bin = '';
  let folder = '';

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
  const finish = (reply: Reply): Promise<unknown> =>
    Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
  const until = async (what: string, check: () => boolean): Promise<void> => {
    const deadline = Date.now() + 15_000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const textOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const linesOf = (name: string): unknown[] => {
    const file = join(folder, name);
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as unknown);
  };
  const newSession = async (mode: string): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    await ok('PATCH', `/v1/code/sessions/${id}`, { permissionMode: mode });
    return id;
  };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-live-mode-bin-')));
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

  it('A: a switch while a reply runs is sent to the running claude at once (set_permission_mode)', async () => {
    rmSync(join(folder, 'modes.jsonl'), { force: true });
    const sessionId = await newSession('ask');
    const reply = send(sessionId, 'STEPS 3 600');
    await until('a tool call', () =>
      reply.events.some((event) => event.type === 'message.part' && event.part.type === 'tool_call'),
    );
    await ok('PATCH', `/v1/code/sessions/${sessionId}`, { permissionMode: 'acceptEdits' });
    await until('the set_permission_mode request', () => linesOf('modes.jsonl').length > 0);
    // Taken while the answer was under way, in Claude Code's own name for the mode.
    expect(linesOf('modes.jsonl')).toEqual([{ mode: 'acceptEdits', answering: true }]);
    await finish(reply);
    expect(textOf(reply)).toContain('steps: 3 done');
  }, 60_000);

  it('B: an approved plan sets Claude Code back to the mode the chat had before Plan, and the chat too', async () => {
    rmSync(join(folder, 'plan-answers.jsonl'), { force: true });
    const sessionId = await newSession('acceptEdits');
    await ok('PATCH', `/v1/code/sessions/${sessionId}`, { permissionMode: 'plan' });
    const reply = send(sessionId, 'EXITPLAN please');
    const pending = (): { id: string } | null => {
      for (const event of reply.events)
        if (
          event.type === 'message.part' &&
          event.part.type === 'permission_request' &&
          event.part.status === 'pending'
        )
          return event.part;
      return null;
    };
    await until('the plan card', () => pending() !== null);
    await ok('POST', `/v1/code/sessions/${sessionId}/permissions/${pending()?.id ?? ''}`, { decision: 'allow_once' });
    await finish(reply);
    expect(textOf(reply)).toContain('plan approved');
    expect(linesOf('plan-answers.jsonl')).toEqual([
      {
        behavior: 'allow',
        updatedInput: { plan: '# Plan: tidy the build\n1. Remove the build folder' },
        updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
      },
    ]);
    const session = await ok<{ permissionMode: string }>('GET', `/v1/code/sessions/${sessionId}`);
    expect(session.permissionMode).toBe('acceptEdits');
  }, 60_000);
});
