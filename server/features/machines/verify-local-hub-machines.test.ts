/**
 * verify-local-hub-machines (L.20 and P.23, the app's halves). The real local engine as server/main.ts starts it
 * (`startServer(config, LOCAL_MODULES)`: MODE=local on SQLite, loopback, a launch token), linked to a stand-in
 * hub that speaks 2.1 with L.20's frames (../app-link/testing/stand-in-hub.ts), whose agents are the real worker code
 * (./testing/stand-in-agents.ts: WorkerSide, the Node tool host, the worker's runner for Sandbox). This machine also
 * runs a real `cuck worker` paired the standalone way, so its own agent has something to merge into.
 *
 *   §1  unlinked, the machine list holds only the standalone machine (negative control: no agent machines)
 *   §2  linked, the hub's agents appear once each, "from AutoHUB"; this machine's own agent merges by fingerprint
 *       into the standalone entry and is not capped by the offer; offered again, nothing doubles
 *   §3  a session leases an agent and runs a command through relayed tool-host frames: Sandbox by default (in the
 *       agent's runner), Direct once the machine is set to Direct; every frame ≤ 64 KiB and in order; audited
 *   §4  the hub decides at every lease: a non-admin is refused, an impersonating admin is refused; no lease opens
 *   §5  the LAN road: `lease.open` names this app's worker gateway (its URL, its pin, a code the APP made: the shape
 *       the hub's parser accepts); the agent dials the GATEWAY pinned with that code and joins the same entry
 *   §5b a command routed over that LAN connection itself (`POST /v1/machines/:id/commands`, job `tool`) runs there;
 *       a call after the hub closes the LAN lease does not (`lanCallRefusedAfterClose`)
 *   §6  a lease the hub closes ends here
 *   §7  P.23: an agent machine's notes are the hub's (the fleet, the panel), changed at the hub only
 *   §9  the ssh road (cc211): a shell over a relayed agent's SSH runs in a Full lease the hub granted and returns its
 *       result (`sshOnLease`), audited; refused below Full, and where there is no SSH road
 *   §8  unlinking removes the agent machines and ends their leases; the standalone machine stays, with its own notes
 *
 * Mutants, each caught by the check named: a duplicate entry (`ownMachineOnce`), a lease without the hub's yes
 * (`refusedByHub`), an SSH command sent without an open lease (`sshOnLease`), a LAN call after the hub closed its
 * lease (`lanCallRefusedAfterClose`).
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppLinkHubMachine,
  AppLinkLeaseFrame,
  AppLinkLeaseOpen,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { APP_LINK_MAX_TOOL_HOST_FRAME_BYTES } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import type {
  AppLinkStatus,
  MachineEntry,
  MachinePairingCode,
  MachinesData,
  RunMachineCommandResult,
  WorkerGateway,
} from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { HttpError } from '../../core/errors.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { appLinkSeams, resetAppLinkSeams } from '../app-link/seams.ts';
import { StandInHub } from '../app-link/testing/stand-in-hub.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { fleetOf } from '../fleet/module.ts';
import { LOCAL_MODULES } from '../index.ts';
import { workerReport } from './fixture.ts';
import { hubAgentSeams, hubMachineId, resetHubAgentSeams } from './hub-agents.ts';
import { SSH_AUDIT_TOOL } from './commands.ts';
import { toolAudit, type LeasedHost } from './leases.ts';
import { MachineCommands } from './commands.ts';
import { hubAgentsOf, machinesOf } from './module.ts';
import { hostFingerprint, newPairingCode } from './pairing.ts';
import { getMachine, openLeases, type MachinesTables } from './repo.ts';
import { MachineRefusal } from './service.ts';
import { StandInAgents } from './testing/stand-in-agents.ts';

const TOKEN = randomBytes(24).toString('hex');
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const OTHER = 'e'.repeat(64);
const LAN = 'd'.repeat(64);

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

/** A worker folder in the runner's layout, with a runner over HostExecEngine (Sandbox commands as host execs). */
async function workerFolder(
  dir: string,
  name: string,
): Promise<{ root: string; folder: string; engine: HostExecEngine; runner: WorkerRunner }> {
  const root = join(dir, name);
  const folder = join(root, 'server', PROJECT);
  await mkdir(folder, { recursive: true });
  const engine = new HostExecEngine();
  const uid = process.getuid?.() ?? 1000;
  const runner = new WorkerRunner({
    config: parseConfig({
      runnerId: `${name}-runner`,
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: root,
      sandboxUid: uid,
      sandboxGid: uid,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: root,
  });
  return { root, folder, engine, runner };
}

describe('verify-local-hub-machines (L.20, P.23: AutoHUB agents as the app’s machines)', () => {
  let dir: string;
  let hub: StandInHub;
  let server: RunningServer;
  let agents: StandInAgents;
  let relayAgent: Awaited<ReturnType<typeof workerFolder>>;
  let lanAgent: Awaited<ReturnType<typeof workerFolder>>;
  let ownMachineId: string;
  const sides: WorkerSide[] = [];
  const leases: LeasedHost[] = [];
  /** Who asks at the hub: the plugin's gate (P.24) decides by it. */
  let asker: 'admin' | 'member' | 'impersonating' = 'admin';

  const A = 'agent-relay';
  const B = 'agent-lan';
  const OWN = 'agent-own';
  const idA = hubMachineId(A);
  const idB = hubMachineId(B);

  const offer = (extra: readonly AppLinkHubMachine[] = []): AppLinkHubMachine[] => [
    {
      agentId: A,
      name: 'Workshop PC',
      platform: 'linux',
      online: true,
      maxLevel: 'full',
      routes: ['relay', 'ssh'],
      fingerprint: OTHER,
      sandboxes: true,
      businessId: 'biz-studio',
      notes: [
        {
          id: 'n1',
          body: 'The owner’s apps always win here.',
          authorName: 'Riley',
          ai: false,
          updatedAt: new Date().toISOString(),
        },
      ],
    },
    {
      agentId: B,
      name: 'Office box',
      platform: 'linux',
      online: true,
      maxLevel: 'direct',
      routes: ['lan-tool-host'],
      fingerprint: LAN,
    },
    {
      agentId: OWN,
      name: 'This machine (agent)',
      platform: 'linux',
      online: true,
      maxLevel: 'sandbox',
      routes: ['relay'],
      fingerprint: hostFingerprint(),
    },
    ...extra,
  ];

  /** The plugin's gate as the stand-in plays it: v1 platform admins hold everything; impersonation refused. */
  function policy(open: AppLinkLeaseOpen): AppLinkLeaseFrame {
    if (asker !== 'admin') {
      return {
        type: 'lease',
        leaseId: open.leaseId,
        status: 'refused',
        reason: asker === 'member' ? 'not-permitted' : 'impersonation',
      };
    }
    // As the plugin's book does (ah103): the LAN road exactly when the app named its gateway, else the relay.
    if (open.gateway !== undefined)
      return {
        type: 'lease',
        leaseId: open.leaseId,
        status: 'granted',
        level: open.level,
        route: 'lan-tool-host',
        pairingCode: open.gateway.pairingCode,
      };
    return { type: 'lease', leaseId: open.leaseId, status: 'granted', level: open.level, route: 'relay' };
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text === '' ? null : JSON.parse(text)) as T };
  }
  const list = async () => (await local<MachinesData>('GET', '/v1/machines')).json.machines;
  const entry = async (id: string) => (await list()).find((machine) => machine.id === id);
  const machines = () => {
    const found = machinesOf(server.built.services);
    if (found === undefined) throw new Error('no machines module');
    return found;
  };
  const db = () => server.built.services.db.$extendTables<MachinesTables>();

  async function lease(machineId: string, level: 'sandbox' | 'direct', folder: string, sessionId?: string) {
    const host = await machines().startLease(
      { userId: LOCAL_USER_ID, serverAdmin: false },
      {
        machineId,
        level,
        purpose: `verify ${level}`,
        root: folder,
        mode: 'acceptEdits',
        ...(sessionId === undefined ? {} : { sessionId }),
        onPermission: () => Promise.resolve('allow_once'),
      },
    );
    leases.push(host);
    return host;
  }

  const refusalOf = async (work: () => Promise<unknown>): Promise<string> => {
    try {
      await work();
      return 'none';
    } catch (error) {
      return error instanceof MachineRefusal ? error.code : `error: ${(error as Error).message}`;
    }
  };

  /**
   * The check the duplicate-entry mutant must fail: this machine's own agent, offered afresh (the agent installed,
   * or its offer withdrawn and made again), is ONE entry with the standalone machine, not a second one.
   */
  async function ownMachineOnce(): Promise<boolean> {
    hub.offerMachines(offer().filter((machine) => machine.agentId !== OWN));
    await until('the own agent to leave', async () => (await entry(ownMachineId))?.hub === undefined);
    hub.offerMachines(offer());
    await until('the own agent to come back', async () =>
      (await list()).some((machine) => machine.hub?.agentId === OWN),
    );
    const rows = await list();
    return rows.length === 3 && rows.find((machine) => machine.id === ownMachineId)?.hub?.agentId === OWN;
  }

  /** Puts the offer back the way the suite expects it (after a mutant left a second entry behind). */
  async function settle(): Promise<void> {
    hub.offerMachines(offer().filter((machine) => machine.agentId !== OWN));
    await until('the own agent to leave', async () => !(await list()).some((m) => m.hub?.agentId === OWN));
    hub.offerMachines(offer());
    await until('the offer to settle', async () => (await entry(ownMachineId))?.hub?.agentId === OWN);
  }

  /** The check the no-yes mutant must fail: a non-admin's lease is refused BY THE HUB, and no lease opens. */
  async function refusedByHub(): Promise<boolean> {
    asker = 'member';
    const before = (await openLeases(db(), idA)).length;
    const code = await refusalOf(() => lease(idA, 'sandbox', relayAgent.folder));
    const after = (await openLeases(db(), idA)).length;
    asker = 'admin';
    return code === 'forbidden' && after === before;
  }

  const command = (machineId: string, body: Record<string, unknown>) =>
    local<RunMachineCommandResult>('POST', `/v1/machines/${machineId}/commands`, body);

  /**
   * The check the ssh-without-lease mutant must fail: a shell on the relayed agent runs and answers its output, and
   * every `lease.ssh` the hub received named a lease it had granted (and holds at Full).
   */
  async function sshOnLease(): Promise<boolean> {
    const seen = hub.sshItems.length;
    const ran = await command(idA, { job: 'shell', command: 'echo shell-ok; echo settled > ssh.txt' });
    const fresh = hub.sshItems.slice(seen);
    return (
      ran.status === 200 &&
      ran.json.road === 'ssh' &&
      ran.json.ran &&
      ran.json.exitCode === 0 &&
      ran.json.output === 'shell-ok\n' &&
      fresh.length === 1 &&
      fresh.every((entry) => entry.onOpenLease)
    );
  }

  /**
   * The check the LAN-after-close mutant must fail: on the LAN road the hub cannot cut the agent's own connection to
   * this app, so its close is the app's to honour: once the hub closes the lease, a call through it does not run.
   */
  async function lanCallRefusedAfterClose(): Promise<boolean> {
    const host = await lease(idB, 'direct', lanAgent.folder);
    const before = await host.call({ id: `b-${host.lease.id}`, tool: 'cmd.run', input: { command: 'echo before' } });
    if (!before.ok) return false;
    hub.closeLease(host.lease.id, 'killed-at-hub');
    await until(
      'the LAN lease to end',
      async () => !(await openLeases(db(), idB)).some((l) => l.id === host.lease.id),
      1_500,
    ).catch(() => undefined);
    const marker = `after-${host.lease.id}.txt`;
    const after = await host
      .call({ id: `a-${host.lease.id}`, tool: 'cmd.run', input: { command: `echo after > ${marker}` } })
      .catch(() => ({ ok: false }));
    const ran = await stat(join(lanAgent.folder, marker)).then(
      () => true,
      () => false,
    );
    await machines()
      .endLease(host.lease.id, { userId: LOCAL_USER_ID, serverAdmin: false })
      .catch(() => undefined);
    return !after.ok && !ran;
  }

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'verify-local-hub-machines-')));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({
      apiVersion: '2.1',
      heartbeatMs: 150,
      capabilities: [
        'projects',
        'sessions',
        'machines',
        'files',
        'rows',
        'transfers',
        'api',
        'events',
        'hubMachines',
        'leases',
        'sshOutputStream',
      ],
    });
    hub.leasePolicy = policy;
    await hub.start();
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    server = await startServer(config, LOCAL_MODULES);
    relayAgent = await workerFolder(dir, 'agent-relay');
    lanAgent = await workerFolder(dir, 'agent-lan');
    agents = new StandInAgents(hub, () => server.url, [
      { agentId: A, root: relayAgent.root, fingerprint: OTHER, runner: relayAgent.runner },
      { agentId: B, root: lanAgent.root, fingerprint: LAN, runner: null },
    ]);

    // This machine's own worker, paired the standalone way (its fingerprint is this host's).
    const own = await workerFolder(dir, 'own');
    const made = await local<MachinePairingCode>('POST', '/v1/machines/pairing-codes', {});
    expect(made.status).toBe(200);
    const identity = await newIdentity(server.url);
    const report = { ...workerReport(hostFingerprint()), sandboxes: true };
    const paired = await dial({ url: connectUrl(server.url), identity, report, pairingCode: made.json.code });
    paired.socket.close();
    ownMachineId = paired.machineId;
    const live: Identity = { stored: { ...identity.stored, machineId: ownMachineId }, sign: (p) => identity.sign(p) };
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([own.root], false, process.env, own.runner),
    });
    sides.push(side);
    side.attach((await dial({ url: connectUrl(server.url), identity: live, report })).socket);
    await until('the standalone worker to connect', async () => (await entry(ownMachineId))?.online === true);
  }, 90_000);

  afterAll(async () => {
    resetAppLinkSeams();
    resetHubAgentSeams();
    await agents.close();
    for (const side of sides) await side.close().catch(() => undefined);
    relayAgent.runner.close();
    lanAgent.runner.close();
    await server.stop();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  }, 60_000);

  it('§1 negative control: unlinked, no agent machines (an offer has nowhere to land)', async () => {
    hub.offerMachines(offer());
    await new Promise((done) => setTimeout(done, 300));
    const rows = await list();
    expect(rows.map((m) => m.id)).toEqual([ownMachineId]);
    expect(rows.some((m) => m.hub !== undefined)).toBe(false);
  });

  it('§2 linked: the hub’s agents appear once each; this machine’s own agent merges by fingerprint, uncapped', async () => {
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until(
      'connected',
      async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json.state === 'connected',
    );
    expect((await local<AppLinkStatus>('GET', '/v1/app-link')).json.capabilities).toEqual(
      expect.arrayContaining(['hubMachines', 'leases']),
    );
    await until('the agents to appear', async () => (await list()).length === 3);
    const rows = await list();
    expect(rows.map((m) => m.id).sort()).toEqual([idA, idB, ownMachineId].sort());
    const a = rows.find((m) => m.id === idA);
    expect(a).toMatchObject({
      name: 'Workshop PC',
      online: true,
      ceiling: 'sandbox',
      level: 'sandbox',
      levelReason: 'owner',
    });
    expect(a?.hub).toMatchObject({
      agentId: A,
      merged: false,
      maxLevel: 'full',
      routes: ['relay', 'ssh'],
      businessId: 'biz-studio',
    });
    const own = rows.find((m) => m.id === ownMachineId);
    expect(own?.hub).toMatchObject({ agentId: OWN, merged: true });
    // Not capped by the offer (the hub offered Sandbox): its own ceiling decides.
    expect(
      (await local<MachineEntry>('PATCH', `/v1/machines/${ownMachineId}`, { ceiling: 'direct' })).json,
    ).toMatchObject({ level: 'direct', levelReason: 'owner' });
    // Capped by the offer elsewhere: B is offered at Direct, its ceiling here at Full.
    expect((await local<MachineEntry>('PATCH', `/v1/machines/${idB}`, { ceiling: 'full' })).json).toMatchObject({
      level: 'direct',
      levelReason: 'hub_limit',
    });
    // The hub's machine is not this app's to revoke.
    expect((await local<unknown>('DELETE', `/v1/machines/${idA}`)).status).toBe(403);
    // Offered again (a reconnect, a change), nothing doubles.
    expect(await ownMachineOnce()).toBe(true);
  }, 60_000);

  it('§3 a session leases an agent: relayed frames, Sandbox by default, Direct when set; audited', async () => {
    const boxed = await lease(idA, 'sandbox', relayAgent.folder, 'session-1');
    expect(boxed.lease.level).toBe('sandbox');
    expect(machines().hostOfSession('session-1', LOCAL_USER_ID)).toBe(boxed);
    const ran = await boxed.call({ id: 'c1', tool: 'cmd.run', input: { command: 'echo boxed > boxed.txt' } });
    expect(ran).toMatchObject({ ok: true });
    expect(await readFile(join(relayAgent.folder, 'boxed.txt'), 'utf8')).toBe('boxed\n');
    // In the agent's runner (its sandbox), not beside it.
    expect(relayAgent.engine.execs.filter((exec) => exec.argv.includes('cc-run'))).toHaveLength(1);
    expect(hub.leaseOpens.at(-1)).toMatchObject({ agentId: A, level: 'sandbox', sessionId: 'session-1' });
    expect(hub.relayed.up).toBeGreaterThan(0);
    expect(hub.relayed.down).toBeGreaterThan(0);
    expect(hub.relayRefusals).toEqual([]);
    expect(APP_LINK_MAX_TOOL_HOST_FRAME_BYTES).toBe(64 * 1024);
    expect(await toolAudit(db(), boxed.lease.id)).toEqual([{ tool: 'cmd.run', target: 'echo', ok: true }]);
    // Sync, collect and lanes over this relayed lease ride its frames (cc232): verify-relayed-transfers proves them.
    expect(machines().roadOfLease(boxed.lease.id)).toBe('relay');

    // Direct is above the Sandbox ceiling (refused here, before the hub is asked).
    const asked = hub.leaseOpens.length;
    expect(await refusalOf(() => lease(idA, 'direct', relayAgent.folder))).toBe('level');
    expect(hub.leaseOpens.length).toBe(asked);
    expect((await local<MachineEntry>('PATCH', `/v1/machines/${idA}`, { ceiling: 'direct' })).json.level).toBe(
      'direct',
    );
    const direct = await lease(idA, 'direct', relayAgent.folder, 'session-2');
    expect(direct.lease.level).toBe('direct');
    expect(
      await direct.call({ id: 'c2', tool: 'cmd.run', input: { command: 'echo direct > direct.txt' } }),
    ).toMatchObject({ ok: true });
    expect(await readFile(join(relayAgent.folder, 'direct.txt'), 'utf8')).toBe('direct\n');
    expect(relayAgent.engine.execs.filter((exec) => exec.argv.includes('cc-run'))).toHaveLength(1);
    expect(hub.relayRefusals).toEqual([]);
    const shown = await entry(idA);
    expect(shown?.leases.map((l) => l.level).sort()).toEqual(['direct', 'sandbox']);
  }, 60_000);

  it('§4 the hub decides at every lease: a non-admin and an impersonating admin are refused', async () => {
    expect(await refusedByHub()).toBe(true);
    asker = 'impersonating';
    const before = (await openLeases(db(), idA)).length;
    expect(await refusalOf(() => lease(idA, 'sandbox', relayAgent.folder))).toBe('forbidden');
    expect((await openLeases(db(), idA)).length).toBe(before);
    asker = 'admin';
  }, 30_000);

  it('§5 the LAN road: lease.open names the gateway with the app’s own code; the agent dials it, same entry', async () => {
    const gateway = (await local<WorkerGateway>('GET', '/v1/worker-gateway')).json;
    expect(gateway).toMatchObject({ running: true, acceptWorkers: true });
    const onLan = await lease(idB, 'direct', lanAgent.folder);
    expect(agents.lanMachineOf(B)).toBe(idB);
    // The gateway object, in the shape the hub's parser accepts (ah103 items.ts gatewayOf): an https URL, a pin of 64
    // hex once colons go, and an 8-character code of the pairing alphabet the APP made (the hub makes none).
    const named = hub.leaseOpens.at(-1)?.gateway;
    expect(hub.leaseOpens.at(-1)).toMatchObject({ agentId: B, level: 'direct' });
    expect(named?.url).toBe(gateway.url);
    expect(new URL(named?.url ?? 'http://x').protocol).toBe('https:');
    expect(named?.fingerprint).toBe(gateway.fingerprint);
    expect(named?.fingerprint.replace(/:/g, '').toLowerCase()).toMatch(/^[0-9a-f]{64}$/);
    expect(named?.pairingCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    // The agent dialled the GATEWAY (not the engine's loopback), pinned, and paired with the app's code.
    expect(agents.lanDials.at(-1)).toEqual({ url: gateway.url, pin: gateway.fingerprint });
    expect(agents.lanPairings).toContain(named?.pairingCode);
    expect(await onLan.call({ id: 'c3', tool: 'cmd.run', input: { command: 'echo lan > lan.txt' } })).toMatchObject({
      ok: true,
    });
    expect(await readFile(join(lanAgent.folder, 'lan.txt'), 'utf8')).toBe('lan\n');
    expect((await getMachine(db(), idB))?.publicKey).not.toBeNull();
    expect((await list()).length).toBe(3);
    // A code this app never made pairs nothing.
    const stranger = await newIdentity(server.url);
    await expect(
      dial({
        url: connectUrl(server.url),
        identity: stranger,
        report: workerReport(LAN),
        pairingCode: newPairingCode(),
      }),
    ).rejects.toMatchObject({ reason: 'bad_code' });
  }, 60_000);

  it('§5b a command over the LAN connection itself; a LAN call after the hub’s close does not run', async () => {
    const opens = hub.leaseOpens.length;
    const routed = await command(idB, { job: 'tool', level: 'direct', root: lanAgent.folder, command: 'echo routed' });
    expect(routed.status, JSON.stringify(routed.json)).toBe(200);
    expect(routed.json.error).toBeNull();
    expect(routed.json).toMatchObject({ road: 'lan-tool-host', ran: true, exitCode: 0, output: 'routed\n' });
    // The hub was asked (with the gateway), and the lease ended with the command.
    expect(hub.leaseOpens.length).toBe(opens + 1);
    expect(hub.leaseOpens.at(-1)?.gateway).toBeDefined();
    expect((await openLeases(db(), idB)).some((l) => l.id === routed.json.leaseId)).toBe(false);
    expect(await toolAudit(db(), routed.json.leaseId)).toEqual([{ tool: 'cmd.run', target: 'echo', ok: true }]);
    expect(await lanCallRefusedAfterClose()).toBe(true);
  }, 60_000);

  it('§6 a lease the hub closes ends here', async () => {
    const [target] = await openLeases(db(), idA);
    if (target === undefined) throw new Error('no open lease on the relayed agent');
    hub.closeLease(target.id, 'revoked-at-hub');
    await until('the lease to end', async () => !(await openLeases(db(), idA)).some((l) => l.id === target.id));
  }, 30_000);

  it('§7 P.23: an agent machine’s notes are the hub’s, changed at the hub only', async () => {
    const fleet = fleetOf(server.built.services);
    if (fleet === undefined) throw new Error('no fleet module');
    expect(fleet.notes.list(idA).map((note) => note.body)).toEqual(['The owner’s apps always win here.']);
    expect((await entry(idA))?.hub?.notes.map((note) => note.body)).toEqual(['The owner’s apps always win here.']);
    await expect(fleet.notes.add(idA, 'mine', { id: LOCAL_USER_ID, name: 'Me', ai: false })).rejects.toBeInstanceOf(
      HttpError,
    );
    // The hub changes them: the next offer carries the new set.
    const changed = offer().map((machine) =>
      machine.agentId !== A
        ? machine
        : {
            ...machine,
            notes: [
              {
                id: 'n2',
                body: 'Reboots at 3 am.',
                authorName: 'An agent',
                ai: true,
                updatedAt: new Date().toISOString(),
              },
            ],
          },
    );
    hub.offerMachines(changed);
    await until('the new notes', () => fleet.notes.list(idA)[0]?.body === 'Reboots at 3 am.');
    expect(fleet.notes.list(idA)[0]?.updatedBy.ai).toBe(true);
    hub.offerMachines(offer());
  }, 30_000);

  it('MUTANT caught: with merging switched off, this machine’s agent is a second entry', async () => {
    hubAgentSeams.mergeByFingerprint = () => false;
    try {
      expect(await ownMachineOnce()).toBe(false);
    } finally {
      resetHubAgentSeams();
      await settle();
    }
    expect((await list()).length).toBe(3);
  }, 30_000);

  it('MUTANT caught: a lease taken without the hub’s yes is not refused by the hub', async () => {
    hubAgentSeams.awaitHubGrant = () => false;
    hubAgentSeams.connectTimeoutMs = () => 1_500;
    try {
      expect(await refusedByHub()).toBe(false);
    } finally {
      resetHubAgentSeams();
      asker = 'admin';
    }
  }, 30_000);

  it('§9 the ssh road: a shell over the relayed agent’s SSH, in a Full lease the hub granted; audited', async () => {
    // Below Full: refused here, before the hub is asked.
    const asked = hub.leaseOpens.length;
    const low = await command(idA, { job: 'shell', command: 'echo no' });
    expect(low.status).toBe(403);
    expect(hub.leaseOpens.length).toBe(asked);
    expect((await local<MachineEntry>('PATCH', `/v1/machines/${idA}`, { ceiling: 'full' })).json.level).toBe('full');
    expect(await sshOnLease()).toBe(true);
    expect(await readFile(join(relayAgent.root, 'ssh.txt'), 'utf8')).toBe('settled\n');
    const open = hub.leaseOpens.at(-1);
    expect(open).toMatchObject({ agentId: A, level: 'full' });
    expect(open?.gateway).toBeUndefined();
    const leaseId = open?.leaseId ?? '';
    expect((await openLeases(db(), idA)).some((l) => l.id === leaseId)).toBe(false);
    await until('the hub to hear the lease close', () => hub.leaseCloses.some((close) => close.leaseId === leaseId));
    expect(await toolAudit(db(), leaseId)).toEqual([{ tool: SSH_AUDIT_TOOL, target: 'echo', ok: true }]);
    // No SSH road: the LAN-only agent, and the machine paired here.
    expect((await command(idB, { job: 'shell', command: 'echo no' })).status).toBe(400);
    expect((await command(ownMachineId, { job: 'shell', command: 'echo no' })).status).toBe(400);
    // A failing command still answers its result (it ran).
    const failing = await command(idA, { job: 'shell', command: 'exit 3' });
    expect(failing.json).toMatchObject({ road: 'ssh', ran: true, exitCode: 3 });
  }, 60_000);

  it('§9b a shell command’s output reaches the caller as it arrives (2.9 `sshOutputStream`), in order', async () => {
    const run = async (stream: { data: string; seq?: number }[] | null) => {
      hub.sshStream = stream;
      const seen: string[] = [];
      try {
        const hubAgents = hubAgentsOf(server.built.services);
        if (hubAgents === undefined) throw new Error('no hub agents');
        const commands = new MachineCommands({ machines: machines(), hub: hubAgents, db: db() });
        const result = await commands.run(
          { userId: LOCAL_USER_ID, serverAdmin: false },
          idA,
          { job: 'shell', command: 'echo live' },
          { onOutput: (data: string) => seen.push(data) },
        );
        return { seen, result };
      } finally {
        hub.sshStream = null;
      }
    };
    const inOrder = await run([{ data: 'one\n' }, { data: 'two\n' }]);
    expect(inOrder.seen).toEqual(['one\n', 'two\n']);
    expect(inOrder.result).toMatchObject({ ran: true, exitCode: 0 });
    // Negative control: a frame out of its sequence is dropped (the second never arrives), the answer still stands.
    const skewed = await run([{ data: 'one\n' }, { data: 'two\n', seq: 5 }]);
    expect(skewed.seen).toEqual(['one\n']);
    expect(skewed.result).toMatchObject({ ran: true });
    // Nothing is streamed to a caller that did not ask.
    hub.sshStream = [{ data: 'x' }];
    expect(await sshOnLease()).toBe(true);
    hub.sshStream = null;
  }, 60_000);

  it('MUTANT caught: an SSH command sent without an open lease', async () => {
    hubAgentSeams.sshNeedsLease = () => false;
    try {
      expect(await sshOnLease()).toBe(false);
      expect(hub.sshItems.at(-1)?.onOpenLease).toBe(false);
    } finally {
      resetHubAgentSeams();
    }
    expect(await sshOnLease()).toBe(true);
  }, 30_000);

  it('MUTANT caught: a LAN call still runs after the hub closed its lease', async () => {
    hubAgentSeams.endOnHubClose = () => false;
    try {
      expect(await lanCallRefusedAfterClose()).toBe(false);
    } finally {
      resetHubAgentSeams();
    }
  }, 30_000);

  it('§8 unlinking removes the agent machines and ends their leases; the standalone machine stays', async () => {
    const before = await openLeases(db());
    expect(before.some((l) => l.machineId === idA || l.machineId === idB)).toBe(true);
    expect((await local<AppLinkStatus>('DELETE', '/v1/app-link')).status).toBe(200);
    const rows = await list();
    expect(rows.map((m) => m.id)).toEqual([ownMachineId]);
    expect(rows[0]?.hub).toBeUndefined();
    expect((await openLeases(db())).some((l) => l.machineId === idA || l.machineId === idB)).toBe(false);
    const fleet = fleetOf(server.built.services);
    expect(fleet?.notes.list(idA)).toEqual([]);
    // Standalone again, this machine keeps its own A3.25 notes (merged, they were AutoHUB's).
    await fleet?.notes.add(ownMachineId, 'Kept here.', { id: LOCAL_USER_ID, name: 'Me', ai: false });
    expect(fleet?.notes.list(ownMachineId).map((note) => note.body)).toEqual(['Kept here.']);
  }, 30_000);
});
