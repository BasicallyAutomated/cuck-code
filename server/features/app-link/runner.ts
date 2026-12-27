/**
 * The live link (L.19): one per paired hub (accounts phase 4b: `runnerFor(services, linkId)`). Each dials its own hub
 * and owns what its stream feeds: its event relay, game servers, page tunnels, its hub's agents (by link) and its
 * worker tunnels (while the primary link alone takes them: on it only). A frame from its hub acts for that link only. While a link is stored it
 * dials out to the hub and keeps the stream down open:
 *
 *   handshake ─▶ stream (hello, heartbeats, requests) ─▶ … the stream drops or goes silent ─▶ back off ─▶ handshake
 *
 *  - Silence is a drop: no frame for `silentHeartbeats` heartbeat intervals ends the stream (a half-open TCP link
 *    behind Cloudflare sends nothing at all), and the reconnect backs off like every link (server/core/link).
 *  - Once open: the visible project set goes up, then the outbox drains; it drains again every LINK_TICK_MS and
 *    after each `kick()`. A request frame is answered with a `reply` item, concurrently with a bound (./dispatch.ts);
 *    the stream keeps reading meanwhile.
 *  - Every batch up is signed and sequenced (`up_seq + 1`, one batch at a time). An `out-of-order` answer names the
 *    hub's last seq; the app moves after it and sends the same items again, which are all idempotent.
 *  - (2.8) Posts made while a batch is in flight go up together in the next one (./coalesce.ts): a reply, an event and
 *    every tunnel's items share a round trip instead of each waiting for its own. A post onto an idle link goes at once.
 *  - Stops for good, until the person acts: a hub of another major (`incompatible`), an install the hub no longer
 *    knows (`revoked`), and the hub saying `unlinked` (the link is then wiped here too).
 *
 * A secret VALUE never goes up: every batch is checked (`findSecretValue`) and refused before it is signed.
 */
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { brand } from '../../../brand/brand.config.ts';
import {
  AppLinkError,
  assertHubCompatible,
  createAppLinkClient,
  findSecretValue,
  signerFromKey,
  type AppLinkAppInfo,
  type AppLinkBatchReceipt,
  type AppLinkCapability,
  type AppLinkClient,
  type AppLinkDownFrame,
  type AppLinkJson,
  type AppLinkRow,
  type AppLinkRowKind,
  type AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { APP_LINK_API_VERSION } from '../../../packages/sdk/src/hub/app-link/version.ts';
import type { AppLinkProblem, AppLinkState } from '../../../src/api/contract/app-link.ts';
import { LINK_TICK_MS } from '../../core/link/connector.ts';
import { drainLinkOutbox, type LinkOutboxRow } from '../../core/link/outbox.ts';
import type { AppServices } from '../../core/module.ts';
import { BatchCoalescer } from './coalesce.ts';
import { RequestDispatcher } from './dispatch.ts';
import { dropHostedUi, offeredCapabilities, pageTunnelsFor, tunnelsFor } from './hosted-ui.ts';
import { relayFor } from './events.ts';
import { openDeviceKey } from './key.ts';
import { forgetHubLink } from '../credentials/service.ts';
import { hubAgentsOf, hubTunnelsOf } from '../machines/module.ts';
import { dropGameServers, gameServerLinkFor } from './ops/game-server.ts';
import { answerRequest } from './ops/index.ts';
import { perLink } from './per-link.ts';
import { visibleProjects } from './projects.ts';
import { forgetStockyard, syncStockyard } from './stockyard.ts';
import { forgetHubDirectory, syncHubDirectory } from './hub-directory.ts';
import { appLinkDb, LINK_ROW_ID, loadLink, wipeLink, type StoredLink } from './repo.ts';
import { appLinkSeams, silenceLimitMs } from './seams.ts';
import { refreshOpenCards } from './hub-tools/down-ops.ts';
import { noteLinkCapabilities } from './hub-tools/offer.ts';

/**
 * What this app offers the hub (the link uses what both offer). 2.1: the whole remote (`api`, `events`, the typed
 * session, machine and file ops), P.17's `memory`, and L.20's `hubMachines` and `leases` (the hub's agents as this
 * app's machines, server/features/machines/hub-agents.ts), and `hubWorkers` (their built-in workers paired through
 * the hub, server/features/machines/hub-workers.ts), and 2.2's `turnOptions`, `crewEvents`, `terminalInput` and
 * `routing`.
 */
/** How long stopping waits for a batch already on its way to the hub. */
const STOP_FLIGHT_MS = 5_000;

export const APP_LINK_OFFERED: readonly AppLinkCapability[] = [
  'projects',
  'sessions',
  'machines',
  'files',
  'rows',
  'transfers',
  'memory',
  'api',
  'events',
  'hubMachines',
  'leases',
  'leaseTerminals',
  'gameServers',
  // Hub-linked workers (server/features/machines/hub-workers.ts): the hub pairs its agents' built-in workers here.
  'hubWorkers',
  // 2.2: a hub turn's model, effort and context (./ops/sessions.ts), the crew's card up (./events.ts), typing into a
  // terminal the hub opened (./ops/terminals.ts), and main-turn Auto routing (../sessions/main-route.ts).
  'turnOptions',
  'crewEvents',
  'terminalInput',
  'routing',
  // 2.3: AutoHUB's AI tools for a session, proposals the person approves, and staged Front Pages publishes the person
  // confirms (./hub-tools/).
  'hubTools',
  'stagedPublish',
  // 2.4: off-LAN workers through the hub (../machines/hub-tunnel.ts, ../machines/tunnel-door.ts): an agent's worker TLS
  // tunnelled over the link to the tunnel door, and `routes` in a `workers.pairingCode` answer.
  'hubWorkerTunnel',
  // 2.5: parent by request on the crew's card (a node's `worker`, the list's `workerSpend`; ../sessions/crew.ts).
  'crewWorkers',
  // 2.6: the owner's AutoHUB credentials for this app's agents, by name (../credentials/hub.ts): one value asked for
  // at the moment of use, held in memory for that call.
  'hubCredentials',
  // 2.8: the app's own web UI inside AutoHUB (./hosted-ui.ts, ./page-door.ts): hub-opened page tunnels into the page
  // door. Left out of the offer while the person's "Open this app inside AutoHUB" is off (`offeredCapabilities`).
  'hostedUi',
  // 2.9: a running shell command's output as it arrives (`lease.sshOutput`, ../machines/hub-agents.ts).
  'sshOutputStream',
  // 2.10: previews inside AutoHUB (./page-door.ts): a preview's capability path over a page tunnel. It rides the page
  // tunnels, so it is left out with `hostedUi` (`offeredCapabilities`).
  'hostedPreviews',
  // 2.12: the hub's directory (./hub-directory.ts): an organisation per business, an account per person, memberships.
  'hubDirectory',
];

/**
 * This app's release (server/package.json), read on first use rather than at import: a module that merely imports
 * this one (a tool port, a test under jsdom where `import.meta.url` is no file URL) does not read the disk.
 */
let appRelease: string | undefined;
function readAppRelease(): string {
  if (appRelease !== undefined) return appRelease;
  const raw: unknown = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  appRelease =
    typeof raw === 'object' && raw !== null && 'version' in raw && typeof raw.version === 'string'
      ? raw.version
      : '0.0.0';
  return appRelease;
}

export const appInfo = (name?: string): AppLinkAppInfo => ({
  version: readAppRelease(),
  apiVersion: APP_LINK_API_VERSION,
  name: (name ?? hostname()).slice(0, 80) || brand.app.name,
});

/** A stop that waits for the person (no reconnect). */
class LinkStopped extends Error {
  readonly problem: Exclude<AppLinkProblem, 'network' | 'refused'> | 'unlinked';
  constructor(problem: Exclude<AppLinkProblem, 'network' | 'refused'> | 'unlinked', message: string) {
    super(message);
    this.problem = problem;
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    if (signal.aborted) {
      done();
      return;
    }
    const timer = setTimeout(done, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        done();
      },
      { once: true },
    );
  });

const KINDS = new Set<string>(['spend', 'insight', 'audit', 'attention']);
const wireRow = (row: LinkOutboxRow): AppLinkRow => ({
  id: row.id,
  kind: (KINDS.has(row.kind) ? row.kind : 'audit') as AppLinkRowKind,
  occurredAt: row.occurredAt.toISOString(),
  payload: (typeof row.payload === 'object' && row.payload !== null ? row.payload : {}) as Readonly<
    Record<string, AppLinkJson>
  >,
});

export class AppLinkRunner {
  readonly #services: AppServices;
  /** The link this runner dials (its `app_links` row). */
  readonly linkId: string;
  /** Whether its stream carries worker tunnels (its own; the primary's only while ./seams.ts › primaryOnly says so). */
  #workerTunnels = false;
  /** Whether the link agreed `hubDirectory` (2.12): only then is a `directory` frame from its hub applied. */
  #directory = false;
  #state: AppLinkState = 'unlinked';
  #problem: AppLinkProblem | null = null;
  #failures = 0;
  #lastContact: Date | null = null;
  #abort: AbortController | null = null;
  #loop: Promise<void> | null = null;
  /** The batches up, one in flight, the rest coalesced (./coalesce.ts). */
  readonly #batches: BatchCoalescer<AppLinkUpItem, AppLinkBatchReceipt>;
  #draining: Promise<void> | null = null;
  #tick: NodeJS.Timeout | undefined;
  /** The open stream's client (for the batches up), or null when not connected. */
  #client: AppLinkClient | null = null;
  #installId: string | null = null;

  readonly #dispatcher: RequestDispatcher;

  constructor(services: AppServices, linkId: string = LINK_ROW_ID) {
    this.#services = services;
    this.linkId = linkId;
    this.#batches = new BatchCoalescer({ send: (items) => this.#postNow(items) });
    this.#dispatcher = new RequestDispatcher({
      answer: async (frame) => {
        // The link's own relay: every op it answers acts for this link's hub (./ops/index.ts).
        const reply = await answerRequest(services, relayFor(services, linkId), frame);
        // P.5: the hub unlinked a project from its job: the hub hears the project set again at once (the job is gone
        // from it), not at the next change or reconnect. A stale unlink (nothing dropped) changes nothing to resend.
        if (
          appLinkSeams.resendOnUnlink() &&
          (frame.request as { op?: unknown } | null)?.op === 'projects.unlinkJob' &&
          reply.type === 'reply' &&
          reply.ok &&
          (reply.result as { unlinked?: unknown } | null)?.unlinked !== null
        ) {
          this.kick('projects');
        }
        return reply;
      },
      send: (reply) => this.#post([reply]),
      onError: (error, frame) => {
        services.log.warn({ err: error, requestId: frame.requestId }, 'app-link: a reply could not be sent');
      },
    });
  }

  get state(): AppLinkState {
    return this.#state;
  }

  get problem(): AppLinkProblem | null {
    return this.#problem;
  }

  get lastContact(): Date | null {
    return this.#lastContact;
  }

  get running(): boolean {
    return this.#loop !== null;
  }

  /** Starts dialling out (when a link is stored and nothing runs yet). */
  start(): void {
    if (this.#loop !== null) return;
    const abort = new AbortController();
    this.#abort = abort;
    this.#failures = 0;
    this.#loop = this.#run(abort.signal)
      .catch((error: unknown) => {
        this.#services.log.warn({ err: error }, 'app-link: the link stopped on an error');
      })
      .finally(() => {
        if (this.#abort === abort) this.#loop = null;
        this.#client = null;
        clearInterval(this.#tick);
      });
  }

  /** Stops the stream and every retry; waits until they are gone. */
  async stop(): Promise<void> {
    this.#abort?.abort();
    clearInterval(this.#tick);
    const loop = this.#loop;
    this.#loop = null;
    this.#client = null;
    await loop;
    await this.#draining?.catch(() => undefined);
    // Nothing more goes up; the batch already on its way lands before the database closes.
    this.#batches.failWaiting(new Error('the app is stopping'));
    await this.#batches.idle(STOP_FLIGHT_MS);
  }

  /** Forgets the state (after an unlink). */
  reset(): void {
    this.#state = 'unlinked';
    this.#problem = null;
    this.#lastContact = null;
    this.#installId = null;
  }

  /** Something changed that the hub should hear soon: the project set, new outbox rows. */
  kick(what: 'projects' | 'rows'): void {
    if (this.#client === null) return;
    if (what === 'projects') {
      void this.#pushProjects().catch((error: unknown) => {
        this.#services.log.warn({ err: error }, 'app-link: the project set could not be sent');
      });
    } else {
      void this.drain();
    }
  }

  /** Sends the outbox now (one drain at a time in this process; the claims keep other processes apart). */
  drain(): Promise<void> {
    if (this.#draining !== null) return this.#draining;
    const client = this.#client;
    const installId = this.#installId;
    if (client === null || installId === null) return Promise.resolve();
    const services = this.#services;
    this.#draining = drainLinkOutbox(
      services.db,
      installId,
      async (rows) => (await this.#post([{ type: 'rows', rows: rows.map(wireRow) }])).acceptedRows,
      { now: services.now },
    )
      .then((outcome) => {
        if (!outcome.ok) services.log.info({ error: outcome.error }, 'app-link: the outbox waits for the hub');
      })
      .finally(() => {
        this.#draining = null;
      });
    return this.#draining;
  }

  #set(state: AppLinkState, problem: AppLinkProblem | null): void {
    if (state !== this.#state || problem !== this.#problem) {
      this.#services.log.info({ state, problem }, 'app-link: the link is now %s', state);
    }
    this.#state = state;
    this.#problem = problem;
  }

  async #run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const link = await loadLink(this.#services.db, this.linkId);
      if (link === undefined) {
        this.#set('unlinked', null);
        return;
      }
      this.#installId = link.install_id;
      if (this.#failures === 0) this.#set('connecting', null);
      try {
        await this.#session(link, signal);
      } catch (error) {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the abort lands during the await; TypeScript keeps the loop's narrowing
        if (signal.aborted) return;
        if (error instanceof LinkStopped) {
          if (error.problem === 'unlinked') {
            await this.#wipe();
            this.reset();
          } else {
            this.#set('unreachable', error.problem);
          }
          this.#services.log.warn({ problem: error.problem }, 'app-link: %s', error.message);
          return;
        }
        const refused = error instanceof AppLinkError && error.status >= 400 && error.status < 500;
        this.#set('unreachable', refused ? 'refused' : 'network');
      }
      this.#client = null;
      clearInterval(this.#tick);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the abort lands during the await; TypeScript keeps the loop's narrowing
      if (signal.aborted) return;
      this.#failures += 1;
      await sleep(appLinkSeams.reconnectDelayMs(this.#failures), signal);
    }
  }

  #clientFor(link: StoredLink): AppLinkClient {
    const privateKey = openDeviceKey(this.#services, link.install_id, link.private_key_sealed);
    return createAppLinkClient({
      hubUrl: link.hub_url,
      signer: signerFromKey(link.install_id, privateKey),
      fetch: (input, init) => appLinkSeams.fetch(input, init),
      now: () => this.#services.now().getTime(),
    });
  }

  async #session(link: StoredLink, signal: AbortSignal): Promise<void> {
    const client = this.#clientFor(link);
    const db = appLinkDb(this.#services.db);
    const primary = (await loadLink(this.#services.db))?.id === this.linkId;
    const workerTunnels = primary || !appLinkSeams.primaryOnly().has('hubWorkerTunnel');
    this.#workerTunnels = workerTunnels;
    let shake;
    try {
      shake = await client.handshake({
        app: appInfo(),
        capabilities: offeredCapabilities(this.#services, APP_LINK_OFFERED, this.linkId, primary),
      });
    } catch (error) {
      throw this.#fatal(error);
    }
    await db
      .updateTable('app_links')
      .set({
        hub_name: shake.hub.name,
        owner_name: shake.hub.ownerName,
        hub_version: shake.hub.version,
        hub_api_version: shake.hub.apiVersion,
        capabilities: shake.capabilities,
        heartbeat_ms: Math.min(Math.max(shake.heartbeatMs, 100), 600_000),
        // The hub's word wins when it is ahead (this app's database restored from an older backup).
        up_seq: Math.max(link.up_seq, shake.lastSeq),
      })
      .where('id', '=', this.linkId)
      .execute();
    noteLinkCapabilities(this.#services, shake.capabilities, this.linkId);
    this.#directory = shake.capabilities.includes('hubDirectory');

    const heartbeatMs = Math.min(Math.max(shake.heartbeatMs, 100), 600_000);
    const stream = new AbortController();
    const onAbort = () => {
      stream.abort();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    // Stopped while the handshake was on its way (an unlink's hand-over, then the app closing at once): the listener
    // came too late to hear it, and the stream would stay open, holding `stop()` (and the app's close) forever.
    if (signal.aborted) stream.abort();
    let lastFrame = Date.now();
    // Set by the stream's callbacks: the casts keep TypeScript from narrowing them to their first value.
    let silent = false as boolean;
    const watchdog = setInterval(
      () => {
        if (
          Date.now() - lastFrame >
          silenceLimitMs(heartbeatMs, appLinkSeams.silentHeartbeats(), appLinkSeams.silentCapMs())
        ) {
          silent = true;
          stream.abort();
        }
      },
      Math.max(50, Math.min(Math.floor(heartbeatMs / 2), 5_000)),
    );
    watchdog.unref();
    let stop = null as LinkStopped | null;
    try {
      await client.stream({
        signal: stream.signal,
        onOpen: () => {
          lastFrame = Date.now();
          this.#failures = 0;
          this.#client = client;
          this.#contact();
          this.#set('connected', null);
          relayFor(this.#services, this.linkId).connect((item) => this.#post([item]), shake.capabilities);
          // P.10: a test run's player sockets go up as batches like any item (./ops/game-server.ts).
          gameServerLinkFor(this.#services, this.linkId).connect((items) => this.#post(items));
          // L.20: lease asks and relayed tool-host frames go up as batches like any item (this link's agents).
          hubAgentsOf(this.#services)?.connect(
            async (items) => {
              await this.#post(items);
            },
            shake.capabilities,
            this.linkId,
          );
          // 2.4: this link's worker tunnels go up as batches through their own coalescing queue; a new stream closes
          // the old ones.
          if (workerTunnels)
            hubTunnelsOf(this.#services, this.linkId)?.connect(
              (items) => this.#post(items),
              shake.capabilities.includes('hubWorkerTunnel'),
            );
          // 2.8: the app's UI inside AutoHUB: page tunnels through their own pool into the page door.
          pageTunnelsFor(this.#services, this.linkId).connect(
            (items) => this.#post(items),
            shake.capabilities.includes('hostedUi'),
          );
          clearInterval(this.#tick);
          this.#tick = setInterval(() => {
            void this.drain();
          }, LINK_TICK_MS);
          this.#tick.unref();
          // 2.3: a decision the hub made while this app was away still reaches its card.
          if (shake.capabilities.includes('hubTools') || shake.capabilities.includes('stagedPublish'))
            void refreshOpenCards(this.#services, this.linkId).catch((error: unknown) => {
              this.#services.log.warn({ err: error }, 'app-link: the open hub cards could not be read again');
            });
          void this.#pushProjects()
            .then(() => this.drain())
            .catch((error: unknown) => {
              this.#services.log.warn({ err: error }, 'app-link: the first sync after connecting failed');
            });
        },
        onFrame: (frame) => {
          lastFrame = Date.now();
          this.#contact();
          stop = this.#onFrame(frame) ?? stop;
          if (stop !== null) stream.abort();
        },
      });
    } catch (error) {
      if (stop === null && !silent && !signal.aborted) throw this.#fatal(error);
    } finally {
      clearInterval(watchdog);
      signal.removeEventListener('abort', onAbort);
      // Every subscription ends with the stream; the hub resubscribes after the last event id it holds.
      relayFor(this.#services, this.linkId).connect(null);
      gameServerLinkFor(this.#services, this.linkId).connect(null);
      // L.20: the agents show offline and the relayed leases end; the hub sends its list again after `hello`.
      hubAgentsOf(this.#services)?.connect(null, undefined, this.linkId);
      // 2.4: every worker tunnel of this stream ends (`link`); the workers reconnect by themselves.
      if (workerTunnels) hubTunnelsOf(this.#services, this.linkId)?.connect(null);
      // 2.8: and every page tunnel (the hub's plugin opens new ones on the next stream).
      pageTunnelsFor(this.#services, this.linkId).connect(null);
    }
    if (stop !== null) throw stop;
    if (silent) throw new Error('the stream went silent');
    if (!signal.aborted) throw new Error('the hub ended the stream');
  }

  /** A refusal only the person can fix stops the link; anything else is a reason to retry. */
  #fatal(error: unknown): unknown {
    if (error instanceof AppLinkError && error.code === 'incompatible') {
      return new LinkStopped('incompatible', error.message);
    }
    if (error instanceof AppLinkError && error.code === 'unauthorized' && error.status === 401) {
      return new LinkStopped('revoked', 'the hub no longer knows this install');
    }
    return error;
  }

  #contact(): void {
    this.#lastContact = this.#services.now();
  }

  #onFrame(frame: AppLinkDownFrame): LinkStopped | null {
    switch (frame.type) {
      case 'hello':
        try {
          assertHubCompatible(frame.hub.apiVersion);
        } catch (error) {
          return new LinkStopped('incompatible', (error as Error).message);
        }
        return null;
      case 'heartbeat':
        return null;
      case 'unlinked':
        return new LinkStopped('unlinked', 'the hub ended the link');
      case 'request':
        // Answered concurrently with a bound, in order only where the contract needs it (./dispatch.ts).
        this.#dispatcher.submit(frame);
        return null;
      // L.20 (packages/sdk/src/hub/app-link/leases.ts): the hub's agents as this app's machines, their leases and the
      // relayed tool-host frames, served by the machines module; cc232: the `lease.term*` frames are interactive
      // terminals over an agent's SSH (capability `leaseTerminals`).
      case 'hubMachines':
      case 'lease':
      case 'toolHost':
      case 'lease.sshResult':
      case 'lease.sshOutput':
      case 'lease.term':
      case 'lease.term.output':
      case 'lease.term.exit':
        hubAgentsOf(this.#services)?.onFrame(frame, this.linkId);
        // Accounts phase 5b: once the offer's agents are in, their Stockyard assignments follow it (./stockyard.ts).
        if (frame.type === 'hubMachines') void syncStockyard(this.#services, this.linkId, frame);
        return null;
      // P.10 (cc354): a test run's player sockets (capability `gameServers`).
      case 'gameServer.connect':
      case 'gameServer.data':
      case 'gameServer.close':
        gameServerLinkFor(this.#services, this.linkId).onFrame(frame);
        return null;
      // 2.4: an off-LAN worker's TLS bytes (capability `hubWorkerTunnel`; ignored unless it was agreed); 2.8: the same
      // frames with `kind: 'page'` for the app's UI inside AutoHUB (capability `hostedUi`, ./hosted-ui.ts).
      case 'workerTunnel.open':
      case 'workerTunnel.data':
      case 'workerTunnel.credit':
      case 'workerTunnel.end':
      case 'workerTunnel.close': {
        // This link's pages and its own worker tunnels (the primary link's only while ./seams.ts says so).
        const pages = pageTunnelsFor(this.#services, this.linkId);
        const workers = this.#workerTunnels ? hubTunnelsOf(this.#services, this.linkId) : undefined;
        (workers === undefined ? pages : tunnelsFor(frame, workers, pages)).onFrame(frame);
        return null;
      }
      // 2.12: the hub's directory, for this link only, in frame order (./hub-directory.ts); unless agreed, dropped.
      case 'directory':
        if (this.#directory) void syncHubDirectory(this.#services, this.linkId, frame);
        return null;
    }
  }

  async #pushProjects(): Promise<void> {
    await this.#post([{ type: 'projects', projects: await visibleProjects(this.#services.db, this.linkId) }]);
  }

  /**
   * Sends `items` up, signed and sequenced; one batch at a time, posts made meanwhile coalesced into the next
   * (./coalesce.ts). A post carrying a secret value is refused here, before it can share a batch with anyone.
   */
  #post(items: readonly AppLinkUpItem[]): Promise<AppLinkBatchReceipt> {
    const leak = findSecretValue(items as unknown as AppLinkJson);
    if (leak !== null) {
      return Promise.reject(new Error(`refusing to send a secret value (${leak}): only references cross the link`));
    }
    return this.#batches.post(items);
  }

  async #postNow(items: readonly AppLinkUpItem[]): Promise<AppLinkBatchReceipt> {
    const client = this.#client;
    if (client === null) throw new Error('the link is not connected');
    const db = appLinkDb(this.#services.db);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const link = await loadLink(this.#services.db, this.linkId);
      if (link === undefined) throw new Error('the app is not linked');
      const seq = link.up_seq + 1;
      try {
        const receipt = await client.postBatch({ seq, sentAt: this.#services.now().toISOString(), items });
        await db
          .updateTable('app_links')
          .set({ up_seq: seq })
          .where('id', '=', this.linkId)
          .where('up_seq', '<', seq)
          .execute();
        return receipt;
      } catch (error) {
        const lastSeq = error instanceof AppLinkError ? error.detail['lastSeq'] : undefined;
        if (error instanceof AppLinkError && error.code === 'out-of-order' && typeof lastSeq === 'number') {
          await db.updateTable('app_links').set({ up_seq: lastSeq }).where('id', '=', this.linkId).execute();
          continue;
        }
        throw error;
      }
    }
    throw new Error('the hub kept refusing the batch sequence');
  }

  /**
   * The hub ended the link (`unlinked`): it goes here as an app-side unlink goes (./service.ts › unlinkApp): its row,
   * what it holds here and its runner; when it was the primary link, the next one takes over at once.
   */
  async #wipe(): Promise<void> {
    const wasPrimary = (await loadLink(this.#services.db))?.id === this.linkId;
    await this.#services.hooks.accessChanged(this.#services.db, await wipeLink(this.#services.db, this.linkId));
    await forgetLinkHere(this.#services, this.linkId);
    if (this.linkId !== LINK_ROW_ID) dropRunner(this.#services, this.linkId);
    if (wasPrimary) await handOverPrimary(this.#services);
  }
}

/**
 * What this app holds for the link `linkId` once its row is wiped (an unlink, here or by its hub): the hub's offer of
 * tools, its agents (no longer machines here, L.20), its game servers, its page tunnels, and the credentials linked
 * from its hub (made unusable: ../credentials/service.ts › forgetHubLink), and the Stockyard assignments its hub made
 * (accounts phase 5b, ./stockyard.ts), and its hub's last directory (accounts phase 5c; the memberships it gave ended
 * with the row, ./repo.ts › wipeLink). No other link's.
 */
export async function forgetLinkHere(services: AppServices, linkId: string): Promise<void> {
  noteLinkCapabilities(services, null, linkId);
  await forgetHubLink(services, linkId);
  await forgetStockyard(services, linkId);
  await forgetHubDirectory(services, linkId);
  await hubAgentsOf(services)?.forget(linkId);
  await dropGameServers(services, linkId);
  dropHostedUi(services, linkId);
}

const RUNNERS = perLink((services, linkId) => new AppLinkRunner(services, linkId));

/** The runner of the link `linkId` (the first link's by default, as before accounts phase 4b). */
export function runnerFor(services: AppServices, linkId: string = LINK_ROW_ID): AppLinkRunner {
  return RUNNERS.of(services, linkId);
}

/** Every runner made so far (the app closing stops them all). */
export const runnersOf = (services: AppServices): readonly AppLinkRunner[] => RUNNERS.all(services);

/** The link was unlinked: its runner (already stopped) is forgotten, so a later link with its id starts afresh. */
export const dropRunner = (services: AppServices, linkId: string): void => {
  RUNNERS.drop(services, linkId);
};

/**
 * The primary link went (unlinked here or by its hub): the next link is the primary now, and reconnects at once so its
 * hub hears what only the primary offers and the worker tunnels ride it (./hosted-ui.ts). No other link is touched.
 */
export async function handOverPrimary(services: AppServices): Promise<void> {
  const next = await loadLink(services.db);
  if (next === undefined) return;
  const runner = runnerFor(services, next.id);
  await runner.stop();
  runner.start();
}

/** Something every hub should hear soon (the project set changed): each running link's runner is kicked. */
export function kickAll(services: AppServices, what: 'projects' | 'rows'): void {
  for (const runner of runnersOf(services)) runner.kick(what);
}
