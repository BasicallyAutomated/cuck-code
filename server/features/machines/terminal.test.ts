/**
 * Terminals on a worker (A3.6) through the hub's bridge, end to end in process: the real server and Postgres, a
 * paired worker with the CLI's own terminal handler, a Direct lease, and the code module's live terminals (LiveWork)
 * publishing `code.terminal.output` by offset. A typed command comes back through the realtime events, `exit 5` ends
 * it with 5, a browser asking from an offset gets exactly the rest, and only the lease's holder opens one. The
 * worker's connection dropping mid-output (the wire half) is packages/tool-host/conformance/worker-terminals.test.ts;
 * the Sandbox terminal on a real engine is placement-target.test.ts on the disposable VM.
 * Both dialects (L.8); in local mode the other person is an id nobody holds.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RealtimeEvent } from '../../../src/api/contract/index.ts';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { AppServices } from '../../core/module.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LiveWork } from '../code/live.ts';
import { enableForOwner, ownerOf, pairedWorker, type Fixture } from './fixture.ts';
import { machinesOf } from './module.ts';
import type { MachinesService } from './service.ts';
import { openWorkerTerminal } from './terminal.ts';

const suite =
  process.platform === 'win32'
    ? (name: string, fn: () => void) => describe.skip(name, fn)
    : (name: string, fn: () => void) => describe(name, fn);
suite(`verify-machines: a terminal on a worker (A3.6)`, () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  const sides: WorkerSide[] = [];

  beforeAll(async () => {
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-terminal-')));
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const fixture = (): Fixture => ({ t, hub, root, machines, sides });

  it('types, answers, resumes from an offset for a browser, exits, and is the holder’s alone', async () => {
    const owner = { userId: await ownerOf(t, 'terminal-owner@example.com') };
    const other = { userId: randomUUID() };
    const { machineId } = await pairedWorker(fixture(), owner.userId);
    const asOwner = { userId: owner.userId, serverAdmin: false };
    await enableForOwner(machines, machineId, asOwner);
    const lease = await machines.startLease(asOwner, {
      machineId,
      level: 'direct',
      purpose: 'a terminal',
      root,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    const events: RealtimeEvent[] = [];
    const services: AppServices = {
      ...t.built.services,
      hooks: {
        ...t.built.services.hooks,
        publishRealtime: (_db, _audience, event) => {
          events.push(event);
          return Promise.resolve();
        },
      },
    };
    const work = new LiveWork(services);
    const sink = { data: () => undefined, exit: () => undefined };
    await expect(
      openWorkerTerminal(machines, lease.lease.id, other.userId, { cols: 80, rows: 24 }, sink),
    ).rejects.toThrow(/No such lease/);
    const view = await work.openTerminal('p1', owner.userId, { cols: 80, rows: 24 }, (out) =>
      openWorkerTerminal(machines, lease.lease.id, owner.userId, { cols: 80, rows: 24 }, out),
    );
    const text = (): string =>
      events.flatMap((e) => (e.type === 'code.terminal.output' && e.terminalId === view.id ? [e.data] : [])).join('');
    const offsets = (): boolean => {
      let at = 0;
      for (const e of events) {
        if (e.type !== 'code.terminal.output' || e.terminalId !== view.id) continue;
        if (e.offset !== at) return false;
        at += e.data.length;
      }
      return true;
    };
    await work.input('p1', owner.userId, view.id, 'echo hi-$((6*7)); pwd\r');
    const deadline = Date.now() + 15_000;
    while (!text().includes('hi-42') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    expect(text(), JSON.stringify(events.slice(-5))).toContain('hi-42');
    expect(text()).toContain(root);
    expect(offsets()).toBe(true);
    const replayed: RealtimeEvent[] = [];
    work.attachTerminal('p1', owner.userId, view.id, 3, (event) => replayed.push(event));
    expect(replayed.flatMap((e) => (e.type === 'code.terminal.output' ? [e.data] : [])).join('')).toBe(text().slice(3));
    await work.input('p1', owner.userId, view.id, 'exit 5\r');
    while (!events.some((e) => e.type === 'code.exit' && e.streamId === view.id) && Date.now() < deadline + 15_000)
      await new Promise((r) => setTimeout(r, 25));
    expect(events.find((e) => e.type === 'code.exit' && e.streamId === view.id)).toMatchObject({ exitCode: 5 });
    await work.dispose();
  });
});
