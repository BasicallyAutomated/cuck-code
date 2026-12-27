/**
 * Roles on the SERVER HOST (DESIGN.md § Multi-machine test runs): a run's hub roles run in sandboxes of the run's own,
 * made for it and removed by its teardown, so a run never touches the project's interactive sandbox and nothing it
 * starts outlives it. The run's network mode (A4.2, ./addresses.ts) decides how many:
 *
 *   none, lan   ONE sandbox for the run (its roles share its loopback), network `none`
 *   isolated    one sandbox PER ROLE, network `none`: a role reaches no other, not even on loopback
 *   run         one sandbox per role, each on the run's own internal network under its role's name
 *               (runner/src/run-network/); a Direct role on a worker is joined to it by a peer relay (`bridge`)
 *
 *   folder   <projects root>/server/<id>: the run's id for the shared sandbox, a fresh id per role otherwise; one
 *            subfolder per role (`roles/<name>`, a copy of the project's files without `.git`); the runner mounts it
 *            as /work (the storage layout the runner resolves)
 *   sandbox  `ensureSandbox` for that folder through the runner's vocabulary (`run` names the run network, never a
 *            network itself)
 *   tools    a tool host per role over that sandbox (../code/sandbox-execution.ts): its background processes run in
 *            it, its file reads stay in the run's folder
 *   finish   the sandbox is REMOVED (its processes die with it) and the folder deleted
 *
 * A sandbox's output arrives when its command ends (the runner buffers it), so a hub role's readiness is a command or
 * none; `output` readiness needs a Direct role. The fleet counts each role through its placement
 * (./placement.ts), so the sandbox itself is not admitted a second time.
 */
import { randomUUID } from 'node:crypto';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createToolHost } from '../../../packages/tool-host/src/host/dispatch.ts';
import { NodeFs, NodeGit, NodeTestAdapter } from '../../../packages/tool-host/src/node/index.ts';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../../../packages/tool-host/src/policy/commands.ts';
import { DEFAULT_LIMITS } from '../../../packages/tool-host/src/protocol/limits.ts';
import type { SandboxView } from '../../../runner/src/runner.ts';
import type { RunNetworkMode } from '../../../src/api/contract/runs.ts';
import { SANDBOX_ENV } from '../code/execution.ts';
import { sandboxExecution, type SandboxHandle } from '../code/sandbox-execution.ts';
import type { SandboxService } from '../sandboxes/service.ts';
import { toolRoleHost } from './tool-role-host.ts';
import { RoleRefusal, type RoleHost, type RoleHostProvider, type RoleOpen, type RunPeer } from './types.ts';

const SERVER_OWNER = '00000000-0000-0000-0000-000000000000';
export const HUB_RUN_HOST_NAME = 'cc-run';

export interface HubHostOptions {
  readonly sandboxes: SandboxService;
  readonly runnerId: string;
  readonly profile: string;
  /** The storage root the runner mounts from (its `projectRoot`). */
  readonly projectsRoot: string;
  /** The server host's name on the board. */
  readonly machineName: string;
}

/** One sandbox of a run and its folder. */
interface Unit {
  readonly dir: string;
  readonly projectId: string;
  readonly unit: string;
  sandboxId: Promise<string>;
}

interface RunUnits {
  readonly mode: RunNetworkMode;
  /** The run network its sandboxes join (`run` mode), else null. */
  readonly network: string | null;
  /** `shared` for the run's one sandbox, else the role's name. */
  readonly units: Map<string, Unit>;
}

/** The server host's sandboxes as role hosts. */
export class HubRoleHosts implements RoleHostProvider {
  readonly #options: HubHostOptions;
  readonly #runs = new Map<string, RunUnits>();

  constructor(options: HubHostOptions) {
    this.#options = options;
  }

  /** Whether the run's hub roles share one sandbox (verify-runs' `isolated-shared` mutant says always). */
  protected sharesSandbox(mode: RunNetworkMode): boolean {
    return mode === 'none' || mode === 'lan';
  }

  /** The run network a run's sandboxes join (verify-runs' `one-network` mutant keys it on the project instead). */
  protected runNetworkId(runId: string, _projectId: string): string {
    return runId;
  }

  #ensure(unit: Unit, mode: RunNetworkMode, network: string | null, role: string): Promise<string> {
    return this.#options.sandboxes
      .call(this.#options.runnerId, 'ensureSandbox', {
        project: { scope: 'server', ownerId: SERVER_OWNER, projectId: unit.projectId },
        profile: this.#options.profile,
        lease: randomUUID(),
        ...(mode === 'run' && network !== null ? { run: { runId: network, alias: role } } : {}),
      })
      .then((view) => (view as SandboxView).sandboxId)
      .catch((error: unknown) => {
        throw new RoleRefusal(
          'unavailable',
          `No sandbox for the run on the server host: ${message(error)} (${unit.dir})`,
        );
      });
  }

  #run(runId: string, projectId: string, mode: RunNetworkMode): RunUnits {
    let run = this.#runs.get(runId);
    if (run === undefined) {
      run = { mode, network: mode === 'run' ? this.runNetworkId(runId, projectId) : null, units: new Map() };
      this.#runs.set(runId, run);
    }
    return run;
  }

  /**
   * The role's sandbox, made once: the entry is stored BEFORE anything is awaited, so two roles of one start group
   * opening at once share one folder and one `ensureSandbox` when they share a sandbox (a second would be refused).
   */
  #unit(request: RoleOpen): { readonly unit: Unit; readonly network: string | null } {
    const run = this.#run(request.runId, request.projectId, request.network);
    const shared = this.sharesSandbox(request.network);
    const key = shared ? 'shared' : request.role.name;
    const network = run.network;
    let unit = run.units.get(key);
    if (unit === undefined) {
      const projectId = shared ? request.runId : randomUUID();
      const dir = path.join(this.#options.projectsRoot, 'server', projectId);
      const made: Unit = {
        dir,
        projectId,
        unit: shared ? `hub:${request.runId}` : `hub:${request.runId}:${request.role.name}`,
        sandboxId: Promise.resolve(''),
      };
      made.sandboxId = mkdir(path.join(dir, 'roles'), { recursive: true, mode: 0o750 }).then(() =>
        this.#ensure(made, request.network, network, request.role.name),
      );
      run.units.set(key, made);
      unit = made;
    }
    return { unit, network };
  }

  async open(request: RoleOpen): Promise<RoleHost> {
    if (!this.#options.sandboxes.isConnected(this.#options.runnerId))
      throw new RoleRefusal('unavailable', 'The server host’s sandbox runner is not connected.');
    const { unit, network } = this.#unit(request);
    await unit.sandboxId;
    const cwd = `roles/${request.role.name}`;
    const roleDir = path.join(unit.dir, cwd);
    const source = request.sourceDir;
    if (source === null) await mkdir(roleDir, { recursive: true });
    else
      await cp(source, roleDir, {
        recursive: true,
        verbatimSymlinks: true,
        filter: (from) => path.basename(from) !== '.git',
      });
    const handle: SandboxHandle = {
      runnerId: this.#options.runnerId,
      current: () => unit.sandboxId,
      renew: () => {
        unit.sandboxId = this.#ensure(unit, request.network, network, request.role.name);
        return unit.sandboxId;
      },
    };
    const execution = sandboxExecution(this.#options.sandboxes, handle);
    const fs = await NodeFs.create(unit.dir);
    const host = createToolHost({
      name: HUB_RUN_HOST_NAME,
      version: '1.0.0',
      platform: 'linux',
      backend: {
        fs,
        processes: execution.processes,
        git: new NodeGit(fs, {
          env: { ...SANDBOX_ENV },
          maxOutputBytes: DEFAULT_LIMITS.maxOutputBytes,
          runHooks: false,
          ...(execution.gitSpawn === undefined ? {} : { spawn: execution.gitSpawn }),
        }),
        tests: new NodeTestAdapter(fs, { command: 'true', printedRoot: execution.printedRoot }),
      },
      paths: { rootAbsolute: fs.root },
      env: { host: execution.baseEnv },
      permissions: { mode: 'ask', commands: new CommandPolicy({ deny: [...DEFAULT_DENY_PATTERNS], allow: [] }) },
    });
    let next = 0;
    return toolRoleHost({
      // The run was decided (a person's start, or the agent's call through its gate and the reviewer): each call
      // carries that consent, and the deny list and the folder's confinement still apply.
      call: async (tool, input, signal) => {
        next += 1;
        return host.call({ id: `run-${String(next)}`, tool, input }, { signal, grant: true });
      },
      placement: 'hub-sandbox',
      machineId: null,
      machineName: this.#options.machineName,
      unit: unit.unit,
      lanHost: null,
      cwd,
      close: () => host.dispose(),
    });
  }

  /** A Direct role on a worker, reachable from the run network as `<role>:<port>` through a peer relay (A4.2). */
  async bridge(peer: RunPeer, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const network = this.#run(peer.runId, peer.projectId, 'run').network ?? peer.runId;
    try {
      await this.#options.sandboxes.call(this.#options.runnerId, 'runPeer', {
        runId: network,
        alias: peer.alias,
        port: peer.port,
        target: { host: peer.host, port: peer.port },
      });
    } catch (error) {
      throw new RoleRefusal('unavailable', `No relay to ${peer.alias} on the run network: ${message(error)}`);
    }
  }

  /**
   * Removes the run's sandboxes (whatever still runs in them dies with them) and deletes their folders; on a run
   * network, the runner then removes the network and its peer relays (`runClose`).
   */
  async finish(runId: string): Promise<void> {
    const run = this.#runs.get(runId);
    if (run === undefined) return;
    this.#runs.delete(runId);
    for (const unit of run.units.values()) {
      const sandboxId = await unit.sandboxId.catch(() => null);
      if (sandboxId !== null && sandboxId !== '') {
        await this.#options.sandboxes
          .call(this.#options.runnerId, 'remove', { sandboxId }, 60_000)
          .catch(() => undefined);
      }
      await rm(unit.dir, { recursive: true, force: true });
    }
    if (run.network !== null) await this.closeNetwork(run.network);
  }

  /** The run network's end on the runner (its relays, any sandbox left on it, the network itself). */
  protected async closeNetwork(network: string): Promise<void> {
    await this.#options.sandboxes
      .call(this.#options.runnerId, 'runClose', { runId: network }, 60_000)
      .catch(() => undefined);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
