/**
 * Leasing THIS machine's outside engines to a paired instance (L.23 part 1): a session on another instance runs
 * Claude Code or OpenCode here, in this machine's folders, signed in with this machine's own account, and sees its
 * events over the coordination channel (./engines-remote.ts is the other end).
 *
 * This machine decides, never the peer:
 *  - its CEILING for the peer: at Direct or Full the engine runs here as this machine's user, as a program with its own
 *    tools; at SANDBOX it runs inside this machine's local sandbox (server/features/engines/confined.ts: only its project
 *    folder writable, its sign-in read-only, the permission bridge and its provider the only things it reaches). A
 *    machine with no sandbox (Windows, macOS, no bubblewrap namespace, LOCAL_SANDBOX=off) refuses it at Sandbox, by name;
 *  - lowering the ceiling ends at once what it no longer allows (at Sandbox the direct engines, at None every one), as
 *    do removing the peer, Accept workers off or the channel closing (the engine is stopped, its lessee told `ended`);
 *  - the folder must be inside this machine's project folders (PROJECTS_ROOT), checked on its real path;
 *  - the account is this machine's (`accountFor`: the app default pool), signed in for that one run by the engines
 *    module (server/features/engines: an allowlisted environment, nothing of this app's own). The peer's own account
 *    id is never used here;
 *  - the engine's permission prompts go to the lessee's person (its session decides), and its reported costs go
 *    back with its events: the lessee's ledger records them, as reported.
 */
import { randomUUID } from 'node:crypto';
import { readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import {
  EXTERNAL_ENGINES,
  MODES,
  type EngineHandle,
  type ExternalEngineKind,
  type ExternalEnginePort,
} from '@cuckcode/agent-runtime';
import { PERMISSION_DECISIONS } from '../../../packages/tool-host/src/protocol/permissions.ts';
import type { AccountsEnv, Actor } from '../accounts/service.ts';
import { billedTo } from '../accounts/service.ts';
import { accountSignIns } from '../engines/accounts.ts';
import { adapterFor, type EngineBinaries } from '../engines/run.ts';
import type { EngineConfinement } from '../engines/confined.ts';
import { EngineRefused } from '../engines/sign-in.ts';
import { rank, type EffectiveLevel } from '../machines/rules.ts';
import { parse } from './coordination-rooms.ts';
import type { SwarmChannel } from './coordination-wire.ts';
import { SwarmCallError } from './coordination-wire.ts';

export const MAX_ENGINE_LEASES_PER_PEER = 4;
/** How many folders `engine.folders` lists (the roots first, then the project folders directly inside them). */
export const MAX_LISTED_FOLDERS = 200;

/** Whether this machine's ceiling for a peer lets it run an engine here directly (as this machine's user). */
export const engineAllowed = (ceiling: EffectiveLevel): boolean => rank(ceiling) >= rank('direct');

/** How this machine sandboxes a peer's engine: ready (one confinement per peer and engine), or why it cannot. */
export type EngineSandbox =
  | { readonly kind: 'ready'; readonly confine: (peerId: string, engine: ExternalEngineKind) => EngineConfinement }
  | { readonly kind: 'none'; readonly reason: string };

const engineSchema = z.enum(EXTERNAL_ENGINES);
const foldersParams = z.object({}).strict();
const probeParams = z.object({ engine: engineSchema, root: z.string().min(1).max(1000) }).strict();
const startParams = z
  .object({
    leaseId: z.string().min(8).max(80),
    engine: engineSchema,
    sessionId: z.string().min(1).max(100),
    root: z.string().min(1).max(1000),
    mode: z.enum(MODES),
    modelId: z.string().max(200).nullable(),
    resumeId: z.string().max(200).nullable(),
  })
  .strict();
const sendParams = z.object({ leaseId: z.string().min(8).max(80), message: z.string().max(100_000) }).strict();
const answerParams = z
  .object({
    leaseId: z.string().min(8).max(80),
    requestId: z.string().min(1).max(200),
    decision: z.enum(PERMISSION_DECISIONS),
  })
  .strict();
const stopParams = z.object({ leaseId: z.string().min(8).max(80), force: z.boolean() }).strict();

/** The account a peer's engine run bills here; `EngineRefused('no-account')` when there is none. */
export type PeerEngineAccount = (
  env: AccountsEnv,
  actor: Actor,
  engine: ExternalEngineKind,
) => Promise<{ readonly accountId: string }>;

/** The app default pool's account (local mode: the one person's own pool). Never a fallback to anything else. */
export const appDefaultEngineAccount: PeerEngineAccount = async (env, actor) => {
  const billing = await billedTo(env, actor, {});
  if (billing.state !== 'billing' || billing.account === null) throw new EngineRefused('no-account');
  return { accountId: billing.account.id };
};

export interface EngineHostOptions {
  readonly env: () => AccountsEnv;
  readonly actor: Actor;
  /** Where the subscription folders live (server/features/engines/accounts.ts `enginesRoot`). */
  readonly accountsRoot: string;
  /** The folders a peer's engines may work in (this machine's projects, real paths). */
  readonly roots: readonly string[];
  readonly binaries?: EngineBinaries;
  readonly accountFor?: PeerEngineAccount;
  readonly hostEnv?: NodeJS.ProcessEnv;
  /** This machine's sandbox for engines at a Sandbox ceiling (asked once; default: none). */
  readonly sandbox?: () => Promise<EngineSandbox>;
  readonly log: { warn(object: object, message: string): void };
}

/** How a lease runs here: directly, or confined in the sandbox. */
type Placement = { readonly kind: 'direct' } | { readonly kind: 'sandboxed'; readonly confine: EngineConfinement };

interface Lease {
  readonly id: string;
  readonly peerId: string;
  readonly port: ExternalEnginePort;
  readonly handle: EngineHandle;
  readonly stop: AbortController;
  readonly sandboxed: boolean;
}

export class EngineLeaseHost {
  readonly #options: EngineHostOptions;
  readonly #leases = new Map<string, Lease>();

  constructor(options: EngineHostOptions) {
    this.#options = options;
  }

  /** How many engines peer `peerId` runs here now. */
  running(peerId: string): number {
    return [...this.#leases.values()].filter((lease) => lease.peerId === peerId).length;
  }

  async #inRoots(root: string): Promise<string> {
    let real: string;
    try {
      real = await realpath(path.resolve(root));
    } catch {
      throw new SwarmCallError('not_found', 'that folder is not on this machine');
    }
    const inside = this.#options.roots.some((base) => real === base || real.startsWith(`${base}${path.sep}`));
    if (!inside) throw new SwarmCallError('refused', 'that folder is outside this machine’s project folders');
    return real;
  }

  #port(engine: ExternalEngineKind, placement: Placement): ExternalEnginePort {
    const signIns = accountSignIns(this.#options.env(), this.#options.actor, this.#options.accountsRoot);
    return adapterFor(
      engine,
      signIns,
      this.#options.binaries,
      this.#options.hostEnv ?? process.env,
      placement.kind === 'sandboxed' ? { confine: placement.confine } : {},
    );
  }

  #sandbox: Promise<EngineSandbox> | null = null;

  /**
   * Whether a peer's engine may run here at this ceiling: directly at Direct or Full, in the sandbox at Sandbox when this
   * machine has one, else refused by name (the refusal still names Direct, which always works).
   */
  async #allowed(peer: {
    readonly name: string;
    readonly ceiling: EffectiveLevel;
  }): Promise<{ readonly kind: 'direct' } | Extract<EngineSandbox, { kind: 'ready' }>> {
    if (engineAllowed(peer.ceiling)) return { kind: 'direct' };
    if (peer.ceiling !== 'sandbox')
      throw new SwarmCallError(
        'refused',
        `This machine lets ${peer.name} use it up to ${peer.ceiling}; an engine needs Sandbox or Direct. Ask the person here.`,
      );
    this.#sandbox ??= this.#options.sandbox?.() ?? Promise.resolve({ kind: 'none', reason: 'no sandbox is set up' });
    const sandbox = await this.#sandbox;
    if (sandbox.kind === 'none')
      throw new SwarmCallError(
        'refused',
        `This machine lets ${peer.name} use it up to sandbox and cannot sandbox an engine here (${sandbox.reason}); an engine needs Direct here. Ask the person here.`,
      );
    return sandbox;
  }

  /** Where the peer's engine runs at this ceiling: directly at Direct or Full, in the sandbox at Sandbox, else refused. */
  async #placement(
    peer: { readonly peerId: string; readonly name: string; readonly ceiling: EffectiveLevel },
    engine: ExternalEngineKind,
  ): Promise<Placement> {
    const allowed = await this.#allowed(peer);
    if (allowed.kind === 'direct') return allowed;
    return { kind: 'sandboxed', confine: allowed.confine(peer.peerId, engine) };
  }

  /**
   * The folders a peer's session may pick to run an engine in: this machine's project roots and the folders directly
   * inside them (real paths, hidden ones left out), at most MAX_LISTED_FOLDERS. Listed only to a peer this machine's
   * ceiling lets run an engine (Direct or Full, or Sandbox where this machine can sandbox it): else it would be refused
   * there anyway.
   */
  async #folders(): Promise<readonly string[]> {
    const listed: string[] = [];
    const seen = new Set<string>();
    const add = (folder: string): void => {
      if (seen.has(folder) || listed.length >= MAX_LISTED_FOLDERS) return;
      seen.add(folder);
      listed.push(folder);
    };
    for (const root of this.#options.roots) add(root);
    for (const root of this.#options.roots) {
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      const names = entries
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort((x, y) => x.localeCompare(y));
      for (const name of names) {
        // A link inside the roots that points out of them is not listed (the probe would refuse it).
        const real = await realpath(path.join(root, name)).catch(() => null);
        if (real !== null && this.#options.roots.some((base) => real.startsWith(`${base}${path.sep}`))) add(real);
      }
    }
    return listed;
  }

  /** One of the peer's engine calls (`engine.*`), checked against this machine's ceiling for it now. */
  async serve(
    peer: { readonly peerId: string; readonly name: string; readonly ceiling: EffectiveLevel },
    channel: SwarmChannel,
    method: string,
    params: unknown,
  ): Promise<unknown> {
    if (method === 'engine.folders') {
      await this.#allowed(peer);
      parse(foldersParams, params);
      return { folders: await this.#folders() };
    }
    if (method === 'engine.probe') {
      const input = parse(probeParams, params);
      const placement = await this.#placement(peer, input.engine);
      const root = await this.#inRoots(input.root);
      const signal = new AbortController().signal;
      return (await this.#port(input.engine, placement).probe(root, signal)) ?? null;
    }
    if (method === 'engine.start') {
      const input = parse(startParams, params);
      const placement = await this.#placement(peer, input.engine);
      if (this.#leases.has(input.leaseId)) throw new SwarmCallError('conflict', 'that lease is already running');
      if (this.running(peer.peerId) >= MAX_ENGINE_LEASES_PER_PEER)
        throw new SwarmCallError('refused', 'this machine runs as many engines for you as it will');
      const root = await this.#inRoots(input.root);
      const account = await (this.#options.accountFor ?? appDefaultEngineAccount)(
        this.#options.env(),
        this.#options.actor,
        input.engine,
      ).catch((error: unknown) => {
        if (error instanceof EngineRefused)
          throw new SwarmCallError('refused', `This machine has no account for ${input.engine} (${error.reason}).`);
        throw error;
      });
      const port = this.#port(input.engine, placement);
      const stop = new AbortController();
      let handle: EngineHandle;
      try {
        handle = await port.start(
          {
            engine: input.engine,
            sessionId: input.sessionId,
            root,
            mode: input.mode,
            accountId: account.accountId,
            modelId: input.modelId,
            // Nothing is recorded here: the costs go back with the events, to the lessee's ledger.
            ledger: { kind: 'project', projectId: randomUUID() },
            resumeId: input.resumeId,
          },
          stop.signal,
        );
      } catch (error) {
        if (error instanceof EngineRefused)
          throw new SwarmCallError('refused', `The engine here did not start (${error.reason}).`);
        throw error;
      }
      const lease: Lease = {
        id: input.leaseId,
        peerId: peer.peerId,
        port,
        handle,
        stop,
        sandboxed: placement.kind === 'sandboxed',
      };
      this.#leases.set(lease.id, lease);
      void this.#relay(lease, channel);
      return { leaseId: lease.id };
    }
    if (method === 'engine.send') {
      const input = parse(sendParams, params);
      const lease = this.#own(peer.peerId, input.leaseId);
      await lease.port.send(lease.handle, input.message);
      return null;
    }
    if (method === 'engine.answer') {
      const input = parse(answerParams, params);
      const lease = this.#own(peer.peerId, input.leaseId);
      await lease.port.answer(lease.handle, input.requestId, input.decision);
      return null;
    }
    if (method === 'engine.stop') {
      const input = parse(stopParams, params);
      const lease = this.#own(peer.peerId, input.leaseId);
      await lease.port.stop(lease.handle, { force: input.force });
      return null;
    }
    throw new SwarmCallError('not_found', 'nothing answers that here');
  }

  #own(peerId: string, leaseId: string): Lease {
    const lease = this.#leases.get(leaseId);
    if (lease?.peerId !== peerId) throw new SwarmCallError('not_found', 'no such engine lease here');
    return lease;
  }

  /** The engine's events, to the lessee, until it ends (or the lease is ended here). */
  async #relay(lease: Lease, channel: SwarmChannel): Promise<void> {
    let ended = false;
    try {
      for await (const event of lease.handle.events) {
        // Ended here (`end`): the lessee was told; nothing more of it crosses.
        if (this.#leases.get(lease.id) !== lease) break;
        // The adapter already redacted the engine's words (server/features/engines/process.ts `scrub`).
        channel.emit('engine.event', { leaseId: lease.id, event });
        if (event.type === 'ended') {
          ended = true;
          break;
        }
      }
    } catch (error) {
      this.#options.log.warn({ err: error, leaseId: lease.id }, 'swarm: a leased engine’s events stopped');
    } finally {
      // Ended here (`end`) already told the lessee; otherwise say so now.
      const mine = this.#leases.get(lease.id) === lease;
      this.#leases.delete(lease.id);
      if (!ended && mine)
        channel.emit('engine.event', {
          leaseId: lease.id,
          event: { type: 'ended', reason: 'failed', error: 'the engine on the other instance stopped' },
        });
    }
  }

  /**
   * This machine's ceiling for `peerId` is now `ceiling`: ends what it no longer allows (below Direct the engines that
   * run directly; below Sandbox every one). A sandboxed engine stays sandboxed when the ceiling goes up.
   */
  async lowered(peerId: string, ceiling: EffectiveLevel, channel: SwarmChannel | null, why: string): Promise<void> {
    if (engineAllowed(ceiling)) return;
    await this.#end(peerId, channel, why, ceiling === 'sandbox' ? (lease) => !lease.sandboxed : () => true);
  }

  /** Ends every engine `peerId` runs here (the peer was removed, the channel closed). */
  end(peerId: string, channel: SwarmChannel | null, why: string): Promise<void> {
    return this.#end(peerId, channel, why, () => true);
  }

  async #end(
    peerId: string,
    channel: SwarmChannel | null,
    why: string,
    which: (lease: Lease) => boolean,
  ): Promise<void> {
    const leases = [...this.#leases.values()].filter((lease) => lease.peerId === peerId && which(lease));
    await Promise.all(
      leases.map(async (lease) => {
        this.#leases.delete(lease.id);
        channel?.emit('engine.event', { leaseId: lease.id, event: { type: 'ended', reason: 'stopped', error: why } });
        lease.stop.abort();
        await lease.port.stop(lease.handle, { force: true }).catch((error: unknown) => {
          this.#options.log.warn({ err: error, leaseId: lease.id }, 'swarm: a leased engine did not stop cleanly');
        });
      }),
    );
  }

  async close(): Promise<void> {
    const peers = new Set([...this.#leases.values()].map((lease) => lease.peerId));
    await Promise.all([...peers].map((peerId) => this.end(peerId, null, 'this instance is stopping')));
  }
}
