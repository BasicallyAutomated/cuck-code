/**
 * The running engine's control routes, from this machine (L.16): `reachEngine` reads the app folder's attach file
 * (never boots an engine, never waits for one), checks the engine answers with its token and is of this version, and
 * `Control` is a small typed client for the routes `cuck serve`'s subcommands use. Every call carries the launch token
 * as a bearer over loopback, the same way the desktop app does. A control answer's `x-cuck-warning` (the LAN page is
 * open with no password) is kept and handed to the caller, never dropped.
 */
import { attachUrl, readAttach, type AttachInfo } from '../../../../../server/core/app-folder/attach.ts';
import { probeAttach } from '../../../../../server/core/app-folder/engine.ts';
import type { LanPatch, LanStatus } from '../../../../../server/core/lan/controller.ts';
import type {
  MachineAccessLevel,
  MachineEntry,
  MachinePairingCode,
  MachinesData,
  WorkerGateway,
} from '../../../../../src/api/contract/machines.ts';
import type {
  SwarmRemoteChangeRequest,
  SwarmRemoteStatus,
  SwarmStatus,
} from '../../../../../src/api/contract/swarm.ts';
import cliPackage from '../../../package.json' with { type: 'json' };
import { sayEngine } from '../../engine/copy.ts';
import { findEngineTree } from '../../engine/open.ts';
import { appFolderPath } from '../../engine/paths.ts';
import { CliError, EXIT } from '../../exit.ts';
import { sayServe } from './copy.ts';

type Env = Readonly<Record<string, string | undefined>>;

export interface Reached {
  readonly dir: string;
  readonly attach: AttachInfo;
  readonly url: string;
}

/** The engine another launcher runs for the app folder; throws (exit 1) when there is none or it is of another version. */
export async function reachEngine(env: Env, dir: string = appFolderPath(env)): Promise<Reached> {
  const attach = await readAttach(dir);
  if (attach === null || !(await probeAttach(attach))) {
    throw new CliError(EXIT.failed, sayServe('errors.noEngine', { dir }));
  }
  const ref = await findEngineTree(env);
  const wanted = ref?.version ?? cliPackage.version;
  if (attach.version !== wanted) {
    throw new CliError(
      EXIT.failed,
      sayEngine('errors.version', { running: attach.version, wanted, pid: attach.pid, dir }),
    );
  }
  return { dir, attach, url: attachUrl(attach) };
}

/** An engine's control answer with what it warned about. */
export interface Answer<T> {
  readonly body: T;
  /** The `x-cuck-warning` words (`no-password`), empty when there were none. */
  readonly warnings: readonly string[];
}

export interface ControlSeams {
  /** The proof's mutant: the warning is dropped on the way back. */
  readonly dropWarnings?: boolean;
}

export class Control {
  private readonly reached: Reached;
  private readonly seams: ControlSeams;

  constructor(reached: Reached, seams: ControlSeams = {}) {
    this.reached = reached;
    this.seams = seams;
  }

  private async call<T>(method: string, route: string, body?: object): Promise<Answer<T>> {
    let response: Response;
    try {
      response = await fetch(`${this.reached.url}${route}`, {
        method,
        headers: {
          authorization: `Bearer ${this.reached.attach.token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new CliError(
        EXIT.failed,
        sayEngine('errors.engineGone', { message: error instanceof Error ? error.message : String(error) }),
      );
    }
    const text = await response.text();
    if (!response.ok) {
      let message = text;
      try {
        const parsed = JSON.parse(text) as { message?: unknown; error?: unknown };
        if (typeof parsed.message === 'string') message = parsed.message;
        else if (typeof parsed.error === 'string') message = parsed.error;
      } catch {
        // Not JSON: the text is the message.
      }
      throw new CliError(EXIT.failed, sayServe('errors.refused', { status: response.status, message }));
    }
    const header = response.headers.get('x-cuck-warning') ?? '';
    const warnings =
      this.seams.dropWarnings === true
        ? []
        : header
            .split(',')
            .map((word) => word.trim())
            .filter((word) => word !== '');
    const parsed = JSON.parse(text) as T;
    // The mutant also silences the warnings the body itself carries.
    if (this.seams.dropWarnings === true && parsed !== null && typeof parsed === 'object' && 'warnings' in parsed) {
      return { body: { ...parsed, warnings: [] }, warnings };
    }
    return { body: parsed, warnings };
  }

  lan = (): Promise<Answer<LanStatus>> => this.call('GET', '/v1/lan');
  setLan = (patch: LanPatch): Promise<Answer<LanStatus>> => this.call('PUT', '/v1/lan', patch);
  machines = (): Promise<Answer<MachinesData>> => this.call('GET', '/v1/machines');
  pairingCode = (): Promise<Answer<MachinePairingCode>> => this.call('POST', '/v1/machines/pairing-codes');
  setCeiling = (machineId: string, ceiling: MachineAccessLevel): Promise<Answer<MachineEntry>> =>
    this.call('PATCH', `/v1/machines/${encodeURIComponent(machineId)}`, { ceiling });
  gateway = (): Promise<Answer<WorkerGateway>> => this.call('GET', '/v1/worker-gateway');
  setAcceptWorkers = (acceptWorkers: boolean): Promise<Answer<WorkerGateway>> =>
    this.call('PATCH', '/v1/worker-gateway', { acceptWorkers });
  /** The LAN swarm as this engine sees it: the instances it is linked to (L.23). */
  swarm = (): Promise<Answer<SwarmStatus>> => this.call('GET', '/v1/swarm');
  /** A linked box's own status and machines, read by this engine over the swarm with its device key. */
  remote = (instanceId: string): Promise<Answer<SwarmRemoteStatus>> =>
    this.call('GET', `/v1/swarm/links/${encodeURIComponent(instanceId)}/remote`);
  /** A change to a linked box, which that box applies only when it allows changes from paired boxes. */
  changeRemote = (instanceId: string, change: SwarmRemoteChangeRequest): Promise<Answer<SwarmRemoteStatus>> =>
    this.call('POST', `/v1/swarm/links/${encodeURIComponent(instanceId)}/remote/changes`, change);
  /** This box's own rule: whether the boxes paired with it may change it over the swarm. */
  setRemoteChanges = (allowRemoteChanges: boolean): Promise<Answer<SwarmStatus>> =>
    this.call('PATCH', '/v1/swarm/settings', { allowRemoteChanges });
}
