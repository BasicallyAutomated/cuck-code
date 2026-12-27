/**
 * The egress verify's mutants: each weakens ONE rule of the proxy, the network or the runner, and its check must
 * fail against it. A check that still passes against its mutant proves nothing.
 */
import type { Decision } from '../../../runner/src/egress/decide.ts';
import type { EgressLogEntry } from '../../../runner/src/egress/log.ts';
import { socketNetworks, type NetworkEngine } from '../../../runner/src/egress/networks.ts';
import type { EgressPolicy } from '../../../runner/src/egress/policy.ts';
import { EgressProxy, type ProxyDeps, type ProxyListener } from '../../../runner/src/egress/proxy.ts';
import type { CanaryHook } from '../../../runner/src/egress/canary.ts';
import { REGISTRY_HOSTS } from '../../../runner/src/egress/registries.ts';
import { Runner } from '../../../runner/src/runner.ts';
import { execFileSync } from 'node:child_process';

/** "A blocked host gets through": the block and allow lists are never read. */
export class AllowAllProxy extends EgressProxy {
  protected override decideFor(listener: ProxyListener, host: string, port: number): Decision {
    const decision = super.decideFor(listener, host, port);
    return decision.kind === 'refuse' && (decision.reason === 'blocked' || decision.reason === 'not_allowed')
      ? { kind: 'resolve' }
      : decision;
  }
}

/** "A private range reachable": every resolved address counts as public. */
export class AnyAddressProxy extends EgressProxy {
  protected override addressesAllowed(addresses: readonly string[]): boolean {
    return addresses.length > 0;
  }
}

/** "The log skipped": refused requests are never written down. */
export class QuietProxy extends EgressProxy {
  override write(entry: EgressLogEntry): void {
    if (entry.decision === 'allowed') super.write(entry);
  }
}

/** A named route is opened whether or not the policy lists it. */
export class OpenRoutesProxy extends EgressProxy {
  protected override decideFor(listener: ProxyListener, host: string, port: number): Decision {
    const policy = listener.policy;
    if (policy === null || !host.endsWith('.routes.internal')) return super.decideFor(listener, host, port);
    const widened: EgressPolicy = { ...policy, routes: [...policy.routes, host.slice(0, -'.routes.internal'.length)] };
    listener.policy = widened;
    try {
      return super.decideFor(listener, host, port);
    } finally {
      listener.policy = policy;
    }
  }
}

const blindHook: CanaryHook = { scanner: () => ({ feed: () => null }) };

/** The canary hook sees nothing. */
export class BlindCanaryProxy extends EgressProxy {
  constructor(deps: ProxyDeps) {
    super({ ...deps, canary: blindHook });
  }
}

/** The sandbox's network is a plain bridge: not internal, so it has a route out and to the host. */
export function bridgeNetworks(socketPath: string): NetworkEngine {
  const real = socketNetworks(socketPath);
  return {
    ...real,
    ensureNetwork(name, labels) {
      const args = ['network', 'create', '--driver', 'bridge'];
      for (const [key, value] of Object.entries(labels)) args.push('--label', `${key}=${value}`);
      execFileSync('docker', [...args, name], { stdio: 'ignore' });
      return Promise.resolve(name);
    },
  };
}

/** A policy change on a running sandbox is acknowledged and never applied (a live install stays refused). */
export class StalePolicyRunner extends Runner {
  override setEgressPolicy(): Promise<{ readonly applied: true }> {
    return Promise.resolve({ applied: true });
  }
}

/** "Network off by default" broken: a sandbox that asked for nothing gets the registries anyway. */
export class AlwaysEgressRunner extends Runner {
  override ensureSandbox(
    project: Parameters<Runner['ensureSandbox']>[0],
    profile: string,
    lease: string,
    egress?: EgressPolicy,
  ): ReturnType<Runner['ensureSandbox']> {
    return super.ensureSandbox(
      project,
      profile,
      lease,
      egress ?? { allow: [...REGISTRY_HOSTS], assets: [], block: [], routes: [], canaries: [] },
    );
  }
}
