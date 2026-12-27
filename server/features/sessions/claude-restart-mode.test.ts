/**
 * Proof (lane 6p's finding, 2026-12-08): a Claude Code run started again within the same turn (Claude Code refused to
 * resume the carried conversation under the chat's new account, or to fork the rewound one, so a fresh conversation
 * starts with the handoff) starts in the chat's CURRENT mode, not the one it had when the turn began. Through the REAL
 * server and the stand-in `claude` (../engines/testing/stand-in-claude.ts: `refuse-resume` in its config folder
 * refuses a `--resume`; `seen.json` holds the last run's `--permission-mode`), behind a gate that holds the first,
 * refused run until the test has switched the chat's mode.
 *
 * Negative control: before the fix the restarted run took the turn's starting mode (`default`, the chat's Ask).
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { freshConversationText } from './on-claude-code.ts';

const TURN_MS = 30_000;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('a Claude Code run started again within a turn takes the chat’s current mode', () => {
  let world: World;
  let base = '';
  let bin = '';
  /** Present while a `--resume` run waits at the gate. */
  let waiting = '';
  /** Created by the test: the run at the gate goes on. */
  let gate = '';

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
    return { events, done };
  };
  const ended = (reply: Reply): Promise<unknown> =>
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
  const errorOf = (reply: Reply) =>
    reply.events.flatMap((event) => (event.type === 'message.error' ? [event.error] : []))[0] ?? null;
  const configOf = async (account: { readonly id: string }): Promise<string> =>
    (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, account.id)).config;
  const seenAs = async (account: { readonly id: string }) =>
    JSON.parse(readFileSync(join(await configOf(account), 'seen.json'), 'utf8')) as {
      readonly mode: string | null;
      readonly resume: string | null;
    };

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-restart-mode-bin-')));
    const standIn = await standInBinary(bin, 'claude');
    waiting = join(bin, 'waiting');
    gate = join(bin, 'gate');
    // The `claude` the server runs: a `--resume` waits at the gate (a done marker the test creates), then the stand-in.
    const claude = join(bin, 'claude-gated');
    writeFileSync(
      claude,
      [
        '#!/bin/sh',
        'for arg in "$@"; do',
        `  if [ "$arg" = "--resume" ]; then touch '${waiting}'; while [ ! -f '${gate}' ]; do sleep 0.02; done; fi`,
        'done',
        `exec '${standIn}' "$@"`,
        '',
      ].join('\n'),
    );
    chmodSync(claude, 0o755);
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

  it('a carried conversation Claude Code refuses starts fresh in the mode the chat was switched to meanwhile', async () => {
    const chat = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${chat}/runs-on`, { peer: null, claudeCode: true });
    await ok('PATCH', `/v1/code/sessions/${chat}`, { permissionMode: 'ask' });
    const first = send(chat, 'eta seven');
    await ended(first);
    expect(textOf(first)).toContain('echo: eta seven (as acct-X)');

    // The chat moves to Y, which refuses to resume X's conversation: the turn's first run is refused.
    writeFileSync(join(await configOf(world.y), 'refuse-resume'), '');
    await ok('PATCH', `/v1/code/sessions/${chat}`, { claudeAccountId: world.y.id });
    const second = send(chat, 'HISTORY');
    await until('the refused run at the gate', () => existsSync(waiting));
    expect((await seenAs(world.x)).mode).toBe('default');
    // The person switches the chat to Auto-edit while that run is held.
    await ok('PATCH', `/v1/code/sessions/${chat}`, { permissionMode: 'acceptEdits' });
    writeFileSync(gate, '');
    await ended(second);
    expect(errorOf(second)).toBeNull();
    expect(textOf(second)).toContain(freshConversationText('acct-Y'));
    const restarted = await seenAs(world.y);
    expect(restarted.resume).toBeNull();
    expect(restarted.mode).toBe('acceptEdits');
  }, 120_000);
});
