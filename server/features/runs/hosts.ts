/**
 * One provider over the two kinds of place a role can run: the server host's sandbox (a role with no machine) and a
 * paired worker (a role that names one). Either may be missing (no runner configured, no machines module): a role
 * that needs it is refused with why, and the run fails before anything else starts.
 */
import { RoleRefusal, type RoleHost, type RoleHostProvider, type RoleOpen, type RunPeer } from './types.ts';

export class RoutedRoleHosts implements RoleHostProvider {
  readonly #hub: RoleHostProvider | null;
  readonly #workers: RoleHostProvider | null;

  constructor(hub: RoleHostProvider | null, workers: RoleHostProvider | null) {
    this.#hub = hub;
    this.#workers = workers;
  }

  open(request: RoleOpen, signal: AbortSignal): Promise<RoleHost> {
    const provider = request.role.machineId === null ? this.#hub : this.#workers;
    if (provider === null) {
      return Promise.reject(
        new RoleRefusal(
          'unavailable',
          request.role.machineId === null
            ? 'This server has no sandbox runner for runs (FLEET_HUB_RUNNER_ID).'
            : 'This server cannot reach paired machines.',
        ),
      );
    }
    return provider.open(request, signal);
  }

  /** Only the server host has a run network: its sandboxes reach a worker's Direct role through a relay. */
  async bridge(peer: RunPeer, signal: AbortSignal): Promise<void> {
    if (this.#hub?.bridge === undefined)
      throw new RoleRefusal('unavailable', 'This server has no run network for its sandboxes.');
    await this.#hub.bridge(peer, signal);
  }

  async finish(runId: string): Promise<void> {
    await this.#hub?.finish(runId).catch(() => undefined);
    await this.#workers?.finish(runId).catch(() => undefined);
  }
}
