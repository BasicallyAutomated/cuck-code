/**
 * verify-devices (2026-11-28; ./devices.ts): machines as devices, through the real local engine and its database.
 *
 *  §1 every connection the Machines list shows is on a machine (`deviceId`, `devices`); a machine with no connection
 *     can be added (one that is off) and is listed;
 *  §2 a VM is put under the machine it runs on, with its guest id, role and typed hardware; a machine cannot run on
 *     itself or on one that runs on it (no loops);
 *  §3 a person says two connections are one machine (moved, pinned: a later list never splits them), and separates
 *     one again;
 *  §4 a machine with connections cannot be removed; one without can, and what ran on it then runs on nothing;
 *  §5 matching joins a new connection to the machine it is by its address (an SSH machine and an agent on the same
 *     LAN address), and leaves a connection a person placed alone.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MachineDevice, MachinesData } from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { MachineDevices } from './devices.ts';
import type { MachinesDb } from './repo.ts';

describe('verify-devices', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  const call = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const response = await t.request(method, url, { token: '', ...(body === undefined ? {} : { body }) });
    return { status: response.statusCode, json: response.body === '' ? null : response.json() };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await call(method, url, body);
    expect(answer.status, JSON.stringify(answer.json)).toBe(200);
    return answer.json as T;
  };
  const db = (): MachinesDb => t.handle.db as unknown as MachinesDb;

  /** A paired worker's row (a connection), as pairing leaves it. */
  const worker = async (id: string, name: string): Promise<void> => {
    await db()
      .insertInto('machines')
      .values({
        id,
        owner_id: LOCAL_USER_ID,
        name,
        public_key: null,
        os: 'linux',
        arch: 'x64',
        tool_host_version: '1.5.0',
        protocol: '1',
        tools: '[]',
        sandboxes: false,
        gpu: false,
        enforcement: null,
        fingerprint: `fp-${id}`,
        is_hub_host: false,
        worker_enabled: true,
        paired_at: t.now(),
        connected_at: null,
        last_seen_at: t.now(),
        revoked_at: null,
      })
      .execute();
  };
  const list = () => ok<MachinesData>('GET', '/v1/machines');
  const deviceOf = (data: MachinesData, machineId: string): MachineDevice | undefined =>
    data.devices?.find((device) => device.routes.includes(machineId));

  it('§1 every connection is on a machine, and a machine with no connection can be added', async () => {
    await worker('w-studio-1', 'studio');
    await worker('w-studio-2', 'studio (worker)');
    const data = await list();
    for (const entry of data.machines) expect(entry.deviceId).toBeDefined();
    expect(deviceOf(data, 'w-studio-1')?.routes).toEqual(['w-studio-1']);
    const archive = await ok<MachineDevice>('POST', '/v1/machine-devices', {
      name: 'archive (TrueNAS)',
      kind: 'physical',
      role: 'archive NAS (down)',
    });
    expect(archive).toMatchObject({ kind: 'physical', routes: [], runsOn: null });
    expect((await list()).devices?.some((device) => device.id === archive.id)).toBe(true);
  });

  it('§2 a VM runs on its host, with its guest id, role and hardware; no machine runs on itself or in a loop', async () => {
    const host = await ok<MachineDevice>('POST', '/v1/machine-devices', { name: 'metal01', kind: 'physical' });
    const vm = await ok<MachineDevice>('POST', '/v1/machine-devices', { name: 'apphost' });
    const placed = await ok<MachineDevice>('PATCH', `/v1/machine-devices/${vm.id}`, {
      kind: 'vm',
      runsOn: host.id,
      guestId: 'VM 104',
      role: 'app server',
      hardware: { cpu: 'i9-9900K', threads: 6, memoryGiB: 47 },
    });
    expect(placed).toMatchObject({ kind: 'vm', runsOn: host.id, guestId: 'VM 104', role: 'app server' });
    expect(placed.hardware).toMatchObject({ cpu: 'i9-9900K', threads: 6, memoryGiB: 47, gpus: [], measuredAt: null });
    expect((await call('PATCH', `/v1/machine-devices/${host.id}`, { runsOn: host.id })).status).toBe(400);
    expect((await call('PATCH', `/v1/machine-devices/${host.id}`, { runsOn: vm.id })).status).toBe(400);
    expect((await call('PATCH', `/v1/machine-devices/${host.id}`, {})).status).toBe(400);
  });

  it('§3 two connections said to be one machine stay one; a separated one gets its own', async () => {
    const before = await list();
    const studio = deviceOf(before, 'w-studio-1');
    if (studio === undefined) throw new Error('no machine for w-studio-1');
    const merged = await ok<MachineDevice>('POST', `/v1/machine-devices/${studio.id}/routes`, {
      machineId: 'w-studio-2',
    });
    expect(merged.routes).toEqual(['w-studio-1', 'w-studio-2']);
    // The machine w-studio-2 was on, made by matching and said nothing about, is gone.
    const after = await list();
    expect(after.devices?.filter((device) => device.routes.includes('w-studio-2'))).toHaveLength(1);
    expect(deviceOf(after, 'w-studio-2')?.id).toBe(studio.id);
    const apart = await ok<MachineDevice>('DELETE', `/v1/machine-devices/${studio.id}/routes/w-studio-2`);
    expect(apart.routes).toEqual(['w-studio-2']);
    expect(deviceOf(await list(), 'w-studio-1')?.routes).toEqual(['w-studio-1']);
  });

  it('§4 a machine with connections stays; one without goes, and what ran on it runs on nothing', async () => {
    const data = await list();
    const studio = deviceOf(data, 'w-studio-1');
    if (studio === undefined) throw new Error('no machine for w-studio-1');
    expect((await call('DELETE', `/v1/machine-devices/${studio.id}`)).status).toBe(409);
    const host = await ok<MachineDevice>('POST', '/v1/machine-devices', { name: 'metal', kind: 'physical' });
    const guest = await ok<MachineDevice>('POST', '/v1/machine-devices', { name: 'ci-a', kind: 'vm', runsOn: host.id });
    expect(guest.runsOn).toBe(host.id);
    await ok('DELETE', `/v1/machine-devices/${host.id}`);
    expect((await list()).devices?.find((device) => device.id === guest.id)?.runsOn).toBeNull();
    // Nothing to measure over: said, never guessed.
    expect((await call('POST', `/v1/machine-devices/${guest.id}/measure`, {})).status).toBe(409);
  });

  it('§5 a new connection joins the machine it is by address; one a person placed is left alone', async () => {
    const devices = new MachineDevices(db(), () => t.now());
    await devices.reconcile([
      {
        machineId: 'hub-buildbox',
        ownerId: LOCAL_USER_ID,
        name: 'buildhost',
        hostname: 'buildhost',
        addresses: ['10.20.12.141'],
      },
    ]);
    await devices.reconcile([
      {
        machineId: 'hub-buildbox',
        ownerId: LOCAL_USER_ID,
        name: 'buildhost',
        hostname: 'buildhost',
        addresses: ['10.20.12.141'],
      },
      { machineId: 'ssh-buildbox', ownerId: LOCAL_USER_ID, name: 'buildbox over ssh', addresses: ['10.20.12.141'] },
      { machineId: 'ssh-other', ownerId: LOCAL_USER_ID, name: 'droplet', addresses: ['203.0.113.10'] },
    ]);
    const ids = await devices.deviceIds();
    expect(ids.get('ssh-buildbox')).toBe(ids.get('hub-buildbox'));
    expect(ids.get('ssh-other')).not.toBe(ids.get('hub-buildbox'));
    // Separated by a person: a later reconcile leaves it on its own machine.
    const buildbox = ids.get('hub-buildbox') ?? '';
    const own = await devices.separate(LOCAL_USER_ID, buildbox, 'ssh-buildbox', 'buildbox over ssh', ['hub-buildbox', 'ssh-buildbox']);
    await devices.reconcile([
      {
        machineId: 'hub-buildbox',
        ownerId: LOCAL_USER_ID,
        name: 'buildhost',
        hostname: 'buildhost',
        addresses: ['10.20.12.141'],
      },
      { machineId: 'ssh-buildbox', ownerId: LOCAL_USER_ID, name: 'buildbox over ssh', addresses: ['10.20.12.141'] },
    ]);
    expect((await devices.deviceIds()).get('ssh-buildbox')).toBe(own.id);
  });
});
