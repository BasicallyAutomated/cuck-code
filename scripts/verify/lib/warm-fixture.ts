/**
 * The warm-starts verify's fixture (scripts/verify/warm-starts.ts): the egress verify's runner (./egress-fixture.ts:
 * a real engine, the real relay and proxy) with warm starts on (runner/src/warm), each part replaceable by a mutant,
 * and cleanup that removes only this run's containers, networks and warm images.
 */
import { execFileSync } from 'node:child_process';
import type { EgressLogEntry } from '../../../runner/src/egress/log.ts';
import { EgressManager } from '../../../runner/src/egress/manager.ts';
import { socketNetworks } from '../../../runner/src/egress/networks.ts';
import { EgressProxy } from '../../../runner/src/egress/proxy.ts';
import { Runner, type RunnerEvent } from '../../../runner/src/runner.ts';
import { socketImages } from '../../../runner/src/warm/image-engine.ts';
import { WarmStarts, type WarmDeps } from '../../../runner/src/warm/warm.ts';
import { egressConfig, type EgressFixture } from './egress-fixture.ts';

export interface WarmVariant {
  /** Replaces parts of the warm starts' dependencies (the key, the build body). */
  readonly warm?: Partial<Pick<WarmDeps, 'key' | 'buildBody' | 'build' | 'devcontainer'>>;
  readonly WarmType?: typeof WarmStarts;
}

export interface WarmRun {
  readonly runner: Runner;
  readonly manager: EgressManager;
  readonly warm: WarmStarts;
  readonly log: EgressLogEntry[];
  readonly events: RunnerEvent[];
}

export function makeWarmRunner(fixture: EgressFixture, variant: WarmVariant = {}): WarmRun {
  const config = egressConfig(fixture);
  const egress = config.egress;
  if (egress === null) throw new Error('the verify config has no egress section');
  const log: EgressLogEntry[] = [];
  const events: RunnerEvent[] = [];
  const manager = new EgressManager({
    runnerId: config.runnerId,
    engine: fixture.base.engine,
    networks: socketNetworks(fixture.socketPath),
    proxy: new EgressProxy({
      settings: { denyHosts: egress.denyHosts, routes: egress.routes },
      record: (entry) => log.push(entry),
    }),
    socketDir: egress.socketDir,
    relayImageRef: fixture.nodeImage,
    uid: fixture.base.uid,
    gid: fixture.base.uid,
  });
  const WarmType = variant.WarmType ?? WarmStarts;
  const warm = new WarmType({
    runnerId: config.runnerId,
    engine: fixture.base.engine,
    images: socketImages(fixture.socketPath),
    egress: manager,
    commandSeconds: 300,
    ...variant.warm,
  });
  const runner = new Runner(config, {
    engine: fixture.base.engine,
    capabilities: fixture.base.capabilities,
    realRoot: fixture.base.realRoot,
    emit: (event) => events.push(event),
    egress: manager,
    warm,
  });
  return { runner, manager, warm, log, events };
}

/** Removes this run's warm images (after its containers). Never anyone else's. */
export function removeWarmImages(fixture: EgressFixture): number {
  const ids = [
    ...new Set(
      execFileSync('docker', ['image', 'ls', '-q', '--filter', `label=cc.runner=verify-${fixture.base.runId}`], {
        encoding: 'utf8',
      })
        .split('\n')
        .filter(Boolean),
    ),
  ];
  if (ids.length > 0) execFileSync('docker', ['image', 'rm', '-f', ...ids], { stdio: 'ignore' });
  return ids.length;
}
