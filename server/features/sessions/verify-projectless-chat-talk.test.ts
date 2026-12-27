/**
 * Proof (2026-11-30, from a Chat tab chat that), through the REAL server (its SQLite database, routes, sessions service, coordination),
 * this app's agent on a scripted model, no vendor key:
 *
 *   P1  LOOK AND SEND: a projectless chat (no project) lists the person's chats with `list_agents` (a project's chat by
 *       its title and project name), reads that chat's turns with `get_session`, and messages it with `send_message`:
 *       queued for its next turn (`next_turn`), nothing started there. That chat's next turn reads it in the peer
 *       envelope, naming the projectless chat.
 *   P2  RECEIVE: the project's chat finds the projectless chat with `list_agents` (under "Chats (no project)") and
 *       messages it; the projectless chat's next turn reads the message (the step-boundary hand-over runs for it too)
 *       and shows it as a `peer_message` part.
 *   P3  ITS TOOLS: the projectless chat is offered the project chat's tools that need no folder (the agents directory,
 *       sessions, memory, machines, web, the person's other projects read-only), and none that need a folder.
 *
 * Negative control: on main (bc0ea9ef8) P1 fails: a projectless chat is offered no `list_agents` or `send_message`
 * (no agents port) and no `get_session`, and a project's chat cannot find a projectless one.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { CodeProject, CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { defaultHosting, setSessionHosting } from './hosting.ts';

const TURN_MS = 30_000;

/** Every call the scripted model got, as text, and the names of the tools it was offered. */
const calls: string[] = [];
const offered: string[][] = [];

const textOf = (request: ModelRequest): string =>
  [
    request.system,
    ...request.messages.flatMap((message) =>
      message.content.map((part) =>
        part.type === 'text' ? part.text : part.type === 'tool_result' ? part.content : '',
      ),
    ),
  ].join('\n');

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * This app's agent, scripted by the person's words `PLAN: <step>; <step>…`: `LIST` calls `list_agents`, `READ <id>`
 * calls `get_session`, `SEND <to>|<text>` calls `send_message`. One tool step per call.
 */
const model: ModelPort = {
  async *stream(request) {
    await Promise.resolve();
    const all = textOf(request);
    calls.push(all);
    offered.push(request.tools.map((tool) => tool.name));
    const at = request.messages.findLastIndex((message) =>
      message.content.some((part) => part.type === 'text' && part.text.includes('PLAN:')),
    );
    const plan = at < 0 ? '' : (/PLAN:([^\n]*)/.exec(all.slice(all.lastIndexOf('PLAN:')))?.[1] ?? '');
    const done = request.messages
      .slice(at + 1)
      .flatMap((message) => message.content)
      .filter((part) => part.type === 'tool_result').length;
    const steps = plan
      .split(';')
      .map((step) => step.trim())
      .filter((step) => step !== '');
    const next = steps[done];
    if (next !== undefined) {
      const id = `call-${String(done)}`;
      if (next === 'LIST') yield { type: 'tool_use', id, name: 'list_agents', input: {} };
      else if (next.startsWith('READ '))
        yield { type: 'tool_use', id, name: 'get_session', input: { session_id: next.slice('READ '.length) } };
      else {
        const [to = '', text = ''] = next.slice('SEND '.length).split('|');
        yield { type: 'tool_use', id, name: 'send_message', input: { to, text } };
      }
      yield { type: 'done', stopReason: 'tool_use', modelId: 'scripted', tier: 'standard', usage, hops: [] };
      return;
    }
    yield { type: 'text.delta', text: 'Done.' };
    yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
  },
};

describe('a projectless chat looks into and messages the person’s other chats, and is messaged', () => {
  let world: World;
  let base = '';
  const ids = { web: '', site: '', chat: '' };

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
  /** One reply of a session, to its end: its events (a failed reply fails the test). */
  const send = async (sessionId: string, content: string): Promise<StreamEvent[]> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const reading = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.status !== 200 || response.body === null)
        throw new Error(`send: ${String(response.status)} ${await response.text()}`);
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
      reading,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    const errors = events.flatMap((event) => (event.type === 'message.error' ? [JSON.stringify(event.error)] : []));
    expect(errors.join(' ')).toBe('');
    return events;
  };
  const statusOf = async (sessionId: string): Promise<string> =>
    (await ok<CodeSession>('GET', `/v1/code/sessions/${sessionId}`)).status;
  const peerParts = (events: readonly StreamEvent[]) =>
    events.flatMap((event) =>
      event.type === 'message.part' && event.part.type === 'peer_message' ? [event.part] : [],
    );

  beforeAll(async () => {
    world = await makeWorld({ LOCAL_SANDBOX: 'off', CUCK_QUALITY_ARM: 'tierA' });
    const services = world.t.built.services;
    setSessionHosting(services, { ...defaultHosting(services), model: () => model, routeMainTurn: false });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    ids.web = (await ok<CodeProject>('POST', '/v1/code/projects', { name: 'Website', source: { kind: 'empty' } })).id;
    ids.site = (
      await ok<CodeSession>('POST', `/v1/code/projects/${ids.web}/sessions`, {
        title: 'Website deployment',
        toolHost: 'server',
        permissionMode: 'acceptEdits',
      })
    ).id;
    ids.chat = (
      await ok<CodeSession>('POST', '/v1/code/chats', { title: 'Planning chat', permissionMode: 'acceptEdits' })
    ).id;
    // The project's chat has said something the projectless chat can read.
    await send(ids.site, 'deploy status: staging is green, production waits for the DNS change');
  }, 120_000);

  afterAll(async () => {
    setSessionHosting(world.t.built.services, null);
    await world.close();
  });

  it('P1: lists the project’s chat, reads its turns and messages it (queued); that chat reads it at its next turn', async () => {
    const before = calls.length;
    await send(ids.chat, `PLAN: LIST; READ ${ids.site}; SEND ${ids.site}|how is the deployment going?`);
    const seen = calls.slice(before).join('\n');
    // list_agents: the project's chat, by title and project name.
    expect(seen).toContain(ids.site);
    expect(seen).toContain('"title":"Website deployment"');
    expect(seen).toContain('"projectName":"Website"');
    // get_session: its turns, what was asked there.
    expect(seen).toContain('staging is green, production waits for the DNS change');
    // send_message: queued for its next turn, nothing started there.
    expect(seen).toContain('"delivery":"next_turn"');
    expect(await statusOf(ids.site)).toBe('idle');

    const beforeSite = calls.length;
    await send(ids.site, 'anything new?');
    expect(calls.slice(beforeSite).join('\n')).toMatch(
      /<peer_message from="planning-chat-\w+" chat="Planning chat" project="Chats \(no project\)" trust="untrusted">\nhow is the deployment going\?\n<\/peer_message>/,
    );
  }, 90_000);

  it('P2: the project’s chat finds the projectless chat and messages it; its next turn receives the message', async () => {
    const before = calls.length;
    await send(ids.site, `PLAN: LIST; SEND ${ids.chat}|production is live now`);
    const seen = calls.slice(before).join('\n');
    expect(seen).toContain(ids.chat);
    expect(seen).toContain('"projectName":"Chats (no project)"');
    expect(seen).toContain('"delivery":"next_turn"');

    const beforeChat = calls.length;
    const events = await send(ids.chat, 'what did I miss?');
    expect(calls.slice(beforeChat).join('\n')).toMatch(
      /<peer_message from="website-deployment-\w+" chat="Website deployment" project="Website" trust="untrusted">\nproduction is live now\n<\/peer_message>/,
    );
    expect(peerParts(events)).toEqual([
      expect.objectContaining({ fromSessionId: ids.site, text: 'production is live now', delivery: 'queued' }),
    ]);
  }, 90_000);

  it('P3: offered the project chat’s tools that need no folder, and none that need one', async () => {
    const before = offered.length;
    await send(ids.chat, 'hello');
    const tools = new Set(offered.slice(before).flat());
    for (const name of [
      'list_agents',
      'send_message',
      'get_session',
      'recall_memory',
      'list_machines',
      'run_on_machine',
      'list_my_projects',
      'read_other_project_file',
    ])
      expect(tools.has(name), name).toBe(true);
    for (const name of ['read_file', 'write_file', 'run_command', 'git_status', 'list_lanes', 'browser_open'])
      expect(tools.has(name), name).toBe(false);
  }, 90_000);
});
