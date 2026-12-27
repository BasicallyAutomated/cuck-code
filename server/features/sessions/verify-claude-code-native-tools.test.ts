/**
 * Proof (2026-11-22): a Claude Code session, then. Through the REAL
 * server (two local apps in this process, each its own SQLite file, paired in a LAN swarm as a person pairs them), the
 * scripted stand-in `claude` (../engines/testing/stand-in-claude.ts), a paired worker with a stand-in display, and no
 * vendor key. Alpha's project P runs on Claude Code as Alpha's account X.
 *
 *   1 THE SET     the run is lent this app's agent tools (./engine-run-tools.ts): the swarm, the room, the crew, the
 *                 machines, `screenshot_page`…, and NOT what Claude Code does itself (files, shell, git, web, todo,
 *                 notebooks, read_image) nor `ask_user`/`find_tools`/the plan tools; the lent tools are pre-allowed to
 *                 Claude Code (`--allowedTools`), since each gates itself
 *   2 SWARM       from the Claude Code run: `list_swarm` sees Bravo and Bravo's work; the run takes and finishes it
 *                 (Bravo's queue says done, with its result) and posts work Bravo sees: no card (they only read or
 *                 note)
 *   3 ASKED       `run_on_swarm_machine` is asked as a card in the session first: declined, it never ran; allowed, it
 *                 ran (Bravo answers for its own machine)
 *   4 SCREEN      `screenshot_page` with `screen: true` is an action the session's gate decides (a card in Ask and
 *                 Auto-edit): declined in Ask, nothing is captured; allowed, with the session holding a lease on the
 *                 worker, it returns the worker's screen as an MCP image block (never base64 in the text) and the
 *                 capture is in the lease's audit; `run_on_machine` on that worker is asked as a card, then runs there
 *   5 CREW        `start_subagent` from the Claude Code run starts a crew member, which runs as Claude Code on the same
 *                 account; `wait_for_subagent` returns its answer
 *   6 PLAN        in Plan the same action is refused by the session's own gate without a card; a read still runs
 *   7 CREW ASKS   a crew member's own action (`run_on_machine`) is asked as a card in the reply, labelled with the
 *                 member who asked; declined, nothing ran on the worker
 *   8 AUTO        in Auto the action is asked of the person (no reviewer model: the card names no reviewer's reason)
 *
 * Negative controls: in the file (a session with no lease is refused the screen; a declined card runs nothing; Plan
 * refuses). Mutants (./verify-claude-code-native-tools-mutants.sh, each must fail this file): the run lent the old list
 * (the machines tools only); Claude Code's own folders lent too; the lent tools not pre-allowed (asked twice); the
 * gate skipped (actions run without a card); the picture answered as text; the worker's screen left to a host that
 * never sees it (captured unasked); a crew member's actions run unasked; a reviewer model given to the run; the
 * `/mcp` names not kept out of the lent ones (a tool lent twice).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeSession,
  StreamEvent,
  SwarmPairingCode,
  SwarmStatus,
  SwarmWorkItem,
  SwarmWorkView,
} from '../../../src/api/contract/index.ts';
import { fakeDisplay, xwdDump } from '../../../packages/tool-host/conformance/screen-fixture.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { LOCAL_MODULES } from '../index.ts';
import { createLanModule } from '../lan/module.ts';
import { enableForOwner, pairedWorker, REMOTE, until } from '../machines/fixture.ts';
import { toolAudit } from '../machines/leases.ts';
import { machinesOf } from '../machines/module.ts';
import type { MachinesTables } from '../machines/repo.ts';
import type { MachinesService } from '../machines/service.ts';
import { createSwarmModule, swarmCoordinationOf } from '../swarm/module.ts';

const TURN_MS = 60_000;
const PORT = 40_000 + Math.floor(Math.random() * 20_000);
const RED = [255, 0, 0];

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
}

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

const apps: App[] = [];
const scratch: string[] = [];

async function startApp(name: string, address: string, mac: string, claude: string): Promise<App> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), `cc-native-tools-${name}-`)));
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
      engineAccount: () => Promise.resolve({ accountId: 'none' }),
    }),
  ];
  const token = randomBytes(32).toString('hex');
  const t = await testServer(
    {
      LOCAL_TOKEN: token,
      PROJECTS_ROOT: projects,
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
      LAN_BIND: address,
      SWARM_PORT: String(PORT),
      SWARM_NAME: name,
      LOCAL_SANDBOX: 'off',
      CLAUDE_CODE_BINARY: claude,
      MEMORY_LEARN_QUIET_MS: '600000',
    },
    modules,
  );
  await t.built.app.listen({ host: '127.0.0.1', port: 0 });
  const bound = t.built.app.server.address();
  if (typeof bound !== 'object' || bound === null) throw new Error('the app did not listen');
  const app: App = { name, t, base: `http://127.0.0.1:${String(bound.port)}`, token };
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

describe('a Claude Code run has this app’s agent tools: the swarm, a worker’s screen, the crew', () => {
  let a: App;
  let b: App;
  let project = '';
  let xFolder = '';
  let instanceOfB = '';
  let machines: MachinesService;
  let machineId = '';
  let workRoot = '';
  const sides: WorkerSide[] = [];

  const send = (sessionId: string, content: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const done = (async () => {
      const response = await fetch(`${a.base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${a.token}`, 'content-type': 'application/json' },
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
  const call = async (sessionId: string, tool: string, args: object): Promise<{ text: string; reply: Reply }> => {
    const reply = await finish(send(sessionId, `CALL ${tool} ${JSON.stringify(args)}`));
    return { text: textOf(reply), reply };
  };
  const textOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const cardsOf = (reply: Reply): string[] =>
    reply.events.flatMap((event) =>
      event.type === 'message.part' && event.part.type === 'permission_request' && event.part.status === 'pending'
        ? [event.part.tool]
        : [],
    );
  /** Waits for a pending card on `reply` and answers it; returns the card's tool and target. */
  const answerCard = async (
    reply: Reply,
    sessionId: string,
    decision: 'allow_once' | 'deny',
  ): Promise<{ tool: string; target: string }> => {
    for (let i = 0; i < 600; i += 1) {
      for (const event of reply.events)
        if (
          event.type === 'message.part' &&
          event.part.type === 'permission_request' &&
          event.part.status === 'pending'
        ) {
          await ok(a, 'POST', `/v1/code/sessions/${sessionId}/permissions/${event.part.id}`, { decision });
          return { tool: event.part.tool, target: event.part.target };
        }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('no card was shown');
  };
  /** Calls `tool` from the run and answers the card it shows. */
  const callAsked = async (
    sessionId: string,
    tool: string,
    args: object,
    decision: 'allow_once' | 'deny',
  ): Promise<{ text: string; card: { tool: string; target: string } }> => {
    const reply = send(sessionId, `CALL ${tool} ${JSON.stringify(args)}`);
    const card = await answerCard(reply, sessionId, decision);
    await finish(reply);
    return { text: textOf(reply), card };
  };
  const newSession = async (): Promise<string> => {
    const id = (await ok<CodeSession>(a, 'POST', `/v1/code/projects/${project}/sessions`, { toolHost: 'server' })).id;
    await ok(a, 'PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };

  beforeAll(async () => {
    const bin = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-native-tools-bin-')));
    scratch.push(bin);
    const claude = await standInBinary(bin, 'claude');
    a = await startApp('Alpha', '127.0.0.31', 'a4:bb:6d:00:00:31', claude);
    b = await startApp('Bravo', '127.0.0.32', 'a4:bb:6d:00:00:32', claude);

    // Alpha's Claude account X, signed in once as the real binary's `/login` leaves its folder, on project P.
    const x = await ok<AiAccount>(a, 'POST', '/v1/ai-accounts', {
      label: 'acct-X',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    xFolder = (await ensureAccountFolders(enginesRoot(a.t.built.services), LOCAL_ORG_ID, x.id)).config;
    await standInSignIn(xFolder, 'acct-X', ['sk', 'ant', 'oat01', randomBytes(16).toString('hex')].join('-'));
    project = (await ok<{ id: string }>(a, 'POST', '/v1/code/projects', { name: 'P', source: { kind: 'empty' } })).id;
    await ok(a, 'PUT', `/v1/ai-claude-accounts/${project}`, { accountId: x.id });

    // Alpha pairs with Bravo by Bravo's code, the way the person does it (Alpha then uses Bravo's machine).
    await until(
      async () => (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.some((i) => i.name === 'Bravo'),
      'Alpha to see Bravo',
      15_000,
    );
    instanceOfB =
      (await ok<SwarmStatus>(a, 'GET', '/v1/swarm')).instances.find((i) => i.name === 'Bravo')?.instanceId ?? '';
    const code = (await ok<SwarmPairingCode>(b, 'POST', '/v1/swarm/pairing-codes')).code;
    await ok(a, 'POST', '/v1/swarm/links', { instanceId: instanceOfB, code });
    const sees = (app: App, other: App): boolean =>
      swarmCoordinationOf(app.t.built.services)
        ?.connected()
        .some((c) => c.name === other.name) === true;
    await until(() => sees(a, b) && sees(b, a), 'the coordination channel between Alpha and Bravo', 15_000);

    // A worker paired to Alpha, sharing a stand-in display (left half red, right half blue).
    const service = machinesOf(a.t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cc-native-tools-worker-')));
    scratch.push(root);
    const display = await fakeDisplay(xwdDump(64, 40, (px) => (px < 32 ? RED : [0, 0, 255])));
    scratch.push(display.dir);
    ({ machineId } = await pairedWorker(
      { t: a.t, hub: a.base, root, machines, sides },
      LOCAL_USER_ID,
      REMOTE,
      null,
      undefined,
      undefined,
      display.env,
    ));
    await enableForOwner(machines, machineId, { userId: LOCAL_USER_ID, serverAdmin: false });
    workRoot = path.join(root, 'work');
    mkdirSync(workRoot, { recursive: true });
  }, 180_000);

  afterAll(async () => {
    for (const side of sides) await side.close().catch(() => undefined);
    for (const app of apps.reverse()) await app.t.close().catch(() => undefined);
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  });

  it('1: the run is lent the agent’s tools, not what Claude Code does itself, and pre-allows them', async () => {
    const session = await newSession();
    const listed = await finish(send(session, 'TOOLS'));
    expect(textOf(listed)).toContain('tools: ');
    const tools = JSON.parse(readFileSync(path.join(xFolder, 'tools.json'), 'utf8')) as string[];
    for (const name of [
      // the swarm and the room
      'list_swarm',
      'post_swarm_work',
      'take_swarm_work',
      'finish_swarm_work',
      'give_back_swarm_work',
      'run_on_swarm_machine',
      'read_room',
      'post_to_room',
      'list_agents',
      'send_message',
      'list_lanes',
      // the machines and a worker's screen
      'list_machines',
      'run_on_machine',
      'screenshot_page',
      // the crew
      'start_subagent',
      'wait_for_subagent',
      // tests and test runs, previews, schedules, SSH targets (whatever the agent has in this app, by itself)
      'run_tests',
      'start_test_run',
      'open_preview',
      'schedule_create',
      'list_ssh_targets',
      // the /mcp tools are still lent (once)
      'recall_memory',
      'wipe_worktree',
      'ask_human',
    ])
      expect(tools).toContain(name);
    for (const name of [
      'read_file',
      'write_file',
      'edit_file',
      'glob',
      'grep',
      'run_command',
      'read_process_output',
      'kill_process',
      'commit_changes',
      'web_search',
      'read_web_page',
      'todo_read',
      'todo_write',
      'read_notebook',
      'edit_notebook',
      'read_image',
      'ask_user',
      'find_tools',
      'submit_plan',
    ])
      expect(tools).not.toContain(name);
    expect(new Set(tools).size).toBe(tools.length); // no tool lent twice
    // Each lent tool gates itself, so Claude Code never asks about it a second time.
    const seen = JSON.parse(readFileSync(path.join(xFolder, 'seen.json'), 'utf8')) as { allowedTools: string };
    const allowed = seen.allowedTools.split(',');
    for (const name of ['run_on_swarm_machine', 'run_on_machine', 'screenshot_page', 'start_subagent'])
      expect(allowed).toContain(`mcp__app__${name}`);
    // A /mcp write still comes to Claude Code's own prompt (its gate), as before.
    expect(allowed).not.toContain('mcp__app__rename_project');
  }, 120_000);

  it('2: the swarm from the Claude Code run — list, take and finish Bravo’s work, post work Bravo sees', async () => {
    const session = await newSession();
    const posted = await ok<SwarmWorkItem>(b, 'POST', '/v1/swarm/work', { title: 'test the dashboard on the TV' });
    const listed = await call(session, 'list_swarm', {});
    expect(listed.text).toMatch(/^list_swarm: \{/);
    expect(listed.text).toContain('Bravo');
    expect(listed.text).toContain('test the dashboard on the TV');
    const taken = await call(session, 'take_swarm_work', { instanceId: instanceOfB, itemId: posted.id });
    expect(taken.text).toMatch(/^take_swarm_work: \{/);
    expect(taken.text).toContain('"state":"claimed"');
    const finished = await call(session, 'finish_swarm_work', {
      instanceId: instanceOfB,
      itemId: posted.id,
      result: 'the dashboard plays on the TV',
    });
    expect(finished.text).toContain('"state":"done"');
    // Bravo's own queue holds it as done, with the run's result (a done item leaves the open view).
    expect(await swarmCoordinationOf(b.t.built.services)?.queue.get(posted.id)).toMatchObject({
      state: 'done',
      result: 'the dashboard plays on the TV',
    });
    const mine = await call(session, 'post_swarm_work', { title: 'check the remote on Bravo' });
    expect(mine.text).toMatch(/^post_swarm_work: \{/);
    await until(
      async () =>
        (await ok<SwarmWorkView>(b, 'GET', '/v1/swarm/work')).items.some(
          (item) => item.title === 'check the remote on Bravo',
        ),
      'Bravo to see the posted work',
      10_000,
    );
    // None of these asked: they only read or note.
    for (const reply of [listed, taken, finished, mine]) expect(cardsOf(reply.reply)).toEqual([]);
  }, 120_000);

  it('3: run_on_swarm_machine is asked as a card first; declined it never ran, allowed it ran', async () => {
    const session = await newSession();
    const args = { instanceId: instanceOfB, command: 'echo from-claude-code' };
    const declined = send(session, `CALL run_on_swarm_machine ${JSON.stringify(args)}`);
    expect((await answerCard(declined, session, 'deny')).tool).toBe('run_on_swarm_machine');
    await finish(declined);
    expect(textOf(declined)).toMatch(/^run_on_swarm_machine: error declined_by_person: the person declined/);
    const allowed = send(session, `CALL run_on_swarm_machine ${JSON.stringify(args)}`);
    expect((await answerCard(allowed, session, 'allow_once')).tool).toBe('run_on_swarm_machine');
    await finish(allowed);
    // It ran: Bravo answered for its own machine (whatever it said), never "declined".
    expect(textOf(allowed)).toMatch(/^run_on_swarm_machine: /);
    expect(textOf(allowed)).not.toContain('declined');
  }, 120_000);

  it('4: a worker’s screen as an image block through the session’s lease, and run_on_machine asked then run', async () => {
    const session = await newSession();
    // Without a lease on the session: asked (an action), then refused, nothing captured.
    const refused = await callAsked(session, 'screenshot_page', { screen: true }, 'allow_once');
    expect(refused.card).toEqual({ tool: 'screenshot_page', target: 'screen' });
    expect(refused.text).toMatch(/^screenshot_page: error refused: .*holds no lease on a connected worker/);
    expect(refused.text).not.toContain('[image');
    // The session holds a lease on the worker (as when it is placed on it): its screen comes back as a picture.
    const lease = await machines.startLease(
      { userId: LOCAL_USER_ID, serverAdmin: false },
      {
        machineId,
        level: 'direct',
        purpose: 'screen',
        root: workRoot,
        mode: 'acceptEdits',
        sessionId: session,
        onPermission: () => Promise.resolve('allow_once'),
      },
    );
    const audited = async () =>
      (await toolAudit(a.t.built.services.db.$extendTables<MachinesTables>(), lease.lease.id)).map((row) => [
        row.tool,
        row.ok,
      ]);
    // In Ask the person is asked first: declined, the screen is never captured.
    await ok(a, 'PATCH', `/v1/code/sessions/${session}`, { permissionMode: 'ask' });
    const declined = await callAsked(session, 'screenshot_page', { screen: true }, 'deny');
    expect(declined.card.tool).toBe('screenshot_page');
    expect(declined.text).toMatch(/^screenshot_page: error declined_by_person: the person declined/);
    expect(declined.text).not.toContain('[image');
    expect(await audited()).toEqual([]);
    // In Auto-edit too (it is not an edit); allowed, the worker's screen comes back as a picture.
    await ok(a, 'PATCH', `/v1/code/sessions/${session}`, { permissionMode: 'acceptEdits' });
    const shot = await callAsked(session, 'screenshot_page', { screen: true }, 'allow_once');
    expect(shot.card.tool).toBe('screenshot_page');
    expect(shot.text).toMatch(/^screenshot_page: \{/);
    expect(shot.text).toMatch(/\[image image\/png \d+b\]$/);
    const json = JSON.parse(shot.text.slice('screenshot_page: '.length, shot.text.lastIndexOf(' [image'))) as Record<
      string,
      unknown
    >;
    expect(json).toMatchObject({ screen: true, width: 64, height: 40 });
    expect(json['image']).toBeUndefined(); // the picture is an image block, never base64 in the text
    expect(await audited()).toEqual([['screen.capture', true]]);
    // A command on the worker: asked as a card in the session, then it runs there.
    const args = { machineId, command: 'echo native-$((40+2))', folder: workRoot, direct: true };
    const run = send(session, `CALL run_on_machine ${JSON.stringify(args)}`);
    expect((await answerCard(run, session, 'allow_once')).tool).toBe('run_on_machine');
    await finish(run);
    expect(textOf(run)).toMatch(/^run_on_machine: \{/);
    expect(textOf(run)).toContain('native-42');
  }, 120_000);

  it('5: a crew member started from the Claude Code run runs on Claude Code as the same account', async () => {
    const session = await newSession();
    const spec = { role: 'explorer', title: 'helper', task: 'hello from the crew' };
    const crew = await finish(send(session, `CREW ${JSON.stringify(spec)}`));
    const text = textOf(crew);
    expect(text).toMatch(/^crew: start_subagent: \{"subagentId":"[^"]+"\}/);
    expect(text).toContain('wait_for_subagent: {');
    expect(text).toContain('echo: hello from the crew (as acct-X)');
    expect(cardsOf(crew)).toEqual([]);
  }, 120_000);

  it('6: in Plan the session’s own gate refuses the action without a card, and a read still runs', async () => {
    const session = await newSession();
    await ok(a, 'PATCH', `/v1/code/sessions/${session}`, { permissionMode: 'plan' });
    const args = { machineId, command: 'echo nope', folder: workRoot, direct: true };
    const refused = await call(session, 'run_on_machine', args);
    expect(refused.text).toMatch(/^run_on_machine: error refused: .*mode\.plan/);
    expect(cardsOf(refused.reply)).toEqual([]);
    const read = await call(session, 'list_machines', {});
    expect(read.text).toMatch(/^list_machines: \{/);
  }, 120_000);

  it('7: a crew member’s own action is asked as a card labelled with the member; declined, nothing ran', async () => {
    const session = await newSession();
    const marker = path.join(workRoot, 'crew-ran');
    const args = { machineId, command: `touch ${marker}`, folder: workRoot, direct: true };
    const spec = { role: 'coder', title: 'tv-tester', task: `CALL run_on_machine ${JSON.stringify(args)}` };
    const crew = send(session, `CREW ${JSON.stringify(spec)}`);
    const card = await answerCard(crew, session, 'deny');
    expect(card.tool).toBe('run_on_machine');
    expect(card.target).toContain('asked by tv-tester');
    await finish(crew);
    expect(textOf(crew)).toContain('run_on_machine: error declined_by_person: the person declined');
    expect(existsSync(marker)).toBe(false);
  }, 120_000);

  it('8: a session started in Auto pre-allows only reads, and an action runs on Claude Code’s verdict with no card', async () => {
    // 2026-11-28: on a Claude Code session Auto is Claude Code's own classifier, nothing else. The run pre-allows
    // only this app's reads, so the classifier judges run_on_machine (the stand-in calls it: the classifier said yes),
    // and the tool's own gate takes that verdict. Before, the gate asked the person for every such action in Auto.
    const session = await newSession();
    await ok(a, 'PATCH', `/v1/code/sessions/${session}`, { permissionMode: 'auto' });
    // Not a bare `echo`: Auto allows safe commands (waits, echoes, reads) in code before anything else.
    const args = { machineId, command: 'touch auto.out', folder: workRoot, direct: true };
    const reply = send(session, `CALL run_on_machine ${JSON.stringify(args)}`);
    const outcome = await Promise.race([
      reply.done.then(() => 'done' as const),
      (async () => {
        for (let i = 0; i < 600; i += 1) {
          if (cardsOf(reply).length > 0) return 'card' as const;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return 'timeout' as const;
      })(),
    ]);
    expect(outcome).toBe('done');
    expect(cardsOf(reply)).toEqual([]);
    expect(textOf(reply)).toMatch(/^run_on_machine: (?!error)/);
    const seen = JSON.parse(readFileSync(path.join(xFolder, 'seen.json'), 'utf8')) as { allowedTools: string | null };
    const allowed = (seen.allowedTools ?? '').split(',');
    expect(allowed).toContain('mcp__app__list_machines');
    expect(allowed).not.toContain('mcp__app__run_on_machine');
  }, 120_000);
});
