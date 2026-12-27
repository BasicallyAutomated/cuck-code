/**
 * The serving half of the LAN swarm (L.23): other instances allowed to use THIS machine. A paired peer dials this
 * app's worker gateway at `/v1/swarm/connect`, answers the same challenge a worker does (packages/tool-host/src/
 * wire/worker-auth.ts) with ITS device key, and this app then serves its sessions as a worker would: one
 * `WorkerSide` per peer, every session's host made here, inside this machine's folders.
 *
 * This machine decides, never the peer:
 *  - pairing needs a one-time code made HERE (./code.ts; 10 minutes, one use, consumed by one conditional UPDATE);
 *  - every later connection signs a fresh nonce with the key registered at pairing; a removed peer's key is deleted;
 *  - Accept workers off (Settings › Workers) refuses peers at connect too, and drops the live ones;
 *  - this machine's CEILING for the peer caps every session it opens: none refuses all, sandbox (the default) only
 *    sandboxed sessions, direct and full let its sessions run as this machine's user. Lowering it ends at once
 *    every session the peer has open here;
 *  - a direct session's commands get a clean environment: nothing of this app's own (its launch token, its database
 *    URL) reaches them.
 *
 * Beyond tool calls (./peer-worker.ts): sync and collect and lanes (fetched from the peer's own gateway, pinned),
 * terminals and port forwards (Direct and up, never at Sandbox), screenshots (Full only). Direct keeps the peer's
 * permission prompts (bypass refused); Full lets a session bypass them.
 *
 * A peer may also ask once what this box is doing (`control: 'status'`, ./peer-control.ts): a socket that answers one
 * read of this engine's status and machines and closes, the same routes `cuck serve status` reads here. Or it may ask
 * once for a change (`control: 'change'`: one of this box's machines' ceilings, or Accept workers), applied only when
 * this box allows changes from paired instances (./remote-changes.ts; off by default) and recorded either way.
 *
 * A socket whose `swarm.hello` names the `coordination` channel is not a worker: it carries rooms, the work queue and
 * engine leases (./coordination.ts), under the same ceiling (None refuses it).
 */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { FastifyBaseLogger } from 'fastify';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import { createNodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import type { SessionOpenMessage } from '../../../packages/tool-host/src/protocol/worker.ts';
import {
  isPairingCode,
  signedPayload,
  verifySignature,
  type AuthConnect,
  type AuthPair,
  type WorkerSelfReport,
} from '../../../packages/tool-host/src/wire/worker-auth.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { WorkerSandboxes } from '../../../runner/src/worker-mode/index.ts';
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';
import { hashCode, newPairingCode, PAIRING_CODE_TTL_MS } from '../machines/pairing.ts';
import { rank, type EffectiveLevel } from '../machines/rules.ts';
import { handshake, type WorkerEndpoint } from '../realtime/worker.ts';
import { gate } from './gate.ts';
import { PEER_FRAMES, peerHandlers, type PeerGateway } from './peer-worker.ts';
import type { SwarmRemoteChangeRequest } from '../../../src/api/contract/index.ts';
import { parseChange } from './remote-changes.ts';
import { getPeer, livePeers, type PeerRecord, type SelfRecord, type SwarmDb } from './repo.ts';

export const PEER_CONNECT_PATH = '/v1/swarm/connect';
export const MAX_LIVE_SWARM_CODES = 5;

/** Whether this machine's ceiling for a peer lets it open a session placed like this. */
export function placementAllowed(ceiling: EffectiveLevel, placement: SessionOpenMessage['placement']): boolean {
  if (ceiling === 'none') return false;
  if (placement === 'sandbox') return true;
  return rank(ceiling) >= rank('direct');
}

/**
 * What a peer's direct commands inherit: the basics a shell needs, nothing of this app's own. The display's names are
 * among them: a Full peer's screenshots are of this machine's screen (without them every capture said "no display").
 */
const PEER_ENV_NAMES = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TEMP',
  'TMP',
  'TERM',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'XDG_RUNTIME_DIR',
];
const WINDOWS_ENV_NAMES = ['SystemRoot', 'ComSpec', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'windir'];
export function peerEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of [...PEER_ENV_NAMES, ...WINDOWS_ENV_NAMES]) {
    const value = env[name];
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/** The tools a session here has (the Node host's own list, as `cuck worker` reports it). */
async function toolsOf(root: string, env: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const host = await createNodeToolHost({ root, env, permissions: { mode: 'plan' } });
  try {
    return host.hello().tools;
  } finally {
    await host.dispose();
  }
}

export class SwarmRefusal extends Error {
  override readonly name = 'SwarmRefusal';
  readonly code: 'not_found' | 'rate_limited' | 'refused' | 'unavailable';
  constructor(code: SwarmRefusal['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export interface PeerHostOptions {
  readonly db: SwarmDb;
  readonly now: () => Date;
  readonly self: () => SelfRecord;
  /** Whether Accept workers is on (peers are refused at connect while it is off). */
  readonly accepting: () => boolean;
  /** The folders a peer's sessions may open (this machine's projects). */
  readonly roots: readonly string[];
  /** The runner a peer's sandboxed sessions run in; null: none (Sandbox is refused, Direct needs the ceiling). */
  readonly sandboxes: WorkerSandboxes | null;
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * A peer's one control request (./peer-control.ts): a read of this engine's status and machines, or a change this
   * box decides by its own rule (./remote-changes.ts); absent: refused. A refusal throws (its message is answered).
   */
  readonly control?: (request: ControlRequest, peer: PeerRecord) => Promise<ControlAnswer>;
  readonly log: FastifyBaseLogger;
  /** The coordination channel's side (./coordination.ts): rooms, the work queue and engine leases. */
  readonly coordination?: () => PeerChannelHooks | undefined;
}

/** What a peer's socket is for: the worker wire (the default), or coordination (rooms, work, engines). */
export type PeerChannel = 'worker' | 'coordination';

/** The coordination channel's hooks (./coordination.ts): this machine's decisions about a peer reach it here. */
export interface PeerChannelHooks {
  /** A peer's authenticated coordination socket, after the prelude. */
  attach(peer: PeerRecord, hello: { readonly instanceId: string; readonly name: string }, socket: WorkerSocket): void;
  /** This machine's ceiling for the peer changed (lowered: what it no longer allows ends now). */
  ceilingChanged(peerId: string, ceiling: EffectiveLevel): void;
}

/** What a control socket may ask: a read, or a change the box decides by its own rule (./remote-changes.ts). */
export const CONTROL_OPS = ['status', 'change'] as const;
export type ControlOp = (typeof CONTROL_OPS)[number];
/** A control request's answer, and what to do once it has been sent (a change that closes this connection). */
export interface ControlAnswer {
  readonly result: unknown;
  readonly after?: () => Promise<void>;
}
export type ControlRequest =
  { readonly op: 'status' } | { readonly op: 'change'; readonly change: SwarmRemoteChangeRequest };

export interface Hello {
  readonly instanceId: string;
  readonly name: string;
  /** Where its own worker gateway serves (its transfers are fetched there, pinned); null: none now. */
  readonly gateway: PeerGateway | null;
  /** `control`: one read or change, then the socket closes (no sessions). */
  readonly control: ControlRequest | null;
  /** `coordination`: rooms, work and engines (./coordination.ts) instead of the worker wire. */
  readonly channel: PeerChannel;
}

export function parseHello(frame: Record<string, unknown>): Hello | null {
  const { type, instanceId, name, gateway, control, change, channel } = frame;
  if (type !== 'swarm.hello' || typeof instanceId !== 'string' || typeof name !== 'string') return null;
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(instanceId) || name.length < 1 || name.length > 80) return null;
  let own: PeerGateway | null = null;
  if (typeof gateway === 'object' && gateway !== null) {
    const { url, fingerprint } = gateway as Record<string, unknown>;
    const pin = typeof fingerprint === 'string' ? normalizePin(fingerprint) : null;
    if (typeof url !== 'string' || pin === null || url.length > 200) return null;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search !== '') return null;
    own = { url: parsed.origin, pin };
  }
  const op = control === undefined ? null : CONTROL_OPS.find((wanted) => wanted === control);
  if (op === undefined) return null;
  let request: ControlRequest | null = null;
  if (op === 'status') request = { op };
  else if (op === 'change') {
    const asked = parseChange(change);
    if (asked === null) return null;
    request = { op, change: asked };
  }
  if (channel !== undefined && channel !== 'worker' && channel !== 'coordination') return null;
  return { instanceId, name, gateway: own, control: request, channel: channel ?? 'worker' };
}

export class PeerHost {
  readonly #options: PeerHostOptions;
  readonly #sides = new Map<string, Promise<WorkerSide>>();
  readonly #sockets = new Map<string, Set<WorkerSocket>>();
  readonly #wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  /** Direct keeps the peer's permission prompts (no bypass); Full may bypass them. */
  readonly #createHost: ReturnType<typeof hostFactory>;
  readonly #createFullHost: ReturnType<typeof hostFactory>;
  /** Where each peer's gateway serves, as its latest hello said. */
  readonly #gateways = new Map<string, PeerGateway | null>();
  #tools: Promise<readonly string[]> | null = null;

  constructor(options: PeerHostOptions) {
    this.#options = options;
    this.#createHost = hostFactory(options.roots, false, peerEnv(options.env), options.sandboxes);
    this.#createFullHost = hostFactory(options.roots, true, peerEnv(options.env), options.sandboxes);
  }

  /** The socket endpoint the worker gateway serves at PEER_CONNECT_PATH. */
  readonly endpoint: WorkerEndpoint = {
    handleUpgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      this.#wss.handleUpgrade(request, socket, head, (ws) => {
        handshake(ws, {
          authenticate: (answer, nonce) => this.#authenticate(answer, nonce),
          attach: (peerId, peerSocket) => {
            void this.#attach(peerId, peerSocket);
          },
          log: this.#options.log,
        });
      });
    },
  };

  /** What this machine says about itself to a peer (the row the peer keeps for it). */
  async report(): Promise<WorkerSelfReport> {
    this.#tools ??= toolsOf(this.#options.roots[0] ?? '.', peerEnv(this.#options.env)).catch(() => []);
    return selfReport({
      name: this.#options.self().name,
      tools: await this.#tools,
      sandboxes: this.#options.sandboxes !== null,
      frames: PEER_FRAMES,
    });
  }

  online(peerId: string): boolean {
    return (this.#sockets.get(peerId)?.size ?? 0) > 0;
  }

  /** A one-time code for an instance to pair with this one; the plain code is answered once and never stored. */
  async createCode(): Promise<{ readonly code: string; readonly expiresAt: Date }> {
    const db = this.#options.db;
    const now = this.#options.now();
    const live = await db
      .selectFrom('swarm_pairing_codes')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('used_at', 'is', null)
      .where('expires_at', '>', now)
      .executeTakeFirstOrThrow();
    if (Number(live.n) >= MAX_LIVE_SWARM_CODES)
      throw new SwarmRefusal('rate_limited', 'Too many pairing codes are waiting; use one first.');
    const code = newPairingCode();
    const expiresAt = new Date(now.getTime() + PAIRING_CODE_TTL_MS);
    await db
      .insertInto('swarm_pairing_codes')
      .values({ code_hash: hashCode(code), created_at: now, expires_at: expiresAt, used_at: null, peer_id: null })
      .execute();
    return { code, expiresAt };
  }

  /** This machine's ceiling for a peer. Lowering it ends at once every session the peer has open here. */
  async setCeiling(peerId: string, ceiling: EffectiveLevel): Promise<void> {
    const peer = await this.#peer(peerId);
    await this.#options.db.updateTable('swarm_peers').set({ ceiling }).where('id', '=', peerId).execute();
    if (rank(ceiling) < rank(peer.ceiling)) await this.#endSessions(peerId);
    this.#options.coordination?.()?.ceilingChanged(peerId, ceiling);
  }

  /** The peer may no longer use this machine: its key is deleted, its sessions end, its sockets close. */
  async remove(peerId: string): Promise<void> {
    await this.#peer(peerId);
    await this.#options.db
      .updateTable('swarm_peers')
      .set({ public_key: null, removed_at: this.#options.now() })
      .where('id', '=', peerId)
      .execute();
    await this.#endSessions(peerId);
    for (const socket of this.#sockets.get(peerId) ?? []) socket.close();
  }

  /** Accept workers turned off: every peer's socket closes (they dial again and are refused). */
  drop(): void {
    for (const sockets of this.#sockets.values()) for (const socket of [...sockets]) socket.close();
  }

  peers(): Promise<readonly PeerRecord[]> {
    return livePeers(this.#options.db);
  }

  async close(): Promise<void> {
    for (const client of this.#wss.clients) client.close(1001, 'server stopping');
    await Promise.all([...this.#sides.keys()].map((peerId) => this.#endSessions(peerId)));
    await new Promise<void>((resolve) => {
      this.#wss.close(() => {
        resolve();
      });
    });
  }

  async #peer(peerId: string): Promise<PeerRecord> {
    const peer = await getPeer(this.#options.db, peerId);
    if (peer?.removedAt !== null) throw new SwarmRefusal('not_found', 'No such peer.');
    return peer;
  }

  async #endSessions(peerId: string): Promise<void> {
    const side = this.#sides.get(peerId);
    this.#sides.delete(peerId);
    if (side !== undefined) await (await side).close();
  }

  #side(peerId: string, name: string): Promise<WorkerSide> {
    let side = this.#sides.get(peerId);
    if (side === undefined) {
      // Read at every request: a ceiling lowered a moment ago already holds.
      const ceiling = async (): Promise<EffectiveLevel> => {
        const peer = await getPeer(this.#options.db, peerId);
        return peer?.removedAt !== null ? 'none' : peer.ceiling;
      };
      side = WorkerSide.start({
        journal: memoryJournal(),
        createHost: async (open) => {
          const peer = await getPeer(this.#options.db, peerId);
          if (peer?.removedAt !== null) throw new Error('This instance may no longer use this machine.');
          if (!placementAllowed(peer.ceiling, open.placement))
            throw new Error(`This machine lets ${peer.name} use it up to ${peer.ceiling}; ask the person here.`);
          return peer.ceiling === 'full' ? this.#createFullHost(open) : this.#createHost(open);
        },
        ...peerHandlers({
          ceiling,
          gateway: () => this.#gateways.get(peerId) ?? null,
          roots: this.#options.roots,
          sandboxes: this.#options.sandboxes,
          env: peerEnv(this.#options.env),
          name,
        }),
      });
      this.#sides.set(peerId, side);
    }
    return side;
  }

  async #authenticate(
    answer: AuthPair | AuthConnect,
    nonce: string,
  ): Promise<{ readonly ok: true; readonly machineId: string } | { readonly ok: false; readonly reason: string }> {
    if (!this.#options.accepting()) return { ok: false, reason: 'not_accepting' };
    return answer.type === 'auth.pair' ? this.#pair(answer, nonce) : this.#connect(answer, nonce);
  }

  async #pair(
    answer: AuthPair,
    nonce: string,
  ): Promise<{ ok: true; machineId: string } | { ok: false; reason: string }> {
    if (!isPairingCode(answer.code)) return { ok: false, reason: 'bad_code' };
    const payload = signedPayload('pair', nonce, { code: answer.code, publicKey: answer.publicKey });
    if (!(await verifySignature(answer.publicKey, payload, answer.signature)))
      return { ok: false, reason: 'bad_signature' };
    const db = this.#options.db;
    const known = await db
      .selectFrom('swarm_peers')
      .select('id')
      .where('public_key', '=', answer.publicKey)
      .executeTakeFirst();
    if (known !== undefined) return { ok: false, reason: 'bad_code' };
    const now = this.#options.now();
    const peerId = `p_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    return db.transaction().execute(async (tx) => {
      // One conditional update: a used, expired or unknown code changes no row, so it pairs nobody.
      const claimed = await tx
        .updateTable('swarm_pairing_codes')
        .set({ used_at: now, peer_id: peerId })
        .where('code_hash', '=', hashCode(answer.code))
        .where('used_at', 'is', null)
        .where('expires_at', '>', now)
        .returning('code_hash')
        .executeTakeFirst();
      if (claimed === undefined) return { ok: false, reason: 'bad_code' } as const;
      await tx
        .insertInto('swarm_peers')
        .values({
          id: peerId,
          instance_id: '',
          name: answer.report.name,
          public_key: answer.publicKey,
          ceiling: 'sandbox',
          paired_at: now,
          last_seen_at: now,
          removed_at: null,
        })
        .execute();
      return { ok: true, machineId: peerId } as const;
    });
  }

  async #connect(
    answer: AuthConnect,
    nonce: string,
  ): Promise<{ ok: true; machineId: string } | { ok: false; reason: string }> {
    const peer = await getPeer(this.#options.db, answer.machineId);
    if (peer === null) return { ok: false, reason: 'unknown_machine' };
    if (peer.removedAt !== null || peer.publicKey === null) return { ok: false, reason: 'revoked' };
    const payload = signedPayload('connect', nonce, { machineId: peer.id });
    if (!(await verifySignature(peer.publicKey, payload, answer.signature)))
      return { ok: false, reason: 'bad_signature' };
    return { ok: true, machineId: peer.id };
  }

  /**
   * A control socket's one request: answered (or refused) and closed; it opens no session and counts as no link.
   * A change is decided by this box's own rule (./remote-changes.ts); its refusal is answered with the reason.
   */
  async #control(peer: PeerRecord, request: ControlRequest, socket: WorkerSocket): Promise<void> {
    const control = this.#options.control;
    const refuse = (error: string) => ({ type: 'swarm.control', ok: false, error });
    let answer: Record<string, unknown>;
    let after: (() => Promise<void>) | undefined;
    if (peer.ceiling === 'none') answer = refuse('This machine lets this instance use nothing.');
    else if (control === undefined) answer = refuse('This box answers no control requests.');
    else
      try {
        const answered = await control(request, peer);
        answer = { type: 'swarm.control', ok: true, op: request.op, result: answered.result };
        after = answered.after;
      } catch (error) {
        if (!(error instanceof SwarmRefusal)) throw error;
        answer = refuse(error.message);
      }
    await socket.sendText(JSON.stringify(answer));
    const closed = new Promise<void>((resolve) => {
      socket.onClose(resolve);
      setTimeout(resolve, 2_000).unref();
    });
    socket.close();
    // A change that closes every connection here (Accept workers off) waits for this one to finish closing first.
    if (after !== undefined) await closed;
    await after?.().catch((error: unknown) => {
      this.#options.log.warn(
        { err: error, peerId: peer.id },
        'swarm: a change asked by a peer failed after its answer',
      );
    });
  }

  /** A peer's authenticated socket: the prelude (who it is; what this machine offers it), then its WorkerSide. */
  async #attach(peerId: string, socket: WorkerSocket): Promise<void> {
    const gated = gate(socket);
    let first: Hello | null;
    try {
      first = parseHello(await gated.next());
    } catch (error) {
      this.#options.log.warn({ err: error, peerId }, 'swarm: a peer said nothing after its handshake');
      socket.close();
      return;
    }
    if (first?.control != null) {
      const peer = await this.#peer(peerId).catch(() => null);
      if (peer === null) socket.close();
      else
        await this.#control(peer, first.control, gated.socket).catch((error: unknown) => {
          this.#options.log.warn({ err: error, peerId }, 'swarm: a peer’s control read failed');
          socket.close();
        });
      return;
    }
    let set = this.#sockets.get(peerId);
    if (set === undefined) {
      set = new Set();
      this.#sockets.set(peerId, set);
    }
    set.add(socket);
    socket.onClose(() => {
      this.#sockets.get(peerId)?.delete(socket);
    });
    try {
      const hello = first;
      if (hello === null) throw new Error('the peer did not say who it is');
      const peer = await this.#peer(peerId);
      const hooks = hello.channel === 'coordination' ? this.#options.coordination?.() : undefined;
      if (hello.channel === 'coordination' && (hooks === undefined || peer.ceiling === 'none'))
        throw new Error('this machine coordinates with nobody it lets do nothing');
      // A coordination socket names no gateway: the worker socket's stays.
      if (hello.channel === 'worker') this.#gateways.set(peerId, hello.gateway);
      await this.#options.db
        .updateTable('swarm_peers')
        .set({ instance_id: hello.instanceId, name: hello.name, last_seen_at: this.#options.now() })
        .where('id', '=', peerId)
        .execute();
      const side = hello.channel === 'worker' ? await this.#side(peerId, hello.name) : null;
      const self = this.#options.self();
      await gated.socket.sendText(
        JSON.stringify({
          type: 'swarm.welcome',
          instanceId: self.instanceId,
          name: self.name,
          report: await this.report(),
          // The folders are said only to a peer this machine lets do something (L.23): none at ceiling none.
          roots: peer.ceiling === 'none' ? [] : this.#options.roots,
          ceiling: peer.ceiling,
        }),
      );
      if (side !== null) side.attach(gated.socket);
      else hooks?.attach({ ...peer, instanceId: hello.instanceId, name: hello.name }, hello, gated.socket);
      gated.release();
    } catch (error) {
      this.#options.log.warn({ err: error, peerId }, 'swarm: a peer’s connection was refused after its handshake');
      socket.close();
    }
  }
}
