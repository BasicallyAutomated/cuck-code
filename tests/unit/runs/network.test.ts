/**
 * A run's network modes (A4.2), pure: who reaches whom in `none`, `isolated`, `run` and `lan` (./addresses.ts is the
 * one place it is decided), what a request may ask for (an isolated run has no Direct roles), and the orchestrator
 * bridging a worker's Direct role onto the run network before the sandboxes that need it start. The real networks
 * are proven by verify-runs' network checks against Docker and a paired worker.
 */
import { describe, expect, it } from 'vitest';
import type { RunNetworkMode } from '../../../src/api/contract/runs.ts';
import {
  addressesFor,
  reach,
  relayPeers,
  shownAddress,
  type PlacedRole,
} from '../../../server/features/runs/addresses.ts';
import { runProblem } from '../../../server/features/runs/spec.ts';
import type { RunPeer } from '../../../server/features/runs/types.ts';
import { fakeHosts, makeRun, orchestrator, role } from './fakes.ts';

const hubServer: PlacedRole = {
  name: 'server',
  placement: 'hub-sandbox',
  unit: 'hub:r:server',
  lanHost: null,
  port: 7000,
};
const hubClient: PlacedRole = {
  name: 'client',
  placement: 'hub-sandbox',
  unit: 'hub:r:client',
  lanHost: null,
  port: null,
};
const sharedClient: PlacedRole = { ...hubClient, unit: 'hub:r:server' };
const directServer: PlacedRole = {
  name: 'game',
  placement: 'worker-direct',
  unit: 'machine:a',
  lanHost: '10.20.30.101',
  port: 7100,
};
const directClient: PlacedRole = { ...directServer, name: 'peer', unit: 'machine:b', port: null };
const workerSandbox: PlacedRole = { ...hubClient, placement: 'worker-sandbox', unit: 'sandbox:r:ws' };

const MODES: readonly RunNetworkMode[] = ['none', 'isolated', 'run', 'lan'];

describe('who reaches whom, by mode', () => {
  it('isolated: nobody reaches anybody, not even a role in the same unit', () => {
    for (const [consumer, provider] of [
      [sharedClient, hubServer],
      [hubClient, hubServer],
      [directClient, directServer],
    ] as const)
      expect(reach('isolated', consumer, provider).address).toBeNull();
    expect(shownAddress(hubServer, 'isolated')).toBeNull();
  });

  it('none: only the same loopback unit', () => {
    expect(reach('none', sharedClient, hubServer)).toEqual({ address: '127.0.0.1:7000', via: 'loopback' });
    expect(reach('none', hubClient, hubServer).address).toBeNull();
    expect(reach('none', directClient, directServer).address).toBeNull();
  });

  it('lan: loopback, and the LAN between Direct roles; a sandbox reaches nothing outside', () => {
    expect(reach('lan', sharedClient, hubServer).address).toBe('127.0.0.1:7000');
    expect(reach('lan', directClient, directServer)).toEqual({ address: '10.20.30.101:7100', via: 'lan' });
    expect(reach('lan', hubClient, directServer).address).toBeNull();
    expect(reach('lan', directClient, hubServer).address).toBeNull();
  });

  it('run: sandboxes by role name, a Direct role through its relay, the LAN between Direct roles', () => {
    expect(reach('run', hubClient, hubServer)).toEqual({ address: 'server:7000', via: 'run-network' });
    expect(reach('run', hubClient, directServer)).toEqual({ address: 'game:7100', via: 'relay' });
    expect(reach('run', directClient, directServer)).toEqual({ address: '10.20.30.101:7100', via: 'lan' });
    // No inbound door into the server host's sandboxes, and a worker's sandbox does not join.
    const inbound = reach('run', directClient, hubServer);
    expect(inbound.address).toBeNull();
    expect(inbound.address === null ? inbound.why : '').toMatch(/no inbound door/);
    expect(reach('run', workerSandbox, hubServer).address).toBeNull();
    expect(reach('run', hubClient, { ...directServer, lanHost: null }).address).toBeNull();
    expect(shownAddress(hubServer, 'run')).toBe('server:7000');
  });

  it('never hands out an address with no port, in any mode', () => {
    for (const mode of MODES) expect(reach(mode, hubClient, { ...hubServer, port: null }).address).toBeNull();
  });

  it('every unreachable edge says why, and only reachable ones set a variable', () => {
    for (const mode of MODES) {
      const { env, edges } = addressesFor(hubClient, [hubServer, directServer], mode);
      for (const edge of edges) {
        expect(edge.reachable).toBe(env[edge.variable] !== undefined);
        if (edge.reachable) expect(edge.via).not.toBeNull();
        else expect(edge.why).toMatch(/\S/);
      }
    }
  });

  it('relays only Direct roles with a port and a LAN address, and only in run mode', () => {
    const roles = [hubServer, directServer, directClient, { ...directServer, name: 'x', lanHost: null }];
    expect(relayPeers('run', roles).map((peer) => peer.name)).toEqual(['game']);
    expect(relayPeers('lan', roles)).toEqual([]);
  });
});

describe('the request', () => {
  it('an isolated run has no Direct role; an unknown mode is refused', () => {
    const direct = role({ name: 'd', machineId: 'm', level: 'direct', workdir: '/w' });
    expect(runProblem({ name: 'x', timeoutSeconds: 30, network: 'isolated', roles: [direct] })).toMatch(
      /cannot be isolated/,
    );
    expect(runProblem({ name: 'x', timeoutSeconds: 30, network: 'run', roles: [direct] })).toBeNull();
    expect(
      runProblem({ name: 'x', timeoutSeconds: 30, roles: [role({ name: 'a' })], network: 'wide' as RunNetworkMode }),
    ).toMatch(/none, isolated, run or lan/);
  });
});

describe('the orchestrator on a run network', () => {
  it('bridges a Direct server onto the run network before the sandbox client starts, and hands it the alias', async () => {
    const bridged: RunPeer[] = [];
    const { provider, ledger } = fakeHosts({
      game: { lanHost: '10.20.30.101', placement: 'worker-direct', unit: 'machine:m' },
      client: { exitAfter: 2, unit: 'hub:run-1:client' },
    });
    provider.bridge = (peer) => {
      bridged.push(peer);
      ledger.log.push(`bridge ${peer.alias}`);
      return Promise.resolve();
    };
    const run = makeRun({
      name: 'relay',
      timeoutSeconds: 30,
      network: 'run',
      roles: [
        role({ name: 'game', machineId: 'm', level: 'direct', workdir: '/w', port: 7100, until: 'teardown' }),
        role({ name: 'client', order: 1 }),
      ],
    });
    await orchestrator(provider).execute(run);
    expect(run.state).toBe('passed');
    expect(bridged).toEqual([
      { runId: 'run-1', projectId: 'project-1', alias: 'game', port: 7100, host: '10.20.30.101' },
    ]);
    expect(ledger.log.indexOf('bridge game')).toBeLessThan(ledger.log.indexOf('spawn client'));
    expect(ledger.spawnedEnv.get('client')?.['GAME_ADDR']).toBe('game:7100');
    expect(run.edges[0]).toMatchObject({ reachable: true, via: 'relay' });
  });

  it('isolated: two sandbox roles get no address of each other', async () => {
    const { provider, ledger } = fakeHosts({
      server: { unit: 'hub:run-1:server' },
      client: { exitAfter: 1, unit: 'hub:run-1:client' },
    });
    const run = makeRun({
      name: 'alone',
      timeoutSeconds: 30,
      network: 'isolated',
      roles: [role({ name: 'server', port: 7000, until: 'teardown' }), role({ name: 'client', order: 1 })],
    });
    await orchestrator(provider).execute(run);
    expect(ledger.spawnedEnv.get('client')?.['SERVER_ADDR']).toBeUndefined();
    expect(run.edges).toEqual([
      expect.objectContaining({ reachable: false, why: 'The run is isolated: every role is alone.' }),
    ]);
  });
});
