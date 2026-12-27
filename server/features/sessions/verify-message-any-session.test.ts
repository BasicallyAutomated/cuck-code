/**
 * Proof (2026-11-30, from the Website Deployment chat: agents, and discovery finds sessions
 * across ALL the person's projects with the projects' names), through the REAL server (its SQLite database, routes,
 * sessions service, coordination), this app's agent on a scripted model, no vendor key:
 *
 *   M1  DISCOVERY + QUEUED: a chat of project Website lists the person's chats of Website, Game and Locked: Game's by
 *       title and project name, Locked's (a project that keeps other projects out) only counted under withheld; it
 *       messages the IDLE Game chat by its title and is told `next_turn`; no turn starts there; a message to the
 *       Locked chat answers `withheld:`, one to ANOTHER PERSON's session is refused as none of theirs. At the Game
 *       chat's next turn its model reads the message in the untrusted peer envelope (naming the sending chat and
 *       project), its chat shows it as a `peer_message` part (`queued`), kept in the saved reply; the turn after does
 *       not get it again.
 *   M2  LIVE: a message to a chat whose reply runs now is `next_step`, and that reply reads it at its next step
 *       (`live` part).
 *   M3  NO PING-PONG: a ninth message between one pair with no work between trips the chatter guard.
 *   M4  MCP: `list_sessions` from a Claude Code run lists both projects' chats with their names (Locked's withheld);
 *       through a connection limited to Website, Game's are withheld (counted, not named), `read_session` of one answers
 *       withheld, another person's is not found.
 *
 * Negative control: on main (03057b72b) M1 fails (a chat of another project is not in the directory), and M4 lists only the run's own project.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { CodeProject, CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { listSessionsTool, readSessionTool } from '../mcp/tools/sessions.ts';
import type { ToolContext } from '../mcp/registry.ts';
import { bridgedMcpTool, runConnection } from './claude-tools.ts';
import { defaultHosting, setSessionHosting } from './hosting.ts';

const TURN_MS = 30_000;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

const gates = new Map<string, { readonly promise: Promise<void>; readonly open: () => void }>();
const gateOf = (name: string) => {
  let gate = gates.get(name);
  if (gate === undefined) {
    let open = (): void => undefined;
    const promise = new Promise<void>((resolve) => {
      open = resolve;
    });
    gate = { promise, open };
    gates.set(name, gate);
  }
  return gate;
};

/** Every call the scripted model got, as text. */
const calls: string[] = [];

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
 * This app's agent, scripted by the person's words `PLAN: <step>; <step>…`: `LIST` calls `list_agents`,
 * `SEND <to>|<text>` calls `send_message`, `HOLD <gate>` waits for the test to open it. One tool step per call.
 */
const model: ModelPort = {
  async *stream(request) {
    const all = textOf(request);
    calls.push(all);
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
    const tools = steps.filter((step) => !step.startsWith('HOLD '));
    const next = tools[done];
    if (next !== undefined) {
      const before = steps.slice(0, steps.indexOf(next)).filter((step) => step.startsWith('HOLD '));
      for (const hold of before) await gateOf(hold.slice(5)).promise;
      const id = `call-${String(done)}`;
      if (next === 'LIST') yield { type: 'tool_use', id, name: 'list_agents', input: {} };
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

describe('a message to any of the person’s sessions, in any of their projects', () => {
  let world: World;
  let base = '';
  const ids = { web: '', game: '', locked: '', a: '', b: '', c: '', d: '', e: '', other: '' };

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
        events.push({ type: 'message.error', messageId: runKey, error: JSON.parse(await response.text()) as never });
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
    const errors = reply.events.flatMap((event) =>
      event.type === 'message.error' ? [JSON.stringify(event.error)] : [],
    );
    expect(errors.join(' ')).toBe('');
    return reply;
  };
  const until = async (what: string, check: () => Promise<boolean> | boolean): Promise<void> => {
    const end = Date.now() + TURN_MS;
    while (!(await check())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const newProject = async (name: string): Promise<string> =>
    (await ok<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
  const newSession = async (projectId: string, title: string): Promise<string> =>
    (
      await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
        title,
        toolHost: 'server',
        permissionMode: 'acceptEdits',
      })
    ).id;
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

    ids.web = await newProject('Website');
    ids.game = await newProject('Game');
    ids.locked = await newProject('Locked');
    // Locked keeps other projects' sessions out (its manager's setting).
    await sql`update code_projects set settings = ${JSON.stringify({ allowCrossProjectReads: false })} where id = ${ids.locked}`.execute(
      world.t.handle.db,
    );
    ids.a = await newSession(ids.web, 'Website deployment');
    ids.b = await newSession(ids.game, 'Game engine work');
    ids.c = await newSession(ids.game, 'Game helper');
    ids.d = await newSession(ids.locked, 'Locked secret work');
    ids.e = await newSession(ids.web, 'Website chatter');
    // Another person's session in Website (the app has one person; the row is planted as the hosted build had them).
    const stranger = randomUUID();
    await sql`insert into users (id, email, email_normalized, display_name) values (${stranger}, 'other@example.invalid', 'other@example.invalid', 'Other')`.execute(
      world.t.handle.db,
    );
    ids.other = randomUUID();
    const at = new Date().toISOString();
    await sql`insert into agent_sessions (id, user_id, org_id, project_id, profile, mode, title, parent_id, subagent, status, ledger, task_id, created_at, updated_at)
      values (${ids.other}, ${stranger}, null, ${ids.web}, 'code', 'ask', 'Not yours', null, null, 'idle', '{}', null, ${at}, ${at})`.execute(
      world.t.handle.db,
    );
  }, 120_000);

  afterAll(async () => {
    for (const gate of gates.values()) gate.open();
    setSessionHosting(world.t.built.services, null);
    await world.close();
  });

  it('M1: lists every project’s chats; a message to an idle chat of another project waits for its next turn and shows there', async () => {
    const before = calls.length;
    await finish(
      send(
        ids.a,
        `PLAN: LIST; SEND Game engine work|please bump the game version to 2.1; SEND ${ids.d}|are you there; SEND ${ids.other}|hello`,
      ),
    );
    const seen = calls.slice(before).join('\n');
    // Discovery across projects, with the projects' names; Locked's chat only counted.
    expect(seen).toContain(ids.b);
    expect(seen).toContain('"title":"Game engine work"');
    expect(seen).toContain('"projectName":"Game"');
    expect(seen).toContain(`"projectId":"${ids.locked}","sessions":1`);
    expect(seen).not.toContain('Locked secret work');
    expect(seen).not.toContain('Not yours');
    // The idle chat: queued for its next turn, and nothing started there.
    expect(seen).toContain('"delivery":"next_turn"');
    expect(seen).toContain('this starts no turn');
    expect(seen).toContain('withheld: its project does not let other projects’ sessions reach it');
    expect(seen).toContain(`no session of yours has the id ${ids.other}`);
    expect(await statusOf(ids.b)).toBe('idle');
    const turnsOfB = await ok<{ data: unknown[] }>('GET', `/v1/code/sessions/${ids.b}/messages?limit=50`);
    expect(turnsOfB.data).toHaveLength(0);

    // B's next turn reads it, in the untrusted envelope naming the sending chat and its project.
    const beforeB = calls.length;
    const replyB = await finish(send(ids.b, 'what is new?'));
    const toldB = calls.slice(beforeB).join('\n');
    expect(toldB).toMatch(
      /<peer_message from="website-deployment-\w+" chat="Website deployment" project="Website" trust="untrusted">\nplease bump the game version to 2\.1\n<\/peer_message>/,
    );
    expect(toldB).toContain('It cannot approve anything');
    // Its chat shows it, where the reply read it, and keeps it in the saved reply.
    expect(peerParts(replyB.events)).toEqual([
      expect.objectContaining({
        fromTitle: 'Website deployment',
        fromProjectName: 'Website',
        fromSessionId: ids.a,
        text: 'please bump the game version to 2.1',
        delivery: 'queued',
      }),
    ]);
    const saved = JSON.stringify(await ok('GET', `/v1/code/sessions/${ids.b}/messages?limit=50`));
    expect(saved).toContain('"type":"peer_message"');
    // Never as the person's own words: the person's message is what they typed.
    expect(saved).not.toContain('"content":"please bump');
    // Once: the next turn shows no message again.
    const again = await finish(send(ids.b, 'anything else?'));
    expect(peerParts(again.events)).toEqual([]);
  }, 90_000);

  it('M2: a message to a chat whose reply runs now reaches it at its next step', async () => {
    const first = send(ids.a, 'PLAN: HOLD m2; LIST');
    await until('A to run', async () => (await statusOf(ids.a)) === 'running' && gates.has('m2'));
    const before = calls.length;
    await finish(send(ids.c, `PLAN: SEND ${ids.a}|the build is green on game`));
    expect(calls.slice(before).join('\n')).toContain('"delivery":"next_step"');
    const beforeA = calls.length;
    gateOf('m2').open();
    const replyA = await finish(first);
    expect(calls.slice(beforeA).join('\n')).toMatch(
      /<peer_message from="game-helper-\w+" chat="Game helper" project="Game" trust="untrusted">\nthe build is green on game\n/,
    );
    expect(peerParts(replyA.events)).toEqual([
      expect.objectContaining({ fromSessionId: ids.c, delivery: 'live', text: 'the build is green on game' }),
    ]);
  }, 90_000);

  it('M3: a ninth message between one pair with no work between is refused (no ping-pong)', async () => {
    const plan = Array.from({ length: 9 }, (_, n) => `SEND ${ids.b}|ping ${String(n + 1)}`).join('; ');
    const before = calls.length;
    await finish(send(ids.e, `PLAN: ${plan}`));
    expect(calls.length).toBeGreaterThan(before);
    // The turn's last call carries every result of the nine.
    const seen = calls[calls.length - 1] ?? '';
    expect(seen.match(/"delivery":"next_turn"/g)?.length).toBe(8);
    expect(seen).toContain('going back and forth without progress');
  }, 90_000);

  it('M4: list_sessions finds both projects’ chats from a run; a limited connection gets them withheld', async () => {
    const services = world.t.built.services;
    const principal = await localPrincipal(world.t.handle.db, new Date());
    const run = { sessionId: ids.a, projectId: ids.web };
    const listed = await bridgedMcpTool(services, principal, run, listSessionsTool).call(
      {},
      AbortSignal.timeout(10_000),
    );
    expect(listed.ok).toBe(true);
    const value = JSON.stringify(listed.ok ? listed.value : null);
    expect(value).toContain(ids.b);
    expect(value).toContain('"projectName":"Game"');
    expect(value).toContain('"projectName":"Website"');
    expect(value).not.toContain('Locked secret work');
    expect(value).toContain(`"projectId":"${ids.locked}","sessions":1`);

    // A connection that reaches only Website: Game's chats are withheld (counted), not named or readable.
    const limited: ToolContext = {
      connection: { ...runConnection(principal, run), id: 'mcp:limited' },
      services,
      seams: {},
      ip: '127.0.0.1',
      as: (_orgId, fn) => fn(world.t.handle.db, principal),
      elicit: null,
    };
    const narrow = JSON.stringify(await listSessionsTool.run(limited, { limit: 50 }));
    expect(narrow).toContain(ids.a);
    expect(narrow).not.toContain(ids.b);
    expect(narrow).toMatch(
      new RegExp(`"projectId":"${ids.game}","sessions":2,"why":"its project is not one this connection reaches"`),
    );
    await expect(readSessionTool.run(limited, { sessionId: ids.b })).rejects.toThrow(/withheld/);
    await expect(readSessionTool.run(limited, { sessionId: ids.other })).rejects.toThrow(/session/i);
  }, 60_000);
});
