/**
 * The LAN swarm (L.23; docs/architecture/lan-swarm.md): copies of the app on one network find each other on the
 * interface the LAN page uses, pair once and work together. One instance's sessions lease another's machine, which
 * serves them as a worker through its own worker gateway, under its own ceiling for that peer.
 *
 *   ./interface.ts  the swarm's interface (the gateway's; never a bridge) and its broadcast address
 *   ./beacon.ts     discovery: a UDP beacon to that network only, and only that network's beacons heard
 *   ./code.ts       the pairing code and its certificate tag (the code goes only to the instance that made it)
 *   ./peers.ts      instances allowed to use THIS machine: the `/v1/swarm/connect` socket, its ceiling per peer
 *   ./links.ts      instances THIS app uses: the device key, the pinned dial, the machine row (../machines)
 *   ./gate.ts       the one-frame prelude on each socket before the worker wire
 *   ./peer-worker.ts what a peer's sessions get beyond tool calls (sync, lanes, terminals, ports, screens), by ceiling
 *   ./peer-control.ts a box's answer to a linked instance's control read or change (`cuck serve status --peer`)
 *   ./remote-changes.ts this box's rule for changes over the swarm (off by default) and their record
 *   ./service.ts    the two halves and the status the settings section shows
 *   ./repo.ts       the tables (./migrations/, both dialects)
 *   ./coordination*.ts  rooms, the work queue and engine leases across the swarm (the coordination channel)
 *   ./engines-*.ts      lending this machine's engines to a peer, and using a peer's
 *
 * Local mode only (LOCAL_MODULES). The routes are the person's (this machine with its launch token, or the LAN
 * page); the gateway serves only the peer socket. `createSwarmModule({ … })` lets a test hand in the interfaces, the
 * beacon interval, the instance's name, its folders and a sandbox runner.
 * Removing it: delete this folder, its line in server/features/index.ts, its contract (src/api/contract/swarm.ts),
 * its seam in ../machines/module.ts (`workerGatewayOf`) and ../machines/service.ts (`registerDialled`), and the
 * room seam in ../coordination/room-swarm.ts (a session then simply has no `swarm` room).
 */
import { mkdir, realpath } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { ControlWarning } from '../../../src/api/contract/index.ts';
import {
  joinSwarmInstanceRequestSchema,
  swarmPairingCodeSchema,
  swarmRemoteChangeRequestSchema,
  updateSwarmSettingsRequestSchema,
  swarmRemoteStatusSchema,
  swarmStatusSchema,
  updateSwarmPeerRequestSchema,
} from '../../../src/api/worker/http/swarm.ts';
import { WorkerRunner, type WorkerSandboxes } from '../../../runner/src/worker-mode/index.ts';
import { HttpError } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import type { RawInterfaces } from '../../core/lan/network.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { credentialKey, open, seal, secretFor } from '../../core/secrets/index.ts';
import { sealingKey } from '../accounts/context.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import type { EngineBinaries } from '../engines/run.ts';
import { lanPageOf } from '../lan/module.ts';
import { machinesOf, workerGatewayOf } from '../machines/module.ts';
import { fleetOf } from '../fleet/module.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import { SwarmCoordination } from './coordination.ts';
import { coordinationRoutes } from './coordination-routes.ts';
import type { SwarmWorkTables } from './coordination-queue.ts';
import type { PeerEngineAccount } from './engines-host.ts';
import { engineSandboxFor, type EngineSandboxExtras } from './engines-sandbox.ts';
import { LinkHost } from './links.ts';
import { controlReader } from './peer-control.ts';
import { boxRoutes, RemoteChanges, type RemoteChangeTables } from './remote-changes.ts';
import { PEER_CONNECT_PATH, PeerHost, SwarmRefusal } from './peers.ts';
import { loadSelf, type SwarmTables } from './repo.ts';
import { swarmToolsFor } from './tool-port.ts';
import { setSwarmTools } from '../coordination/room-swarm.ts';
import { SwarmService } from './service.ts';

export interface SwarmModuleOptions {
  /** The machine's interfaces (default: `os.networkInterfaces`). */
  readonly interfaces?: () => RawInterfaces;
  /** How often a beacon goes out (default 5 s). */
  readonly beaconEveryMs?: number;
  /** The folders a peer's sessions may open here (default: PROJECTS_ROOT). */
  readonly roots?: readonly string[];
  /** The runner peers' sandboxed sessions run in (default: SWARM_SANDBOX_CONFIG's, else none). */
  readonly sandboxes?: WorkerSandboxes | null;
  /** How often links are checked for coordination channels to open (default 2 s) and the app room tailed (500 ms). */
  readonly linkCheckMs?: number;
  readonly tailMs?: number;
  /** The engine programs a peer's engine lease runs (default: `claude`, `opencode` on PATH). */
  readonly engineBinaries?: EngineBinaries;
  /** Which of this machine's accounts a peer's engine lease bills (default: the app default pool's). */
  readonly engineAccount?: PeerEngineAccount;
  /** Test seam: more a peer's sandboxed engine may read and reach (a stand-in engine's script, a stand-in provider). */
  readonly engineSandbox?: EngineSandboxExtras;
  /** The environment a peer's commands, terminals and screenshots start from (default: this process's). */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const swarms = new WeakMap<AppServices, SwarmService>();
const coordinations = new WeakMap<AppServices, SwarmCoordination>();

/** This app's swarm (undefined before the server is ready, and in the old hosted build). */
export const swarmOf = (app: AppServices): SwarmService | undefined => swarms.get(app);

/** This app's rooms, work queue and engine leases across the swarm (./coordination.ts; undefined before ready). */
export const swarmCoordinationOf = (app: AppServices): SwarmCoordination | undefined => coordinations.get(app);

function liveCoordination(app: AppServices): SwarmCoordination {
  const found = coordinations.get(app);
  if (found === undefined) throw new HttpError('unavailable', 'The LAN swarm is not ready yet.');
  return found;
}

function live(app: AppServices): SwarmService {
  const found = swarms.get(app);
  if (found === undefined) throw new HttpError('unavailable', 'The LAN swarm is not ready yet.');
  return found;
}

/** The LAN page is open with no password: anyone on the network can pair (allowed; a password strongly advised). */
function warningsOf(app: AppServices, ctx: HandlerContext): readonly ControlWarning[] {
  const lan = lanPageOf(app)?.status();
  const warnings: ControlWarning[] = lan !== undefined && lan.enabled && !lan.passwordSet ? ['no-password'] : [];
  if (warnings.length > 0) void ctx.reply.header('x-cuck-warning', warnings.join(', '));
  return warnings;
}

/**
 * A linked instance on the fleet board (its card, notes, tags and slots) while its link is up, offline when it drops.
 * Like a gateway worker's card: no numbers outside a lease (its runner reports through its leases).
 */
function showOnFleet(app: AppServices, machineId: string, name: string, socket: WorkerSocket): void {
  const fleet = fleetOf(app);
  if (fleet === undefined) return;
  fleet
    .attach(machineId, name, null, () => Promise.reject(new Error('no numbers outside a lease')), LOCAL_USER_ID)
    .catch((error: unknown) => {
      app.log.warn({ err: error, machineId }, 'swarm: the linked instance could not be shown on the fleet board');
    });
  socket.onClose(() => {
    if (machinesOf(app)?.isConnected(machineId) !== true) fleetOf(app)?.detach(machineId);
  });
}

async function refused<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof SwarmRefusal)) throw error;
    if (error.code === 'not_found') throw new HttpError('not_found', error.message);
    if (error.code === 'rate_limited') throw new HttpError('rate_limited', error.message);
    if (error.code === 'unavailable') throw new HttpError('unavailable', error.message);
    throw new HttpError('conflict', error.message);
  }
}

export const createSwarmModule = (moduleOptions: SwarmModuleOptions = {}) =>
  defineModule({
    id: 'swarm',
    migrations: new URL('./migrations/', import.meta.url),
    routes(routes, app) {
      routes.add('getSwarm', { db: 'system', response: swarmStatusSchema }, async ({ ctx }) => {
        signedIn(ctx);
        return live(app).status(warningsOf(app, ctx));
      });
      // Not idempotent: the plain code is answered once and never stored, so it must never be replayed.
      routes.add(
        'createSwarmPairingCode',
        {
          db: 'system',
          response: swarmPairingCodeSchema,
          idempotent: false,
          rateLimit: { bucket: 'swarm.pairing-code', limit: 10, windowSeconds: 60 },
        },
        async ({ ctx }) => {
          signedIn(ctx);
          const warnings = warningsOf(app, ctx);
          const made = await refused(() => live(app).createCode());
          return {
            code: made.code,
            expiresAt: made.expiresAt.toISOString(),
            ...(warnings.length > 0 ? { warnings } : {}),
          };
        },
      );
      routes.add(
        'joinSwarmInstance',
        { db: 'system', body: joinSwarmInstanceRequestSchema, response: swarmStatusSchema, idempotent: false },
        async ({ body, ctx }) => {
          signedIn(ctx);
          const warnings = warningsOf(app, ctx);
          await refused(() => live(app).join(body.instanceId, body.code));
          return live(app).status(warnings);
        },
      );
      routes.add('removeSwarmLink', { db: 'system', response: swarmStatusSchema }, async ({ path: params, ctx }) => {
        signedIn(ctx);
        const warnings = warningsOf(app, ctx);
        await refused(() => live(app).removeLink(params.instanceId));
        return live(app).status(warnings);
      });
      routes.add(
        'updateSwarmPeer',
        { db: 'system', body: updateSwarmPeerRequestSchema, response: swarmStatusSchema },
        async ({ path: params, body, ctx }) => {
          signedIn(ctx);
          const warnings = warningsOf(app, ctx);
          await refused(() => live(app).setPeerCeiling(params.peerId, body.ceiling));
          return live(app).status(warnings);
        },
      );
      // A linked instance's own status, read once over the swarm (a CLI or app driving a `cuck serve` box).
      routes.add(
        'getSwarmRemote',
        { db: 'system', response: swarmRemoteStatusSchema },
        async ({ path: params, ctx }) => {
          signedIn(ctx);
          warningsOf(app, ctx);
          return refused(() => live(app).remote(params.instanceId));
        },
      );
      // A change to a linked box over the swarm: the box applies it only by its own rule, and records it either way.
      routes.add(
        'changeSwarmRemote',
        { db: 'system', body: swarmRemoteChangeRequestSchema, response: swarmRemoteStatusSchema, idempotent: false },
        async ({ path: params, body, ctx }) => {
          signedIn(ctx);
          warningsOf(app, ctx);
          return refused(() => live(app).change(params.instanceId, body));
        },
      );
      // This box's own rule: whether the instances paired with it may change it (off by default).
      routes.add(
        'updateSwarmSettings',
        { db: 'system', body: updateSwarmSettingsRequestSchema, response: swarmStatusSchema },
        async ({ body, ctx }) => {
          signedIn(ctx);
          const warnings = warningsOf(app, ctx);
          await live(app).setAllowRemoteChanges(body.allowRemoteChanges);
          return live(app).status(warnings);
        },
      );
      routes.add('removeSwarmPeer', { db: 'system', response: swarmStatusSchema }, async ({ path: params, ctx }) => {
        signedIn(ctx);
        const warnings = warningsOf(app, ctx);
        await refused(() => live(app).removePeer(params.peerId));
        return live(app).status(warnings);
      });
      // Rooms and work across the swarm (./coordination-routes.ts).
      coordinationRoutes(routes, liveCoordination, app);
    },
    http(fastify, app) {
      const db = app.db.$extendTables<SwarmTables>();
      const interfaces = moduleOptions.interfaces ?? (() => networkInterfaces());
      const key = credentialKey(secretFor(app.config, 'swarm'));
      const aad = (instanceId: string): string => `swarm/${instanceId}/device-key`;
      let runner: WorkerRunner | null = null;

      fastify.addHook('onReady', async () => {
        const gateway = workerGatewayOf(app);
        if (gateway === undefined) return;
        const self = await loadSelf(db, app.now(), app.config.SWARM_NAME);
        const roots: string[] = [];
        for (const root of moduleOptions.roots ?? [app.config.PROJECTS_ROOT]) {
          await mkdir(path.resolve(root), { recursive: true });
          roots.push(await realpath(path.resolve(root)));
        }
        const config = app.config.SWARM_SANDBOX_CONFIG;
        if (moduleOptions.sandboxes === undefined && config !== undefined)
          runner = await WorkerRunner.start(path.resolve(config));
        const changes = new RemoteChanges({
          db: app.db.$extendTables<RemoteChangeTables>(),
          now: app.now,
          routes: () => boxRoutes(fastify, app.config.LOCAL_TOKEN),
          log: app.log,
        });
        const peers = new PeerHost({
          db,
          now: app.now,
          self: () => self,
          accepting: () => gateway.accepting(),
          roots,
          sandboxes: moduleOptions.sandboxes ?? runner,
          env: moduleOptions.env ?? process.env,
          control: controlReader(
            fastify,
            app.config.LOCAL_TOKEN,
            () => self,
            () => changes,
          ),
          log: app.log,
          coordination: () => coordinations.get(app),
        });
        const links = new LinkHost({
          db,
          now: app.now,
          self: () => self,
          machines: () => machinesOf(app),
          ownerId: LOCAL_USER_ID,
          seal: (instanceId, privateKey) => seal(key, aad(instanceId), privateKey),
          open: (instanceId, sealed) => open(key, aad(instanceId), sealed),
          seenUrl: (instanceId, pin) => swarms.get(app)?.seenUrl(instanceId, pin) ?? null,
          // Said in every hello: the other instance fetches this app's sync and lane bundles from its gateway.
          gateway: () => {
            const url = gateway.status().url;
            return url === null || !gateway.accepting() ? null : { url, fingerprint: gateway.fingerprint() };
          },
          // A linked instance is one of this app's machines on the fleet board while its link is up.
          onOnline: (link, socket) => {
            showOnFleet(app, link.machine_id, link.name, socket);
          },
          log: app.log,
        });
        const service = new SwarmService({
          db,
          now: app.now,
          self,
          peers,
          links,
          changes,
          interfaces,
          address: () => gateway.address(),
          gateway: () => ({
            url: gateway.status().url,
            fingerprint: gateway.fingerprint(),
            accepting: gateway.accepting(),
          }),
          port: app.config.SWARM_PORT,
          beaconEveryMs: moduleOptions.beaconEveryMs ?? 5_000,
          log: app.log,
        });
        const coordination = new SwarmCoordination({
          services: app,
          db,
          workDb: app.db.$extendTables<SwarmWorkTables>(),
          self,
          links,
          engines: {
            env: () => ({ db: app.db, key: sealingKey(app), now: app.now }),
            actor: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' },
            accountsRoot: enginesRoot(app),
            roots,
            ...(moduleOptions.engineBinaries === undefined ? {} : { binaries: moduleOptions.engineBinaries }),
            ...(moduleOptions.engineAccount === undefined ? {} : { accountFor: moduleOptions.engineAccount }),
            // At this machine's Sandbox ceiling a peer's engine runs in its local sandbox (./engines-sandbox.ts).
            sandbox: () => engineSandboxFor(app, roots, moduleOptions.engineSandbox),
          },
          ...(moduleOptions.linkCheckMs === undefined ? {} : { linkCheckMs: moduleOptions.linkCheckMs }),
          ...(moduleOptions.tailMs === undefined ? {} : { tailMs: moduleOptions.tailMs }),
          log: app.log,
        });
        coordinations.set(app, coordination);
        // A session's swarm tools (list_swarm, the work queues, a command on a peer's machine). A command on a peer is
        // the session owner's (accounts phase 5: at their level on that peer's machine row, none unless an admin or
        // assigned); a port made with no owner (the wiring's own proof) acts as the install's owner, as before.
        setSwarmTools(
          app,
          swarmToolsFor(
            {
              swarm: () => swarms.get(app),
              coordination: () => coordinations.get(app),
              links,
              machines: () => machinesOf(app),
            },
            { userId: LOCAL_USER_ID, serverAdmin: false },
          ),
        );
        // The gateway serves the peer socket beside the worker one; Accept workers off drops peers too.
        gateway.addPeerEndpoint(PEER_CONNECT_PATH, peers.endpoint, () => {
          peers.drop();
        });
        swarms.set(app, service);
      });
      fastify.addHook('onListen', async () => {
        const service = swarms.get(app);
        if (service === undefined) return;
        await service.start();
        await service.startLinks();
        await coordinations.get(app)?.start();
      });
      fastify.addHook('preClose', async () => {
        const service = swarms.get(app);
        const coordination = coordinations.get(app);
        swarms.delete(app);
        coordinations.delete(app);
        setSwarmTools(app, null);
        await coordination?.close();
        await service?.close();
        runner?.close();
      });
    },
  });

export const swarmModule = createSwarmModule();
