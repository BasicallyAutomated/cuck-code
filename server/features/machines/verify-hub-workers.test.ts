/**
 * verify-hub-workers (2026-11-21: every AutoHUB agent a built-in Cuck Code worker, no CLI on the agent): the
 * app's half of capability `hubWorkers`, on a real local-mode server (SQLite) with its worker gateway on loopback, a
 * FAKE linked hub (request frames answered by the app link's own dispatcher, `answerRequest`) and an in-process worker
 * (the real device key, handshake, pin and WorkerSide) standing in for the agent's built-in tool host.
 *
 *  - `workers.pairingCode` answers a code, the gateway's URL and the certificate fingerprint; a worker pairs THROUGH
 *    THE GATEWAY with it (pinned) and is accepted at once: the Sandbox ceiling, owned by the app's person, named after
 *    the hostname, `pairedVia: 'hub'`, the agent's id recorded, ONE machine (the agent's `hub-<hash>` row); status
 *    `pairing` before, `connected` after.
 *  - The code works once, expires (status `not_paired` / `code-expired`), and cannot pair another device into the
 *    agent's machine (a different fingerprint is refused); a new mint ends the older live code.
 *  - A re-pair puts a new key on the SAME machine: the old socket is closed and the old key is refused at connect.
 *  - The (primary) hub's `workers.stop` stops its own workers (2026-12-06): it ends a running lease (`killed`),
 *    refuses new leases and new codes and shows its agents `refused` / `stopped`, while Accept workers stays on;
 *    `workers.resume` lets them back.
 *  - The server-kept input sources: a system or credential folder (`/etc`, `~/.ssh`, a root whose declared input lands
 *    in `.ssh`) is refused; an allowed one is kept, listed, and sent in that device's `tree.create`; a CLI-paired
 *    machine's sources are its own (`conflict`), and its creates carry none.
 *  - Levels (2026-11-23, ./hub-levels.ts), with the hub's offers fed through the app's own `HubAgents`: an
 *    offered agent that does not say whether it places sandboxes places none, so it starts at the hub's level (Full)
 *    and its built-in worker, paired on that row, takes a Direct lease at once (a Sandbox lease is refused by name); a
 *    person's Full survives the worker pairing on the row, a re-offer and a re-pair, and a person's Direct is not
 *    raised by the hub; a built-in worker paired BEFORE its agent was offered, beside a worker paired by hand on the
 *    same device, stays the agent's ONE machine, its level nobody set following the hub up.
 *  - No pairing code ever appears in a log line, an event or a stored row.
 *
 * Mutants (./verify-hub-workers-mutants.sh): accepted at a higher ceiling, a reusable code, the hub's stop not
 * checked at lease, the source deny-list skipped, the old key's socket left open, another device's fingerprint
 * accepted, unknown sandboxes read as true, a new machine started at Sandbox whatever the hub allows, a pairing that
 * lowers a person's level, a person's level moved by the hub, the offer merged into a twin before the worker's own row.
 * Each is caught here.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, DeviceInputSources, WorkingTree } from '../../../src/api/contract/index.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import {
  type AppLinkHubMachine,
  parseHubWorkerPairingCode,
  parseHubWorkersStatus,
  type AppLinkHubWorkerPairingCode,
  type AppLinkHubWorkersStatus,
  type AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import {
  TREE_BASE_FRAMES,
  TREE_TRANSFER_FRAMES,
  type TreeCreateMessage,
} from '../../../packages/tool-host/src/protocol/worker-trees.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { TreeOrder } from '../../../packages/tool-host/src/wire/worker-trees.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { relayFor } from '../app-link/events.ts';
import { answerRequest } from '../app-link/ops/index.ts';
import { LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { until } from './fixture.ts';
import { hubMachineId } from './hub-agents.ts';
import { sourceOrderFor } from './input-sources.ts';
import { hubAgentsOf, machinesOf, workerGatewayOf } from './module.ts';
import { createPairingCode, hostFingerprint } from './pairing.ts';
import { getMachine, openLeases, type MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

const FP_AGENT = 'a'.repeat(64);
const FP_OTHER = 'b'.repeat(64);
const FP_NEW = 'd'.repeat(64);
const FP_FULL = 'e'.repeat(64);
const FP_TWIN = 'f'.repeat(64);
const FP_BOXED = '1'.repeat(64);
const FP_LOW = '2'.repeat(64);
const report = (fingerprint: string, sandboxes = false) => ({
  ...selfReport({ tools: ['fs.read'], frames: [...TREE_BASE_FRAMES, ...TREE_TRANSFER_FRAMES], sandboxes }),
  name: 'what-the-worker-calls-itself',
  fingerprint,
});

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('verify-hub-workers: AutoHUB agents paired as built-in workers through the linked hub', () => {
  let t: TestServer;
  let engine: string;
  let root: string;
  let machines: MachinesService;
  let projectId: string;
  const temps: string[] = [];
  const sides: WorkerSide[] = [];
  /** Every log line any logger of the app wrote while the suite ran (the codes must never be in one). */
  const logged: string[] = [];
  const codes: string[] = [];
  /** The `tree.create` orders the agent's worker was sent. */
  const creates: TreeCreateMessage[] = [];
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  let request = 0;

  /** The fake linked hub: one request frame through the app link's own dispatcher. */
  async function ask(body: Readonly<Record<string, unknown>>): Promise<AppLinkUpItem & { type: 'reply' }> {
    request += 1;
    const reply = await answerRequest(t.built.services, relayFor(t.built.services), {
      type: 'request',
      requestId: `r${String(request)}`,
      actor: { subject: 'hub-admin', displayName: 'Hub admin' },
      request: body as never,
    });
    if (reply.type !== 'reply') throw new Error('no reply');
    return reply;
  }
  async function mint(agentId: string, hostname = 'studio-pc'): Promise<AppLinkHubWorkerPairingCode> {
    const reply = await ask({ op: 'workers.pairingCode', autohubDeviceId: agentId, hostname, os: 'linux' });
    if (!reply.ok) throw new Error(`refused: ${reply.error.code}`);
    const answer = parseHubWorkerPairingCode(reply.result);
    if (answer === null) throw new Error('a malformed pairing code answer');
    codes.push(answer.code);
    return answer;
  }
  async function status(...ids: string[]): Promise<AppLinkHubWorkersStatus> {
    const reply = await ask({ op: 'workers.status', autohubDeviceIds: ids });
    if (!reply.ok) throw new Error(`refused: ${reply.error.code}`);
    const parsed = parseHubWorkersStatus(reply.result, ids);
    if (parsed === null) throw new Error('a malformed status answer');
    return parsed;
  }
  const gatewayUrl = (): string => workerGatewayOf(t.built.services)?.status().url ?? 'no-gateway';

  /** Pairs a fresh device key with `code` through the gateway, pinned; answers its machine and identity. */
  async function pairWith(minted: AppLinkHubWorkerPairingCode, fingerprint = FP_AGENT, sandboxes = false) {
    const pin = normalizePin(minted.fingerprint) ?? 'no-pin';
    const fresh = await newIdentity(minted.serverUrl);
    const paired = await dial({
      url: connectUrl(minted.serverUrl),
      identity: fresh,
      report: report(fingerprint, sandboxes),
      pairingCode: minted.code,
      pin,
    });
    paired.socket.close();
    const identity: Identity = {
      stored: { ...fresh.stored, machineId: paired.machineId, pin },
      sign: (payload) => fresh.sign(payload),
    };
    return { machineId: paired.machineId, identity, pin };
  }

  /** Connects a paired identity as a live worker (its WorkerSide answers resume, tool calls and tree orders). */
  async function connect(identity: Identity, pin: string, fingerprint = FP_AGENT, sandboxes = false) {
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([root], false, process.env),
      trees: {
        inventory: () => Promise.resolve({ trees: [], complete: true, inputSources: {} }),
        run: (order: TreeOrder) => {
          if (order.type === 'tree.create') creates.push(order);
          if (order.type !== 'tree.create') return Promise.resolve({ ok: false, reason: 'error', error: 'not here' });
          return Promise.resolve({
            ok: true,
            tree: {
              treeId: order.treeId,
              projectId: order.projectId,
              laneId: null,
              folder: `/srv/trees/${order.folder}`,
              branch: order.branch,
              head: order.head,
              syncedCommit: order.base,
              dirtyFiles: 0,
              aheadOfSynced: 0,
              missingInputs: [],
            },
            linkedInputs: [],
          });
        },
      },
    });
    sides.push(side);
    const { socket } = await dial({
      url: connectUrl(gatewayUrl()),
      identity,
      report: report(fingerprint, sandboxes),
      pin,
    });
    let closed = false;
    socket.onClose(() => {
      closed = true;
    });
    side.attach(socket);
    return { socket, closed: () => closed };
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the answer's type (the contract's)
  const call = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> => {
    const response = await t.request(method, url, {
      token: t.local.accessToken,
      ...(body === undefined ? {} : { body }),
    });
    return { status: response.statusCode, json: response.json<T>() };
  };

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-hub-workers-')));
    const projects = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-hub-workers-projects-')));
    temps.push(root, projects);
    t = await testServer({ WORKER_GATEWAY_BIND: '127.0.0.1', WORKER_GATEWAY_PORT: '0', PROJECTS_ROOT: projects });
    // Every logger the app writes through records its lines here (they are silent otherwise).
    for (const log of [t.built.services.log, t.built.app.log]) {
      for (const level of ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const) {
        const original = log[level].bind(log);
        (log as unknown as Record<string, unknown>)[level] = (...args: unknown[]) => {
          logged.push(JSON.stringify(args, (_key, value: unknown) => (value instanceof Error ? value.message : value)));
          original(...(args as Parameters<typeof original>));
        };
      }
    }
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    engine = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
    await until(() => gatewayUrl().startsWith('https://127.0.0.1:'), 'the worker gateway to serve');
    const created = await call<CodeProject>('POST', '/v1/code/projects', {
      name: 'NestedGame',
      source: { kind: 'empty' },
    });
    expect(created.status).toBe(200);
    projectId = created.json.id;
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    for (const dir of temps) await rm(dir, { recursive: true, force: true });
  });

  it('pairs an agent through the hub: accepted at once at Sandbox, owned, named, one machine, then connected', async () => {
    expect((await status('agent-1')).devices[0]).toEqual({ autohubDeviceId: 'agent-1', state: 'not_paired' });
    const minted = await mint('agent-1');
    expect(minted.serverUrl).toBe(gatewayUrl());
    expect(minted.fingerprint).toBe(workerGatewayOf(t.built.services)?.fingerprint());
    expect((await status('agent-1')).devices[0]?.state).toBe('pairing');

    const { machineId, identity, pin } = await pairWith(minted);
    expect(machineId).toBe(hubMachineId('agent-1'));
    const machine = await getMachine(db(), machineId);
    expect(machine).toMatchObject({
      ownerId: LOCAL_USER_ID,
      name: 'studio-pc',
      ceiling: 'sandbox',
      workerEnabled: true,
      pairedVia: 'hub',
      autohubDeviceId: 'agent-1',
    });
    await connect(identity, pin);
    await until(() => machines.isConnected(machineId), 'the built-in worker to connect');
    expect((await status('agent-1')).devices[0]).toMatchObject({ state: 'connected', machineId });
    // The name it paired with stays (its own report says otherwise).
    expect((await getMachine(db(), machineId))?.name).toBe('studio-pc');
    // The panel says how it was paired.
    const entry = (
      await call<{ machines: { id: string; pairedVia?: string; autohubDeviceId?: string }[] }>('GET', '/v1/machines')
    ).json.machines.find((each) => each.id === machineId);
    expect(entry).toMatchObject({ pairedVia: 'hub', autohubDeviceId: 'agent-1' });
  });

  it('a code works once, expires, and never pairs another device into the agent’s machine', async () => {
    const minted = await mint('agent-5', 'nas');
    await pairWith(minted);
    // Used: a second worker with the same code is refused.
    await expect(pairWith(minted)).rejects.toMatchObject({ reason: 'bad_code' });

    const late = await mint('agent-2', 'render-box');
    t.advance(11 * 60 * 1000);
    await expect(pairWith(late, FP_OTHER)).rejects.toMatchObject({ reason: 'bad_code' });
    expect((await status('agent-2')).devices[0]).toEqual({
      autohubDeviceId: 'agent-2',
      state: 'not_paired',
      reason: 'code-expired',
    });

    // A code bound to agent-1 cannot hand agent-1's machine to a device reporting another fingerprint.
    const stolen = await mint('agent-1');
    await expect(pairWith(stolen, FP_OTHER)).rejects.toMatchObject({ reason: 'bad_code' });
    expect((await getMachine(db(), hubMachineId('agent-1')))?.fingerprint).toBe(FP_AGENT);

    // One live code per agent: a new mint ends the older one.
    const first = await mint('agent-3', 'pi');
    const second = await mint('agent-3', 'pi');
    await expect(pairWith(first, FP_OTHER)).rejects.toMatchObject({ reason: 'bad_code' });
    expect((await pairWith(second, FP_OTHER)).machineId).toBe(hubMachineId('agent-3'));
  });

  it('a re-pair replaces the key on the same machine: the old socket closes and the old key is refused', async () => {
    const before = await mint('agent-4', 'laptop');
    const old = await pairWith(before);
    const live = await connect(old.identity, old.pin);
    await until(() => machines.isConnected(old.machineId), 'the first key to connect');
    const actor = { userId: LOCAL_USER_ID, serverAdmin: false };
    await machines.setCeiling(old.machineId, actor, 'direct');
    const held = await machines.startLease(actor, {
      machineId: old.machineId,
      level: 'direct',
      purpose: 'held by the old key',
      root,
      mode: 'acceptEdits',
    });

    const again = await pairWith(await mint('agent-4', 'laptop'));
    expect(again.machineId).toBe(old.machineId);
    await until(() => live.closed(), 'the old key’s socket to close');
    // What the old key held ends with it (its session is never carried onto the new key's socket).
    const ended = await db()
      .selectFrom('machine_leases')
      .selectAll()
      .where('id', '=', held.lease.id)
      .executeTakeFirst();
    expect(ended?.end_reason).toBe('revoked');
    await expect(
      dial({ url: connectUrl(gatewayUrl()), identity: old.identity, report: report(FP_AGENT), pin: old.pin }),
    ).rejects.toMatchObject({ reason: 'bad_signature' });
    await connect(again.identity, again.pin);
    await until(() => machines.isConnected(again.machineId), 'the new key to connect');
    const rows = await db().selectFrom('machines').select('id').where('autohub_device_id', '=', 'agent-4').execute();
    expect(rows).toHaveLength(1);
  });

  it('the primary hub’s stop ends its worker’s running lease and refuses new ones and new codes until resumed', async () => {
    const machineId = hubMachineId('agent-1');
    const actor = { userId: LOCAL_USER_ID, serverAdmin: false };
    await machines.setCeiling(machineId, actor, 'direct');
    const lease = await machines.startLease(actor, {
      machineId,
      level: 'direct',
      purpose: 'verify',
      root,
      mode: 'acceptEdits',
    });
    expect((await openLeases(db(), machineId)).map((open) => open.id)).toContain(lease.lease.id);

    const stopped = await ask({ op: 'workers.stop' });
    expect(stopped).toMatchObject({ ok: true, result: { stopped: true } });
    expect((stopped as unknown as { result: { ended: number } }).result.ended).toBeGreaterThanOrEqual(1);
    const ended = await db()
      .selectFrom('machine_leases')
      .selectAll()
      .where('id', '=', lease.lease.id)
      .executeTakeFirst();
    expect(ended?.end_reason).toBe('killed');
    // Refused by the stop itself (not only because the worker's socket was dropped: that would say `offline`).
    await expect(
      machines.startLease(actor, { machineId, level: 'direct', purpose: 'again', root, mode: 'acceptEdits' }),
    ).rejects.toMatchObject({ name: 'MachineRefusal', code: 'unavailable' });
    expect(await ask({ op: 'workers.pairingCode', autohubDeviceId: 'agent-9', hostname: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'not-accepting' },
    });
    const during = await status('agent-1');
    expect(during.stopped).toBe(true);
    expect(during.devices[0]).toMatchObject({ state: 'refused', reason: 'stopped' });
    // Its own workers only: Accept workers (the person's own switch) stays on and the gateway keeps serving.
    expect(workerGatewayOf(t.built.services)?.accepting()).toBe(true);
    expect(gatewayUrl()).toMatch(/^https:\/\/127\.0\.0\.1:/);

    expect(await ask({ op: 'workers.resume' })).toMatchObject({ ok: true, result: { stopped: false, ended: 0 } });
    const minted = await mint('agent-1');
    const repaired = await pairWith(minted);
    await connect(repaired.identity, repaired.pin);
    await until(() => machines.isConnected(machineId), 'the worker to reconnect');
    const next = await machines.startLease(actor, {
      machineId,
      level: 'direct',
      purpose: 'after',
      root,
      mode: 'acceptEdits',
    });
    await machines.endLease(next.lease.id, actor);
  });

  it('keeps a built-in worker’s input sources: system and credential folders refused, the rest sent in tree.create', async () => {
    const machineId = hubMachineId('agent-1');
    const url = `/v1/machines/${machineId}/worktree-input-sources`;
    expect(
      (await call('PATCH', `/v1/code/projects/${projectId}/worktree-inputs`, { paths: ['RawAssets', '.ssh'] })).status,
    ).toBe(200);
    for (const refused of [
      { root: '/etc', paths: {} },
      { root: null, paths: { RawAssets: '/home/riley/.ssh/discs' } },
      { root: '/', paths: {} },
      // The root itself is allowed, but the declared input `.ssh` would land in /srv/discs/.ssh.
      { root: '/srv/discs', paths: {} },
      { root: null, paths: { notDeclared: '/srv/discs' } },
      // A folder that HOLDS a refused one is linked whole (review F1): an ancestor of /var/lib, a home, the homes.
      { root: null, paths: { RawAssets: '/var' } },
      { root: null, paths: { RawAssets: '/home/riley' } },
      { root: '/home', paths: { '.ssh': '/srv/discs/fake-ssh' } },
    ]) {
      const answer = await call('PUT', `${url}/${projectId}`, refused);
      expect(answer.status, JSON.stringify(refused)).toBe(400);
    }
    const set = await call<DeviceInputSources>('PUT', `${url}/${projectId}`, {
      root: null,
      paths: { RawAssets: '/srv/discs/RawAssets', '.ssh': '/srv/discs/fake-ssh' },
    });
    expect(set.status).toBe(200);
    expect(set.json).toMatchObject({ machineId, settable: true, canChange: true });
    expect(set.json.sources[0]).toMatchObject({
      projectId,
      readOnly: true,
      paths: { RawAssets: '/srv/discs/RawAssets' },
    });
    expect((await call<DeviceInputSources>('GET', url)).json.sources).toHaveLength(1);

    // A CLI-paired machine keeps its own sources: none settable here, none sent.
    const { code } = await createPairingCode(db(), LOCAL_USER_ID, t.now());
    const cli = await dial({
      url: connectUrl(engine),
      identity: await newIdentity(engine),
      report: report('c'.repeat(64)),
      pairingCode: code,
    });
    cli.socket.close();
    expect(
      (
        await call('PUT', `/v1/machines/${cli.machineId}/worktree-input-sources/${projectId}`, {
          root: '/srv',
          paths: {},
        })
      ).status,
    ).toBe(409);
    const cliMachine = await getMachine(db(), cli.machineId);
    if (cliMachine === null) throw new Error('no CLI machine');
    expect(await sourceOrderFor(db(), t.built.services.db, cliMachine, projectId)).toBeNull();

    // The agent's worker gets the source with its tree.create (it has no CLI to keep one).
    const principal = await localPrincipal(t.built.services.db, t.now());
    const dir = (await openForCode(t.built.services.db, t.built.services, principal, projectId, 'read')).dir;
    git(dir, 'init', '-q', '-b', 'main');
    await writeFile(path.join(dir, 'README.md'), '# NestedGame\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'chore: start');
    const tree = await call<WorkingTree>('POST', `/v1/code/projects/${projectId}/worktrees`, {
      branch: 'feat/discs',
      machineId,
    });
    expect(tree.status, JSON.stringify(tree.json)).toBe(200);
    expect(creates.at(-1)?.source).toEqual({
      root: null,
      paths: { RawAssets: '/srv/discs/RawAssets', '.ssh': '/srv/discs/fake-ssh' },
    });
  });

  it('levels: a worker with no sandboxes starts at the hub’s level; a person’s level is never moved; one machine', async () => {
    const actor = { userId: LOCAL_USER_ID, serverAdmin: false };
    const hubAgents = hubAgentsOf(t.built.services);
    if (hubAgents === undefined) throw new Error('no HubAgents');
    const offered = new Map<string, AppLinkHubMachine>();
    /** The hub offers `agentId` (on top of what it offered before); resolves once the app has taken the offer. */
    const offer = async (agentId: string, fingerprint: string, sandboxes?: boolean): Promise<void> => {
      offered.set(agentId, {
        agentId,
        name: agentId,
        platform: 'linux',
        online: true,
        maxLevel: 'full',
        routes: ['relay'],
        fingerprint,
        ...(sandboxes === undefined ? {} : { sandboxes }),
      });
      t.advance(1000);
      const at = t.now().getTime();
      hubAgents.onFrame({ type: 'hubMachines', machines: [...offered.values()], at: t.now().toISOString() });
      await until(async () => {
        const rows = await db().selectFrom('machine_hub_agents').select(['agent_id', 'offered_at']).execute();
        return [...offered.keys()].every((id) =>
          rows.some((row) => row.agent_id === id && new Date(row.offered_at).getTime() >= at),
        );
      }, 'the offer to land');
    };
    const ceilingOf = async (machineId: string) => (await getMachine(db(), machineId))?.ceiling;

    // An offer that does not say whether the agent places sandboxes: none, so it starts at the hub's level.
    await offer('agent-new', FP_NEW);
    const idNew = hubMachineId('agent-new');
    expect(await getMachine(db(), idNew)).toMatchObject({ sandboxes: false, ceiling: 'full' });
    const fresh = await pairWith(await mint('agent-new', 'new-box'), FP_NEW);
    expect(fresh.machineId).toBe(idNew);
    expect(await getMachine(db(), idNew)).toMatchObject({ sandboxes: false, ceiling: 'full', pairedVia: 'hub' });
    await connect(fresh.identity, fresh.pin, FP_NEW);
    // Its own socket (isConnected is also true while the hub says the agent is online).
    await until(() => machines.linkOf(idNew)?.connected === true, 'the new built-in worker to connect');
    expect(await machines.levelOf(idNew, LOCAL_USER_ID)).toMatchObject({ level: 'full' });
    const direct = await machines.startLease(actor, {
      machineId: idNew,
      level: 'direct',
      purpose: 'direct at once',
      root,
      mode: 'acceptEdits',
    });
    expect(direct.lease.level).toBe('direct');
    await machines.endLease(direct.lease.id, actor);
    await expect(
      machines.startLease(actor, { machineId: idNew, level: 'sandbox', purpose: 'boxed', root, mode: 'acceptEdits' }),
    ).rejects.toMatchObject({ name: 'MachineRefusal', code: 'unsupported' });

    // The Workstation: offered placing sandboxes (Sandbox), the person sets Full, then its built-in worker pairs on that
    // row: Full survives the pairing, a re-offer (no word on sandboxes) and a re-pair.
    await offer('agent-full', FP_FULL, true);
    const idFull = hubMachineId('agent-full');
    expect(await ceilingOf(idFull)).toBe('sandbox');
    await machines.setCeiling(idFull, actor, 'full');
    expect((await pairWith(await mint('agent-full', 'workstation'), FP_FULL)).machineId).toBe(idFull);
    expect(await ceilingOf(idFull)).toBe('full');
    await offer('agent-full', FP_FULL);
    expect(await ceilingOf(idFull)).toBe('full');
    await pairWith(await mint('agent-full', 'workstation'), FP_FULL);
    expect(await ceilingOf(idFull)).toBe('full');
    // A person's lower choice is theirs too: Direct stays Direct though the hub allows Full.
    await machines.setCeiling(idFull, actor, 'direct');
    await offer('agent-full', FP_FULL);
    await pairWith(await mint('agent-full', 'workstation'), FP_FULL);
    expect(await ceilingOf(idFull)).toBe('direct');

    // One machine per agent: its built-in worker paired before the agent was offered (no offer says: Sandbox), and a
    // worker paired by hand on the same device holds the same fingerprint. The offer lands on the built-in worker's
    // machine, and its level nobody set follows the hub up.
    const early = await pairWith(await mint('agent-twin', 'twin-box'), FP_TWIN);
    expect(await ceilingOf(early.machineId)).toBe('sandbox');
    const { code } = await createPairingCode(db(), LOCAL_USER_ID, t.now());
    const byHand = await dial({
      url: connectUrl(engine),
      identity: await newIdentity(engine),
      report: report(FP_TWIN),
      pairingCode: code,
    });
    byHand.socket.close();
    await offer('agent-twin', FP_TWIN);
    expect(hubAgents.entry(early.machineId)?.agentId).toBe('agent-twin');
    expect(hubAgents.entry(byHand.machineId)).toBeUndefined();
    expect(hubAgents.entries().filter((each) => each.agentId === 'agent-twin')).toHaveLength(1);
    expect(await ceilingOf(early.machineId)).toBe('full');
    const rows = await db().selectFrom('machines').select('id').where('autohub_device_id', '=', 'agent-twin').execute();
    expect(rows.map((row) => row.id)).toEqual([early.machineId]);

    // A worker that DOES place sandboxes is not left at a level the hub chose for a machine placing none: offered
    // without a word (Full), it goes back to Sandbox when its worker pairs saying it places them.
    await offer('agent-boxed', FP_BOXED);
    const idBoxed = hubMachineId('agent-boxed');
    expect(await ceilingOf(idBoxed)).toBe('full');
    const boxed = await pairWith(await mint('agent-boxed', 'boxed'), FP_BOXED, true);
    expect(await getMachine(db(), idBoxed)).toMatchObject({ sandboxes: true, ceiling: 'sandbox' });
    // Paired placing none (Full again), it goes back to Sandbox when it connects saying it now places them (A5.36).
    const later = await pairWith(await mint('agent-boxed', 'boxed'), FP_BOXED);
    expect(await ceilingOf(idBoxed)).toBe('full');
    const linked = await connect(later.identity, later.pin, FP_BOXED, true);
    await until(async () => (await ceilingOf(idBoxed)) === 'sandbox', 'the level to follow the worker’s report');
    linked.socket.close();
    // A person's Full there is theirs: kept through a re-pair saying it places sandboxes.
    await machines.setCeiling(idBoxed, actor, 'full');
    await pairWith(await mint('agent-boxed', 'boxed'), FP_BOXED, true);
    expect(await ceilingOf(idBoxed)).toBe('full');
    expect(boxed.machineId).toBe(idBoxed);

    // A person's Full that a pairing before these rules put back to Sandbox (the Workstation) is restored by the next
    // offer: the person's latest choice is the level.
    await offer('agent-low', FP_LOW, true);
    const idLow = hubMachineId('agent-low');
    await machines.setCeiling(idLow, actor, 'full');
    await db().updateTable('machines').set({ ceiling: 'sandbox' }).where('id', '=', idLow).execute();
    await offer('agent-low', FP_LOW, true);
    expect(await ceilingOf(idLow)).toBe('full');

    // This app's own host, offered as an agent and not paired here: it starts at the hub's level too (the owner's
    // localhost, 2026-11-23).
    await offer('agent-host', hostFingerprint());
    const idHost = hubMachineId('agent-host');
    expect(hubAgents.entry(idHost)).toMatchObject({ agentId: 'agent-host', merged: false });
    expect(await getMachine(db(), idHost)).toMatchObject({ isHubHost: true, ceiling: 'full' });
  });

  it('never logs, stores or records a pairing code', async () => {
    expect(codes.length).toBeGreaterThan(5);
    const rows = JSON.stringify([
      await db().selectFrom('machine_pairing_codes').selectAll().execute(),
      await db().selectFrom('machine_events').selectAll().execute(),
      await db().selectFrom('machines').selectAll().execute(),
    ]);
    for (const code of codes) {
      expect(rows).not.toContain(code);
      for (const line of logged) expect(line).not.toContain(code);
    }
  });
});
