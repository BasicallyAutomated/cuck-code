/**
 * A published page's game server (A2c.4; DESIGN § Hosting, level 3): the project's own server, run in a sandbox (the
 * project's on the hub, or one on the worker the page's settings name, ./game-host.ts), reached only through the
 * page's one socket `/p/<pageId>/c/<cap>/ws`, which the hub proxies to its one port. The sandbox stays network-`none`:
 * every player connection is a port forward through the hub.
 *
 *  - It starts when the first player joins (the hub runs its command, then waits for the port to answer), and stops
 *    when the last one leaves (its process tree is killed; the sandbox then follows A1.9's idle stop).
 *  - Caps: players (a join past the cap is refused, 503), time (at the cap the server is killed and every player
 *    disconnected), CPU and memory (the sandbox's own caps, its runner profile). A PUBLIC page's caps are hard caps:
 *    at most PUBLIC_MAX_PLAYERS players and PUBLIC_MAX_SECONDS, whatever the page asks for.
 */
import type { Duplex } from 'node:stream';
import type { MultiplayerEnd, MultiplayerSettings, MultiplayerState } from '../../../src/api/contract/index.ts';
import type { ShareMode } from './access.ts';
import type { GameHost } from './game-host.ts';
import type { RunningProcess } from './processes.ts';

export const PUBLIC_MAX_PLAYERS = 8;
export const PUBLIC_MAX_SECONDS = 30 * 60;
export const MAX_PLAYERS = 64;
export const MAX_SECONDS = 4 * 3600;
/** How long a starting server may take to answer on its port. */
const START_TIMEOUT_MS = 30_000;

export interface Target {
  readonly runnerId: string;
  readonly sandboxId: string;
}

/** The caps in force: a public page's are lowered to the hard caps. */
export function capsFor(
  settings: MultiplayerSettings,
  mode: ShareMode,
): { maxPlayers: number; timeLimitSeconds: number } {
  const players = Math.min(settings.maxPlayers, MAX_PLAYERS);
  const seconds = Math.min(settings.timeLimitSeconds, MAX_SECONDS);
  return mode === 'public'
    ? { maxPlayers: Math.min(players, PUBLIC_MAX_PLAYERS), timeLimitSeconds: Math.min(seconds, PUBLIC_MAX_SECONDS) }
    : { maxPlayers: players, timeLimitSeconds: seconds };
}

export class JoinRefused extends Error {
  override readonly name = 'JoinRefused';
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Server {
  readonly players: Set<Duplex>;
  /** Slots taken by joins still connecting (counted against the cap). */
  pending: number;
  host: GameHost | null;
  process: RunningProcess | null;
  starting: Promise<GameHost> | null;
  startedAt: Date | null;
  timer: ReturnType<typeof setTimeout> | null;
  lastEnd: MultiplayerEnd | null;
  caps: { maxPlayers: number; timeLimitSeconds: number };
}

export interface JoinRequest {
  readonly pageId: string;
  readonly settings: MultiplayerSettings;
  readonly mode: ShareMode;
  /** Where the server runs: the project's sandbox on the hub, or a worker's (ensured, or leased, on demand). */
  readonly host: () => Promise<GameHost>;
}

export class GameServers {
  readonly #now: () => Date;
  readonly #servers = new Map<string, Server>();
  /** Every end, for the verify and the log (pageId, why). */
  readonly ends: { readonly pageId: string; readonly end: MultiplayerEnd }[] = [];

  constructor(now: () => Date) {
    this.#now = now;
  }

  // The rules scripts/verify/previews.ts weakens one at a time (its mutants): start on the first join, stop on the
  // last leave, kill at the time cap.
  protected startsOnJoin(): boolean {
    return true;
  }
  protected stopsWhenEmpty(): boolean {
    return true;
  }
  protected timeCapMs(caps: { readonly timeLimitSeconds: number }): number {
    return caps.timeLimitSeconds * 1000;
  }
  /** The caps in force (verify-mp-worker's cap-ignored mutant widens them). */
  protected capsOf(settings: MultiplayerSettings, mode: ShareMode): { maxPlayers: number; timeLimitSeconds: number } {
    return capsFor(settings, mode);
  }
  /** Whether a stopped server gives its place back (verify-mp-worker's port-left-open mutant keeps it). */
  protected releasesWhenStopped(): boolean {
    return true;
  }

  state(pageId: string, settings: MultiplayerSettings, mode: ShareMode): MultiplayerState {
    const server = this.#servers.get(pageId);
    const caps = capsFor(settings, mode);
    return {
      running: server?.process !== null && server?.process !== undefined,
      players: server?.players.size ?? 0,
      startedAt: server?.startedAt?.toISOString() ?? null,
      lastEnd: server?.lastEnd ?? null,
      maxPlayers: caps.maxPlayers,
      timeLimitSeconds: caps.timeLimitSeconds,
    };
  }

  /**
   * Takes a player's slot and makes sure the server runs; answers where it runs. The caller then connects the
   * player (`host.connect`), proxies its socket and calls `joined` (or `abandon` if that failed); a refusal throws
   * `JoinRefused`.
   */
  async join(request: JoinRequest): Promise<GameHost> {
    const server = this.#server(request.pageId);
    server.caps = this.capsOf(request.settings, request.mode);
    if (server.players.size + server.pending >= server.caps.maxPlayers) {
      throw new JoinRefused(503, `The game is full (${String(server.caps.maxPlayers)} players).`);
    }
    server.pending += 1;
    try {
      if (server.process !== null && server.host !== null) return server.host;
      if (!this.startsOnJoin()) throw new JoinRefused(503, 'The game server is not running.');
      server.starting ??= this.#start(request, server).finally(() => {
        server.starting = null;
      });
      return await server.starting;
    } catch (error) {
      server.pending -= 1;
      throw error;
    }
  }

  /** The player's socket is connected: it counts until it closes. */
  joined(pageId: string, socket: Duplex): void {
    const server = this.#server(pageId);
    server.pending = Math.max(0, server.pending - 1);
    server.players.add(socket);
    socket.once('close', () => {
      this.#leave(pageId, socket);
    });
  }

  /** A join whose socket never connected gives its slot back. */
  abandon(pageId: string): void {
    const server = this.#servers.get(pageId);
    if (server === undefined) return;
    server.pending = Math.max(0, server.pending - 1);
    if (server.pending === 0 && server.players.size === 0 && this.stopsWhenEmpty())
      void this.#stop(pageId, 'last-leave');
  }

  /** Stops every server (shutdown, or the page's game server turned off). */
  async stopAll(pageId?: string): Promise<void> {
    const ids = pageId === undefined ? [...this.#servers.keys()] : [pageId];
    await Promise.all(ids.map((id) => this.#stop(id, 'last-leave')));
  }

  /** Whether the page's game server runs now. */
  running(pageId: string): boolean {
    return (this.#servers.get(pageId)?.process ?? null) !== null;
  }

  /** The page is gone (its project deleted): its server stops, its port is given back, and it is forgotten. */
  async forget(pageId: string): Promise<void> {
    await this.#stop(pageId, 'last-leave');
    this.#servers.delete(pageId);
  }

  #server(pageId: string): Server {
    let server = this.#servers.get(pageId);
    if (server === undefined) {
      server = {
        players: new Set(),
        pending: 0,
        host: null,
        process: null,
        starting: null,
        startedAt: null,
        timer: null,
        lastEnd: null,
        caps: { maxPlayers: 1, timeLimitSeconds: 5 },
      };
      this.#servers.set(pageId, server);
    }
    return server;
  }

  async #start(request: JoinRequest, server: Server): Promise<GameHost> {
    let host: GameHost;
    try {
      host = await request.host();
    } catch (error) {
      if (error instanceof JoinRefused) throw error;
      throw new JoinRefused(
        503,
        error instanceof Error ? error.message : 'The game server’s machine is not available.',
      );
    }
    const { port, command } = request.settings;
    if (await host.listening(port)) {
      await host.release();
      throw new JoinRefused(503, 'Something else already listens on the game server’s port in the sandbox.');
    }
    // The sandbox's own cap is past the hub's timer: the timer kills the server first; the cap is the backstop.
    const process = host.start(request.pageId, command, port, server.caps.timeLimitSeconds + 60);
    if (!(await host.waitListening(port, START_TIMEOUT_MS, process.done))) {
      await process.stop();
      await host.release();
      server.lastEnd = 'failed';
      this.ends.push({ pageId: request.pageId, end: 'failed' });
      throw new JoinRefused(503, 'The game server did not start listening on its port.');
    }
    server.host = host;
    server.process = process;
    server.startedAt = this.#now();
    server.timer = setTimeout(() => {
      void this.#stop(request.pageId, 'time-cap');
    }, this.timeCapMs(server.caps));
    void process.done.then(() => {
      // It ended on its own (crashed, or was killed by the runner's backstop): its players go too.
      if (server.process === process) void this.#stop(request.pageId, 'exited');
    });
    return host;
  }

  #leave(pageId: string, socket: Duplex): void {
    const server = this.#servers.get(pageId);
    if (!server?.players.delete(socket)) return;
    if (server.players.size === 0 && server.pending === 0 && this.stopsWhenEmpty())
      void this.#stop(pageId, 'last-leave');
  }

  async #stop(pageId: string, end: MultiplayerEnd): Promise<void> {
    const server = this.#servers.get(pageId);
    if (server === undefined) return;
    const process = server.process;
    const host = server.host;
    if (server.timer !== null) clearTimeout(server.timer);
    server.timer = null;
    server.process = null;
    server.host = null;
    server.startedAt = null;
    const players = [...server.players];
    server.players.clear();
    for (const player of players) player.destroy();
    if (process === null) return;
    server.lastEnd = end;
    this.ends.push({ pageId, end });
    await process.stop();
    if (host !== null && this.releasesWhenStopped()) await host.release().catch(() => undefined);
  }
}
