/**
 * The egress verify's fixture (scripts/verify/egress.ts): the sandbox verify's scratch root and engine
 * (./sandbox-fixture.ts) plus the toolbox Node image, a runner with an `egress` section, its proxy and manager (each
 * replaceable by a mutant), stand-in services on this host (loopback and the LAN address, never hard-coded) and
 * cleanup that removes only this run's containers and networks.
 */
import { execFileSync } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { parseConfig, type RunnerConfig } from '../../../runner/src/config.ts';
import type { EgressLogEntry } from '../../../runner/src/egress/log.ts';
import { EgressManager } from '../../../runner/src/egress/manager.ts';
import { socketNetworks, type NetworkEngine } from '../../../runner/src/egress/networks.ts';
import { EgressProxy, type ProxyDeps } from '../../../runner/src/egress/proxy.ts';
import { Runner, type RunnerEvent } from '../../../runner/src/runner.ts';
import { localDigest, type Fixture } from './sandbox-fixture.ts';

export const NODE_IMAGE = 'cc-sandbox-node:24';

export interface EgressFixture {
  readonly base: Fixture;
  readonly nodeImage: string;
  readonly socketPath: string;
  /** A stand-in service on 0.0.0.0: reachable on loopback and on this host's LAN address. */
  readonly hostService: { readonly port: number; readonly hits: string[] };
  readonly lanAddress: string | null;
  readonly server: Server;
}

export async function createEgressFixture(base: Fixture, socketPath: string): Promise<EgressFixture> {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method ?? ''} ${req.url ?? ''}`);
    res.end('host-service\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  await copyFile(path.join(import.meta.dirname, 'egress-probe.ts'), path.join(base.base, 'egress-probe.ts'));
  const lan =
    Object.values(networkInterfaces())
      .flat()
      .find((entry) => entry?.family === 'IPv4' && !entry.internal && !entry.address.startsWith('172.'))?.address ??
    null;
  return {
    base,
    nodeImage: localDigest(NODE_IMAGE),
    socketPath,
    hostService: { port: (server.address() as AddressInfo).port, hits },
    lanAddress: lan,
    server,
  };
}

export function egressConfig(fixture: EgressFixture): RunnerConfig {
  const { base } = fixture;
  return parseConfig({
    runnerId: `verify-${base.runId}`,
    hubUrl: 'ws://hub.verify.invalid:9/unused',
    socketPath: fixture.socketPath,
    projectRoot: base.root,
    sandboxUid: base.uid,
    sandboxGid: base.uid,
    images: { node: fixture.nodeImage, python: base.images.python },
    profiles: {
      node: { image: 'node', memoryMiB: 768, cpus: 2, pids: 256, tmpMiB: 256 },
      python: { image: 'python', memoryMiB: 512, cpus: 1, pids: 128, tmpMiB: 128 },
    },
    idleStopSeconds: 600,
    tickSeconds: 5,
    execTimeoutSeconds: 300,
    egress: {
      socketDir: path.join(base.base, 'egress'),
      relayImage: 'node',
      denyHosts: [],
      routes: { hostsvc: { host: '127.0.0.1', port: fixture.hostService.port } },
    },
  });
}

export type ProxyClass = new (deps: ProxyDeps) => EgressProxy;
export type NetworksFactory = (socketPath: string) => NetworkEngine;

export interface EgressRun {
  readonly runner: Runner;
  readonly manager: EgressManager;
  readonly log: EgressLogEntry[];
  readonly canaries: string[];
  readonly events: RunnerEvent[];
}

export function makeEgressRunner(
  fixture: EgressFixture,
  variant: {
    readonly ProxyType?: ProxyClass;
    readonly networks?: NetworksFactory;
    readonly RunnerType?: typeof Runner;
  } = {},
): EgressRun {
  const config = egressConfig(fixture);
  const egress = config.egress;
  if (egress === null) throw new Error('the verify config has no egress section');
  const log: EgressLogEntry[] = [];
  const canaries: string[] = [];
  const events: RunnerEvent[] = [];
  const ProxyType = variant.ProxyType ?? EgressProxy;
  const proxy = new ProxyType({
    settings: { denyHosts: egress.denyHosts, routes: egress.routes },
    record: (entry) => log.push(entry),
    onCanary: (_context, where) => canaries.push(where),
  });
  const manager = new EgressManager({
    runnerId: config.runnerId,
    engine: fixture.base.engine,
    networks: (variant.networks ?? socketNetworks)(fixture.socketPath),
    proxy,
    socketDir: egress.socketDir,
    relayImageRef: fixture.nodeImage,
    uid: fixture.base.uid,
    gid: fixture.base.uid,
  });
  const RunnerType = variant.RunnerType ?? Runner;
  const runner = new RunnerType(config, {
    engine: fixture.base.engine,
    capabilities: fixture.base.capabilities,
    realRoot: fixture.base.realRoot,
    emit: (event) => events.push(event),
    egress: manager,
  });
  return { runner, manager, log, canaries, events };
}

/** Removes this run's networks (after its containers: a network in use cannot go). Never anyone else's. */
export function removeNetworks(fixture: EgressFixture): number {
  const ids = execFileSync(
    'docker',
    ['network', 'ls', '-q', '--filter', `label=cc.runner=verify-${fixture.base.runId}`],
    {
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter(Boolean);
  if (ids.length > 0) execFileSync('docker', ['network', 'rm', ...ids], { stdio: 'ignore' });
  return ids.length;
}
