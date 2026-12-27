/**
 * The machines module (A3.1–A3.3, A3.7): paired workers, pairing codes and device keys, rules and the three levels,
 * leases with their tool audit, the kill switch, and the worker endpoint they connect to.
 *
 *   ./pairing.ts   pairing codes (one use, 10 min, hashed) and the device key's challenge-response
 *   ./rules.ts     who may use a machine and how far (none < sandbox < direct < full; DENY wins; hub host ≤ sandbox)
 *   ./leases.ts    leases and the per-call tool audit (tool and target only)
 *   ./service.ts   the live links, opt-in, rules, leases, kill switch, revoke
 *   ./sync.ts      sync and collect (A3.5): a lease's folder cloned from a branch, its commits collected back
 *   ./lanes-on-workers.ts  lanes on workers (A3.13): a lane's tree cloned on a lease's worker, its branch pushed back
 *   ./trees/       working trees on every device (devices D1–D6): the registry, hub and device trees, wipes and the
 *                  durable queue for offline devices (docs/architecture/machines.md › Working trees)
 *   ./panel.ts     the Machines panel's HTTP API (src/api/contract/machines.ts): who sees which machine, its changes
 *   ./repo.ts      the tables (system scope; ./migrations/, both dialects: L.8)
 *   ../realtime/worker.ts   the `/v1/machines/connect` WebSocket and its keepalive
 *   ./gateway.ts   the worker gateway (L.18): the device routes over TLS on the LAN page's interface, nothing else
 *   ./certificate.ts, ./gateway-state.ts   its one pinned certificate (key sealed in the vault) and Accept workers
 *   ./ssh/         SSH machines: reached over plain SSH from here (no pairing), their host key pinned, the agent's
 *                  tools over SFTP and exec channels (docs/architecture/ssh-machines.md)
 *
 * Local mode (L.8; MODE=local, SQLite): the same module with one person and no organisations. A machine belongs to
 * the app; pairing turns it on and its own ceiling decides how far the app may use it (none, sandbox by default,
 * direct, full: `PATCH /v1/machines/:id { ceiling }`); there are no rules. A connected worker shows on the fleet board.
 * Workers on other machines dial the worker gateway (L.18) with their device key and a pinned certificate; control
 * routes answer only this machine or the LAN page, and while the LAN page is open with no password every control
 * answer carries the `no-password` warning (`x-cuck-warning` header, and in the pairing code's and gateway's body).
 *
 * With the app linked to AutoHUB (L.20, ./hub-agents.ts), the agents the hub offers are machines here too: one list,
 * the hub deciding at every lease; the app link hands their frames over through `hubAgentsOf(services)`.
 *
 * Other modules (agent sessions, placement) reach the service through `machinesOf(services)`.
 * Removing it: delete this folder, ../realtime/worker.ts and its line in server/features/index.ts.
 */
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import { dirname, join } from 'node:path';
import type { ControlWarning, WorkerGateway } from '../../../src/api/contract/index.ts';
import {
  machineEntrySchema,
  machineKillResultSchema,
  machinePairingCodeSchema,
  machinesDataSchema,
  updateMachineRequestSchema,
  runMachineCommandRequestSchema,
  runMachineCommandResultSchema,
  openMachineTerminalRequestSchema,
  updateWorkerGatewayRequestSchema,
  workerGatewaySchema,
  createSshMachineRequestSchema,
  scanSshMachineKeysRequestSchema,
  scanSshMachineKeysResultSchema,
  sshMachineDraftSchema,
  sshMachineKeySchema,
  sshMachineTestResultSchema,
  updateSshMachineRequestSchema,
  sshMachineCredentialRequestSchema,
  installSshMachineKeyResultSchema,
  settleSshMachineReplacedKeyRequestSchema,
  settleSshMachineReplacedKeyResultSchema,
  machineDeviceSchema,
  createMachineDeviceRequestSchema,
  updateMachineDeviceRequestSchema,
  deleteMachineDeviceResultSchema,
  addMachineDeviceRouteRequestSchema,
  measureMachineDeviceRequestSchema,
  machineHoldersSchema,
  assignMachineRequestSchema,
  personMachinesSchema,
} from '../../../src/api/worker/http/machines.ts';
import { HARDWARE_PROBE_COMMAND, parseHardware } from './devices.ts';
import { codeTerminalSchema } from '../../../src/api/worker/http/code.ts';
import { liveOf } from '../code/module.ts';
import { databaseTarget } from '../../core/config.ts';
import { forbidden, HttpError } from '../../core/errors.ts';
import { autoInterface, findInterface } from '../../core/lan/network.ts';
import { credentialKey, open as openSealed, seal, secretFor } from '../../core/secrets/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { secretEnvFor } from '../project-secrets/resolver.ts';
import { SshMachines, type ProjectSecretPort } from './ssh/service.ts';
import type { ProbeResult } from './ssh/scan.ts';
import { lanPageOf, onLanPageChange } from '../lan/module.ts';
import { provideLanCertificate } from '../../core/lan/tls.ts';
import { createWorkerGateway, type WorkerGatewayRunner, type WorkerGatewayStatus } from './gateway.ts';
import { gatewayStateStore, type GatewayStateStore } from './gateway-state.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import { attachWorkerEndpoint, type WorkerEndpoint } from '../realtime/worker.ts';
import { HubTunnels } from './hub-tunnel.ts';
import { createTunnelDoor, tunnelDeviceRoutes, workerRouteOf } from './tunnel-door.ts';
import { authenticate, createPairingCode, hostFingerprint, PairingRefused } from './pairing.ts';
import { fleetOf } from '../fleet/module.ts';
import { answering, MachinesPanel } from './panel.ts';
import { getMachine, lastConnectedRoute, logEvent, type MachinesDb, type MachinesTables } from './repo.ts';
import { actorFor, MachineRefusal, MachinesService, type Actor } from './service.ts';
import type { MachineAssignment } from './assignments.ts';
import { LanesOnWorkers } from './lanes-on-workers.ts';
import { FIRST_HUB_LINK, HubAgents } from './hub-agents.ts';
import { HOST_MACHINE_ID, openHostTerminal } from './host-terminal.ts';
import { projectsRoot } from '../storage/module.ts';
import { carriesPersonPress } from '../../core/auth/person-press.ts';
import { HubWorkers } from './hub-workers.ts';
import { MachineCommands } from './commands.ts';
import { SSH_PROXY_PATH, SshProxyTokens, sshProxyEndpoint } from './swarm-ssh/proxy.ts';
import { SwarmSsh } from './swarm-ssh/service.ts';
import { machinesToolPort } from './tool-port.ts';
import { hostname } from 'node:os';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { openForCode } from '../code/workspace.ts';
import { treesDb } from './trees/registry.ts';
import { treeRoutes } from './trees/routes.ts';
import { TreeService } from './trees/service.ts';
import { declaredInputs, linkInputsIntoHubTree, worktreeInputsRoutes } from './worktree-inputs.ts';
import { inputSourceRoutes, sourceOrderFor } from './input-sources.ts';
import { provideWorktreeOperations } from './worktrees-tool-port.ts';
import { worktreeOperationsFor } from './trees/operations.ts';

/** cc232: a machine terminal's key in the code module's live work (the `projectId` of its realtime channel). */
export const machineTerminalKey = (machineId: string): string => `machine.${machineId}`;
import { LOCAL_USER_ID } from '../auth/local.ts';
import { machineScreenPort } from './screen-port.ts';
import { MachineSync } from './sync.ts';
import { hubNamesOf } from '../app-link/hub-businesses.ts';

/** The worker gateway of a local-mode app (L.18). */
interface Gateway {
  readonly state: GatewayStateStore;
  readonly runner: WorkerGatewayRunner;
  /** Closes every live worker socket (Accept workers turned off: they reconnect and are refused). */
  dropWorkers(): void;
  /** Other sockets the gateway serves by path (the LAN swarm's peers, L.23), and how each drops its live ones. */
  readonly peers: Map<string, { readonly endpoint: WorkerEndpoint; readonly drop: () => void }>;
}

interface Live {
  readonly gateway: Gateway | null;
  readonly service: MachinesService;
  readonly panel: MachinesPanel;
  readonly sync: MachineSync;
  readonly lanes: LanesOnWorkers;
  readonly db: MachinesDb;
  /** L.20: the AutoHUB agents (local mode only). */
  readonly hub: HubAgents | null;
  /** L.20: one command on a machine, on the road its job needs. */
  readonly commands: MachineCommands;
  /** SSH machines (./ssh/). */
  readonly ssh: SshMachines;
  /** Working trees on every device (./trees/). */
  readonly trees: TreeService;
  /** Hub-linked workers: the linked hub pairs its agents' built-in workers, reads their state, stops them all. */
  readonly hubWorkers: HubWorkers;
  /** 2.4 (ledger A5.38): off-LAN workers' TLS through the linked hub, served by the tunnel door. */
  readonly tunnels: (linkId: string) => HubTunnels;
  /** The swarm's SSH for commands on the person's machines (./swarm-ssh/); null in server mode. */
  readonly swarm?: SwarmSsh;
}

/** A probe as the test answer words it. */
const testAnswer = (result: ProbeResult) => ({
  ok: result.ok,
  problem: result.problem,
  presentedFingerprint: result.presented,
  user: result.whoami,
  system: result.system,
  git: result.git,
  folder: result.folder,
});

/**
 * Project secrets for SSH machines' `secret` credential: the one person's (local mode), opened through A3.14's
 * resolver at the moment of a connect, never before.
 */
function projectSecretPort(app: AppServices): ProjectSecretPort {
  return {
    async open(projectId, name) {
      try {
        const principal = await localPrincipal(app.db, app.now());
        return (await secretEnvFor(app, principal, projectId).resolve()).get(name)?.reveal() ?? null;
      } catch {
        return null;
      }
    },
    async names(projectId) {
      try {
        const principal = await localPrincipal(app.db, app.now());
        return await secretEnvFor(app, principal, projectId).names();
      } catch {
        return [];
      }
    },
  };
}

const services = new WeakMap<AppServices, Live>();

/** The machines of this app (undefined before the server is ready). */
export const machinesOf = (app: AppServices): MachinesService | undefined => services.get(app)?.service;
/**
 * The `machines` tools' port for one person (./tool-port.ts): `list_machines` and `run_on_machine` (undefined before
 * the server is ready).
 */
export const machinesToolPortOf = (
  app: AppServices,
  person: Actor | string,
  options: { readonly offFor?: (session: AgentSession) => Promise<ReadonlySet<string>> } = {},
) => {
  const found = services.get(app);
  if (found === undefined) return undefined;
  return machinesToolPort(
    found.service,
    person,
    found.commands,
    (machineId) => {
      const entry = found.hub?.entry(machineId);
      return entry === undefined
        ? undefined
        : {
            routes: entry.routes,
            ...(entry.hostname === undefined ? {} : { hostname: entry.hostname }),
            ...(entry.addresses === undefined ? {} : { addresses: entry.addresses }),
          };
    },
    {
      // copy_files' project side: the project's folder on this machine (the one person's, local mode).
      projectDir: async (projectId) =>
        (await openForCode(app.db, app, await localPrincipal(app.db, app.now()), projectId, 'work')).dir,
      ...(found.swarm === undefined ? {} : { swarm: found.swarm }),
      // Each connection's machine and the network's layout (./devices.ts).
      devices: found.panel.devices,
      ...(options.offFor === undefined ? {} : { offFor: options.offFor }),
    },
  );
};
/** One command on a machine, on the road its job needs (./commands.ts; undefined before the server is ready). */
export const machineCommandsOf = (app: AppServices): MachineCommands | undefined => services.get(app)?.commands;
/** Sync and collect over this app's machines (undefined before the server is ready). */
export const machineSyncOf = (app: AppServices): MachineSync | undefined => services.get(app)?.sync;
/** The worker screen one person's sessions reach through their leases (A3.23; undefined before ready). */
export const machineScreenOf = (app: AppServices, userId: string) => {
  const found = services.get(app);
  return found === undefined ? undefined : machineScreenPort(found.service, found.db, userId);
};
/**
 * The worker gateway as the LAN swarm sees it (L.23; undefined before the server is ready or in server mode): whether
 * it accepts workers (peers too), where it serves, the certificate it presents, the address it binds, and a socket
 * path of the swarm's own served beside the worker one (its handshake decides; Accept workers off drops it too).
 */
export interface WorkerGatewayView {
  accepting(): boolean;
  status(): WorkerGatewayStatus;
  /** `AB:CD:…`. */
  fingerprint(): string;
  address(): string | null;
  addPeerEndpoint(path: string, endpoint: WorkerEndpoint, drop: () => void): void;
}
export const workerGatewayOf = (app: AppServices): WorkerGatewayView | undefined => {
  const gateway = services.get(app)?.gateway;
  if (gateway === undefined || gateway === null) return undefined;
  return {
    accepting: () => gateway.state.acceptWorkers(),
    status: () => gateway.runner.status(),
    fingerprint: () => gateway.state.certificate(app.config.APP_NAME, app.now()).fingerprint,
    address: () => gatewayAddress(app),
    addPeerEndpoint: (path, endpoint, drop) => {
      gateway.peers.set(path, { endpoint, drop });
    },
  };
};
/** Hub-linked workers (the app link's `workers.*` ops; undefined before the server is ready). */
export const hubWorkersOf = (app: AppServices): HubWorkers | undefined => services.get(app)?.hubWorkers;
/** The AutoHUB agents among this app's machines (L.20; undefined before ready, or in server mode). */
export const hubAgentsOf = (app: AppServices): HubAgents | undefined => services.get(app)?.hub ?? undefined;

/**
 * 2.4: the worker tunnels the link `linkId` feeds (local mode, once the module is ready; the first link's by default):
 * one set per paired hub (accounts phase 4b), so one hub's stream ends only its own.
 */
export const hubTunnelsOf = (app: AppServices, linkId: string = FIRST_HUB_LINK): HubTunnels | undefined =>
  services.get(app)?.tunnels(linkId);
/** The working trees of this app's devices (devices D1–D6; undefined before the server is ready). */
export const treesOf = (app: AppServices): TreeService | undefined => services.get(app)?.trees;
/** Lanes on this app's workers (A3.13; undefined before the server is ready). */
export const lanesOnWorkersOf = (app: AppServices): LanesOnWorkers | undefined => services.get(app)?.lanes;

function live(app: AppServices): Live {
  const found = services.get(app);
  if (found === undefined) throw new HttpError('unavailable', 'Machines are not ready yet.');
  return found;
}

/**
 * What a control answer warns about (L.18): the LAN page is open with no password, so anyone on the network can make
 * pairing codes and change machines (allowed: 2026-11-17, a password is strongly recommended). Set as the
 * `x-cuck-warning` header on every control answer, and answered in the body where the contract has room for it.
 */
function controlWarnings(app: AppServices, ctx: HandlerContext): readonly ControlWarning[] {
  const lan = lanPageOf(app)?.status();
  const warnings: ControlWarning[] = lan !== undefined && lan.enabled && !lan.passwordSet ? ['no-password'] : [];
  if (warnings.length > 0) void ctx.reply.header('x-cuck-warning', warnings.join(', '));
  return warnings;
}

function gatewayStatus(app: AppServices, warnings: readonly ControlWarning[]): WorkerGateway {
  const gateway = live(app).gateway;
  if (gateway === null) {
    return { acceptWorkers: true, running: false, url: null, fingerprint: null, problem: 'not-local', warnings };
  }
  const status = gateway.runner.status();
  return {
    acceptWorkers: gateway.state.acceptWorkers(),
    running: status.running,
    url: status.url,
    fingerprint: gateway.state.certificate(app.config.APP_NAME, app.now()).fingerprint,
    problem: status.problem,
    warnings,
  };
}

/**
 * The signed-in person as the machines service knows them (accounts phase 5): whether they are one of this app's
 * admins (every machine theirs) or a person who sees and uses only the machines assigned to them.
 */
function actorOf(ctx: HandlerContext): Actor {
  return actorFor(signedIn(ctx));
}

/** Why a person who is not an admin may not add a machine (it would be no one's to see until an admin assigned it). */
export const ADD_MACHINES_ADMINS_ONLY = 'Only this app’s admins add machines; ask one to add it and assign it to you.';
/** Why they may not turn Accept workers on or off (off stops every worker and ends every lease). */
export const GATEWAY_ADMINS_ONLY = 'Only this app’s admins turn Accept workers on or off.';

/**
 * The signed-in person, refused 403 unless they are one of this app's admins (accounts phase 5): adding a machine (a
 * pairing code, an SSH machine and its key, scan and test) and the Accept workers switch are an admin's.
 */
function adminActorOf(ctx: HandlerContext, refusal: string = ADD_MACHINES_ADMINS_ONLY): Actor {
  const actor = actorOf(ctx);
  if (!actor.serverAdmin) throw forbidden(refusal);
  return actor;
}

/**
 * Where the worker gateway serves (L.18): WORKER_GATEWAY_BIND, else LAN_BIND, else the LAN page's interface (the
 * person's pick, or the machine's ONE physical private card: never a Docker, WSL or VM bridge); null = nowhere.
 */
function gatewayAddress(app: AppServices): string | null {
  const bind = app.config.WORKER_GATEWAY_BIND ?? app.config.LAN_BIND;
  if (bind !== undefined) return bind;
  const lan = lanPageOf(app)?.status();
  if (lan === undefined) return null;
  const chosen = lan.interface === null ? autoInterface(lan.interfaces) : findInterface(lan.interfaces, lan.interface);
  return chosen?.address ?? null;
}

export const machinesModule = defineModule({
  id: 'machines',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    // A project's local inputs (devices D7, ./worktree-inputs.ts): request-scoped, behind the project's read/work.
    worktreeInputsRoutes(routes, app);
    // Every route in the system scope (`db: 'system'`): the service reads its server-wide tables on the app's handle,
    // never the request's. A tenant transaction around it would hold SQLite's one writer while the service waits for
    // it (local mode, L.8), and it was never used on Postgres either.
    routes.add('listMachines', { db: 'system', response: machinesDataSchema }, async ({ ctx }) => {
      controlWarnings(app, ctx);
      return live(app).panel.list(actorOf(ctx), app.now());
    });
    // Not idempotent: the plain code is answered once and never stored, so it must never be replayed.
    routes.add(
      'createMachinePairingCode',
      {
        db: 'system',
        response: machinePairingCodeSchema,
        idempotent: false,
        rateLimit: { bucket: 'machines.pairing-code', limit: 10, windowSeconds: 60 },
      },
      async ({ ctx }) => {
        const warnings = controlWarnings(app, ctx);
        try {
          const made = await createPairingCode(live(app).db, adminActorOf(ctx).userId, app.now());
          return {
            code: made.code,
            expiresAt: made.expiresAt.toISOString(),
            ...(warnings.length > 0 ? { warnings } : {}),
          };
        } catch (error) {
          if (error instanceof PairingRefused) throw new HttpError('rate_limited', error.message);
          throw error;
        }
      },
    );
    routes.add(
      'updateMachine',
      { db: 'system', body: updateMachineRequestSchema, response: machineEntrySchema },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        const actor = actorOf(ctx);
        const { panel, service } = live(app);
        return panel.change(path.machineId, actor, async () => {
          // The ceiling first: lowering it ends what it no longer allows before an opt-in is looked at.
          if (body.ceiling !== undefined) await service.setCeiling(path.machineId, actor, body.ceiling);
          if (body.workerEnabled !== undefined)
            await service.setWorkerEnabled(path.machineId, actor, body.workerEnabled);
          // An SSH machine's own command rules (its owner's or an admin's): the next command on it gets them.
          if (body.commandRules !== undefined) await service.setCommandRules(path.machineId, actor, body.commandRules);
          // An AutoHUB agent's relay slots: the hub keeps them (./hub-agents.ts `setRelaySlots`, its owner's only).
          if (body.relaySlots !== undefined) {
            if ((await service.machine(path.machineId)).ownerId !== actor.userId && !actor.serverAdmin)
              throw new MachineRefusal('forbidden', 'Only the machine’s owner sets its relay slots.');
            const hub = hubAgentsOf(app);
            if (hub === undefined) throw new MachineRefusal('unsupported', 'The app is not linked to AutoHUB.');
            await hub.setRelaySlots(path.machineId, body.relaySlots);
          }
        });
      },
    );
    // Machines as devices (2026-11-28; ./devices.ts): what each machine is, what it runs on, its connections.
    const liveIds = async (ctx: HandlerContext): Promise<string[]> =>
      (await live(app).panel.list(actorOf(ctx), app.now())).machines.map((entry) => entry.id);
    routes.add(
      'createMachineDevice',
      { db: 'system', body: createMachineDeviceRequestSchema, response: machineDeviceSchema },
      async ({ body, ctx }) => {
        controlWarnings(app, ctx);
        return live(app).panel.devices.create(actorOf(ctx).userId, body, await liveIds(ctx));
      },
    );
    routes.add(
      'updateMachineDevice',
      { db: 'system', body: updateMachineDeviceRequestSchema, response: machineDeviceSchema },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        return live(app).panel.devices.update(actorOf(ctx).userId, path.deviceId, body, await liveIds(ctx));
      },
    );
    routes.add(
      'deleteMachineDevice',
      { db: 'system', response: deleteMachineDeviceResultSchema },
      async ({ path, ctx }) => {
        controlWarnings(app, ctx);
        await live(app).panel.devices.remove(actorOf(ctx).userId, path.deviceId, await liveIds(ctx));
        return { id: path.deviceId };
      },
    );
    routes.add(
      'addMachineDeviceRoute',
      { db: 'system', body: addMachineDeviceRouteRequestSchema, response: machineDeviceSchema },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        return live(app).panel.devices.addRoute(actorOf(ctx).userId, path.deviceId, body.machineId, await liveIds(ctx));
      },
    );
    routes.add('removeMachineDeviceRoute', { db: 'system', response: machineDeviceSchema }, async ({ path, ctx }) => {
      controlWarnings(app, ctx);
      const ids = await liveIds(ctx);
      const entry = await live(app).panel.entry(path.machineId, actorOf(ctx));
      return live(app).panel.devices.separate(actorOf(ctx).userId, path.deviceId, path.machineId, entry.name, ids);
    });
    // The hardware, read over one of its connections as one shell command (Full on that connection), never guessed.
    routes.add(
      'measureMachineDevice',
      { db: 'system', body: measureMachineDeviceRequestSchema, response: machineDeviceSchema, idempotent: false },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        const actor = actorOf(ctx);
        const { panel, commands } = live(app);
        const ids = await liveIds(ctx);
        const device = await panel.devices.get(actor.userId, path.deviceId, ids);
        const routesTried = body.machineId === undefined ? device.routes : [body.machineId];
        if (body.machineId !== undefined && !device.routes.includes(body.machineId))
          throw new HttpError('validation', 'That connection is not on this machine.');
        let why = 'This machine has no connection now.';
        for (const machineId of routesTried) {
          const ran = await answering(() =>
            commands.run(actor, machineId, { command: HARDWARE_PROBE_COMMAND, job: 'shell', timeoutMs: 60_000 }),
          ).catch((error: unknown) => ({
            ran: false,
            error: error instanceof Error ? error.message : 'failed',
            output: '',
            exitCode: null,
          }));
          if (ran.ran && ran.exitCode === 0) {
            await panel.devices.setHardware(actor.userId, path.deviceId, parseHardware(ran.output, app.now()));
            return panel.devices.get(actor.userId, path.deviceId, ids);
          }
          why = ran.error ?? `The probe ended with ${String(ran.exitCode)}.`;
        }
        throw new HttpError('conflict', `Its hardware could not be read: ${why}`);
      },
    );
    routes.add('endMachineLease', { db: 'system', response: machineEntrySchema }, async ({ path, ctx }) => {
      controlWarnings(app, ctx);
      return live(app).panel.endLease(path.machineId, path.leaseId, actorOf(ctx));
    });
    routes.add('killMachineLeases', { db: 'system', response: machineKillResultSchema }, async ({ path, ctx }) => {
      controlWarnings(app, ctx);
      return live(app).panel.kill(path.machineId, actorOf(ctx));
    });
    // L.20: one command on a machine (a tool call, or a shell over an AutoHUB agent's SSH). Never replayed.
    routes.add(
      'runMachineCommand',
      {
        db: 'system',
        body: runMachineCommandRequestSchema,
        response: runMachineCommandResultSchema,
        idempotent: false,
      },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        const actor = actorOf(ctx);
        const { panel, commands } = live(app);
        // Visible first (a machine the person may not see answers not_found, never forbidden).
        await panel.entry(path.machineId, actor);
        return answering(() => commands.run(actor, path.machineId, body));
      },
    );
    // cc232: an interactive terminal over an AutoHUB agent's SSH (a Full lease of its own), or an SSH machine's, or
    // this machine's own shell (./host-terminal.ts), streamed like a Code terminal by the code module's live work,
    // keyed `machine.<machineId>` (its realtime channel's project part).
    routes.add(
      'openMachineTerminal',
      { db: 'system', body: openMachineTerminalRequestSchema, response: codeTerminalSchema, idempotent: false },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        // "This machine" (the fleet's `hub`): a shell where the app runs, for the person at their own page only.
        if (path.machineId === HOST_MACHINE_ID) {
          const principal = signedIn(ctx);
          const folder = await projectsRoot(app);
          const { db } = live(app);
          return liveOf(app).openTerminal(machineTerminalKey(path.machineId), principal.userId, body, (sink) =>
            openHostTerminal({
              db,
              folder,
              principal,
              personPress: carriesPersonPress(ctx.request.headers),
              size: body,
              sink,
            }),
          );
        }
        const actor = actorOf(ctx);
        const { panel, commands } = live(app);
        await panel.entry(path.machineId, actor);
        return answering(() =>
          liveOf(app).openTerminal(machineTerminalKey(path.machineId), actor.userId, body, (sink) =>
            commands.openTerminal(actor, path.machineId, body, sink),
          ),
        );
      },
    );
    routes.add('closeMachineTerminal', { db: 'system', response: codeTerminalSchema }, async ({ path, ctx }) => {
      const actor = actorOf(ctx);
      return liveOf(app).closeTerminal(machineTerminalKey(path.machineId), actor.userId, path.terminalId);
    });
    // SSH machines (./ssh/): no pairing; the host key confirmed and pinned, the machine tested before it is saved.
    routes.add('createSshMachineKey', { db: 'system', response: sshMachineKeySchema, idempotent: false }, ({ ctx }) => {
      controlWarnings(app, ctx);
      adminActorOf(ctx);
      return Promise.resolve(live(app).ssh.generateKey());
    });
    routes.add(
      'scanSshMachineKeys',
      {
        db: 'system',
        body: scanSshMachineKeysRequestSchema,
        response: scanSshMachineKeysResultSchema,
        rateLimit: { bucket: 'machines.ssh-scan', limit: 20, windowSeconds: 60 },
      },
      async ({ body, ctx }) => {
        controlWarnings(app, ctx);
        adminActorOf(ctx);
        const keys = await answering(() => live(app).ssh.scan(body.host, body.port));
        return {
          keys: keys.map((key) => ({ type: key.type, fingerprint: key.fingerprint, line: `${key.type} ${key.blob}` })),
        };
      },
    );
    // Not replayed under an Idempotency-Key: the body carries a private key, and a replay would keep it.
    routes.add(
      'testSshMachineDraft',
      {
        db: 'system',
        body: sshMachineDraftSchema,
        response: sshMachineTestResultSchema,
        idempotent: false,
        rateLimit: { bucket: 'machines.ssh-test', limit: 20, windowSeconds: 60 },
      },
      async ({ body, ctx }) => {
        controlWarnings(app, ctx);
        adminActorOf(ctx);
        return testAnswer(await answering(() => live(app).ssh.test(body)));
      },
    );
    routes.add(
      'createSshMachine',
      { db: 'system', body: createSshMachineRequestSchema, response: machineEntrySchema, idempotent: false },
      async ({ body, ctx }) => {
        controlWarnings(app, ctx);
        const actor = adminActorOf(ctx);
        const { ssh, panel } = live(app);
        const machineId = await answering(() => ssh.create({ ...body, ownerId: actor.userId }));
        return panel.entry(machineId, actor);
      },
    );
    routes.add(
      'updateSshMachine',
      { db: 'system', body: updateSshMachineRequestSchema, response: machineEntrySchema, idempotent: false },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        const actor = actorOf(ctx);
        const { ssh, panel } = live(app);
        // Its owner's (or a server admin's): a change re-pins, re-signs in, or makes a folder there as its account.
        const { canManage } = await panel.visibleMachine(path.machineId, actor);
        if (!canManage) throw forbidden('Only the machine’s owner (or a server admin) may change it.');
        return panel.change(path.machineId, actor, () => ssh.update(path.machineId, actor.userId, body));
      },
    );
    routes.add('testSshMachine', { db: 'system', response: machineEntrySchema }, async ({ path, ctx }) => {
      controlWarnings(app, ctx);
      const actor = actorOf(ctx);
      const { ssh, panel } = live(app);
      return panel.change(path.machineId, actor, () => ssh.retest(path.machineId));
    });
    // Replace key (2026-11-30): the machine's OWNER's only (not a server admin's: these sign in with, or write,
    // the account's own authorized_keys), each step its own request and its own event (./ssh/service.ts).
    const ownSshMachine = async (machineId: string, ctx: HandlerContext) => {
      controlWarnings(app, ctx);
      const actor = actorOf(ctx);
      const { machine } = await live(app).panel.visibleMachine(machineId, actor);
      if (machine.ownerId !== actor.userId) throw forbidden('Only the machine’s owner may replace its key.');
      if (machine.revokedAt !== null) throw new HttpError('conflict', 'The machine was revoked.');
      return actor;
    };
    // Not replayed under an Idempotency-Key: the body may carry a private key.
    routes.add(
      'testSshMachineCredential',
      {
        db: 'system',
        body: sshMachineCredentialRequestSchema,
        response: sshMachineTestResultSchema,
        idempotent: false,
        rateLimit: { bucket: 'machines.ssh-test', limit: 20, windowSeconds: 60 },
      },
      async ({ path, body, ctx }) => {
        const actor = await ownSshMachine(path.machineId, ctx);
        return testAnswer(
          await answering(() => live(app).ssh.testCredential(path.machineId, actor.userId, body.credential)),
        );
      },
    );
    routes.add(
      'installSshMachineKey',
      {
        db: 'system',
        body: sshMachineCredentialRequestSchema,
        response: installSshMachineKeyResultSchema,
        idempotent: false,
        rateLimit: { bucket: 'machines.ssh-test', limit: 20, windowSeconds: 60 },
      },
      async ({ path, body, ctx }) => {
        const actor = await ownSshMachine(path.machineId, ctx);
        const { key, added } = await answering(() =>
          live(app).ssh.installKey(path.machineId, actor.userId, body.credential),
        );
        return { publicKey: key.line, fingerprint: key.fingerprint, added };
      },
    );
    routes.add(
      'settleSshMachineReplacedKey',
      {
        db: 'system',
        body: settleSshMachineReplacedKeyRequestSchema,
        response: settleSshMachineReplacedKeyResultSchema,
        idempotent: false,
      },
      async ({ path, body, ctx }) => {
        const actor = await ownSshMachine(path.machineId, ctx);
        const { ssh, panel } = live(app);
        const removed = await answering(() => ssh.settleReplacedKey(path.machineId, actor.userId, body.action));
        return { removed, machine: await panel.entry(path.machineId, actor) };
      },
    );
    // Working trees on every device (devices D1–D6, ./trees/routes.ts).
    treeRoutes(routes, app, () => live(app).trees);
    // A built-in worker's local-input sources, kept here (hub-linked workers, ./input-sources.ts).
    inputSourceRoutes(routes, app, () => live(app));
    routes.add('revokeMachine', { db: 'system', response: machineEntrySchema }, async ({ path, ctx }) => {
      controlWarnings(app, ctx);
      return live(app).panel.revoke(path.machineId, actorOf(ctx));
    });
    // Accounts phase 5 (./assignments.ts): who each machine is assigned to, this app's admins' only (403 for anyone
    // else, whatever the machine; an unknown machine or person is not_found to an admin).
    const holders = (machineId: string, list: readonly MachineAssignment[]) => ({
      machineId,
      holders: list.map((one) => ({
        userId: one.userId,
        origin: one.origin,
        assignedBy: one.assignedBy,
        assignedAt: one.assignedAt.toISOString(),
      })),
    });
    routes.add('listMachineHolders', { db: 'system', response: machineHoldersSchema }, async ({ path, ctx }) =>
      holders(path.machineId, await answering(() => live(app).service.holders(actorOf(ctx), path.machineId))),
    );
    routes.add(
      'assignMachine',
      { db: 'system', body: assignMachineRequestSchema, response: machineHoldersSchema },
      async ({ path, body, ctx }) => {
        controlWarnings(app, ctx);
        const actor = actorOf(ctx);
        return holders(
          path.machineId,
          await answering(() => live(app).service.assign(actor, path.machineId, body.userId)),
        );
      },
    );
    routes.add('unassignMachine', { db: 'system', response: machineHoldersSchema }, async ({ path, ctx }) => {
      controlWarnings(app, ctx);
      const actor = actorOf(ctx);
      return holders(
        path.machineId,
        await answering(() => live(app).service.unassign(actor, path.machineId, path.userId)),
      );
    });
    routes.add('listPersonMachines', { db: 'system', response: personMachinesSchema }, async ({ path, ctx }) => {
      const assigned = await answering(() => live(app).service.assignedTo(actorOf(ctx), path.userId));
      return {
        userId: path.userId,
        machines: assigned.map((one) => ({
          machineId: one.machineId,
          name: one.name,
          origin: one.origin,
          assignedAt: one.assignedAt.toISOString(),
        })),
      };
    });
    // The worker gateway (L.18): Accept workers, its address and the fingerprint a worker pins.
    routes.add('getWorkerGateway', { db: 'system', response: workerGatewaySchema }, ({ ctx }) => {
      signedIn(ctx);
      return Promise.resolve(gatewayStatus(app, controlWarnings(app, ctx)));
    });
    routes.add(
      'updateWorkerGateway',
      { db: 'system', body: updateWorkerGatewayRequestSchema, response: workerGatewaySchema },
      async ({ body, ctx }) => {
        adminActorOf(ctx, GATEWAY_ADMINS_ONLY);
        const warnings = controlWarnings(app, ctx);
        const gateway = live(app).gateway;
        if (gateway === null) throw new HttpError('not_found', 'The worker gateway is local mode only.');
        gateway.state.setAcceptWorkers(body.acceptWorkers);
        if (!body.acceptWorkers) gateway.dropWorkers();
        await gateway.runner.refresh();
        // Off stops every worker (the person's own switch; a hub stops only its own, ./hub-workers.ts): every worker
        // and agent lease ends too.
        if (!body.acceptWorkers)
          await live(app).service.killWorkerLeases({ userId: actorOf(ctx).userId, serverAdmin: true });
        return gatewayStatus(app, warnings);
      },
    );
  },
  http(fastify, app) {
    // System scope: machines are server-wide, behind the service's owner / admin / rule checks.
    const db = app.db.$extendTables<MachinesTables>();
    const machines = new MachinesService({
      db,
      now: app.now,
      // The fleet's tags (A3.15): a machine tagged kiosk is never a target, whatever its rules say.
      tagsOf: (machineId) => fleetOf(app)?.policy.machinePolicy(machineId).tags ?? [],
      onError: (error, leaseId) => {
        app.log.warn({ err: error, leaseId }, 'machines: a lease end could not be recorded');
      },
    });
    const hub = hostFingerprint();
    // What each worker's last report said it speaks (protocol, 1.3 frames), handed to its link at attach.
    const peers = new Map<string, { readonly protocol: string; readonly frames?: unknown }>();
    // Local mode: who each machine is, for its card on the fleet board (A1.10, L.8).
    const cards = new Map<string, { readonly name: string; readonly ownerId: string }>();
    /**
     * Local mode: a connected worker is a machine on the fleet board (its card, notes, tags and slots), offline again
     * when its last socket closes. It has no engine of its own there (its runner reports through its leases) and no
     * numbers until a lease reads them, so its card is monitored only.
     */
    const showOnFleet = (machineId: string, socket: WorkerSocket): void => {
      const fleet = fleetOf(app);
      const card = cards.get(machineId);
      if (fleet === undefined || card === undefined) return;
      fleet
        .attach(machineId, card.name, null, () => Promise.reject(new Error('no numbers outside a lease')), card.ownerId)
        .catch((error: unknown) => {
          app.log.warn({ err: error, machineId }, 'machines: the worker could not be shown on the fleet board');
        });
      socket.onClose(() => {
        if (!machines.isConnected(machineId)) fleetOf(app)?.detach(machineId);
      });
    };
    // The worker gateway's state (local mode, L.18): Accept workers and its one certificate, beside the database.
    const target = databaseTarget(app.config);
    const gatewayState = gatewayStateStore(
      target.url !== '' && !target.url.startsWith(':memory:')
        ? join(dirname(target.url), 'worker-gateway.json')
        : undefined,
      secretFor(app.config, 'worker-gateway'),
    );
    // The LAN page serves HTTPS with this same certificate (L.17), so a phone checks the fingerprint workers pin.
    provideLanCertificate(app, () => ({ ...gatewayState.certificate(app.config.APP_NAME, app.now()), source: 'app' }));
    const sockets = new Set<WorkerSocket>();
    /** The AutoHUB agent each authenticated machine is (rule 5 of the worker tunnel: the hub's claim is advisory). */
    const devices = new Map<string, string | null>();
    const endpoint = attachWorkerEndpoint(fastify, {
      authenticate: async (answer, nonce) => {
        // Accept workers off (L.18): every worker is refused at connect, a paired one or a new pairing alike.
        if (!gatewayState.acceptWorkers()) return { ok: false, reason: 'not_accepting' };
        // The one person paired it on purpose, so it is on at once, at its ceiling (sandbox by default).
        const result = await authenticate(db, answer, nonce, app.now(), hub, true);
        // A worker of a hub that stopped its own workers (./hub-workers.ts › stopLink): refused until it resumes.
        if (result.ok && (await hubWorkers.stoppedMachine(result.machine.id)))
          return { ok: false, reason: 'not_accepting' };
        // A built-in worker paired again (a new device key): what the old key held ends before the new one attaches.
        if (result.ok && result.rekeyed === true) await machines.rekeyed(result.machine.id);
        // A lease on the LAN road waits for the socket that comes after this (./lan-road.ts).
        if (result.ok && result.paired) machines.notePaired(result.machine.id);
        if (result.ok) {
          peers.set(result.machine.id, answer.report);
          cards.set(result.machine.id, { name: result.machine.name, ownerId: result.machine.ownerId });
          devices.set(result.machine.id, result.machine.autohubDeviceId);
        }
        return result.ok ? { ok: true, machineId: result.machine.id } : result;
      },
      // The road each socket came in on: a tunnel through the linked hub (./tunnel-door.ts), or a direct dial.
      routeOf: (request) => workerRouteOf(request.socket),
      attach: (machineId, socket, route) => {
        sockets.add(socket);
        socket.onClose(() => {
          sockets.delete(socket);
        });
        // The hub's agent id is advisory (the device key decided): a machine of another agent is still this machine.
        if (route.route === 'hub' && devices.get(machineId) !== route.agentId)
          app.log.warn({ machineId, tunnelId: route.tunnelId }, 'machines: tunnel agent id differs from the machine’s');
        const previous = machines.lastRouteOf(machineId);
        machines.attach(machineId, socket, peers.get(machineId), route.route);
        // Recorded only when the road changed (a flapping worker must not grow the machine's history without end).
        void (async () => {
          if ((previous ?? (await lastConnectedRoute(db, machineId))) === route.route) return;
          await logEvent(db, machineId, null, 'machine.connected', { route: route.route });
        })().catch((error: unknown) => {
          app.log.warn({ err: error, machineId }, 'machines: the connection could not be recorded');
        });
        showOnFleet(machineId, socket);
      },
      log: app.log,
    });
    const sync = new MachineSync({ machines, db, now: app.now });
    sync.routes(fastify);
    const lanes = new LanesOnWorkers({ machines, sync });
    let engineUrl: string | null = null;
    const peerEndpoints = new Map<string, { readonly endpoint: WorkerEndpoint; readonly drop: () => void }>();
    const gateway: Gateway = {
      state: gatewayState,
      peers: peerEndpoints,
      runner: createWorkerGateway({
        engineUrl: () => engineUrl,
        endpoint,
        peerEndpoints: () => new Map([...peerEndpoints].map(([path, peer]) => [path, peer.endpoint])),
        certificate: () => gatewayState.certificate(app.config.APP_NAME, app.now()),
        accepting: () => gatewayState.acceptWorkers(),
        address: () => gatewayAddress(app),
        port: app.config.WORKER_GATEWAY_PORT,
        log: app.log,
      }),
      dropWorkers: () => {
        for (const socket of [...sockets]) socket.close();
        for (const peer of peerEndpoints.values()) peer.drop();
        for (const held of tunnelsByLink.values()) held.closeAll('not-accepting');
      },
    };
    // 2.4 (ledger A5.38): off-LAN workers through the linked hub. The door serves the device routes on their TLS with
    // the gateway's certificate (no peer endpoints: the swarm stays LAN-only), whether or not the gateway listens.
    const door = createTunnelDoor({
      handlers: tunnelDeviceRoutes(() => engineUrl, endpoint),
      certificate: () => gatewayState.certificate(app.config.APP_NAME, app.now()),
      log: app.log,
    });
    // One set of worker tunnels per paired hub (accounts phase 4b), each tagged with its link, into the one door.
    const tunnelsByLink = new Map<string, HubTunnels>();
    const tunnels = (linkId: string): HubTunnels => {
      let held = tunnelsByLink.get(linkId);
      if (held === undefined) {
        held = new HubTunnels({
          linkId,
          accepting: () => gatewayState.acceptWorkers(),
          door: () => (engineUrl === null ? null : door),
          log: app.log,
        });
        tunnelsByLink.set(linkId, held);
      }
      return held;
    };
    // L.20: with the app linked, the hub's agents are machines here (the app link feeds their frames).
    const agents = new HubAgents({
      db,
      machines,
      now: app.now,
      ownerId: LOCAL_USER_ID,
      hostFingerprint: hub,
      log: app.log,
      // The LAN road: this app's worker gateway, while it serves and accepts workers.
      gateway: () => {
        if (!gateway.state.acceptWorkers()) return null;
        const status = gateway.runner.status();
        if (!status.running || status.url === null) return null;
        return {
          url: status.url,
          fingerprint: gateway.state.certificate(app.config.APP_NAME, app.now()).fingerprint,
        };
      },
    });
    machines.useHub(agents);
    // Hub-linked workers (./hub-workers.ts): the hub pairs its agents' built-in workers; Accept workers off (the
    // person's switch) stops every worker, and while it is off no worker or agent lease opens; a hub's own stop (every
    // hub's, the primary's included), none on its machines.
    const hubWorkers = new HubWorkers({
      db,
      machines,
      now: app.now,
      ownerId: LOCAL_USER_ID,
      accepting: () => gateway.state.acceptWorkers(),
      gateway: () => {
        const status = gateway.runner.status();
        if (!status.running || status.url === null) return null;
        return { url: status.url, fingerprint: gateway.state.certificate(app.config.APP_NAME, app.now()).fingerprint };
      },
      // 2.4: the tunnel door is a road too while the link agreed it and the engine serves.
      tunnel: (linkId) =>
        tunnelsByLink.get(linkId)?.agreed === true && engineUrl !== null
          ? { fingerprint: gateway.state.certificate(app.config.APP_NAME, app.now()).fingerprint }
          : null,
      log: app.log,
    });
    machines.useStopped(
      async (machineId) => !gateway.state.acceptWorkers() || (await hubWorkers.stoppedMachine(machineId)),
    );
    // SSH machines: their credential sealed under its own app key, the machine id as the AAD.
    const sshKey = credentialKey(secretFor(app.config, 'ssh-machines'));
    const sshAad = (machineId: string): string => `ssh-machines/${machineId}/credential`;
    const ssh = new SshMachines({
      db,
      now: app.now,
      seal: (machineId, plaintext) => seal(sshKey, sshAad(machineId), plaintext),
      open: (machineId, sealed) => openSealed(sshKey, sshAad(machineId), sealed),
      secrets: projectSecretPort(app),
    });
    machines.useSsh(ssh);
    // Working trees (devices D1–D6): one registry for the hub's trees (the git service's hook, through the lanes
    // workspace) and every device's (their inventories, on each connect and change).
    const trees = new TreeService({
      db: treesDb(app.db),
      machines,
      sync,
      now: app.now,
      worktreesRoot: app.config.WORKTREES_ROOT,
      dataFolder: app.config.PROJECT_FOLDER,
      hubName: hostname().slice(0, 80) || app.config.APP_NAME,
      project: async (projectId) =>
        openForCode(app.db, app, await localPrincipal(app.db, app.now()), projectId, 'read'),
      git: (project) => laneWorkspacesOf(app).git(project, null),
      laneTrees: async (projectId) =>
        new Map(
          (await laneWorkspacesOf(app).store.listByProject(projectId))
            .filter((lane) => lane.tree.machineId === null && lane.tree.path !== '')
            .map((lane) => [lane.tree.path, lane.id] as const),
        ),
      // D7: the project's declared local inputs (./worktree-inputs.ts), linked into a hub tree from the engine
      // account's own source, and sent to a device's tree.create as orders.
      inputsOf: (projectId) => declaredInputs(app.db, projectId),
      // A built-in worker's server-kept source, sent with its tree.create (./input-sources.ts); none for a CLI worker.
      sourceOf: async (machineId, projectId) => {
        const machine = await getMachine(db, machineId);
        return machine === null ? null : sourceOrderFor(db, app.db, machine, projectId);
      },
      linkHubInputs: (projectId, treeDir, mode) => linkInputsIntoHubTree({ db: app.db, projectId, treeDir, mode }),
      log: app.log,
    });
    laneWorkspacesOf(app).useTreeRegistry((project) => trees.hookFor(project));
    // D8: the AI tools (a session's and the MCP server's) run the routes' own operations, as the person.
    provideWorktreeOperations(app, worktreeOperationsFor(app, trees));
    machines.onLink((machineId, link) => {
      link.onTreeInventory((inventory) => {
        void trees.inventory(machineId, inventory);
      });
    });
    const commands = new MachineCommands({ machines, hub: agents, db });
    // The swarm's SSH (./swarm-ssh/): a command that ssh-es to another of the person's machines gets a key and a
    // config for it alone; the relay for machines it cannot reach itself is a path on the worker gateway.
    const sshTokens = new SshProxyTokens();
    peerEndpoints.set(SSH_PROXY_PATH, { endpoint: sshProxyEndpoint(sshTokens), drop: () => undefined });
    const swarm = new SwarmSsh({
      machines,
      commands,
      db,
      tokens: sshTokens,
      now: app.now,
      road: () => {
        if (!gateway.state.acceptWorkers()) return null;
        const status = gateway.runner.status();
        if (!status.running || status.url === null) return null;
        return {
          url: status.url.replace(/^https:/, 'wss:'),
          pin: gateway.state.certificate(app.config.APP_NAME, app.now()).fingerprint,
        };
      },
    });
    services.set(app, {
      trees,
      ssh,
      gateway,
      service: machines,
      panel: new MachinesPanel(db, machines, agents, app.now, (linkId, businessId) =>
        hubNamesOf(app.db, linkId, businessId),
      ),
      sync,
      lanes,
      db,
      hub: agents,
      hubWorkers,
      tunnels,
      commands,
      swarm,
    });
    fastify.addHook('onReady', async () => {
      await agents.load();
      await hubWorkers.load();
      // P.23: an agent machine's notes are the hub's, everywhere the fleet reads notes.
      fleetOf(app)?.notes.setExternal({ notesOf: (machineId) => agents.notesOf(machineId) });
    });
    fastify.addHook('onListen', async () => {
      const address = fastify.server.address();
      if (typeof address !== 'object' || address === null) return;
      engineUrl = `http://127.0.0.1:${String(address.port)}`;
      await gateway.runner.refresh();
    });
    // The page's interface is the gateway's (gatewayAddress): a new pick rebinds it before the page's route answers.
    onLanPageChange(app, async () => {
      if (services.get(app)?.gateway !== gateway || engineUrl === null) return;
      await gateway.runner.refresh();
    });
    fastify.addHook('preClose', async () => {
      laneWorkspacesOf(app).useTreeRegistry(null);
      await trees.idle();
      for (const held of tunnelsByLink.values()) held.closeAll('shutdown');
      door.closeAll();
      await gateway.runner.stop();
      services.delete(app);
      machines.close();
    });
  },
});
