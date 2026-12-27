/**
 * Proof (2026-12-07, in chat: a Claude Code subagent may run on another Claude account the person already linked):
 * `start_subagent`'s `claudeCode.account`, through the REAL server (its database, routes, sessions, crews and
 * ./crew-on-claude-code.ts) from a Claude Code session on P1 (the scripted stand-in `claude`,
 * ../engines/testing/stand-in-claude.ts, whose run starts a worker with `CREW <json>` and says `(as <account>)`). P1's
 * account is X; the person also linked Y; the organisation has an OpenAI-compatible key K. No vendor key, no real binary.
 *
 *   1 NAMED     `account: "ACCT-y"` (any case) runs the worker as Y: the start answers Y, the worker's run is Y's
 *   2 BY ID     Y's id does the same
 *   3 REFUSED   an account the person may not use for Claude Code (K) or never linked is refused with the list of their
 *               linked Claude accounts, and no worker starts (nothing runs as X instead)
 *   4 NONE      no account: the project's account X, exactly as before
 *
 * Negative control: 1 and 2 on the code before this change run the worker as X (the account is dropped), and 3 starts
 * it as X.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, StreamEvent, SubagentList } from '../../../src/api/contract/index.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';

const TURN_MS = 60_000;

describe('a Claude Code subagent on a linked account its parent names', () => {
  let world: World;
  let base = '';
  let bin = '';

  const api = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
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
  /** One reply's streamed text (the stand-in's `crew: <start's answer> | <wait's answer>`). */
  const reply = async (sessionId: string, content: string): Promise<string> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const finished = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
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
      finished,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  };
  /** A new Claude Code session on P1 (account X). */
  const newSession = async (): Promise<string> => {
    const id = (
      await api<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await api('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const crew = (claudeCode: Record<string, unknown>) =>
    `CREW ${JSON.stringify({ role: 'coder', title: 'greeter', task: 'say hello', claudeCode })}`;
  const cards = async (sessionId: string) =>
    (await api<SubagentList>('GET', `/v1/code/sessions/${sessionId}/subagents`)).data;

  beforeAll(async () => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), 'claude-subagent-account-bin-')));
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

  it('1: a linked account named in any case runs the worker as it', async () => {
    const session = await newSession();
    const text = await reply(session, crew({ model: 'haiku', effort: 'low', account: 'ACCT-y' }));
    expect(text).toContain('"claudeCode":{"model":"haiku","effort":"low","account":"acct-Y"}');
    expect(text).toContain('"billing":"subscription"');
    expect(text).toContain('(as acct-Y)');
    expect(text).not.toContain('(as acct-X)');
  }, 120_000);

  it('2: named by its id, the same', async () => {
    const session = await newSession();
    const text = await reply(session, crew({ model: 'sonnet', effort: 'medium', account: world.y.id }));
    expect(text).toContain('"account":"acct-Y"');
    expect(text).toContain('(as acct-Y)');
    expect(text).not.toContain('(as acct-X)');
  }, 120_000);

  it('3: an account the person may not use, or never linked, is refused with their linked accounts', async () => {
    for (const account of ['acct-K', world.key.id, 'acct-Q']) {
      const session = await newSession();
      const text = await reply(session, crew({ model: 'haiku', effort: 'low', account }));
      expect(text).toContain(`"${account}" is not a Claude account you linked and may use in this project`);
      expect(text).toContain('Yours: "acct-X", "acct-Y".');
      expect(text).toContain('| no subagent');
      expect(text).not.toContain('(as acct-');
      expect(await cards(session)).toEqual([]);
    }
  }, 180_000);

  it('4: no account named: the project’s account, as before', async () => {
    const session = await newSession();
    const text = await reply(session, crew({ model: 'haiku', effort: 'low' }));
    expect(text).toContain('"claudeCode":{"model":"haiku","effort":"low","account":"acct-X"}');
    expect(text).toContain('(as acct-X)');
    expect(text).not.toContain('(as acct-Y)');
  }, 120_000);
});
