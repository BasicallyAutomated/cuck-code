/**
 * A run never reaches this app's own ports or storage (A4.2 in local mode; LOCAL-ONLY-REPLAN.md Part 2 § 4). In
 * local mode the "server host" is the person's own machine: the engine listens on it, the LAN page may listen on its
 * network, and its database, vault and stored files sit in its app folder. A run's Direct roles have their machine's
 * network and login user (in `lan` mode, the default, and in `run`), so the request is checked BEFORE anything
 * starts, and a role that would take or name one of those is refused with why:
 *
 *   ports    a role listening on one of the app's ports, or a command or readiness command naming one (as a number
 *            on its own), on any machine: the LAN page is reachable from the whole network, the engine from this one
 *   storage  on THIS machine (the server host, or a paired worker whose fingerprint is this machine's): a role whose
 *            folder holds the app's database, vault or stored files (an ancestor of one of them, or inside a stored
 *            folder), or a command naming one of them by its path or its file name
 *
 * The facts come from the configuration and the ports the app has actually bound when the run asks (`ownFactsOf`:
 * the engine's own, and the LAN page, its preview origin and the worker gateway, whose configured port may be 0,
 * picked when they start); the check itself is pure (`ownProblem`). A port a role's command only computes when it
 * runs is not visible here: the request is what is checked. The old hosted build is not checked here: its storage is a database server and its own host's sandbox
 * has no network. The tool-host's folder confinement still applies to the fs tools; this is what a command could
 * reach beside them.
 */
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { RunRoleSpec, StartRunRequest } from '../../../src/api/contract/runs.ts';
import { databaseTarget } from '../../core/config.ts';
import type { AppServices } from '../../core/module.ts';
import { APP_SECRET_FILE, APP_SECRET_MARKER, appSecretDir } from '../../core/secrets/app-secret.ts';
import { lanPageOf } from '../lan/module.ts';
import { machinesOf, workerGatewayOf } from '../machines/module.ts';

/** What a run may not take or reach: the app's own ports, files and folders (absolute paths). */
export interface OwnFacts {
  readonly ports: readonly number[];
  readonly files: readonly string[];
  readonly dirs: readonly string[];
}

/** The files SQLite keeps beside a database. */
const SQLITE_SIDES = ['', '-wal', '-shm', '-journal'];

const listening = new WeakMap<AppServices, number>();

/** Records the engine's own port once it listens (the runs module's `onListen`; PORT=0 picks one at launch). */
export function noteListening(app: AppServices, port: number): void {
  listening.set(app, port);
}

/** The port of an `http(s)://host:port` address, or undefined. */
function portOf(url: string | null | undefined): number | undefined {
  if (url === null || url === undefined) return undefined;
  try {
    const parsed = new URL(url);
    const port = Number(parsed.port === '' ? (parsed.protocol === 'https:' ? 443 : 80) : parsed.port);
    return Number.isInteger(port) && port > 0 ? port : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The ports this app has actually bound right now, beside the configured ones: a port of 0 in the configuration is
 * picked when the listener starts (the LAN page and its preview origin at switch-on, the worker gateway when it
 * accepts workers), so only the running listener knows it.
 */
export function boundPortsOf(app: AppServices): readonly number[] {
  const lan = lanPageOf(app)?.status();
  const gateway = workerGatewayOf(app)?.status();
  return [listening.get(app), portOf(lan?.url), portOf(lan?.previewUrl), portOf(gateway?.url)].filter(
    (port): port is number => port !== undefined,
  );
}

/** This app's ports and storage, from its configuration and the ports it listens on now. */
export function ownFactsOf(app: AppServices): OwnFacts {
  const { config } = app;
  const ports = new Set<number>();
  for (const port of [
    ...boundPortsOf(app),
    config.PORT,
    config.LAN_PORT,
    config.LAN_PREVIEW_PORT,
    config.WORKER_GATEWAY_PORT,
    config.SWARM_PORT,
  ])
    if (port > 0) ports.add(port);
  const files: string[] = [];
  const dirs: string[] = [];
  const target = databaseTarget(config);
  if (target.url !== '' && !target.url.startsWith(':memory:')) {
    const db = resolve(target.url);
    for (const side of SQLITE_SIDES) files.push(`${db}${side}`);
    files.push(config.LAN_STATE_FILE === undefined ? join(dirname(db), 'lan.json') : resolve(config.LAN_STATE_FILE));
  }
  const vault = appSecretDir(config);
  if (vault !== null) {
    // A vault folder of its own is all the vault's; the default one is the app folder, which also holds projects.
    if (config.LOCAL_VAULT_DIR !== undefined) dirs.push(resolve(vault));
    files.push(join(resolve(vault), APP_SECRET_FILE), join(resolve(vault), APP_SECRET_MARKER));
  }
  dirs.push(resolve(config.STORAGE_LOCAL_DIR));
  return { ports: [...ports], files: [...new Set(files)], dirs: [...new Set(dirs)] };
}

/** Whether `inner` is `outer` or inside it. */
const within = (inner: string, outer: string): boolean => {
  const rel = relative(outer, inner);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `text` names `port` as a number on its own (`127.0.0.1:8787`, `--port 8787`; never `18787`). */
const namesPort = (text: string, port: number): boolean => new RegExp(`(?<![0-9])${String(port)}(?![0-9])`).test(text);

const commandsOf = (role: RunRoleSpec): readonly string[] =>
  role.readiness.kind === 'command' ? [role.command, role.readiness.command] : [role.command];

function portProblem(own: OwnFacts, role: RunRoleSpec): string | null {
  for (const port of own.ports) {
    if (role.port === port) return `${role.name}: port ${String(port)} is this app’s own; a run never takes it.`;
    if (commandsOf(role).some((command) => namesPort(command, port)))
      return `${role.name}: its command names port ${String(port)}, this app’s own; a run never reaches it.`;
  }
  return null;
}

function storageProblem(own: OwnFacts, role: RunRoleSpec): string | null {
  const folder = role.workdir === null ? null : resolve(role.workdir);
  if (folder !== null) {
    if (
      own.files.some((file) => within(file, folder)) ||
      own.dirs.some((dir) => within(folder, dir) || within(dir, folder))
    )
      return `${role.name}: its folder ${folder} holds this app’s own storage; choose a folder beside it.`;
  }
  for (const command of commandsOf(role)) {
    const named =
      own.files.find(
        (file) =>
          command.includes(file) || new RegExp(`(?<![\\w.-])${escape(basename(file))}(?![\\w.-])`).test(command),
      ) ?? own.dirs.find((dir) => command.includes(dir));
    if (named !== undefined) return `${role.name}: its command names ${basename(named)}, this app’s own storage.`;
  }
  return null;
}

/**
 * Why `request` would reach this app's own ports or storage, as a sentence, or null. `onThisMachine` says whether a
 * role runs on this machine (the server host's sandbox, or a worker that is this machine).
 */
export function ownProblem(
  own: OwnFacts,
  request: Pick<StartRunRequest, 'roles'>,
  onThisMachine: (role: RunRoleSpec) => boolean,
): string | null {
  for (const role of request.roles) {
    const ports = portProblem(own, role);
    if (ports !== null) return ports;
    if (onThisMachine(role)) {
      const storage = storageProblem(own, role);
      if (storage !== null) return storage;
    }
  }
  return null;
}

/** The check before a run starts (the route and the agent's tool both call it): null when nothing is wrong. */
export async function localRunProblem(
  app: AppServices,
  request: Pick<StartRunRequest, 'roles'>,
): Promise<string | null> {
  const machines = machinesOf(app);
  const here = new Set<string>();
  for (const role of request.roles) {
    if (role.machineId === null || machines === undefined) continue;
    const machine = await machines.machine(role.machineId).catch(() => null);
    // A machine the app cannot read is checked as if it were this one: the stricter answer.
    if (machine === null || machine.isHubHost) here.add(role.machineId);
  }
  return ownProblem(ownFactsOf(app), request, (role) => role.machineId === null || here.has(role.machineId));
}
