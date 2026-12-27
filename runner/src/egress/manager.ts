/**
 * Egress mode for the runner's sandboxes (A4b.3): the network, the relay and the proxy listener of each sandbox
 * that asked for egress, and its policy. A sandbox without egress is untouched: `NetworkMode none`, `lo` only.
 *
 *   prepare(project)            → its own internal, isolated network (./networks.ts)
 *   attach(sandbox, policy)     → the proxy's listener for it, then its relay (./relay.ts); idempotent
 *   setPolicy(project, policy)  → a running sandbox's new policy (a live install opening a registry)
 *   teardown(project)           → listener, relay and network gone (the sandbox was removed)
 *   restore()                   → after a runner restart: a listener with NO policy for every relay still there, so
 *                                 a sandbox's requests are refused and logged until the hub sends its policy again
 */
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { EngineClient } from '../engine.ts';
import { LABELS } from '../template.ts';
import type { NetworkEngine } from './networks.ts';
import type { EgressPolicy } from './policy.ts';
import type { EgressProxy } from './proxy.ts';
import { buildRelayBody, RELAY_PREFIX, RELAY_ROLE, ROLE_LABEL, SOCKET_NAME } from './relay.ts';

export interface EgressManagerDeps {
  readonly runnerId: string;
  readonly engine: EngineClient;
  readonly networks: NetworkEngine;
  readonly proxy: EgressProxy;
  /** Where each sandbox's socket folder is made (short: a Unix socket path is at most 107 bytes). */
  readonly socketDir: string;
  readonly relayImageRef: string;
  readonly uid: number;
  readonly gid: number;
}

export class EgressManager {
  readonly #deps: EgressManagerDeps;

  constructor(deps: EgressManagerDeps) {
    this.#deps = deps;
  }

  get proxy(): EgressProxy {
    return this.#deps.proxy;
  }

  networkName(projectId: string): string {
    return `cc-egress-${this.#deps.runnerId}-${projectId}`;
  }

  relayName(projectId: string): string {
    return `${RELAY_PREFIX}${this.#deps.runnerId}-${projectId}`;
  }

  /** This sandbox's socket folder: a hash of the project, so the path stays short and names nothing. */
  socketFolder(projectId: string): string {
    return path.join(this.#deps.socketDir, createHash('sha256').update(projectId).digest('hex').slice(0, 16));
  }

  #labels(projectId: string): Record<string, string> {
    return { [LABELS.runner]: this.#deps.runnerId, [LABELS.project]: projectId, [ROLE_LABEL]: 'egress-network' };
  }

  async prepare(projectId: string): Promise<string> {
    return this.#deps.networks.ensureNetwork(this.networkName(projectId), this.#labels(projectId));
  }

  async attach(sandboxId: string, projectId: string, policy: EgressPolicy): Promise<void> {
    const folder = this.socketFolder(projectId);
    await mkdir(folder, { recursive: true, mode: 0o755 });
    await this.#deps.proxy.open(projectId, path.join(folder, SOCKET_NAME), { sandboxId, projectId }, policy);
    await this.#ensureRelay(projectId, folder);
  }

  setPolicy(projectId: string, policy: EgressPolicy): boolean {
    return this.#deps.proxy.setPolicy(projectId, policy);
  }

  async teardown(projectId: string): Promise<void> {
    await this.#deps.proxy.close(projectId);
    const relay = await this.#deps.engine.inspect(this.relayName(projectId));
    if (relay !== null && this.#isRelay(relay.Name, relay.Config.Labels ?? {}))
      await this.#deps.engine.remove(relay.Id);
    await this.#deps.networks.removeNetwork(this.networkName(projectId));
  }

  async restore(): Promise<number> {
    const relays = await this.#deps.engine.list(`${ROLE_LABEL}=${RELAY_ROLE}`);
    let restored = 0;
    for (const relay of relays) {
      const labels = relay.Labels;
      const projectId = labels[LABELS.project];
      if (projectId === undefined || !this.#isRelay(relay.Names[0] ?? '', labels)) continue;
      const folder = this.socketFolder(projectId);
      await mkdir(folder, { recursive: true, mode: 0o755 });
      await this.#deps.proxy.open(projectId, path.join(folder, SOCKET_NAME), { sandboxId: '', projectId }, null);
      restored += 1;
    }
    return restored;
  }

  #isRelay(name: string, labels: Readonly<Record<string, string>>): boolean {
    return (
      labels[LABELS.runner] === this.#deps.runnerId &&
      labels[ROLE_LABEL] === RELAY_ROLE &&
      name.replace(/^\//, '').startsWith(RELAY_PREFIX)
    );
  }

  async #ensureRelay(projectId: string, folder: string): Promise<void> {
    const name = this.relayName(projectId);
    const existing = await this.#deps.engine.inspect(name);
    if (existing !== null) {
      if (!this.#isRelay(existing.Name, existing.Config.Labels ?? {})) {
        throw new Error('A container with the relay’s name exists and is not this runner’s.');
      }
      if (!existing.State.Running) await this.#deps.engine.start(existing.Id);
      return;
    }
    const id = await this.#deps.engine.create(
      name,
      buildRelayBody({
        runnerId: this.#deps.runnerId,
        projectId,
        imageRef: this.#deps.relayImageRef,
        network: this.networkName(projectId),
        socketDir: folder,
        uid: this.#deps.uid,
        gid: this.#deps.gid,
      }),
    );
    await this.#deps.engine.start(id);
  }
}
