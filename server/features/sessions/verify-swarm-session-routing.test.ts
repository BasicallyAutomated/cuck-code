/**
 * L.23's proof for a session routed to a paired peer's engine: two real local apps (each its own SQLite
 * file, folders, certificate and launch token) in this process, each on its own loopback address as its chosen
 * interface. A pairs with B by B's code, as a person would. B lends A its Claude Code (a scripted stand-in binary,
 * signed in with B's own account).
 *
 *  - B keeps A at Sandbox by default: moving A's session to B's engine is REFUSED (an engine runs as B's user, so it
 *    needs Direct) and the session stays here (negative control; MUTANT: the peer is not asked, so a peer below Direct
 *    is accepted).
 *  - At Direct, the session moves to B by B's name; a turn sent on A runs on B's engine, in B's folder, and its words
 *    stream back into A's reply and A's saved transcript (MUTANT: the engine's text events dropped silently). B's
 *    database holds no turn of it.
 *  - B's engine asks permission: the card shows on A, is answered on A, and the allowed action runs on B.
 *  - Stop on A stops the turn on B: the reply ends stopped.
 *  - B's folders are listed for the Runs on control (asked of B at once): none at Sandbox (B says it needs Direct), and
 *    nothing at all at None (the channel closes) or for an instance A is not paired with; a key B never paired cannot
 *    even ask (negative controls). At Direct B lists its project roots and the folders in them (not a hidden one, not a
 *    link out of them), and the session moves to the folder picked from that list.
 *  - The agent moves its own session (`move_session_to_peer`, `auto`) mid-session: its gate asks in Ask; a denied move
 *    leaves it here (MUTANT: moved without approval); an approved one at Sandbox is refused by B (asked again); at
 *    Direct it moves, the turn finishes here, and the next turn runs on B.
 *  - B goes away mid-turn (its swarm sockets go, as when it is killed): the turn ends interrupted (never complete), the
 *    session reads `unavailable` while A cannot reach it, and the next turn is refused with B named.
 *
 * Mutants: ./verify-swarm-session-routing-mutants.sh.
 */
import type { ModelEvent, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  AiAccount,
  CodeSession,
  CodeSessionPeerFolderList,
  CodeSessionRunsOn,
  CursorPage,
  Message,
  StreamEvent,
  SwarmPairingCode,
  SwarmStatus,
} from '../../../src/api/contract/index.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { until, workerReport } from '../machines/fixture.ts';
import { peerConnectUrl } from '../swarm/links.ts';
import { createSwarmModule, swarmCoordinationOf, swarmOf } from '../swarm/module.ts';
import { setSessionHosting } from './hosting.ts';
import { sessionsDb } from './store.ts';

const PORT = 40_000 + Math.floor(Math.random() * 20_000);

const iface = (address: string, mac: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.0.0.0',
  mac,
  family: 'IPv4',
  internal: false,
  cidr: null,
});

interface App {
  readonly name: string;
  readonly t: TestServer;
  readonly base: string;
  readonly token: string;
  readonly projects: string;
  closed: boolean;
}

const apps: App[] = [];
const scratch: string[] = [];
let engineAccountId = '';

async function startApp(name: string, address: string, mac: string, claude: string): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-swarm-route-${name}-`)));
  scratch.push(root);
  const projects = path.join(root, 'projects');
  mkdirSync(projects, { recursive: true });
  const raw: RawInterfaces = { 'eth-swarm': [iface(address, mac)] };
  const interfaces = () => raw;
  const modules = [
    ...LOCAL_MODULES.filter((m) => m.id !== 'lan' && m.id !== 'swarm'),
    createLanModule({ interfaces, checkEveryMs: 50 }),
    createSwarmModule({
      interfaces,
      beaconEveryMs: 100,
      roots: [projects],
      sandboxes: null,
      linkCheckMs: 100,
      tailMs: 50,
      engineBinaries: { 'claude-code': claude, opencode: '/nonexistent/opencode' },
      engineAccount: () => Promise.resolve({ accountId: engineAccountId }),
    }),
  ];
  const token = randomBytes(32).toString('hex');
  const t = await testServer(
    {
      LOCAL_TOKEN: token,
      // Its scripted model answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`).
      CUCK_QUALITY_ARM: 'tierA',
      PROJECTS_ROOT: projects,
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
      LAN_BIND: address,
      SWARM_PORT: String(PORT),
      SWARM_NAME: name,
      // No engine sandbox on these boxes, so Sandbox still refuses an engine (by name); a sandboxed engine at
      // Sandbox is ../swarm/verify-swarm-sandboxed-engine.test.ts's.
      LOCAL_SANDBOX: 'off',
    },
    modules,
  );
  await t.built.app.listen({ host: '127.0.0.1', port: 0 });
  const bound = t.built.app.server.address();
  if (typeof bound !== 'object' || bound === null) throw new Error('the engine did not listen');
  const app: App = { name, t, base: `http://127.0.0.1:${String(bound.port)}`, token, projects, closed: false };
  apps.push(app);
  return app;
}

const api = async (app: App, method: string, url: string, body?: unknown) => {
  const response = await fetch(`${app.base}${url}`, {
    method,
    headers: {
      authorization: `Bearer ${app.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
};
const ok = async <T>(app: App, method: string, url: string, body?: unknown): Promise<T> => {
  const answer = await api(app, method, url, body);
  if (answer.status !== 200)
    throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.body)}`);
  return answer.body as T;
};
const sees = (app: App, other: App): boolean =>
  swarmCoordinationOf(app.t.built.services)
    ?.connected()
    .some((c) => c.name === other.name) ?? false;

/** One reply on A, read as its stream arrives (the SSE of `sendCodeMessage`). */
interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
  readonly runKey: string;
}

function send(app: App, sessionId: string, content: string): Reply {
  const runKey = `run-${randomBytes(6).toString('hex')}`;
  const events: StreamEvent[] = [];
  const done = (async () => {
    const response = await fetch(`${app.base}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${app.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    });
    if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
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
  return { events, done, runKey };
}

const streamedText = (reply: Reply): string =>
  reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');

const pendingCard = (reply: Reply): string | null => {
  for (const event of reply.events)
    if (event.type === 'message.part' && event.part.type === 'permission_request' && event.part.status === 'pending')
      return event.part.id;
  return null;
};

const lastOf = (reply: Reply): StreamEvent | undefined => reply.events.at(-1);

const replies = async (app: App, sessionId: string): Promise<readonly Message[]> =>
  (await ok<CursorPage<Message>>(app, 'GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data.filter(
    (message) => message.role === 'assistant',
  );

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const finish = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

/**
 * A's own model for the agent's move: a turn whose message says MOVE-AUTO calls `move_session_to_peer` (`auto`, B's
 * folder), then says what came back. Every tool result it reads is kept, so the proof sees what the agent was told.
 */
function moverModel(folder: () => string, results: string[]): ModelPort {
  return {
    async *stream(request) {
      const lastPrompt = request.messages.findLastIndex(
        (message) => message.role === 'user' && message.content.some((part) => part.type === 'text'),
      );
      const after = request.messages.slice(lastPrompt + 1).flatMap((message) => message.content);
      const result = after.find((part) => part.type === 'tool_result');
      const prompt = (request.messages[lastPrompt]?.content ?? [])
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join(' ');
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (result !== undefined) {
        results.push(result.content);
        yield { type: 'text.delta', text: 'Moved, or not: see the result.' };
        yield finish('end_turn');
      } else if (prompt.includes('MOVE-AUTO')) {
        yield {
          type: 'tool_use',
          id: `mv-${randomBytes(4).toString('hex')}`,
          name: 'move_session_to_peer',
          input: { instance: 'auto', engine: 'claude-code', folder: folder() },
        };
        yield finish('tool_use');
      } else {
        yield { type: 'text.delta', text: 'Here.' };
        yield finish('end_turn');
      }
    },
  };
}

describe('a session routed to a paired peer’s engine (L.23)', () => {
  let a: App;
  let b: App;
  let peerOfA = '';
  let sessionId = '';
  let folder = '';

  beforeAll(async () => {
    const bin = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-swarm-route-bin-')));
    scratch.push(bin);
    const claude = await standInBinary(bin, 'claude');
    a = await startApp('Alpha', '127.0.0.31', 'a4:bb:6d:00:00:31', claude);
    b = await startApp('Bravo', '127.0.0.32', 'a4:bb:6d:00:00:32', claude);
    const account = await ok<AiAccount>(b, 'POST', '/v1/ai-accounts', {
      label: 'bravo-claude',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    engineAccountId = account.id;
    const folders = await ensureAccountFolders(enginesRoot(b.t.built.services), LOCAL_ORG_ID, account.id);
    await standInSignIn(
      folders.config,
      'bravo-claude',
      ['sk', 'ant', 'oat01', randomBytes(16).toString('hex')].join('-'),
    );
    await until(
      async () => (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.some((i) => i.name === 'Bravo'),
      'A to see B',
      15_000,
    );
    const bravo = (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.find((i) => i.name === 'Bravo');
    const code = (await ok<SwarmPairingCode>(b, 'POST', '/v1/swarm/pairing-codes')).code;
    await ok(a, 'POST', '/v1/swarm/links', { instanceId: bravo?.instanceId ?? '', code });
    await until(() => sees(a, b) && sees(b, a), 'the coordination channel between A and B', 15_000);
    peerOfA = (await ok<SwarmStatus>(b, 'GET', '/v1/swarm')).peers[0]?.peerId ?? '';
    const project = await ok<{ id: string }>(a, 'POST', '/v1/code/projects', {
      name: 'Routed',
      source: { kind: 'empty' },
    });
    sessionId = (
      await ok<CodeSession>(a, 'POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
      })
    ).id;
    folder = path.join(b.projects, 'routed');
    mkdirSync(folder, { recursive: true });
    // Neither is listed: a hidden folder, and a link in B's projects that points out of them.
    mkdirSync(path.join(b.projects, '.hidden'), { recursive: true });
    const outsideRoot = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-swarm-route-outside-')));
    scratch.push(outsideRoot);
    symlinkSync(outsideRoot, path.join(b.projects, 'escape'));
  }, 90_000);

  const foldersOf = (instance: string) =>
    ok<CodeSessionPeerFolderList>(
      a,
      'GET',
      `/v1/code/sessions/${sessionId}/runs-on/folders?instance=${encodeURIComponent(instance)}`,
    );

  afterAll(async () => {
    setSessionHosting(a.t.built.services, null);
    for (const app of apps.reverse()) if (!app.closed) await app.t.close().catch(() => undefined);
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('B at Sandbox: moving the session to B’s engine is refused, and it stays here', async () => {
    const view = await ok<CodeSessionRunsOn>(a, 'GET', `/v1/code/sessions/${sessionId}/runs-on`);
    expect(view.peer).toBeNull();
    expect(view.choices.map((choice) => choice.name)).toEqual(['Bravo']);
    const moved = await api(a, 'PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: { instance: 'Bravo', engine: 'claude-code', folder },
    });
    expect(moved.status).toBe(409);
    expect(JSON.stringify(moved.body)).toContain('Direct');
    expect((await ok<CodeSessionRunsOn>(a, 'GET', `/v1/code/sessions/${sessionId}/runs-on`)).peer).toBeNull();
    // At Sandbox B lists no folders for A, and says why (negative control).
    const listed = await foldersOf('Bravo');
    expect(listed.instances.map((entry) => entry.name)).toEqual(['Bravo']);
    expect(listed.instances[0]?.folders).toEqual([]);
    expect(listed.instances[0]?.reason).toContain('Direct');
    // An instance A is not paired with lists nothing.
    expect((await foldersOf('Charlie')).instances).toEqual([]);
  }, 30_000);

  it('a key B never paired cannot ask B for anything (negative control)', async () => {
    const bravo = (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.find((i) => i.name === 'Bravo');
    const url = bravo?.url ?? '';
    const stranger = await newIdentity(url);
    await expect(
      dial({
        url: peerConnectUrl(url),
        identity: { stored: { ...stranger.stored, machineId: 'p_000000000000strangr' }, sign: stranger.sign },
        report: workerReport(),
        pin: normalizePin(bravo?.fingerprint ?? '') ?? '',
      }),
    ).rejects.toMatchObject({ reason: 'unknown_machine' });
  }, 30_000);

  it('at Direct a turn runs on B’s engine and streams into A’s transcript; B keeps none of it', async () => {
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    // Outside B's project folders is refused, whatever the ceiling.
    const outside = await api(a, 'PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: { instance: 'Bravo', engine: 'claude-code', folder: tmpdir() },
    });
    expect(outside.status).toBe(409);
    // B lists its project folders for A now: the root and the folders in it, not the hidden one or the link out.
    const listed = await foldersOf('Bravo');
    const offered = listed.instances[0]?.folders ?? [];
    expect(listed.instances[0]?.reason).toBeNull();
    expect(offered).toEqual([b.projects, folder]);
    expect((await foldersOf('auto')).instances.flatMap((entry) => entry.folders)).toEqual(offered);
    // The person picks one of them: the session moves there.
    const picked = offered.find((entry) => entry === folder) ?? '';
    const view = await ok<CodeSessionRunsOn>(a, 'PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: { instance: 'bravo', engine: 'claude-code', folder: picked },
    });
    expect(view.peer).toMatchObject({ name: 'Bravo', engine: 'claude-code', folder, state: 'ready' });

    const reply = send(a, sessionId, 'hello from Alpha');
    await reply.done;
    expect(streamedText(reply)).toContain('echo: hello from Alpha (as bravo-claude)');
    expect(lastOf(reply)?.type).toBe('message.completed');
    const saved = (await replies(a, sessionId)).at(-1);
    expect(saved?.status).toBe('complete');
    expect(saved?.content).toContain('echo: hello from Alpha (as bravo-claude)');
    // B's own database has no turn of A's session: only the lease and the events crossed.
    const onB = await sessionsDb(b.t.built.services.db).selectFrom('agent_turns').select('id').execute();
    expect(onB).toEqual([]);
  }, 60_000);

  it('B’s permission prompt is answered on A, and the allowed action runs on B', async () => {
    const reply = send(a, sessionId, 'PERMISSION please');
    await until(() => pendingCard(reply) !== null, 'B’s prompt to show on A', 20_000);
    const card = pendingCard(reply) ?? '';
    expect(
      (await api(a, 'POST', `/v1/code/sessions/${sessionId}/permissions/${card}`, { decision: 'allow_once' })).status,
    ).toBe(200);
    await reply.done;
    expect(streamedText(reply)).toContain('done: removed build');
    expect(lastOf(reply)?.type).toBe('message.completed');
  }, 60_000);

  it('Stop on A stops the turn on B', async () => {
    const reply = send(a, sessionId, 'PERMISSION again');
    await until(() => pendingCard(reply) !== null, 'the prompt to show on A', 20_000);
    expect(
      (await api(a, 'POST', `/v1/code/sessions/${sessionId}/messages/${reply.runKey}/cancel`)).status,
    ).toBeLessThan(300);
    await reply.done;
    expect(lastOf(reply)?.type).toBe('message.stopped');
    expect(streamedText(reply)).not.toContain('done: removed build');
    expect((await replies(a, sessionId)).at(-1)?.status).toBe('stopped');
  }, 60_000);

  it('at None B lists nothing: the channel closes and it is no choice (negative control)', async () => {
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'none' })).status).toBe(200);
    await until(() => !sees(a, b), 'A to lose B’s channel at None', 15_000);
    expect((await foldersOf('Bravo')).instances).toEqual([]);
    expect((await foldersOf('auto')).instances).toEqual([]);
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    await until(() => sees(a, b) && sees(b, a), 'the channel back at Direct', 15_000);
  }, 60_000);

  it('the agent moves its own session to B mid-session, only once its person approves', async () => {
    const results: string[] = [];
    setSessionHosting(a.t.built.services, {
      model: () => moverModel(() => folder, results),
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
    const project = await ok<{ id: string }>(a, 'POST', '/v1/code/projects', {
      name: 'Moving',
      source: { kind: 'empty' },
    });
    const own = (
      await ok<CodeSession>(a, 'POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
      })
    ).id;
    const runsOn = async () => (await ok<CodeSessionRunsOn>(a, 'GET', `/v1/code/sessions/${own}/runs-on`)).peer;
    const answered = async (decision: 'deny' | 'allow_once'): Promise<Reply> => {
      const reply = send(a, own, 'MOVE-AUTO: this work belongs on the other computer');
      await until(() => pendingCard(reply) !== null, 'the move to be asked in Ask', 15_000);
      expect(await runsOn()).toBeNull();
      const card = pendingCard(reply) ?? '';
      expect((await api(a, 'POST', `/v1/code/sessions/${own}/permissions/${card}`, { decision })).status).toBe(200);
      await reply.done;
      expect(lastOf(reply)?.type).toBe('message.completed');
      return reply;
    };

    // Denied: it stays here.
    await answered('deny');
    expect(await runsOn()).toBeNull();

    // Approved while B lets A go only to Sandbox: B is asked again and refuses; it stays here.
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'sandbox' })).status).toBe(200);
    await answered('allow_once');
    expect(await runsOn()).toBeNull();
    expect(results.at(-1)).toContain('Direct');

    // Approved at Direct: it moves (from the next turn), and that turn runs on B's engine in B's folder.
    expect((await api(b, 'PATCH', `/v1/swarm/peers/${peerOfA}`, { ceiling: 'direct' })).status).toBe(200);
    await answered('allow_once');
    expect(results.at(-1)).toContain('next turn');
    expect(await runsOn()).toMatchObject({ name: 'Bravo', engine: 'claude-code', folder, state: 'ready' });
    const next = send(a, own, 'after the move');
    await next.done;
    expect(streamedText(next)).toContain('echo:');
    expect(streamedText(next)).toContain('after the move (as bravo-claude)');
    setSessionHosting(a.t.built.services, null);
  }, 90_000);

  it('B going away mid-turn leaves the session unavailable, never finished', async () => {
    const reply = send(a, sessionId, 'PERMISSION once more');
    await until(() => pendingCard(reply) !== null, 'the prompt to show on A', 20_000);
    // B dies: its swarm goes (the coordination channel, its peers' sockets, its links), then the rest of it. The
    // app's own close is not waited on: what A sees is the sockets going, as when the process is killed.
    b.closed = true;
    await swarmCoordinationOf(b.t.built.services)?.close();
    await swarmOf(b.t.built.services)?.close();
    void b.t.close().catch(() => undefined);
    await reply.done;
    const last = lastOf(reply);
    expect(last?.type).toBe('message.error');
    if (last?.type === 'message.error') expect(last.error.code).toBe('stream_interrupted');
    const saved = (await replies(a, sessionId)).at(-1);
    expect(saved?.status).toBe('error');
    expect(saved?.status).not.toBe('complete');
    const view = await ok<CodeSessionRunsOn>(a, 'GET', `/v1/code/sessions/${sessionId}/runs-on`);
    expect(view.peer).toMatchObject({ name: 'Bravo', state: 'unavailable' });
    // The next turn is refused with B named; it does not quietly run here.
    const before = (await replies(a, sessionId)).length;
    const next = send(a, sessionId, 'are you there?');
    await next.done;
    const refused = lastOf(next);
    expect(refused?.type).toBe('message.error');
    if (refused?.type === 'message.error') expect(refused.error.message).toContain('Bravo');
    expect((await replies(a, sessionId)).length).toBe(before);
  }, 60_000);
});
