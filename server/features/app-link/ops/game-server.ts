/**
 * P.10, the app's half (cc354): a Game HUB test run at the hub that uses this linked app gets the project's own game
 * server here, and every player's socket is carried over the link (the wire: packages/sdk/src/hub/app-link/
 * game-server.ts; the contract: docs/architecture/app-link.md § Test-run game servers).
 *
 *  - `testRun.gameServer.open` checks before anything runs: the project is here, not hidden from the hub, and the
 *    person's own (a local-org project, or a personal one of the local person); this machine's ceiling is not None;
 *    it has the network-`none` sandbox; one of the project's pages names a game server (command and port). Nothing
 *    starts at open.
 *  - Each `gameServer.connect` takes a player slot through A2c.4's GameServers (../../previews/multiplayer.ts): the
 *    first player starts the server in a fresh bubblewrap namespace (../../previews/game-host.ts `sandboxGameHost`),
 *    the last one leaving stops it, a join past the cap is refused 503, the time cap kills it. One GameServers per
 *    run, so a run's caps and ends are its own.
 *  - `testRun.gameServer.close` stops the server (its namespace killed, so its whole process tree), disconnects every
 *    player and waits until its port is free; the run is forgotten.
 *  - When the link drops every player connection ends (the server then stops with its last player); the runs stay
 *    open for the hub to reconnect players. When the app closes, every server stops (`shutdown`, and bubblewrap's
 *    die-with-parent if the app is killed).
 *
 * `gameServerSeams` holds the two rules the proof weakens one at a time (its mutants): the owner check, and the
 * GameServers a run uses (a mutant widens its caps).
 */
import { homedir } from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import * as z from 'zod';
import {
  checkGameServerFrame,
  gameServerBytes,
  gameServerChunks,
  isAppLinkGameServerOp,
  type AppLinkGameServerClosed,
  type AppLinkGameServerDownFrame,
  type AppLinkGameServerState,
  type AppLinkGameServerUpItem,
  type AppLinkGameCloseReason,
  type AppLinkJson,
  type AppLinkUpItem,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { MultiplayerSettings } from '../../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../../core/auth/principal.ts';
import { databaseTarget } from '../../../core/config.ts';
import type { AppServices } from '../../../core/module.ts';
import { hostFingerprint } from '../../machines/pairing.ts';
import { ceilingOf } from '../../machines/repo.ts';
import type { EffectiveLevel } from '../../machines/rules.ts';
import { sandboxGameHost, type GameHost, type LocalGameSandbox } from '../../previews/game-host.ts';
import { GameServers, JoinRefused, MAX_PLAYERS, MAX_SECONDS } from '../../previews/multiplayer.ts';
import { argvOf, previewsDb } from '../../previews/repo.ts';
import { folderOfProject } from '../../project-folders/folder.ts';
import { sandboxChoice } from '../../sessions/local-sandbox.ts';
import { projectsRoot } from '../../storage/module.ts';
import { assertVisible, refuse, RemoteRefusal } from '../remote.ts';
import { perLink } from '../per-link.ts';
import { LINK_ROW_ID } from '../repo.ts';

const id = z.string().regex(/^[\w.:-]{1,128}$/);

const requestSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('testRun.gameServer.open'),
    runId: id,
    projectId: z.string().min(1).max(200),
    maxPlayers: z.number().int().min(1).max(MAX_PLAYERS),
    timeLimitSeconds: z.number().int().min(1).max(MAX_SECONDS).optional(),
    pageId: z.string().min(1).max(200).optional(),
  }),
  z.object({ op: z.literal('testRun.gameServer.state'), runId: id }),
  z.object({ op: z.literal('testRun.gameServer.close'), runId: id }),
]);

/** What the proof's mutants weaken; reset after each. */
export const gameServerSeams = {
  /** False skips "the project is the person's own" (the mutant `owner check skipped`). */
  ownerCheck: (): boolean => true,
  /** The game servers a run uses (the mutant `cap ignored` hands one that widens the caps). */
  servers: (now: () => Date): GameServers => new GameServers(now),
  /** Where a run's server starts (the proof wraps it to learn the loopback port it is reached on). */
  host: (sandbox: LocalGameSandbox): GameHost => sandboxGameHost(sandbox),
};
const SEAM_DEFAULTS = { ...gameServerSeams };
export function resetGameServerSeams(): void {
  Object.assign(gameServerSeams, SEAM_DEFAULTS);
}

/** At most this many items in one batch up (each data item is under 90 KB of JSON: well under the 4 MiB batch). */
const MAX_ITEMS_PER_BATCH = 32;

interface Run {
  readonly runId: string;
  readonly projectId: string;
  readonly pageId: string;
  readonly settings: MultiplayerSettings;
  readonly sandbox: LocalGameSandbox;
  readonly servers: GameServers;
}

interface Connection {
  readonly runId: string;
  socket: Duplex | null;
  inSeq: number;
  outSeq: number;
  ended: boolean;
}

type Send = (items: readonly AppLinkUpItem[]) => Promise<unknown>;

/** The key one run's server has inside its GameServers. */
const serverKey = (runId: string): string => `run:${runId}`;
const connectionKey = (runId: string, connectionId: string): string => `${runId}\u0000${connectionId}`;

/** This machine's own ceiling (its machine row when it is paired here, else the default: Sandbox). */
async function ownCeiling(services: AppServices): Promise<EffectiveLevel> {
  try {
    const row = await services.db
      .$extendTables<{ machines: { fingerprint: string; ceiling: string; revoked_at: Date | null } }>()
      .selectFrom('machines')
      .select(['ceiling'])
      .where('fingerprint', '=', hostFingerprint())
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return row === undefined ? 'sandbox' : ceilingOf(row.ceiling);
  } catch {
    // No machines table in this build: the default.
    return 'sandbox';
  }
}

/** Whether the project is the local person's own (their organisation's or their personal one). */
async function isOwnProject(services: AppServices, projectId: string): Promise<boolean | null> {
  const row = await services.db
    .$extendTables<{
      code_projects: { id: string; scope: string; org_id: string | null; owner_id: string | null };
    }>()
    .selectFrom('code_projects')
    .select(['scope', 'org_id', 'owner_id'])
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) return null;
  return (
    (row.scope === 'org' && row.org_id === LOCAL_ORG_ID) || (row.scope === 'personal' && row.owner_id === LOCAL_USER_ID)
  );
}

/** The game server a page of the project names (the one asked for, or the most recently changed). */
async function gameServerOf(
  services: AppServices,
  projectId: string,
  pageId: string | undefined,
): Promise<{ readonly pageId: string; readonly settings: MultiplayerSettings } | null> {
  const rows = await previewsDb(services.db)
    .selectFrom('preview_pages')
    .select(['id', 'mp_command', 'mp_port', 'mp_max_players', 'mp_time_seconds'])
    .where('project_id', '=', projectId)
    .where('mp_command', 'is not', null)
    .$if(pageId !== undefined, (query) => query.where('id', '=', pageId ?? ''))
    .orderBy('updated_at', 'desc')
    .execute();
  for (const row of rows) {
    const command = argvOf(row.mp_command);
    if (command === null || row.mp_port === null || row.mp_max_players === null || row.mp_time_seconds === null)
      continue;
    return {
      pageId: row.id,
      settings: {
        command,
        port: row.mp_port,
        maxPlayers: row.mp_max_players,
        timeLimitSeconds: row.mp_time_seconds,
        machine: null,
      },
    };
  }
  return null;
}

/** What the server may not see: the person's home, this app's data, and every other project. */
function hiddenFrom(services: AppServices, root: string): string[] {
  const target = databaseTarget(services.config);
  return [
    homedir(),
    root,
    path.resolve(services.config.STORAGE_LOCAL_DIR),
    ...(!target.url.includes(':memory:') ? [path.dirname(path.resolve(target.url))] : []),
    ...(services.config.LOCAL_VAULT_DIR === undefined ? [] : [path.resolve(services.config.LOCAL_VAULT_DIR)]),
  ];
}

export class GameServerLink {
  readonly #services: AppServices;
  readonly #runs = new Map<string, Run>();
  readonly #connections = new Map<string, Connection>();
  readonly #queue: AppLinkUpItem[] = [];
  #send: Send | null = null;
  #flushing: Promise<void> | null = null;

  constructor(services: AppServices) {
    this.#services = services;
  }

  /** The runs held now (the proof reads it). */
  get runs(): readonly string[] {
    return [...this.#runs.keys()];
  }

  /** The link's sender while the stream is open; null when it drops (every player connection ends). */
  connect(send: Send | null): void {
    this.#send = send;
    if (send !== null) return;
    this.#queue.length = 0;
    for (const [key, connection] of [...this.#connections]) {
      connection.ended = true;
      this.#connections.delete(key);
      connection.socket?.destroy();
    }
  }

  /** The app is closing: every server stops. */
  async shutdown(): Promise<void> {
    this.connect(null);
    const runs = [...this.#runs.values()];
    this.#runs.clear();
    await Promise.all(runs.map((run) => run.servers.stopAll()));
  }

  // ── the request ops ──

  async open(input: {
    readonly runId: string;
    readonly projectId: string;
    readonly maxPlayers: number;
    readonly timeLimitSeconds?: number;
    readonly pageId?: string;
  }): Promise<AppLinkGameServerState> {
    const held = this.#runs.get(input.runId);
    if (held !== undefined) {
      if (held.projectId !== input.projectId) throw refuse('run-conflict', 'that run is open for another project');
      return this.#state(held);
    }
    await assertVisible(this.#services, [input.projectId]);
    const own = await isOwnProject(this.#services, input.projectId);
    if (own === null) throw refuse('not_found', 'no such project');
    if (!own && gameServerSeams.ownerCheck()) throw refuse('not_found', 'no such project');
    if ((await ownCeiling(this.#services)) === 'none')
      throw refuse('ceiling', 'this machine’s ceiling is None: nothing runs here for the hub');
    const choice = await sandboxChoice(this.#services.config.LOCAL_SANDBOX);
    if (choice.kind !== 'sandboxed')
      throw refuse(
        'no-sandbox',
        choice.reason === 'off'
          ? 'the sandbox is switched off on this machine (LOCAL_SANDBOX=off); a game server runs only in it'
          : 'this machine has no sandbox (bubblewrap) for a game server',
      );
    const server = await gameServerOf(this.#services, input.projectId, input.pageId);
    if (server === null) throw refuse('no-game-server', 'none of the project’s pages has a game server set');
    const folder = await folderOfProject(this.#services, input.projectId);
    if (folder === null) throw refuse('not_found', 'no such project');
    const settings: MultiplayerSettings = {
      ...server.settings,
      maxPlayers: Math.min(input.maxPlayers, server.settings.maxPlayers),
      timeLimitSeconds: Math.min(
        input.timeLimitSeconds ?? server.settings.timeLimitSeconds,
        server.settings.timeLimitSeconds,
      ),
    };
    const run: Run = {
      runId: input.runId,
      projectId: input.projectId,
      pageId: server.pageId,
      settings,
      sandbox: {
        tool: choice.tool,
        folder,
        hidden: hiddenFrom(this.#services, await projectsRoot(this.#services)),
      },
      servers: gameServerSeams.servers(this.#services.now),
    };
    this.#runs.set(run.runId, run);
    return this.#state(run);
  }

  state(runId: string): AppLinkGameServerState {
    const run = this.#runs.get(runId);
    if (run === undefined) throw refuse('unknown-run', 'no such run here');
    return this.#state(run);
  }

  async close(runId: string): Promise<AppLinkGameServerClosed> {
    const run = this.#runs.get(runId);
    if (run === undefined) return { runId, closed: false };
    this.#runs.delete(runId);
    // The players hear `stopped` from their sockets closing (the server is no longer running then).
    await run.servers.stopAll();
    return { runId, closed: true };
  }

  #state(run: Run): AppLinkGameServerState {
    const state = run.servers.state(serverKey(run.runId), run.settings, 'people');
    return {
      runId: run.runId,
      projectId: run.projectId,
      pageId: run.pageId,
      running: state.running,
      players: state.players,
      maxPlayers: state.maxPlayers,
      timeLimitSeconds: state.timeLimitSeconds,
      startedAt: state.startedAt,
      lastEnd: state.lastEnd,
    };
  }

  // ── the player sockets ──

  onFrame(frame: AppLinkGameServerDownFrame): void {
    const key = connectionKey(frame.runId, frame.connectionId);
    const connection = this.#connections.get(key);
    if (frame.type === 'gameServer.connect') {
      if (connection !== undefined) {
        this.#end(key, connection, 'protocol');
        return;
      }
      void this.#join(frame.runId, frame.connectionId);
      return;
    }
    if (connection === undefined) return; // already ended here: the hub hears (or heard) why
    if (frame.type === 'gameServer.close') {
      connection.ended = true;
      this.#connections.delete(key);
      connection.socket?.destroy();
      return;
    }
    const check = checkGameServerFrame(frame, connection.inSeq);
    if (!check.ok || connection.socket === null) {
      this.#end(key, connection, 'protocol');
      return;
    }
    connection.inSeq = frame.seq;
    connection.socket.write(gameServerBytes(frame.data));
  }

  async #join(runId: string, connectionId: string): Promise<void> {
    const refused = (httpStatus: number, reason: string): void => {
      this.#enqueue({ type: 'gameServer.connection', runId, connectionId, status: 'refused', httpStatus, reason });
    };
    const run = this.#runs.get(runId);
    if (run === undefined) {
      refused(404, 'no such run here');
      return;
    }
    const key = connectionKey(runId, connectionId);
    const connection: Connection = { runId, socket: null, inSeq: 0, outSeq: 0, ended: false };
    this.#connections.set(key, connection);
    const slot = serverKey(runId);
    let socket: Duplex;
    try {
      const host = await run.servers.join({
        pageId: slot,
        settings: run.settings,
        mode: 'people',
        host: () => Promise.resolve(gameServerSeams.host(run.sandbox)),
      });
      socket = await host.connect(run.settings.port).catch((error: unknown) => {
        run.servers.abandon(slot);
        throw error;
      });
    } catch (error) {
      this.#connections.delete(key);
      if (error instanceof JoinRefused) refused(error.status, error.message);
      else refused(503, error instanceof Error ? error.message : 'the game server is not available');
      return;
    }
    if (connection.ended || this.#connections.get(key) !== connection) {
      // The player left (or the link dropped) while the server started.
      run.servers.joined(slot, socket);
      socket.destroy();
      return;
    }
    run.servers.joined(slot, socket);
    connection.socket = socket;
    this.#enqueue({ type: 'gameServer.connection', runId, connectionId, status: 'open' });
    socket.on('data', (chunk: Buffer) => {
      if (connection.ended) return;
      for (const data of gameServerChunks(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))) {
        connection.outSeq += 1;
        this.#enqueue({ type: 'gameServer.data', runId, connectionId, seq: connection.outSeq, data });
      }
    });
    socket.on('error', () => undefined);
    socket.once('close', () => {
      if (connection.ended || this.#connections.get(key) !== connection) return;
      connection.ended = true;
      this.#connections.delete(key);
      const running = run.servers.state(slot, run.settings, 'people').running && this.#runs.get(runId) === run;
      this.#enqueue({ type: 'gameServer.close', runId, connectionId, reason: running ? 'server' : 'stopped' });
    });
  }

  #end(key: string, connection: Connection, reason: AppLinkGameCloseReason): void {
    if (connection.ended) return;
    connection.ended = true;
    this.#connections.delete(key);
    const [runId = '', connectionId = ''] = key.split('\u0000');
    this.#enqueue({ type: 'gameServer.close', runId, connectionId, reason });
    connection.socket?.destroy();
  }

  #enqueue(item: AppLinkGameServerUpItem): void {
    if (this.#send === null) return;
    this.#queue.push(item);
    this.#flush();
  }

  /** Sends what is queued, in order, a batch at a time (items queued meanwhile ride the next batch). */
  #flush(): void {
    if (this.#flushing !== null) return;
    this.#flushing = (async () => {
      while (this.#queue.length > 0 && this.#send !== null) {
        const items = this.#queue.splice(0, MAX_ITEMS_PER_BATCH);
        try {
          await this.#send(items);
        } catch (error) {
          this.#services.log.warn({ err: error }, 'app-link: a game-server batch did not go up');
        }
      }
    })().finally(() => {
      this.#flushing = null;
      if (this.#queue.length > 0 && this.#send !== null) this.#flush();
    });
  }
}

const LINKS = perLink((services) => new GameServerLink(services));

/** The game servers of the link `linkId` (accounts phase 4b: each hub's runs are its own; the first link's by default). */
export function gameServerLinkFor(services: AppServices, linkId: string = LINK_ROW_ID): GameServerLink {
  return LINKS.of(services, linkId);
}

/** Every link's game servers (the app closing stops them all). */
export const gameServerLinksOf = (services: AppServices): readonly GameServerLink[] => LINKS.all(services);

/** The link was unlinked: its runs stop. */
export async function dropGameServers(services: AppServices, linkId: string): Promise<void> {
  await LINKS.drop(services, linkId)?.shutdown();
}

/** The reply for a request frame that is one of the game-server ops; null for any other op. */
export async function answerGameServerOp(
  services: AppServices,
  frame: { readonly requestId: string; readonly request: unknown },
  linkId: string = LINK_ROW_ID,
): Promise<AppLinkUpItem | null> {
  const op = (frame.request as { op?: unknown } | null)?.op;
  if (typeof op !== 'string' || !isAppLinkGameServerOp(op)) return null;
  const { requestId } = frame;
  const parsed = requestSchema.safeParse(frame.request);
  if (!parsed.success)
    return {
      type: 'reply',
      requestId,
      ok: false,
      error: { code: 'invalid', message: parsed.error.issues[0]?.message ?? 'the request is malformed' },
    };
  const link = gameServerLinkFor(services, linkId);
  try {
    const request = parsed.data;
    const result =
      request.op === 'testRun.gameServer.open'
        ? await link.open({
            runId: request.runId,
            projectId: request.projectId,
            maxPlayers: request.maxPlayers,
            ...(request.timeLimitSeconds === undefined ? {} : { timeLimitSeconds: request.timeLimitSeconds }),
            ...(request.pageId === undefined ? {} : { pageId: request.pageId }),
          })
        : request.op === 'testRun.gameServer.state'
          ? link.state(request.runId)
          : await link.close(request.runId);
    return { type: 'reply', requestId, ok: true, result: result as unknown as AppLinkJson };
  } catch (error) {
    if (error instanceof RemoteRefusal) return { type: 'reply', requestId, ok: false, error: error.body };
    services.log.warn({ err: error, op }, 'app-link: a game-server request failed');
    return {
      type: 'reply',
      requestId,
      ok: false,
      error: { code: 'failed', message: error instanceof Error ? error.message : 'the request failed' },
    };
  }
}
