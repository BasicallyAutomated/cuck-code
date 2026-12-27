/**
 * Machines as devices, the pure rules (./devices.ts; 2026-11-28: one machine reached several ways is ONE machine,
 * and VMs sit under the machine they run on). Each case names the mistake it keeps out.
 */
import { describe, expect, it } from 'vitest';
import type { MachineDevice } from '../../../src/api/contract/index.ts';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  assignRoutes,
  HARDWARE_PROBE,
  HARDWARE_PROBE_COMMAND,
  hardwareLine,
  identifyingAddress,
  layoutText,
  parseHardware,
  sameMachine,
  type RouteIdentity,
} from './devices.ts';

const owner = 'u1';
const route = (machineId: string, extra: Partial<RouteIdentity> = {}): RouteIdentity => ({
  machineId,
  ownerId: owner,
  name: machineId,
  ...extra,
});

describe('matching connections to machines', () => {
  it('an SSH machine and an AutoHUB agent at the same LAN address are one machine (the SSH name is no hostname)', () => {
    const ssh = route('ssh-1', { name: 'metal01', addresses: ['10.20.12.141'] });
    const agent = route('hub-1', { hostname: 'buildhost', addresses: ['10.20.12.141', '100.64.1.2'] });
    expect(sameMachine(ssh, agent)).toBe(true);
    const { joins, creates } = assignRoutes([agent, ssh], new Map(), () => 'device-new');
    expect(creates).toEqual([{ machineId: 'hub-1', deviceId: 'device-new', name: 'hub-1', ownerId: owner }]);
    expect(joins).toEqual([{ machineId: 'ssh-1', deviceId: 'device-new' }]);
  });

  it('two machines claiming different hostnames stay apart even on a shared address (a VPN or bridge address)', () => {
    const pi = route('hub-pi', { hostname: 'Smallpi', addresses: ['10.20.1.191', '10.8.0.1'] });
    const other = route('hub-x', { hostname: 'gateway-box', addresses: ['10.8.0.1'] });
    expect(sameMachine(pi, other)).toBe(false);
    let next = 0;
    const { joins, creates } = assignRoutes([pi, other], new Map(), () => `d${String((next += 1))}`);
    expect(joins).toEqual([]);
    expect(creates.map((made) => made.deviceId)).toEqual(['d1', 'd2']);
  });

  it('default hostnames claim nothing, and no address in common is no match', () => {
    expect(
      sameMachine(
        route('a', { hostname: 'debian', addresses: ['10.20.1.180'] }),
        route('b', { hostname: 'debian', addresses: ['10.20.1.115'] }),
      ),
    ).toBe(false);
    expect(
      sameMachine(
        route('a', { hostname: 'localhost', addresses: ['10.20.1.142'] }),
        route('b', { addresses: ['10.20.1.142'] }),
      ),
    ).toBe(true);
  });

  it('loopback and link-local addresses never match machines', () => {
    expect(identifyingAddress('127.0.0.1')).toBe(false);
    expect(identifyingAddress('169.254.3.4')).toBe(false);
    expect(identifyingAddress('10.20.12.6')).toBe(true);
    expect(sameMachine(route('a', { addresses: ['127.0.0.1'] }), route('b', { addresses: ['127.0.0.1'] }))).toBe(false);
  });

  it('a connection already on a machine stays there (a person’s move is never undone), and another person’s never matches', () => {
    const kept = assignRoutes(
      [route('ssh-1', { addresses: ['10.20.12.2'] }), route('hub-1', { addresses: ['10.20.12.2'] })],
      new Map([
        ['ssh-1', 'device-a'],
        ['hub-1', 'device-b'],
      ]),
      () => 'unused',
    );
    expect(kept).toEqual({ joins: [], creates: [] });
    expect(
      sameMachine(route('a', { addresses: ['10.0.0.5'] }), {
        ...route('b', { addresses: ['10.0.0.5'] }),
        ownerId: 'u2',
      }),
    ).toBe(false);
  });
});

describe('hardware read by the probe', () => {
  it('reads a Linux machine (real probe output from metal01, 2026-11-28)', () => {
    const output = [
      'os: Debian GNU/Linux 13 (trixie) (kernel 6.17.2-1-pve)',
      'cpu: Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz',
      'threads: 16',
      'sockets_cores: 1x8',
      'memory_gib: 126',
      'gpu: Intel Corporation CoffeeLake-S GT2 [UHD Graphics 630] (rev 02);',
      'disks: nvme1n1 465.8G Samsung SSD 970 EVO 500GB ;',
    ].join('\n');
    expect(parseHardware(output, new Date('2026-11-28T20:00:00Z'))).toEqual({
      cpu: 'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz',
      cores: 8,
      threads: 16,
      memoryGiB: 126,
      gpus: ['Intel Corporation CoffeeLake-S GT2 [UHD Graphics 630] (rev 02)'],
      storage: ['nvme1n1 465.8G Samsung SSD 970 EVO 500GB'],
      os: 'Debian GNU/Linux 13 (trixie) (kernel 6.17.2-1-pve)',
      measuredAt: '2026-11-28T20:00:00.000Z',
    });
  });

  it('reads FreeBSD (the router) and leaves unknown what it does not say', () => {
    const hardware = parseHardware(
      'os: FreeBSD 15.1-RELEASE-p4 OPNsense 26.7.7 (amd64)\ncpu: Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz\nthreads: 4\nmemory_gib: 23\ndisks: cd0;da0\n',
      new Date('2026-11-28T20:00:00Z'),
    );
    expect(hardware).toMatchObject({ cores: null, threads: 4, memoryGiB: 23, gpus: [], storage: ['cd0', 'da0'] });
    expect(hardwareLine(hardware)).toBe(
      'Intel(R) Core(TM) i9-9900K CPU @ 3.60GHz (4 threads); 23 GiB RAM; disks cd0, da0',
    );
  });
});

describe('the probe as one command', () => {
  it('decodes to the probe, and runs from any login shell (the router’s csh could not parse it)', () => {
    const encoded = /^echo ([A-Za-z0-9+/=]+) \| base64 -d \| sh$/.exec(HARDWARE_PROBE_COMMAND)?.[1];
    expect(Buffer.from(encoded ?? '', 'base64').toString('utf8')).toBe(HARDWARE_PROBE);
    for (const shell of ['/bin/sh', '/bin/tcsh', '/bin/csh'].filter((path) => existsSync(path))) {
      const output = execFileSync(shell, ['-c', HARDWARE_PROBE_COMMAND], { encoding: 'utf8' });
      expect(parseHardware(output, new Date()).threads, shell).toBeGreaterThan(0);
    }
  });

  it('negative control: the bare probe is not a command csh can run', () => {
    if (!existsSync('/bin/tcsh') && !existsSync('/bin/csh')) return;
    const csh = existsSync('/bin/tcsh') ? '/bin/tcsh' : '/bin/csh';
    expect(() => execFileSync(csh, ['-c', HARDWARE_PROBE], { encoding: 'utf8', stdio: 'pipe' })).toThrow();
  });
});

describe('the network as a model reads it', () => {
  const device = (id: string, extra: Partial<MachineDevice>): MachineDevice => ({
    id,
    name: id,
    kind: 'unknown',
    runsOn: null,
    guestId: null,
    role: null,
    hardware: null,
    routes: [],
    ...extra,
  });

  it('nests each VM under the machine it runs on, with how each is reached', () => {
    const text = layoutText(
      [
        device('apphost', { kind: 'vm', runsOn: 'metal01', guestId: 'VM 104', role: 'app server', routes: ['ssh-s1'] }),
        device('metal01', { kind: 'physical', role: 'Proxmox node', routes: ['ssh-p1'] }),
        device('archive', { kind: 'physical', role: 'archive NAS' }),
      ],
      (machineId) => (machineId.startsWith('ssh') ? 'ssh' : machineId),
    );
    expect(text).toBe(
      [
        '- metal01 (physical, Proxmox node): reached by ssh',
        '  - apphost (vm, VM 104, app server): reached by ssh',
        '- archive (physical, archive NAS): no connection now',
      ].join('\n'),
    );
  });
});
