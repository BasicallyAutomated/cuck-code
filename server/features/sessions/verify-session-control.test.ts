/**
 * Proof (2026-12-05, backlog chat-full-control-of-other-sessions): a chat controls its person's OTHER sessions
 * (wake with a message, read, start, stop) and its own subagents, never another agent's, through the REAL server (its
 * SQLite database, routes, sessions service, work queue), this app's agent on a scripted model, no vendor key:
 *
 *   C1  WAKE: a message with `wake: true` to an IDLE chat of another project queues a turn of it through the work
 *       queue; that turn runs as the person, its input names the chat that woke it, its model reads the message in
 *       the untrusted peer envelope, and its chat shows the message as a `peer_message` part. Plan mode refuses a wake.
 *   C2  READ: `read_session` of another project's chat by its title answers its last saved turns (what each was asked,
 *       the model's words), Plan mode included; a closed chat reads by its id.
 *   C3  START: `start_session` makes a new chat in another project, in the caller's mode, and its first turn runs
 *       through the work queue with the brief, its input naming the chat that started it.
 *   C4  STOP: `stop_session` stops another chat's running reply; that chat shows who stopped it (and its session
 *       stays, idle, with its saved turns); a chat that runs nothing is told so.
 *   C5  TREES: a chat reads its own subagent, but ANOTHER chat's subagent (or that one's nested worker) is refused on
 *       the server for every verb (send, wake, read, stop) and for the MCP `read_session` of a session's run, the
 *       refusal naming the parent to ask instead.
 *
 * Negative control: before this change `send_message` had no `wake` (the idle chat ran no turn), and this app's agent
 * had no `read_session`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { CodeProject, CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { readSessionTool } from '../mcp/tools/sessions.ts';
import { bridgedMcpTool } from './claude-tools.ts';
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

/** Every call the scripted model got, as text, with the session it was for. */
const calls: { readonly session: string; readonly text: string }[] = [];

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

/** One scripted step as the tool call it makes. */
function callOf(step: string): { readonly name: string; readonly input: Record<string, unknown> } {
  const [verb = '', ...rest] = step.split(' ');
  const args = rest.join(' ').split('|');
  switch (verb) {
    case 'LIST':
      return { name: 'list_agents', input: {} };
    case 'SEND':
      return { name: 'send_message', input: { to: args[0], text: args[1] } };
    case 'WAKE':
      return { name: 'send_message', input: { to: args[0], text: args[1], wake: true } };
    case 'READ':
      return { name: 'read_session', input: { session: args[0], turns: 5 } };
    case 'START':
      return { name: 'start_session', input: { project: args[0], title: args[1], brief: args[2] } };
    case 'STOP':
      return { name: 'stop_session', input: { session: args[0] } };
    default:
      throw new Error(`no scripted step ${step}`);
  }
}

/**
 * This app's agent, scripted by the person's words `PLAN: <step>; <step>…` (see `callOf`; `HOLD <gate>` waits for the
 * test to open it). One tool step per call. A turn with no plan answers "Done."
 */
const model: ModelPort = {
  async *stream(request) {
    const all = textOf(request);
    calls.push({ session: 'sessionId' in request.ledger ? request.ledger.sessionId : '', text: all });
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
      yield { type: 'tool_use', id: `call-${String(done)}`, ...callOf(next) };
      yield { type: 'done', stopReason: 'tool_use', modelId: 'scripted', tier: 'standard', usage, hops: [] };
      return;
    }
    const hold = steps.find((step) => step.startsWith('HOLD '));
    if (hold !== undefined && tools.length === 0) await gateOf(hold.slice(5)).promise;
    yield { type: 'text.delta', text: 'Done.' };
    yield { type: 'done', stopReason: 'end_turn', modelId: 'scripted', tier: 'standard', usage, hops: [] };
  },
};

describe('a chat controls its person’s other sessions', () => {
  let world: World;
  let base = '';
  const ids = { web: '', game: '', a: '', b: '', planner: '', lead: '', manual: '' };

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
  const newSession = async (projectId: string, title: string, permissionMode = 'acceptEdits'): Promise<string> =>
    (
      await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
        title,
        toolHost: 'server',
        permissionMode,
      })
    ).id;
  const statusOf = async (sessionId: string): Promise<string> =>
    (await ok<CodeSession>('GET', `/v1/code/sessions/${sessionId}`)).status;
  const savedOf = async (sessionId: string): Promise<string> =>
    JSON.stringify(await ok('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`));
  /** The person allows the next card an agent asks (the approvals center); answers the card as text. */
  const approveNext = async (): Promise<string> => {
    let card: { readonly id: string; readonly argsHash: string } | undefined;
    await until('a card to approve', async () => {
      [card] = (
        await ok<{ data: { id: string; argsHash: string }[] }>(
          'GET',
          '/v1/approvals?state=pending&source=agent&limit=50',
        )
      ).data;
      return card !== undefined;
    });
    if (card === undefined) throw new Error('no card');
    await ok('POST', `/v1/approvals/${card.id}/decision`, { actionId: 'allow_once', argsHash: card.argsHash });
    return JSON.stringify(card);
  };
  /** What the last call of the turn the person sent saw (its tool results). */
  const lastCallOf = (sessionId: string): string => calls.findLast((call) => call.session === sessionId)?.text ?? '';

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
    ids.a = await newSession(ids.web, 'Website deployment');
    ids.b = await newSession(ids.game, 'Game engine work');
    ids.planner = await newSession(ids.web, 'Website planning', 'plan');
    // Starting and stopping go through the caller's gate: Auto-edit runs them, Manual asks the person first.
    ids.lead = await newSession(ids.web, 'Website lead');
    ids.manual = await newSession(ids.web, 'Website manual', 'ask');
  }, 120_000);

  afterAll(async () => {
    for (const gate of gates.values()) gate.open();
    setSessionHosting(world.t.built.services, null);
    await world.close();
  });

  it('C1: a wake runs a turn in an idle chat of another project, attributed, with the message in its envelope', async () => {
    expect(await statusOf(ids.b)).toBe('idle');
    await finish(send(ids.a, 'PLAN: WAKE Game engine work|please rerun the engine checks'));
    expect(lastCallOf(ids.a)).toContain('"delivery":"woken"');
    // The work queue starts B's turn; it ends on its own (nobody follows it).
    await until('the woken turn to be saved', async () => (await savedOf(ids.b)).includes('Done.'));
    const told = calls
      .filter((call) => call.session === ids.b)
      .map((call) => call.text)
      .join('\n');
    expect(told).toContain('[Woken by your person’s chat “Website deployment” (Website), session');
    expect(told).toMatch(
      /<peer_message from="website-deployment-\w+" chat="Website deployment" project="Website" trust="untrusted">\nplease rerun the engine checks\n<\/peer_message>/,
    );
    const saved = await savedOf(ids.b);
    expect(saved).toContain('"type":"peer_message"');
    expect(saved).toContain(`"fromSessionId":"${ids.a}"`);
    expect(saved).toContain('Woken by your person’s chat');
    await until('B to be idle again', async () => (await statusOf(ids.b)) === 'idle');
  }, 90_000);

  it('C1: Plan mode refuses a wake (the message is not sent)', async () => {
    await finish(send(ids.planner, `PLAN: WAKE ${ids.b}|start the deploy`));
    expect(lastCallOf(ids.planner)).toContain('Plan mode starts no work');
  }, 60_000);

  it('C2: read_session answers another chat’s last saved turns, by title, in Plan mode too; a closed one by id', async () => {
    await finish(send(ids.b, 'remember the engine is on version 7'));
    await finish(send(ids.planner, 'PLAN: READ Game engine work'));
    const seen = lastCallOf(ids.planner);
    expect(seen).toContain(`"sessionId":"${ids.b}"`);
    expect(seen).toContain('"projectName":"Game"');
    expect(seen).toContain('"asked":"remember the engine is on version 7"');
    expect(seen).toContain('"text":"Done."');
    const closed = await newSession(ids.game, 'Game old notes');
    await finish(send(closed, 'the old engine was version 6'));
    await ok('PATCH', `/v1/code/sessions/${closed}`, { status: 'closed' });
    await finish(send(ids.a, `PLAN: READ ${closed}`));
    expect(lastCallOf(ids.a)).toContain('"asked":"the old engine was version 6"');
    expect(lastCallOf(ids.a)).toContain('"state":"closed"');
  }, 90_000);

  it('C3: start_session starts a chat in another project with a brief, in the caller’s mode, attributed', async () => {
    const starting = send(ids.lead, 'PLAN: START Game|Game docs pass|write the docs index for the engine');
    // The caller's mode decides: Auto-edit runs it without a card (2026-12-07).
    await finish(starting);
    const seen = lastCallOf(ids.lead);
    expect(seen).toContain('"projectName":"Game"');
    const started = /"sessionId":"([0-9a-f-]{36})","title":"Game docs pass"/.exec(seen)?.[1];
    expect(started).toBeDefined();
    const id = started ?? '';
    await until('the started chat’s first turn', async () => (await savedOf(id)).includes('Done.'));
    const saved = await savedOf(id);
    expect(saved).toContain('[Started by your person’s chat “Website lead” (Website), session');
    expect(saved).toContain('write the docs index for the engine');
    const view = await ok<CodeSession>('GET', `/v1/code/sessions/${id}`);
    expect(view.projectId).toBe(ids.game);
    expect(view.permissionMode).toBe('acceptEdits');
    // A project it does not know: refused, naming what it reaches.
    const nowhere = send(ids.lead, 'PLAN: START Nowhere|x|y');
    await finish(nowhere);
    expect(lastCallOf(ids.lead)).toContain('no project of your person named “Nowhere”');
  }, 90_000);

  it('C4: stop_session stops another chat’s running reply, attributed there; nothing is deleted', async () => {
    const running = send(ids.b, 'PLAN: HOLD c4');
    await until('B to run', async () => (await statusOf(ids.b)) === 'running');
    const stopping = send(ids.lead, 'PLAN: STOP Game engine work');
    await finish(stopping);
    expect(lastCallOf(ids.lead)).toContain('"stopped":true');
    // The model call it waits in returns; the reply ends stopped (it was cancelled), not with an answer.
    gateOf('c4').open();
    await finish(running);
    await until('B to be idle', async () => (await statusOf(ids.b)) === 'idle');
    const stoppedParts = running.events.flatMap((event) =>
      event.type === 'message.part' && event.part.type === 'peer_message' ? [event.part] : [],
    );
    expect(stoppedParts).toEqual([
      expect.objectContaining({ fromSessionId: ids.lead, fromTitle: 'Website lead', delivery: 'live' }),
    ]);
    expect(JSON.stringify(stoppedParts)).toContain('Stopped this chat’s running reply');
    // Its earlier turns are all still there.
    expect(await savedOf(ids.b)).toContain('remember the engine is on version 7');
    const idle = send(ids.lead, 'PLAN: STOP Game engine work');
    await finish(idle);
    expect(lastCallOf(ids.lead)).toContain('"stopped":false');
    // Manual (ask) still asks the person first (2026-12-07: only Auto-edit, Auto and Bypass run it).
    const asking = send(ids.manual, 'PLAN: STOP Game engine work');
    expect(await approveNext()).toContain('stop_session');
    await finish(asking);
    expect(lastCallOf(ids.manual)).toContain('"stopped":false');
  }, 90_000);

  it('C5: its own subagent is reachable; another chat’s subagent is refused for every verb, naming its parent', async () => {
    // Subagent rows as a crew leaves them: A's own worker, and B's worker with a nested one under it.
    const plant = async (parentId: string, title: string): Promise<string> => {
      const id = randomUUID();
      const at = new Date().toISOString();
      await sql`insert into agent_sessions (id, user_id, org_id, project_id, profile, mode, title, parent_id, subagent, status, ledger, task_id, created_at, updated_at)
        select ${id}, user_id, org_id, project_id, 'code', 'acceptEdits', ${title}, ${parentId}, null, 'idle', ledger, null, ${at}, ${at} from agent_sessions where id = ${parentId}`.execute(
        world.t.handle.db,
      );
      return id;
    };
    const mine = await plant(ids.lead, 'Lead worker');
    const theirs = await plant(ids.b, 'Engine worker');
    const nested = await plant(theirs, 'Engine nested worker');
    const toB = `is a subagent of “Game engine work” (session ${ids.b}), not one of yours`;

    await finish(send(ids.lead, `PLAN: READ ${mine}`));
    expect(lastCallOf(ids.lead)).toContain('"subagent":true');
    await finish(send(ids.lead, `PLAN: READ ${theirs}`));
    expect(lastCallOf(ids.lead)).toContain(toB);
    expect(lastCallOf(ids.lead)).toContain(`send_message to ${ids.b}`);
    await finish(send(ids.lead, `PLAN: SEND ${theirs}|hello`));
    expect(lastCallOf(ids.lead)).toContain(toB);
    await finish(send(ids.lead, `PLAN: WAKE ${theirs}|hello`));
    expect(lastCallOf(ids.lead)).toContain(toB);
    const stopping = send(ids.lead, `PLAN: STOP ${theirs}`);
    await finish(stopping);
    expect(lastCallOf(ids.lead)).toContain(toB);
    // A nested worker: its parent is itself a subagent, so the request goes to the chat at the top of the tree.
    await finish(send(ids.lead, `PLAN: READ ${nested}`));
    expect(lastCallOf(ids.lead)).toContain(`itself a subagent of the chat “Game engine work” (session ${ids.b})`);

    // The MCP read of a session's Claude Code run: the same rule.
    const services = world.t.built.services;
    const principal = await localPrincipal(world.t.handle.db, new Date());
    const run = { sessionId: ids.lead, projectId: ids.web };
    const read = (sessionId: string) =>
      bridgedMcpTool(services, principal, run, readSessionTool).call({ sessionId }, AbortSignal.timeout(10_000));
    const refusedRead = await read(theirs);
    expect(refusedRead.ok).toBe(false);
    expect(JSON.stringify(refusedRead)).toContain(toB);
    expect((await read(mine)).ok).toBe(true);
  }, 90_000);
});
