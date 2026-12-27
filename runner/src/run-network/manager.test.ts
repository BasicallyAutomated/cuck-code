/**
 * Run networks on the runner (A4.2), against the fake engine: a sandbox joins its run's internal network under its
 * role's name; a peer relay is refused for anything but a private LAN address that is not this machine; the relay
 * is hardened and holds only that run's socket; closing a run removes its sandboxes, relays and network; and the
 * vocabulary carries only ids (never a network). The real networks are proven by verify-runs against Docker.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectCapabilities } from '../capabilities.ts';
import { parseConfig } from '../config.ts';
import type { NetworkEngine } from '../egress/networks.ts';
import { FakeEngine } from '../fake-engine.ts';
import { resolveRoot } from '../paths.ts';
import { Runner } from '../runner.ts';
import { RequestError } from '../strict.ts';
import { LABELS } from '../template.ts';
import { parseRequest, type ProjectRef } from '../vocabulary.ts';
import { isPrivateV4, peerTargetProblem, RunNetworkManager } from './manager.ts';
import { buildPeerRelayBody, PEER_MOUNT } from './relay.ts';

const ZERO = '00000000-0000-0000-0000-000000000000';
const RUN = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const LEASE = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const REF: ProjectRef = { scope: 'server', ownerId: ZERO, projectId: PROJECT };

class FakeNetworks implements NetworkEngine {
  readonly made = new Map<string, Readonly<Record<string, string>>>();
  ensureNetwork(name: string, labels: Readonly<Record<string, string>>): Promise<string> {
    this.made.set(name, labels);
    return Promise.resolve(name);
  }
  removeNetwork(name: string): Promise<void> {
    this.made.delete(name);
    return Promise.resolve();
  }
  inspectNetwork(name: string): Promise<{ readonly labels: Readonly<Record<string, string>> } | null> {
    const labels = this.made.get(name);
    return Promise.resolve(labels === undefined ? null : { labels });
  }
}

let base: string;
let sockets: string;
let engine: FakeEngine;
let networks: FakeNetworks;
let manager: RunNetworkManager;
let runner: Runner;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'cc-runnet-'));
  sockets = await mkdtemp(path.join(tmpdir(), 'ccrn-'));
  await mkdir(path.join(base, 'server', PROJECT), { recursive: true });
  engine = new FakeEngine();
  networks = new FakeNetworks();
  manager = new RunNetworkManager({
    runnerId: 'test-1',
    engine,
    networks,
    socketDir: sockets,
    relayImageRef: `node@sha256:${'3'.repeat(64)}`,
    uid: 1000,
    gid: 1000,
    localAddresses: () => ['10.20.30.141', '127.0.0.1'],
  });
  runner = new Runner(
    parseConfig({
      runnerId: 'test-1',
      hubUrl: 'ws://127.0.0.1:1/v1/runner/link',
      socketPath: '/nonexistent.sock',
      projectRoot: base,
      sandboxUid: 1000,
      sandboxGid: 1000,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
    }),
    {
      engine,
      capabilities: detectCapabilities({ CPUCfsQuota: true }, {}),
      realRoot: await resolveRoot(base),
      emit: () => undefined,
      runNetwork: manager,
    },
  );
});
afterEach(async () => {
  await manager.close(RUN);
  await rm(base, { recursive: true, force: true });
  await rm(sockets, { recursive: true, force: true });
});

describe('a run network', () => {
  it('a sandbox joins its run’s internal network under its role name, labelled with the run', async () => {
    const view = await runner.ensureSandbox(REF, 'small', LEASE, undefined, { runId: RUN, alias: 'server' });
    const body = engine.containers.get(view.sandboxId)?.body;
    const network = manager.networkName(RUN);
    expect(body?.HostConfig.NetworkMode).toBe(network);
    expect(body?.NetworkDisabled).toBe(false);
    expect(body?.NetworkingConfig?.EndpointsConfig[network]?.Aliases).toEqual(['server']);
    expect(engine.containers.get(view.sandboxId)?.labels[LABELS.run]).toBe(RUN);
    expect(networks.made.get(network)?.[LABELS.runner]).toBe('test-1');
    // No proxy variables: a run network is not egress mode.
    expect(body?.Env.some((line) => line.startsWith('HTTP_PROXY'))).toBe(false);
  });

  it('without a run network a sandbox stays NetworkMode none', async () => {
    const view = await runner.ensureSandbox(REF, 'small', LEASE);
    expect(engine.containers.get(view.sandboxId)?.body?.HostConfig.NetworkMode).toBe('none');
  });

  it('a peer is a private LAN address, never this machine, never public, never loopback', async () => {
    expect(isPrivateV4('10.20.30.101')).toBe(true);
    expect(isPrivateV4('100.100.1.2')).toBe(true);
    expect(isPrivateV4('8.8.8.8')).toBe(false);
    expect(isPrivateV4('127.0.0.1')).toBe(false);
    expect(isPrivateV4('169.254.169.254')).toBe(false);
    const local = ['10.20.30.141'];
    expect(peerTargetProblem({ host: '10.20.30.101', port: 7000 }, local)).toBeNull();
    expect(peerTargetProblem({ host: '10.20.30.141', port: 5432 }, local)).toMatch(/this machine/);
    expect(peerTargetProblem({ host: '1.1.1.1', port: 7000 }, local)).toMatch(/private/);
    await expect(manager.peer(RUN, 'game', 7000, { host: '10.20.30.141', port: 5432 })).rejects.toBeInstanceOf(
      RequestError,
    );
    await expect(manager.peer(RUN, 'game', 7000, { host: '8.8.8.8', port: 7000 })).rejects.toThrow(/private/);
  });

  it('a peer relay is hardened, named for the role, on the run network only, holding only this run’s sockets', async () => {
    await manager.peer(RUN, 'game', 7100, { host: '10.20.30.101', port: 7100 });
    const relay = [...engine.containers.values()].find((c) => c.name === manager.relayName(RUN, 'game'));
    expect(relay?.labels[LABELS.run]).toBe(RUN);
    const body = buildPeerRelayBody({
      runnerId: 'test-1',
      runId: RUN,
      alias: 'game',
      port: 7100,
      imageRef: 'node',
      network: manager.networkName(RUN),
      socketDir: manager.socketFolder(RUN),
      uid: 1000,
      gid: 1000,
    }) as {
      HostConfig: {
        CapDrop: string[];
        ReadonlyRootfs: boolean;
        NetworkMode: string;
        Mounts: { Source: string; Target: string; ReadOnly: boolean }[];
      };
      NetworkingConfig: { EndpointsConfig: Record<string, { Aliases: string[] }> };
      Cmd: string[];
    };
    expect(body.HostConfig.CapDrop).toEqual(['ALL']);
    expect(body.HostConfig.ReadonlyRootfs).toBe(true);
    expect(body.HostConfig.NetworkMode).toBe(manager.networkName(RUN));
    expect(body.HostConfig.Mounts).toEqual([
      expect.objectContaining({ Source: manager.socketFolder(RUN), Target: PEER_MOUNT, ReadOnly: true }),
    ]);
    expect(body.NetworkingConfig.EndpointsConfig[manager.networkName(RUN)]?.Aliases).toEqual(['game']);
    expect(body.Cmd.join(' ')).toContain('listen(7100');
    // The same alias for another address is refused; the same one again is fine.
    await expect(manager.peer(RUN, 'game', 7100, { host: '10.20.30.102', port: 7100 })).rejects.toThrow(/already/);
    await expect(manager.peer(RUN, 'game', 7100, { host: '10.20.30.101', port: 7100 })).resolves.toEqual({
      alias: 'game',
    });
  });

  it('closing a run removes its sandboxes, relays and network', async () => {
    await runner.ensureSandbox(REF, 'small', LEASE, undefined, { runId: RUN, alias: 'server' });
    await manager.peer(RUN, 'game', 7100, { host: '10.20.30.101', port: 7100 });
    expect(engine.containers.size).toBe(2);
    const closed = await runner.closeRun(RUN);
    expect(closed.removed).toBe(2);
    expect(engine.containers.size).toBe(0);
    expect(networks.made.has(manager.networkName(RUN))).toBe(false);
  });
});

describe('the vocabulary', () => {
  it('carries a run network by its id and the role’s alias only; never with egress', () => {
    const parsed = parseRequest({
      op: 'ensureSandbox',
      args: { project: REF, profile: 'small', lease: LEASE, run: { runId: RUN, alias: 'client-a' } },
    });
    expect(parsed).toMatchObject({ op: 'ensureSandbox', run: { runId: RUN, alias: 'client-a' } });
    expect(() =>
      parseRequest({
        op: 'ensureSandbox',
        args: { project: REF, profile: 'small', lease: LEASE, run: { runId: RUN, alias: 'x', network: 'host' } },
      }),
    ).toThrow(RequestError);
    expect(() =>
      parseRequest({
        op: 'ensureSandbox',
        args: { project: REF, profile: 'small', lease: LEASE, run: { runId: RUN, alias: 'x' }, egress: {} },
      }),
    ).toThrow(/not both/);
    expect(
      parseRequest({
        op: 'runPeer',
        args: { runId: RUN, alias: 'game', port: 7100, target: { host: '10.20.30.101', port: 7100 } },
      }),
    ).toMatchObject({ op: 'runPeer', alias: 'game' });
    expect(() =>
      parseRequest({
        op: 'runPeer',
        args: { runId: RUN, alias: 'game', port: 7100, target: { host: 'db.internal', port: 7100 } },
      }),
    ).toThrow(RequestError);
    expect(parseRequest({ op: 'runClose', args: { runId: RUN } })).toEqual({ op: 'runClose', runId: RUN });
  });
});
