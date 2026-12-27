/**
 * verify-command-hang (apphost, 2026-11-25): a `run_on_machine` waited five minutes on a lease whose session's
 * hello never came; neither Stop, a cancel nor ending the lease freed it, only a restart did. The agent had re-paired
 * with the lease's own pairing code just as the lease opened (its built-in worker pairs afresh with every code), so the
 * session's opening went down the socket the re-pair dropped.
 *
 * The real local server on a port, real `cuck worker` identities and WorkerSides over the real gateway endpoint; a
 * worker is made silent the way a re-pairing agent is (its old run stops taking frames, then its socket closes).
 *
 *   §1 a worker that never answers fails within the deadline (`machine_not_answering`), its lease ended
 *   §2 Stop releases the call in under a second (`cancelled_by_person`)
 *   §3 ending the lease releases it (`lease_ended`)
 *   §4 a hello that came, then a call never answered: bounded by the command's timeout and the grace
 *   §5 a worker that re-pairs mid-lease: the session opens on the NEW connection and the call completes
 *
 * Each has its negative control: with the fix switched off (`machineCallSeams.bounded`, the old LAN-road rule) the
 * same wait does not settle within the time the fixed one took.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import type { SessionOpenMessage } from '../../../packages/tool-host/src/protocol/worker.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { machineCallSeams, resetMachineCallSeams } from './call-deadline.ts';
import { MachineCommands } from './commands.ts';
import { enableForOwner, until, workerReport } from './fixture.ts';
import { lanConnection, lanRoadSnapshot } from './lan-road.ts';
import { machinesOf } from './module.ts';
import { createPairingCode, newPairingCode, vouchPairingCode } from './pairing.ts';
import { openLeases, type MachinesTables } from './repo.ts';
import { MachineCallEnded, type MachinesService } from './service.ts';

/** A worker's socket the test can make go silent: its old run stops taking frames, then it closes. */
interface Silenceable extends WorkerSocket {
  stop(): void;
}

function silenceable(socket: WorkerSocket): Silenceable {
  let stopped = false;
  return {
    sendText: (frame) => (stopped ? Promise.resolve() : socket.sendText(frame)),
    sendBinary: (bytes) => (stopped ? Promise.resolve() : socket.sendBinary(bytes)),
    onText: (listener) => {
      socket.onText((frame) => {
        if (!stopped) listener(frame);
      });
    },
    onBinary: (listener) => {
      socket.onBinary((bytes) => {
        if (!stopped) listener(bytes);
      });
    },
    onClose: (listener) => {
      socket.onClose(listener);
    },
    close: () => {
      socket.close();
    },
    stop: () => {
      stopped = true;
    },
  };
}

/** Whether `work` settles within `ms` (the negative controls: the old code does not). */
async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let settled = false;
  work.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((done) => setTimeout(done, ms));
  return settled;
}

/** The time `work` takes to reject, and what it rejected with. */
async function rejection(work: Promise<unknown>): Promise<{ readonly ms: number; readonly error: unknown }> {
  const started = Date.now();
  try {
    await work;
  } catch (error) {
    return { ms: Date.now() - started, error };
  }
  throw new Error('it did not reject');
}

const reasonOf = (error: unknown): string | null => (error instanceof MachineCallEnded ? error.reason : null);

describe('verify-command-hang', () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  let commands: MachineCommands;
  const sides: WorkerSide[] = [];
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const actor = () => ({ userId: t.local.userId, serverAdmin: false });

  /** A host whose `cmd.run` never answers (a hello that came, then a call that hangs on the worker). */
  const hangingCalls =
    (make: (open: SessionOpenMessage) => Promise<ToolHost>) =>
    async (open: SessionOpenMessage): Promise<ToolHost> => {
      const host = await make(open);
      return new Proxy(host, {
        get(target, key) {
          if (key === 'call')
            return (call: { tool: string }, context: unknown) =>
              call.tool === 'cmd.run'
                ? new Promise(() => undefined)
                : (target.call as (c: unknown, x: unknown) => unknown)(call, context);
          const value: unknown = Reflect.get(target, key);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
    };

  /** A paired, connected worker whose socket the test can silence. */
  async function worker(options: { readonly hangCalls?: boolean } = {}) {
    const { code } = await createPairingCode(db(), t.local.userId, t.now());
    const identity = await newIdentity(hub);
    const report = workerReport();
    const paired = await dial({ url: connectUrl(hub), identity, report, pairingCode: code });
    paired.socket.close();
    const live: Identity = {
      stored: { ...identity.stored, machineId: paired.machineId },
      sign: (p) => identity.sign(p),
    };
    const make = hostFactory([root], false, process.env);
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: options.hangCalls === true ? hangingCalls(make) : make,
    });
    sides.push(side);
    const socket = silenceable((await dial({ url: connectUrl(hub), identity: live, report })).socket);
    side.attach(socket);
    await until(() => machines.isConnected(paired.machineId), 'the worker to connect');
    await enableForOwner(machines, paired.machineId, actor());
    return { machineId: paired.machineId, socket, report };
  }

  /**
   * What the agent does with a lease's code: its old run stops (takes no frames), its socket closes, it pairs afresh
   * with the code (a new key, the same machine) and serves on the pairing's own socket.
   */
  async function rePair(machineId: string, old: Silenceable, report: ReturnType<typeof workerReport>): Promise<void> {
    old.stop();
    const code = newPairingCode();
    await vouchPairingCode(db(), t.local.userId, machineId, code, t.now());
    await new Promise((done) => setTimeout(done, 150));
    old.close();
    const identity = await newIdentity(hub);
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([root], false, process.env),
    });
    sides.push(side);
    const paired = await dial({ url: connectUrl(hub), identity, report, pairingCode: code });
    expect(paired.machineId).toBe(machineId);
    side.attach(paired.socket);
  }

  const run = (machineId: string, signal?: AbortSignal, timeoutMs?: number) =>
    commands.run(
      actor(),
      machineId,
      {
        job: 'tool',
        command: 'echo answered',
        root,
        level: 'direct',
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      },
      signal === undefined ? {} : { signal },
    );

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-command-hang-')));
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
    commands = new MachineCommands({ machines, hub: null, db: db() });
  });
  afterEach(() => {
    resetMachineCallSeams();
  });
  afterAll(async () => {
    for (const side of sides) await side.close().catch(() => undefined);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('§1 a worker that never answers fails within the deadline, and its lease ends', async () => {
    machineCallSeams.answerTimeoutMs = () => 400;
    const { machineId, socket } = await worker();
    socket.stop();
    const { ms, error } = await rejection(run(machineId));
    expect(reasonOf(error)).toBe('machine_not_answering');
    expect((error as Error).message).toMatch(/didn’t answer; retry/);
    expect(ms).toBeLessThan(2_000);
    expect(await openLeases(db(), machineId)).toEqual([]);
  }, 20_000);

  it('§1 negative control: unbounded (the old code), the same wait does not settle', async () => {
    machineCallSeams.bounded = () => false;
    const { machineId, socket } = await worker();
    socket.stop();
    expect(await settlesWithin(run(machineId), 2_000)).toBe(false);
  }, 20_000);

  it('§2 Stop releases the call in under a second', async () => {
    const { machineId, socket } = await worker();
    socket.stop();
    const stop = new AbortController();
    const running = run(machineId, stop.signal);
    await until(async () => (await openLeases(db(), machineId)).length === 1, 'the lease to open');
    stop.abort();
    const { ms, error } = await rejection(running);
    expect(reasonOf(error)).toBe('cancelled_by_person');
    expect(ms).toBeLessThan(1_000);
    await until(async () => (await openLeases(db(), machineId)).length === 0, 'the lease to end');
  }, 20_000);

  it('§2 negative control: unbounded, Stop does not release it', async () => {
    machineCallSeams.bounded = () => false;
    const { machineId, socket } = await worker();
    socket.stop();
    const stop = new AbortController();
    const running = run(machineId, stop.signal);
    await until(async () => (await openLeases(db(), machineId)).length === 1, 'the lease to open');
    stop.abort();
    expect(await settlesWithin(running, 1_500)).toBe(false);
  }, 20_000);

  it('§3 ending the lease releases the call', async () => {
    const { machineId, socket } = await worker();
    socket.stop();
    const running = run(machineId);
    await until(async () => (await openLeases(db(), machineId)).length === 1, 'the lease to open');
    const [lease] = await openLeases(db(), machineId);
    if (lease === undefined) throw new Error('no lease');
    const ended = machines.endLease(lease.id, actor(), 'killed');
    const { ms, error } = await rejection(running);
    await ended;
    expect(reasonOf(error)).toBe('lease_ended');
    expect((error as Error).message).toMatch(/kill switch/);
    expect(ms).toBeLessThan(1_000);
  }, 20_000);

  it('§3 negative control: unbounded, ending the lease does not release it', async () => {
    machineCallSeams.bounded = () => false;
    const { machineId, socket } = await worker();
    socket.stop();
    const running = run(machineId);
    await until(async () => (await openLeases(db(), machineId)).length === 1, 'the lease to open');
    const [lease] = await openLeases(db(), machineId);
    if (lease === undefined) throw new Error('no lease');
    await machines.endLease(lease.id, actor(), 'killed');
    expect(await settlesWithin(running, 1_500)).toBe(false);
  }, 20_000);

  it('§4 a call the worker never answers: bounded by its own timeout and the grace', async () => {
    machineCallSeams.graceMs = () => 300;
    const { machineId } = await worker({ hangCalls: true });
    const { ms, error } = await rejection(run(machineId, undefined, 200));
    expect(reasonOf(error)).toBe('machine_not_answering');
    expect(ms).toBeLessThan(3_000);
    expect(await openLeases(db(), machineId)).toEqual([]);
  }, 20_000);

  it('§4 negative control: unbounded, the hanging call is waited for', async () => {
    machineCallSeams.bounded = () => false;
    const { machineId } = await worker({ hangCalls: true });
    expect(await settlesWithin(run(machineId, undefined, 200), 2_000)).toBe(false);
  }, 20_000);

  it('§5 a worker that re-pairs as the lease opens: the session opens on the new connection; the call completes', async () => {
    const { machineId, socket, report } = await worker();
    // Taken before the hub is asked; then the hub delivers the lease's code and the agent re-pairs.
    const before = lanRoadSnapshot(machines, machineId);
    const repaired = rePair(machineId, socket, report);
    expect(await lanConnection(machines, machineId, before, { timeoutMs: 10_000, graceMs: 3_000 })).toBe(true);
    await repaired;
    const link = machines.linkOf(machineId);
    if (link === undefined) throw new Error('no link');
    const session = await link.openSession('verify-repair-new', root, 'acceptEdits', {
      client: { name: 'verify', version: '1' },
      onPermission: () => Promise.resolve('allow_once'),
    });
    const result = await session.call({ id: 'c-new', tool: 'cmd.run', input: { command: 'echo on-the-new-one' } });
    expect(result, JSON.stringify(result)).toMatchObject({
      ok: true,
      output: { exitCode: 0, stdout: 'on-the-new-one\n' },
    });
    session.end('done');
  }, 30_000);

  it('§5 negative control: the old rule (any connection that is up) opens on the dropped one, whose hello never comes', async () => {
    const { machineId, socket, report } = await worker();
    const repaired = rePair(machineId, socket, report);
    // The old rule: the link is up (the old socket has not closed yet), so the session opens at once.
    expect(machines.linkOf(machineId)?.connected).toBe(true);
    const link = machines.linkOf(machineId);
    if (link === undefined) throw new Error('no link');
    const opening = link.openSession('verify-repair-old', root, 'acceptEdits', {
      client: { name: 'verify', version: '1' },
      onPermission: () => Promise.resolve('allow_once'),
    });
    await repaired;
    expect(await settlesWithin(opening, 2_500)).toBe(false);
    link.endSession('verify-repair-old', 'revoked');
  }, 30_000);
});
