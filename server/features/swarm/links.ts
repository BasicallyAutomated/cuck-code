/**
 * The using half of the LAN swarm (L.23): other instances THIS app uses. Pairing with one (a code it made, typed
 * here) makes this app a device key for it, pins its certificate and keeps both; from then on this app dials the
 * other instance's worker gateway (`/v1/swarm/connect`) and the socket becomes one of this app's machines: the other
 * instance serves as its worker. Every lease, call, audit row, kill switch and revoke is the machines module's, as
 * for any worker; the other instance's own ceiling for this app caps what it serves (./peers.ts).
 *
 *  - The code leaves this machine only for the instance whose certificate its tag names (./code.ts); the dial pins
 *    that certificate, so the TLS handshake proves the peer holds it.
 *  - The private key is sealed under the app secret's `swarm` key (L.2), the instance id as the AAD; removing the
 *    link deletes it.
 *  - Revoking the machine in Machines removes the link too; the other instance removing us stops the redials
 *    (`refused`), and its Accept workers off keeps them waiting (`not-accepting`).
 *  - The hello says where THIS app's gateway serves and its certificate: the other instance fetches a session's sync,
 *    collect and lane bundles from there, pinned (./peer-worker.ts).
 *  - `remote` asks a linked instance once what it is doing (its status and machines: ./peer-control.ts), over a
 *    socket of its own that opens no session.
 *  - While the link is up its machine is on this app's fleet board (`onOnline`).
 */
import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { dial, WorkerRefused } from '../../../packages/cli/src/worker/connection.ts';
import { ed25519Signer, newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import { isReport, type WorkerSelfReport } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import { reconnectDelay } from '../../../packages/tool-host/src/wire/worker-hub.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import type { MachinesService } from '../machines/service.ts';
import type { Beacon } from './beacon.ts';
import { codeMatches, splitCode } from './code.ts';
import { gate } from './gate.ts';
import { PEER_CONNECT_PATH, SwarmRefusal, type ControlRequest } from './peers.ts';
import { asCeiling, listLinks, type LinkRecord, type SelfRecord, type SwarmDb } from './repo.ts';
import type { SwarmLinkProblem } from '../../../src/api/contract/index.ts';
import type { EffectiveLevel } from '../machines/rules.ts';

export interface LinkHostOptions {
  readonly db: SwarmDb;
  readonly now: () => Date;
  readonly self: () => SelfRecord;
  readonly machines: () => MachinesService | undefined;
  /** Who owns the machine rows (local mode's one person). */
  readonly ownerId: string;
  readonly seal: (instanceId: string, privateKey: string) => string;
  readonly open: (instanceId: string, sealed: string) => string;
  /**
   * Where the instance's beacon says it serves now, when that beacon names the certificate we pinned (its address
   * renewed, its port moved); null: not heard from. The pin still decides at the dial.
   */
  readonly seenUrl: (instanceId: string, pin: string) => string | null;
  /** Where this app's own worker gateway serves now and its certificate (said in every hello); null: not serving. */
  readonly gateway?: () => { readonly url: string; readonly fingerprint: string } | null;
  /** The link is up: its machine `machineId` is served over `socket` until it closes (the fleet board shows it). */
  readonly onOnline?: (link: LinkRecord, socket: WorkerSocket) => void;
  readonly log: FastifyBaseLogger;
}

/** What the other instance said in its welcome: its report, the folders its sessions may open, its ceiling for us. */
export interface Welcome {
  readonly instanceId: string;
  readonly name: string;
  readonly report: WorkerSelfReport;
  readonly roots: readonly string[];
  readonly ceiling: EffectiveLevel;
}

function parseWelcome(frame: Record<string, unknown>): Welcome | null {
  const { type, instanceId, name, report, roots, ceiling } = frame;
  if (type !== 'swarm.welcome' || typeof instanceId !== 'string' || typeof name !== 'string') return null;
  if (!isReport(report) || typeof ceiling !== 'string') return null;
  if (!Array.isArray(roots) || roots.length > 20 || !roots.every((root) => typeof root === 'string')) return null;
  return { instanceId, name, report, roots, ceiling: asCeiling(ceiling) };
}

/** `https://host:port` → `wss://host:port/v1/swarm/connect`. */
export function peerConnectUrl(gatewayUrl: string): string {
  const url = new URL(gatewayUrl);
  url.protocol = 'wss:';
  url.pathname = PEER_CONNECT_PATH;
  url.search = '';
  return url.toString();
}

interface LinkState {
  online: boolean;
  problem: SwarmLinkProblem | null;
  welcome: Welcome | null;
  /** Callers of `whenOnline`, answered when the link comes online or ends in a problem. */
  readonly waiters: ((online: boolean) => void)[];
  readonly stop: AbortController;
}

const FATAL: readonly string[] = ['revoked', 'unknown_machine', 'bad_signature', 'bad_code', 'pin_mismatch'];

/** Answers everyone waiting on the link (`whenOnline`). */
function settle(state: LinkState, online: boolean): void {
  for (const resolve of state.waiters.splice(0)) resolve(online);
}

export class LinkHost {
  readonly #options: LinkHostOptions;
  readonly #links = new Map<string, LinkState>();

  constructor(options: LinkHostOptions) {
    this.#options = options;
  }

  /** How the link to `instanceId` is now (null: there is none). */
  state(instanceId: string): { readonly online: boolean; readonly problem: SwarmLinkProblem | null } | null {
    const state = this.#links.get(instanceId);
    return state === undefined ? null : { online: state.online, problem: state.problem };
  }

  /**
   * Resolves true once the link to `instanceId` is online (at once when it is); false when it ends in a problem or is
   * gone instead. A session's command on a peer rides through a redial this way, with no sleep or fixed timeout.
   */
  whenOnline(instanceId: string): Promise<boolean> {
    const state = this.#links.get(instanceId);
    if (state === undefined) return Promise.resolve(false);
    if (state.online) return Promise.resolve(true);
    if (state.problem !== null) return Promise.resolve(false);
    return new Promise((resolve) => {
      state.waiters.push(resolve);
    });
  }

  /** What a linked instance said when it last welcomed us (its folders, its ceiling for us). */
  welcome(instanceId: string): Welcome | null {
    return this.#links.get(instanceId)?.welcome ?? null;
  }

  #report(): WorkerSelfReport {
    return selfReport({ name: this.#options.self().name, tools: [], frames: [] });
  }

  /** The hello this app opens every socket with: who it is, where its gateway serves, what the socket is for. */
  #hello(control?: ControlRequest): string {
    const self = this.#options.self();
    const gateway = this.#options.gateway?.() ?? null;
    return JSON.stringify({
      type: 'swarm.hello',
      instanceId: self.instanceId,
      name: self.name,
      ...(gateway === null ? {} : { gateway }),
      ...(control === undefined ? {} : { control: control.op }),
      ...(control?.op === 'change' ? { change: control.change } : {}),
    });
  }

  /**
   * One control request of a linked instance (a read of its status and machines, or a change it decides by its own
   * rule), over a socket of its own: dialled with this app's device key for it and its pinned certificate, answered
   * once, closed. Refused when it is not linked, not reachable, its ceiling for this app is none, or (a change) it
   * does not allow changes from paired instances.
   */
  async remote(instanceId: string, request: ControlRequest): Promise<unknown> {
    const link = (await listLinks(this.#options.db)).find((row) => row.instance_id === instanceId);
    if (link === undefined) throw new SwarmRefusal('not_found', 'This app does not use that instance.');
    let socket: WorkerSocket;
    try {
      ({ socket } = await dial({
        url: peerConnectUrl(link.url),
        identity: this.#identity(link),
        report: this.#report(),
        pin: link.pin,
      }));
    } catch (error) {
      if (error instanceof WorkerRefused)
        throw new SwarmRefusal(
          error.reason === 'unreachable' || error.reason === 'not_accepting' ? 'unavailable' : 'refused',
          `${link.name} refused the control read (${error.reason}).`,
        );
      throw error;
    }
    try {
      const gated = gate(socket);
      await gated.socket.sendText(this.#hello(request));
      const answer = await gated.next();
      if (answer['type'] !== 'swarm.control') throw new SwarmRefusal('refused', `${link.name} did not answer.`);
      if (answer['ok'] !== true)
        throw new SwarmRefusal(
          'refused',
          typeof answer['error'] === 'string' ? answer['error'] : `${link.name} refused it.`,
        );
      return answer['result'];
    } catch (error) {
      if (error instanceof SwarmRefusal) throw error;
      throw new SwarmRefusal('unavailable', `${link.name} did not answer the control read.`);
    } finally {
      socket.close();
    }
  }

  /** Pairs with an instance seen on the network, with the code it showed; refused before the code leaves here. */
  async join(peer: Beacon, typed: string): Promise<LinkRecord> {
    const code = splitCode(typed);
    if (code === null) throw new SwarmRefusal('refused', 'That is not a pairing code (XXXX-XXXX-XXXX).');
    if (peer.url === null || peer.fingerprint === null || !peer.accepting)
      throw new SwarmRefusal('unavailable', `${peer.name} is not accepting workers now.`);
    // The tag names the certificate of the instance that made the code: any other gets nothing from us.
    if (!codeMatches(code, peer.fingerprint))
      throw new SwarmRefusal('refused', `That code was not made by ${peer.name}. Make one on it and type it here.`);
    const pin = normalizePin(peer.fingerprint);
    if (pin === null) throw new SwarmRefusal('refused', 'Its certificate fingerprint is not one.');
    const existing = (await listLinks(this.#options.db)).find((link) => link.instance_id === peer.instanceId);
    if (existing !== undefined) throw new SwarmRefusal('refused', `This app already uses ${peer.name}.`);
    const identity = await newIdentity(peer.url);
    let paired: { readonly machineId: string; readonly socket: WorkerSocket };
    try {
      paired = await dial({
        url: peerConnectUrl(peer.url),
        identity,
        report: this.#report(),
        pairingCode: code.code,
        pin,
      });
    } catch (error) {
      if (error instanceof WorkerRefused)
        throw new SwarmRefusal(
          error.reason === 'unreachable' || error.reason === 'not_accepting' ? 'unavailable' : 'refused',
          error.reason === 'bad_code'
            ? 'That code is unknown, used or expired.'
            : `${peer.name} refused the pairing (${error.reason}).`,
        );
      throw error;
    }
    const link: LinkRecord = {
      instance_id: peer.instanceId,
      name: peer.name,
      url: peer.url,
      pin,
      peer_id: paired.machineId,
      public_key: identity.stored.publicKey,
      private_key_sealed: this.#options.seal(peer.instanceId, identity.stored.privateKey),
      machine_id: `m_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
      paired_at: this.#options.now(),
    };
    await this.#options.db.insertInto('swarm_links').values(link).execute();
    this.#run(link, paired.socket);
    return link;
  }

  /** Dials every stored link again (at start). */
  async start(): Promise<void> {
    for (const link of await listLinks(this.#options.db)) this.#run(link);
  }

  /** Stops using an instance: the link and its key are deleted, the machine row revoked (its leases end). */
  async remove(instanceId: string): Promise<void> {
    const link = (await listLinks(this.#options.db)).find((row) => row.instance_id === instanceId);
    if (link === undefined) throw new SwarmRefusal('not_found', 'This app does not use that instance.');
    const gone = this.#links.get(instanceId);
    gone?.stop.abort();
    if (gone !== undefined) settle(gone, false);
    this.#links.delete(instanceId);
    await this.#options.db.deleteFrom('swarm_links').where('instance_id', '=', instanceId).execute();
    const machines = this.#options.machines();
    const machine = await machines?.machine(link.machine_id).catch(() => null);
    if (machines !== undefined && machine?.revokedAt === null)
      await machines.revoke(link.machine_id, { userId: this.#options.ownerId, serverAdmin: true });
  }

  close(): void {
    for (const state of this.#links.values()) state.stop.abort();
    this.#links.clear();
  }

  /**
   * One more socket to a linked instance, for the coordination channel (./coordination.ts): the same pinned dial and
   * device key as the worker link, the prelude naming the channel. Null when this app no longer uses that instance;
   * `WorkerRefused` as for the worker link (not accepting, removed there, …). Frames are held until `release`, so
   * the caller attaches its listeners first and nothing the other end sends meanwhile is lost.
   */
  async dialChannel(instanceId: string): Promise<{
    readonly socket: WorkerSocket;
    readonly release: () => void;
    readonly welcome: Welcome;
    readonly link: LinkRecord;
  } | null> {
    const link = (await listLinks(this.#options.db)).find((row) => row.instance_id === instanceId);
    if (link === undefined) return null;
    const url = this.#options.seenUrl(link.instance_id, link.pin) ?? link.url;
    const { socket } = await dial({
      url: peerConnectUrl(url),
      identity: this.#identity(link),
      report: this.#report(),
      pin: link.pin,
    });
    try {
      const gated = gate(socket);
      const self = this.#options.self();
      await gated.socket.sendText(
        JSON.stringify({ type: 'swarm.hello', instanceId: self.instanceId, name: self.name, channel: 'coordination' }),
      );
      const welcome = parseWelcome(await gated.next());
      if (welcome?.instanceId !== link.instance_id) throw new Error('the instance did not answer as itself');
      return {
        socket: gated.socket,
        release: () => {
          gated.release();
        },
        welcome,
        link,
      };
    } catch (error) {
      socket.close();
      throw error;
    }
  }

  #identity(link: LinkRecord): Identity {
    const privateKey = this.#options.open(link.instance_id, link.private_key_sealed);
    return {
      stored: {
        version: 1,
        hubUrl: link.url,
        machineId: link.peer_id,
        publicKey: link.public_key,
        privateKey,
        pin: link.pin,
      },
      sign: ed25519Signer(privateKey),
    };
  }

  #run(link: LinkRecord, first?: WorkerSocket): void {
    const replaced = this.#links.get(link.instance_id);
    replaced?.stop.abort();
    const state: LinkState = { online: false, problem: null, welcome: null, waiters: [], stop: new AbortController() };
    this.#links.set(link.instance_id, state);
    if (replaced !== undefined) state.waiters.push(...replaced.waiters.splice(0));
    void this.#loop(link, state, first).catch((error: unknown) => {
      this.#options.log.warn({ err: error, instanceId: link.instance_id }, 'swarm: a link stopped');
    });
  }

  async #loop(stored: LinkRecord, state: LinkState, first: WorkerSocket | undefined): Promise<void> {
    let link = stored;
    let pending = first;
    let attempt = 0;
    const signal = state.stop.signal;
    const stopped = (): boolean => signal.aborted;
    while (!stopped()) {
      const url = this.#options.seenUrl(link.instance_id, link.pin);
      if (pending === undefined && url !== null && url !== link.url) {
        link = { ...link, url };
        await this.#options.db
          .updateTable('swarm_links')
          .set({ url })
          .where('instance_id', '=', link.instance_id)
          .execute();
      }
      try {
        const socket =
          pending ??
          (
            await dial({
              url: peerConnectUrl(link.url),
              identity: this.#identity(link),
              report: this.#report(),
              pin: link.pin,
            })
          ).socket;
        pending = undefined;
        attempt = 0;
        state.problem = null;
        await this.#serve(link, state, socket);
      } catch (error) {
        state.online = false;
        settle(state, false);
        if (error instanceof WorkerRefused) {
          state.problem =
            error.reason === 'not_accepting'
              ? 'not-accepting'
              : error.reason === 'revoked' || error.reason === 'unknown_machine'
                ? 'revoked'
                : FATAL.includes(error.reason)
                  ? 'refused'
                  : 'unreachable';
          // Removed by the other instance, or a key or certificate it no longer accepts: no retry fixes that.
          if (FATAL.includes(error.reason)) return;
        } else {
          state.problem = 'unreachable';
        }
      }
      if (stopped()) return;
      // Revoked here (Machines): the link goes with it.
      const machine = await this.#options
        .machines()
        ?.machine(link.machine_id)
        .catch(() => null);
      if (machine !== undefined && machine !== null && machine.revokedAt !== null) {
        await this.#options.db.deleteFrom('swarm_links').where('instance_id', '=', link.instance_id).execute();
        settle(state, false);
        this.#links.delete(link.instance_id);
        return;
      }
      const delayMs = reconnectDelay(attempt, Math.random());
      attempt += 1;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delayMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
    }
  }

  /** One socket: the prelude, then the machines module's link over it, until it closes. */
  async #serve(link: LinkRecord, state: LinkState, raw: WorkerSocket): Promise<void> {
    const closed = new Promise<void>((resolve) => {
      raw.onClose(resolve);
    });
    const stop = (): void => {
      raw.close();
    };
    state.stop.signal.addEventListener('abort', stop, { once: true });
    try {
      const machines = this.#options.machines();
      if (machines === undefined) throw new Error('machines are not ready');
      const gated = gate(raw);
      await gated.socket.sendText(this.#hello());
      const welcome = parseWelcome(await gated.next());
      if (welcome?.instanceId !== link.instance_id) throw new Error('the instance did not answer as itself');
      await machines.registerDialled({
        machineId: link.machine_id,
        ownerId: this.#options.ownerId,
        publicKey: link.public_key,
        report: welcome.report,
      });
      machines.attach(link.machine_id, gated.socket, welcome.report);
      gated.release();
      // Online means the machine link takes orders: the worker's `resume` has come, not only the socket attached.
      const machineLink = machines.linkOf(link.machine_id);
      if (machineLink !== undefined && !machineLink.connected) {
        await new Promise<void>((resolve) => {
          machineLink.onConnected(resolve);
          void closed.then(resolve);
        });
      }
      if (machineLink?.connected !== true) throw new Error('the machine link closed before it was connected');
      // Offline the moment the machine link drops (not a tick later), so a waiter never sees a link that just went.
      machineLink.onDetach(() => {
        if (this.#links.get(link.instance_id) === state) state.online = false;
      });
      this.#options.onOnline?.(link, raw);
      state.welcome = welcome;
      state.online = true;
      settle(state, true);
      await closed;
    } catch (error) {
      raw.close();
      throw error;
    } finally {
      state.online = false;
      state.stop.signal.removeEventListener('abort', stop);
    }
  }
}
