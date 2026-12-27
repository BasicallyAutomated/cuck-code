/**
 * The runs feature's own shapes (./service.ts re-exports what others need). A role runs on a ROLE HOST: one tool
 * host (protocol 1.2) somewhere — the server host's sandbox for the run (./hub-host.ts) or a lease on a paired worker
 * (./worker-host.ts) — reached through the same five calls, so the orchestrator (./orchestrator.ts) never knows where.
 */
import type { RunNetworkMode, RunPlacement, RunRoleSpec } from '../../../src/api/contract/runs.ts';

export interface ProcessRead {
  readonly data: string;
  readonly nextOffset: number;
  readonly state: 'running' | 'exited' | 'killed';
  readonly exitCode: number | null;
}

export type FileRead =
  | { readonly ok: true; readonly content: string; readonly sizeBytes: number; readonly truncated: boolean }
  | { readonly ok: false; readonly reason: string };

/** One role's place to run. Every method is bounded by the signal; `close` never throws. */
export interface RoleHost {
  readonly placement: RunPlacement;
  readonly machineId: string | null;
  readonly machineName: string;
  /**
   * The loopback UNIT: roles with the same unit share 127.0.0.1 (one sandbox; one machine's Direct roles). What a
   * unit reaches beyond itself is the run's network mode (./addresses.ts).
   */
  readonly unit: string;
  /** How a Direct role on ANOTHER machine reaches this one (its LAN address), or null (a sandbox, or unknown). */
  readonly lanHost: string | null;
  /** Starts the role's command in the background; answers the process id the other calls take. */
  spawn(command: string, env: Readonly<Record<string, string>>, signal: AbortSignal): Promise<string>;
  /** The process's output from `offset` on, and whether it still runs. */
  read(procId: string, offset: number, signal: AbortSignal): Promise<ProcessRead>;
  /** Runs `command` beside the role (a readiness check); true when it exits 0. */
  probe(command: string, env: Readonly<Record<string, string>>, signal: AbortSignal): Promise<boolean>;
  /** One artifact, relative to the role's folder. */
  readFile(path: string, signal: AbortSignal): Promise<FileRead>;
  /** Kills the process and its children. */
  kill(procId: string): Promise<void>;
  /** Teardown: everything this host started or made (processes, its lease, its folder). Never throws. */
  close(): Promise<void>;
}

export interface RoleOpen {
  readonly runId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly serverAdmin: boolean;
  /** The project's folder on the server host (a hub role starts from a copy of its files), or null. */
  readonly sourceDir: string | null;
  readonly role: RunRoleSpec;
  /** The session that started the run (an agent's tool), or null (a person on the Runs tab). */
  readonly sessionId?: string | null;
  /** The run's network mode (A4.2): it decides whether the role shares the run's sandbox, has one alone, or joins
   * the run network. */
  readonly network: RunNetworkMode;
}

/** A role on another machine that the server host's run network reaches through a peer relay (A4.2). */
export interface RunPeer {
  readonly runId: string;
  readonly projectId: string;
  /** The role's name: its alias on the run network. */
  readonly alias: string;
  readonly port: number;
  /** Its LAN address. */
  readonly host: string;
}

/**
 * Makes role hosts. `finish` runs once per run after every host closed: what the run's hosts SHARE (the server host's
 * sandbox for the run, its folder) goes then.
 */
export interface RoleHostProvider {
  open(request: RoleOpen, signal: AbortSignal): Promise<RoleHost>;
  /** Makes `peer` reachable from the run's network (A4.2, `run` mode); absent: this provider has no run network. */
  bridge?(peer: RunPeer, signal: AbortSignal): Promise<void>;
  finish(runId: string): Promise<void>;
}

/** Why a role cannot start (the person's level on its machine, the machine offline, no runner). */
export class RoleRefusal extends Error {
  override readonly name = 'RoleRefusal';
  readonly code: 'level' | 'offline' | 'unsupported' | 'not_found' | 'forbidden' | 'unavailable';
  constructor(code: RoleRefusal['code'], message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * A role's machine went away mid-run (A4.6: its worker's connection dropped and did not come back within the grace):
 * its calls stop waiting for it, and the run fails that role, naming why, then tears down the rest.
 */
export class RoleLost extends Error {
  override readonly name = 'RoleLost';
}

/** What a run asks of a machine per role (the fleet's reservation counts it while the run lives). */
export interface RoleResources {
  readonly memoryBytes: number;
  readonly cpus: number;
}

export const DEFAULT_ROLE_RESOURCES: RoleResources = { memoryBytes: 512 * 1024 ** 2, cpus: 1 };
