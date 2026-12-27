/**
 * A stand-in hub for verify-app-link: a real HTTP server on loopback speaking hub API 2.0 with the SDK's own hub-side
 * rules (createAppLinkVerifier, AppLinkSequencer, AppLinkRowLedger), the way AutoHUB's plugin (lane ah91) does.
 * It records what it saw (every batch, every row id as received, every refusal) so a test can tell "delivered at
 * least once" from "kept once", and it can misbehave on purpose: drop the stream, go silent, lose a receipt, restart
 * on the same port, answer as a 1.x hub.
 *
 * Hub API 2.1 (verify-app-link-remote): `ask` sends any remote op; `events` items are kept per subscription through
 * the SDK's own `AppLinkEventLog` (duplicates and seq gaps recorded), and `events.ended` items are kept by id.
 *
 * L.20 (verify-local-hub-machines): `offerMachines` sends the fleet agents down (`hubMachines`, again on every new
 * stream), `leasePolicy` decides each `lease.open` the way the plugin's P.24 gate does, and the relayed `toolHost`
 * frames of a GRANTED lease are checked (`checkToolHostFrame`: order, size) and handed to `onToolHost`, where a test
 * plugs in the agent's end; frames of a lease it never granted are refused and recorded, never relayed. `lease.ssh`
 * (ah103's extension) is answered the way the plugin's book does: `unknown-lease` for a lease it never granted (or
 * closed), `needs-full` below Full, else whatever `onSsh` (the agent's SSH) says, as `lease.sshResult`.
 *
 * The app asking the hub (2.1, hub-reads.ts in the SDK), every call signed and verified like the rest: P.17's
 * `POST /app/memory/read` answers `memoryNotes` minus the categories in `deniedCategories` (the hub applies the
 * owner's DENYs itself), and P.5's job routes answer `jobs` and keep `jobLinks` (a link to an archived job refused
 * `job-archived`, an unknown one `job-not-permitted`); `memoryReads` and `jobCalls` record who asked (the install).
 *
 * 2.4 (verify-worker-tunnel): `workerTunnel.*` items of an accepted batch go to `onWorkerTunnelItem` (the hub's end of
 * the tunnels, ./worker-tunnel-hub.ts), and its frames go down with `sendFrame`.
 *
 * 2.12 (verify-hub-directory): `offerDirectory` sends the hub's directory down (`directory`, again on every stream).
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  APP_LINK_PATHS,
  AppLinkNonceStore,
  AppLinkRowLedger,
  AppLinkEventLog,
  AppLinkSequencer,
  agreedCapabilities,
  checkLeaseTermUpItem,
  isGameServerFrameType,
  isWorkerTunnelFrameType,
  checkToolHostFrame,
  appLinkCompatibility,
  createAppLinkVerifier,
  linkBodyDigest,
  linkPairingPayload,
  linkWithinWindow,
  verifyLinkSignature,
  type AppLinkBatch,
  type AppLinkCapability,
  type AppLinkDownFrame,
  type AppLinkGameServerUpItem,
  type AppLinkEvent,
  type AppLinkHubDirectoryFrame,
  type AppLinkHubInfo,
  type AppLinkHubMachine,
  type AppLinkLeaseClose,
  type AppLinkLeaseFrame,
  type AppLinkLeaseOpen,
  type AppLinkLeaseSsh,
  type AppLinkLeaseSshResultFrame,
  type AppLinkLeaseTermOpen,
  type AppLinkLeaseTermUpItem,
  type AppLinkTermEndReason,
  type AppLinkToolHostFrame,
  type AppLinkHubJob,
  type AppLinkHubRequest,
  type AppLinkMoveRequest,
  type AppLinkJson,
  type AppLinkPairRequest,
  type AppLinkProject,
  type AppLinkRow,
  type AppLinkUpItem,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';

export interface StandInHubOptions {
  readonly apiVersion?: string;
  readonly heartbeatMs?: number;
  readonly capabilities?: readonly AppLinkCapability[];
}

interface Install {
  readonly publicKey: string;
  readonly name: string;
}

export interface Refusal {
  readonly path: string;
  readonly code: string;
}

export class StandInHub {
  readonly base = '/api/plugins/acme';
  apiVersion: string;
  heartbeatMs: number;
  /** What it offers (a proof may change it, then drop the streams: the app's next handshake agrees the new set). */
  capabilities: readonly AppLinkCapability[];
  // What survives a restart (a hub's database):
  readonly codes = new Set<string>();
  readonly installs = new Map<string, Install>();
  readonly sequencer = new AppLinkSequencer();
  readonly ledger = new AppLinkRowLedger<AppLinkRow>();
  // What it saw:
  readonly batches: AppLinkBatch[] = [];
  readonly receivedRowIds: string[] = [];
  readonly refusals: Refusal[] = [];
  readonly streamsOpened: number[] = [];
  readonly unlinked: string[] = [];
  projects: readonly AppLinkProject[] | null = null;
  // 2.1, events up:
  readonly eventLog = new AppLinkEventLog();
  /** Every event kept per subscription, in the order received (resends dropped by the log). */
  readonly events = new Map<string, AppLinkEvent[]>();
  /** Every event id received per subscription, resends included. */
  readonly receivedEventIds = new Map<string, string[]>();
  readonly eventDuplicates: string[] = [];
  readonly eventGaps: (readonly [number, number])[] = [];
  readonly endedSubscriptions = new Map<string, string>();
  // Misbehaviour:
  /** The next batch with rows: the rows are KEPT, then the connection is cut before the receipt (a lost receipt). */
  loseNextReceipt = false;
  /** Stops sending heartbeats on open streams (a half-open link). */
  silent = false;
  // L.20, the agents and their leases:
  /** The agents offered to the app (sent on every stream after `hello`); null: none offered. */
  agents: readonly AppLinkHubMachine[] | null = null;
  /** 2.12: the hub's directory (sent on every stream after `hello`, like the agents); null: none sent. */
  directory: AppLinkHubDirectoryFrame | null = null;
  /** Decides a `lease.open` (the plugin's gate); by default every lease is refused. */
  leasePolicy: (open: AppLinkLeaseOpen) => AppLinkLeaseFrame = (open) => ({
    type: 'lease',
    leaseId: open.leaseId,
    status: 'refused',
    reason: 'no-policy',
  });
  readonly leaseOpens: AppLinkLeaseOpen[] = [];
  readonly leaseCloses: AppLinkLeaseClose[] = [];
  readonly grantedLeases = new Set<string>();
  /** The level each granted lease holds. */
  readonly leaseLevels = new Map<string, string>();
  /** Every `lease.ssh` received, with whether its lease was granted (open) when it arrived. */
  readonly sshItems: { readonly item: AppLinkLeaseSsh; readonly onOpenLease: boolean }[] = [];
  /** The agent's SSH: runs one command of a granted Full lease. */
  onSsh:
    ((item: AppLinkLeaseSsh) => Promise<Omit<AppLinkLeaseSshResultFrame, 'type' | 'leaseId' | 'requestId'>>) | null =
    null;
  /**
   * 2.9: `lease.sshOutput` frames sent for a `lease.ssh` before its answer (only when this hub agreed
   * `sshOutputStream`); `seq` defaults to its place in the list, 1-based.
   */
  sshStream: { readonly data: string; readonly seq?: number }[] | null = null;
  /** Relayed frames refused (an ungranted lease, out of order, too large), with why. */
  readonly relayRefusals: { readonly leaseId: string; readonly code: string }[] = [];
  /** How many tool-host frames went each way. */
  readonly relayed = { up: 0, down: 0 };
  /** The agent's end of a granted lease is started here (a test plugs a worker side in). */
  onGranted: ((open: AppLinkLeaseOpen, granted: AppLinkLeaseFrame) => void) | null = null;
  /** A relayed frame from the app for a granted lease, already checked. */
  onToolHost: ((frame: AppLinkToolHostFrame) => void) | null = null;
  onLeaseClosed: ((close: AppLinkLeaseClose) => void) | null = null;
  readonly #upSeq = new Map<string, number>();
  // 2.1, the app asking the hub:
  memoryNotes: readonly { id: string; text: string; kind: string; category: string | null }[] = [];
  deniedCategories: readonly string[] = [];
  /** Every memory read answered: the install that signed it and its query. */
  readonly memoryReads: { readonly installId: string; readonly query: string }[] = [];
  jobs: readonly AppLinkHubJob[] = [];
  /** The hub's own record of the links (its CuckJobLink), by app project. */
  readonly jobLinks = new Map<string, { readonly launchSiteJobId: string; readonly businessId: string }>();
  readonly jobCalls: { readonly installId: string; readonly path: string }[] = [];
  /**
   * Routes beyond 2.1 answered by a test's own handler (verify-app-link-transfers: the two moves, ./transfers-hub.ts),
   * called with a verified, signed request after every route above; true means it answered.
   */
  extraRoutes:
    | ((call: {
        readonly method: string;
        readonly path: string;
        readonly raw: Buffer;
        readonly installId: string;
        readonly response: ServerResponse;
      }) => Promise<boolean>)
    | null = null;

  #server: Server | null = null;
  #port = 0;
  readonly #sockets = new Set<Socket>();
  readonly #streams = new Set<ServerResponse>();
  readonly #waiting = new Map<string, (item: AppLinkUpItem) => void>();
  readonly #nonces = new AppLinkNonceStore();
  #beat: NodeJS.Timeout | undefined;

  constructor(options: StandInHubOptions = {}) {
    this.apiVersion = options.apiVersion ?? '2.0';
    this.heartbeatMs = options.heartbeatMs ?? 150;
    this.capabilities = options.capabilities ?? ['projects', 'rows', 'transfers', 'sessions'];
  }

  get url(): string {
    return `http://127.0.0.1:${String(this.#port)}${this.base}`;
  }

  get info(): AppLinkHubInfo {
    return { name: 'Stand-in Hub', version: '0.2.0', apiVersion: this.apiVersion, ownerName: 'Platform Admin' };
  }

  issueCode(): string {
    const code = `CODE-${randomUUID().slice(0, 8).toUpperCase()}`;
    this.codes.add(code);
    return code;
  }

  async start(port = 0): Promise<void> {
    const server = createServer((request, response) => {
      void this.#handle(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(500).end();
      });
    });
    server.on('connection', (socket) => {
      this.#sockets.add(socket);
      socket.on('close', () => this.#sockets.delete(socket));
    });
    await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
    this.#server = server;
    this.#port = (server.address() as AddressInfo).port;
    this.#beat = setInterval(() => {
      if (this.silent) return;
      for (const stream of this.#streams) this.#send(stream, { type: 'heartbeat', at: new Date().toISOString() });
    }, this.heartbeatMs);
  }

  /** Stops answering: every connection cut, the port closed (what it holds is kept). */
  async stop(): Promise<void> {
    clearInterval(this.#beat);
    this.#streams.clear();
    for (const socket of this.#sockets) socket.destroy();
    const server = this.#server;
    this.#server = null;
    if (server !== null)
      await new Promise<void>((done) =>
        server.close(() => {
          done();
        }),
      );
  }

  /** An AutoHUB deploy: down, then up again on the same port with the same books. */
  async restart(downMs = 0): Promise<void> {
    const port = this.#port;
    await this.stop();
    if (downMs > 0) await new Promise((done) => setTimeout(done, downMs));
    await this.start(port);
  }

  /** Cuts the open streams (and only them). */
  dropStreams(): void {
    for (const stream of this.#streams) stream.socket?.destroy();
    this.#streams.clear();
  }

  get openStreams(): number {
    return this.#streams.size;
  }

  /** Asks the app something over the stream; resolves with its reply. */
  ask(request: AppLinkHubRequest | AppLinkMoveRequest, timeoutMs = 5_000): Promise<AppLinkUpItem> {
    const requestId = randomUUID();
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(requestId);
        fail(new Error(`no reply to ${request.op}`));
      }, timeoutMs);
      this.#waiting.set(requestId, (item) => {
        clearTimeout(timer);
        done(item);
      });
      for (const stream of this.#streams) {
        this.#send(stream, {
          type: 'request',
          requestId,
          actor: { subject: 'p-1', displayName: 'Admin' },
          request: request as AppLinkHubRequest,
        });
      }
    });
  }

  /** L.20: offers these agents to the app (a replacement of the set), now and on every later stream. */
  offerMachines(machines: readonly AppLinkHubMachine[]): void {
    this.agents = machines;
    for (const stream of this.#streams)
      this.#send(stream, { type: 'hubMachines', machines, at: new Date().toISOString() });
  }

  /** 2.12: the hub's directory now (complete: a replacement), now and on every later stream. */
  offerDirectory(businesses: AppLinkHubDirectoryFrame['businesses']): void {
    const frame: AppLinkHubDirectoryFrame = { type: 'directory', businesses };
    this.directory = frame;
    for (const stream of this.#streams) this.#send(stream, frame);
  }

  /** L.20: one tool-host frame from the agent's end of a granted lease, down to the app. */
  sendToolHost(frame: AppLinkToolHostFrame): void {
    this.relayed.down += 1;
    for (const stream of this.#streams) this.#send(stream, frame);
  }

  /** L.20: the hub ends a lease (an opt-in withdrawn, a person revoked it). */
  closeLease(leaseId: string, reason: string): void {
    this.grantedLeases.delete(leaseId);
    this.leaseLevels.delete(leaseId);
    for (const [key, term] of this.#terms) {
      if (!key.startsWith(`${leaseId}\u0000`) || term.done) continue;
      term.done = true;
      term.pty?.close();
      const termId = key.slice(leaseId.length + 1);
      for (const stream of this.#streams)
        this.#send(stream, {
          type: 'lease.term.exit',
          leaseId,
          termId,
          exitCode: null,
          exitSignal: null,
          reason: 'lease-closed',
        });
    }
    for (const stream of this.#streams) this.#send(stream, { type: 'lease', leaseId, status: 'closed', reason });
  }

  #leaseItem(item: AppLinkUpItem): void {
    if (item.type === 'lease.open') {
      this.leaseOpens.push(item);
      const answer = this.leasePolicy(item);
      if (answer.status === 'granted') {
        this.grantedLeases.add(item.leaseId);
        this.leaseLevels.set(item.leaseId, answer.level);
      }
      for (const stream of this.#streams) this.#send(stream, answer);
      if (answer.status === 'granted') this.onGranted?.(item, answer);
    } else if (item.type === 'lease.close') {
      this.leaseCloses.push(item);
      this.grantedLeases.delete(item.leaseId);
      this.leaseLevels.delete(item.leaseId);
      this.onLeaseClosed?.(item);
    } else if (item.type === 'toolHost') {
      if (!this.grantedLeases.has(item.leaseId)) {
        this.relayRefusals.push({ leaseId: item.leaseId, code: 'not-granted' });
        return;
      }
      const check = checkToolHostFrame(item, this.#upSeq.get(item.leaseId) ?? 0);
      if (!check.ok) {
        this.relayRefusals.push({ leaseId: item.leaseId, code: check.code });
        return;
      }
      this.#upSeq.set(item.leaseId, item.seq);
      this.relayed.up += 1;
      this.onToolHost?.(item);
    } else if (item.type === 'lease.ssh') {
      const open = this.grantedLeases.has(item.leaseId);
      this.sshItems.push({ item, onOpenLease: open });
      void this.#ssh(item, open);
    }
  }

  async #ssh(item: AppLinkLeaseSsh, open: boolean): Promise<void> {
    const answer = (rest: Omit<AppLinkLeaseSshResultFrame, 'type' | 'leaseId' | 'requestId'>): void => {
      for (const stream of this.#streams)
        this.#send(stream, { type: 'lease.sshResult', leaseId: item.leaseId, requestId: item.requestId, ...rest });
    };
    if (!open) {
      answer({ ok: false, error: 'unknown-lease' });
      return;
    }
    if (this.leaseLevels.get(item.leaseId) !== 'full') {
      answer({ ok: false, error: 'needs-full' });
      return;
    }
    if (this.onSsh === null) {
      answer({ ok: false, error: 'no-ssh' });
      return;
    }
    try {
      const result = await this.onSsh(item);
      if (this.sshStream !== null && this.capabilities.includes('sshOutputStream'))
        this.sshStream.forEach((chunk, index) => {
          for (const stream of this.#streams)
            this.#send(stream, {
              type: 'lease.sshOutput',
              leaseId: item.leaseId,
              callId: item.requestId,
              stream: 'stdout',
              data: chunk.data,
              seq: chunk.seq ?? index + 1,
            });
        });
      answer(result);
    } catch (error) {
      answer({ ok: false, error: error instanceof Error ? error.message : 'failed' });
    }
  }

  /**
   * cc232: the agent's end of an interactive terminal (its SSH PTY) for a `lease.term.open` the hub accepted (a Full
   * lease it granted); null: the hub answers `no-ssh`. `io.output` sends the PTY's bytes down, `io.exit` ends it.
   */
  onTerminal:
    | ((
        open: AppLinkLeaseTermOpen,
        io: {
          readonly output: (bytes: Uint8Array) => void;
          readonly exit: (exitCode: number | null, exitSignal: string | null, reason: AppLinkTermEndReason) => void;
        },
      ) => {
        input(bytes: Uint8Array): void;
        resize(cols: number, rows: number): void;
        close(): void;
      })
    | null = null;
  /** Every terminal item received, and whether the hub refused it (a bad frame, an unknown terminal). */
  readonly termItems: { readonly item: AppLinkLeaseTermUpItem; readonly refused: string | null }[] = [];
  readonly #terms = new Map<
    string,
    {
      inSeq: number;
      outSeq: number;
      pty: { input(bytes: Uint8Array): void; resize(c: number, r: number): void; close(): void } | null;
      done: boolean;
    }
  >();

  #termItem(item: AppLinkLeaseTermUpItem): void {
    const key = `${item.leaseId}\u0000${item.termId}`;
    const term = this.#terms.get(key);
    const check = checkLeaseTermUpItem(item, term?.inSeq ?? 0);
    const send = (frame: AppLinkDownFrame): void => {
      for (const stream of this.#streams) this.#send(stream, frame);
    };
    const refuse = (reason: string): void => {
      this.termItems.push({ item, refused: reason });
    };
    if (!check.ok) {
      refuse(check.code);
      return;
    }
    if (item.type === 'lease.term.open') {
      const reason = !this.grantedLeases.has(item.leaseId)
        ? 'unknown-lease'
        : this.leaseLevels.get(item.leaseId) !== 'full'
          ? 'needs-full'
          : this.onTerminal === null
            ? 'no-ssh'
            : term !== undefined
              ? 'duplicate'
              : null;
      this.termItems.push({ item, refused: reason });
      if (reason !== null) {
        send({ type: 'lease.term', leaseId: item.leaseId, termId: item.termId, status: 'refused', reason });
        return;
      }
      const state = {
        inSeq: 0,
        outSeq: 0,
        pty: null as null | { input(b: Uint8Array): void; resize(c: number, r: number): void; close(): void },
        done: false,
      };
      this.#terms.set(key, state);
      send({ type: 'lease.term', leaseId: item.leaseId, termId: item.termId, status: 'opened' });
      state.pty =
        this.onTerminal?.(item, {
          output: (bytes) => {
            if (state.done) return;
            for (let at = 0; at < bytes.byteLength; at += 16 * 1024) {
              state.outSeq += 1;
              send({
                type: 'lease.term.output',
                leaseId: item.leaseId,
                termId: item.termId,
                seq: state.outSeq,
                data: Buffer.from(bytes.subarray(at, at + 16 * 1024)).toString('base64'),
              });
            }
          },
          exit: (exitCode, exitSignal, reason) => {
            if (state.done) return;
            state.done = true;
            send({ type: 'lease.term.exit', leaseId: item.leaseId, termId: item.termId, exitCode, exitSignal, reason });
          },
        }) ?? null;
      return;
    }
    if (term === undefined || term.done) {
      refuse('unknown-terminal');
      return;
    }
    this.termItems.push({ item, refused: null });
    if (item.type === 'lease.term.input') {
      term.inSeq = item.seq;
      term.pty?.input(new Uint8Array(Buffer.from(item.data, 'base64')));
    } else if (item.type === 'lease.term.resize') term.pty?.resize(item.cols, item.rows);
    else term.pty?.close();
  }

  /** P.10 (cc354): the app's `gameServer.*` items of an accepted batch (a test plugs the hub's relay in). */
  onGameServerItem: ((item: AppLinkGameServerUpItem) => void) | null = null;

  /** 2.4: the app's `workerTunnel.*` items of an accepted batch, unchecked (./worker-tunnel-hub.ts checks them). */
  onWorkerTunnelItem: ((item: unknown) => void) | null = null;

  /** P.10 (cc354): one frame down every open stream; false when the app has none open (it is offline). */
  sendFrame(frame: AppLinkDownFrame): boolean {
    if (this.#streams.size === 0) return false;
    for (const stream of this.#streams) this.#send(stream, frame);
    return true;
  }

  /** The hub ends the link (an admin revoked it). */
  sendUnlinked(): void {
    for (const stream of this.#streams) this.#send(stream, { type: 'unlinked', reason: 'revoked' });
  }

  #send(stream: ServerResponse, frame: AppLinkDownFrame): void {
    if (!stream.writableEnded) stream.write(`event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`);
  }

  #json(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }

  #refuse(response: ServerResponse, path: string, status: number, code: string, extra: object = {}): void {
    this.refusals.push({ path, code });
    this.#json(response, status, { error: { code, message: code, ...extra } });
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const text = raw.toString('utf8');
    const url = new URL(request.url ?? '/', 'http://hub');
    if (!url.pathname.startsWith(this.base)) {
      this.#json(response, 404, { error: { code: 'not_found', message: 'no such route' } });
      return;
    }
    const path = url.pathname.slice(this.base.length) + url.search;

    if (request.method === 'POST' && path === APP_LINK_PATHS.pair) {
      await this.#pair(response, path, JSON.parse(text) as AppLinkPairRequest);
      return;
    }

    const verify = createAppLinkVerifier({
      publicKeyOf: (installId) => Promise.resolve(this.installs.get(installId)?.publicKey ?? null),
      nonces: this.#nonces,
    });
    const header = (name: string) => {
      const value = request.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    const verdict = await verify({
      method: request.method ?? 'GET',
      path,
      header,
      body: raw.length === 0 ? null : raw,
    });
    if (!verdict.ok) {
      this.#refuse(response, path, verdict.code === 'unauthorized' ? 401 : 409, verdict.code);
      return;
    }
    const installId = verdict.installId;

    if (request.method === 'POST' && path === APP_LINK_PATHS.handshake) {
      const body = JSON.parse(text) as { app: { apiVersion: string }; capabilities: string[] };
      if (!appLinkCompatibility(body.app.apiVersion, this.apiVersion).ok) {
        this.#refuse(response, path, 409, 'incompatible');
        return;
      }
      this.#json(response, 200, {
        hub: this.info,
        capabilities: agreedCapabilities(this.capabilities, body.capabilities),
        heartbeatMs: this.heartbeatMs,
        lastSeq: this.sequencer.lastSeq(installId),
      });
      return;
    }
    if (request.method === 'GET' && path === APP_LINK_PATHS.stream) {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      response.flushHeaders();
      this.streamsOpened.push(Date.now());
      this.#streams.add(response);
      response.on('close', () => this.#streams.delete(response));
      this.#send(response, {
        type: 'hello',
        hub: this.info,
        heartbeatMs: this.heartbeatMs,
        capabilities: this.capabilities,
      });
      if (this.agents !== null)
        this.#send(response, { type: 'hubMachines', machines: this.agents, at: new Date().toISOString() });
      if (this.directory !== null) this.#send(response, this.directory);
      return;
    }
    if (request.method === 'POST' && path === APP_LINK_PATHS.batches) {
      const batch = JSON.parse(text) as AppLinkBatch;
      const decision = this.sequencer.accept(installId, batch.seq, await linkBodyDigest(raw));
      if (decision.status === 'out-of-order') {
        this.#refuse(response, path, 409, 'out-of-order', { lastSeq: decision.lastSeq });
        return;
      }
      const accepted: string[] = [];
      if (decision.status === 'accepted') {
        this.batches.push(batch);
        for (const item of batch.items) {
          if (item.type === 'reply') this.#waiting.get(item.requestId)?.(item);
          if (item.type === 'projects') this.projects = item.projects;
          if (item.type === 'events') {
            const seen = this.receivedEventIds.get(item.subscriptionId) ?? [];
            seen.push(...item.events.map((event) => event.id));
            this.receivedEventIds.set(item.subscriptionId, seen);
            const verdict = this.eventLog.accept(item.subscriptionId, item.events);
            const kept = this.events.get(item.subscriptionId) ?? [];
            kept.push(...verdict.fresh);
            this.events.set(item.subscriptionId, kept);
            this.eventDuplicates.push(...verdict.duplicates);
            this.eventGaps.push(...verdict.gaps);
          }
          if (item.type === 'events.ended') this.endedSubscriptions.set(item.subscriptionId, item.reason);
          if (
            item.type === 'lease.open' ||
            item.type === 'lease.close' ||
            item.type === 'toolHost' ||
            item.type === 'lease.ssh'
          )
            this.#leaseItem(item);
          if (
            item.type === 'lease.term.open' ||
            item.type === 'lease.term.input' ||
            item.type === 'lease.term.resize' ||
            item.type === 'lease.term.close'
          )
            this.#termItem(item);
          if (isGameServerFrameType(item.type)) this.onGameServerItem?.(item as AppLinkGameServerUpItem);
          if (isWorkerTunnelFrameType(item.type)) this.onWorkerTunnelItem?.(item);
          if (item.type === 'rows') {
            for (const row of item.rows) this.receivedRowIds.push(row.id);
            accepted.push(...this.ledger.keep(item.rows));
          }
        }
      }
      if (this.loseNextReceipt && accepted.length > 0) {
        this.loseNextReceipt = false;
        request.socket.destroy();
        return;
      }
      this.#json(response, 200, { seq: batch.seq, status: decision.status, acceptedRows: accepted });
      return;
    }
    if (request.method === 'POST' && path === APP_LINK_PATHS.memoryRead) {
      const body = JSON.parse(text) as { query?: unknown };
      const query = typeof body.query === 'string' ? body.query : '';
      this.memoryReads.push({ installId, query });
      this.#json(response, 200, {
        notes: this.memoryNotes.filter(
          (note) => note.category === null || !this.deniedCategories.includes(note.category),
        ),
        searched: 'the stand-in hub’s notes this app’s owner may see',
      });
      return;
    }
    // (`jobsFiles` is the plugin's file route, answered through `extraRoutes` with the transfers: ./transfers-hub.ts.)
    if (request.method === 'POST' && path.startsWith(APP_LINK_PATHS.jobs) && path !== APP_LINK_PATHS.jobsFiles) {
      this.#jobRoute(response, installId, path, JSON.parse(text === '' ? '{}' : text) as Record<string, unknown>);
      return;
    }
    if (request.method === 'POST' && path === APP_LINK_PATHS.unlink) {
      this.installs.delete(installId);
      this.sequencer.forget(installId);
      this.unlinked.push(installId);
      this.#json(response, 200, null);
      return;
    }
    if (
      this.extraRoutes !== null &&
      (await this.extraRoutes({ method: request.method ?? 'GET', path, raw, installId, response }))
    ) {
      return;
    }
    this.#json(response, 404, { error: { code: 'not_found', message: 'no such route' } });
  }

  /** P.5's job routes, as the plugin's appRoutes.ts answers them (the owner here may link to every listed job). */
  #jobRoute(response: ServerResponse, installId: string, path: string, body: Record<string, unknown>): void {
    this.jobCalls.push({ installId, path });
    const projectId = typeof body['projectId'] === 'string' ? body['projectId'] : '';
    if (path === APP_LINK_PATHS.jobs) {
      const search = typeof body['search'] === 'string' ? body['search'].toLowerCase() : '';
      this.#json(response, 200, {
        jobs: this.jobs.filter((job) => `${job.code} ${job.title}`.toLowerCase().includes(search)),
      });
      return;
    }
    if (path === APP_LINK_PATHS.jobsLink) {
      const job = this.jobs.find(
        (entry) => entry.id === body['launchSiteJobId'] && entry.businessId === body['businessId'],
      );
      if (job === undefined) {
        this.#refuse(response, path, 403, 'job-not-permitted');
        return;
      }
      if (job.archived) {
        this.#refuse(response, path, 409, 'job-archived');
        return;
      }
      if (!(this.projects ?? []).some((project) => project.id === projectId)) {
        this.#refuse(response, path, 409, 'app-project-not-found');
        return;
      }
      this.jobLinks.set(projectId, { launchSiteJobId: job.id, businessId: job.businessId });
      this.#json(response, 200, {
        projectId,
        launchSiteJobId: job.id,
        businessId: job.businessId,
        linkedAt: new Date().toISOString(),
      });
      return;
    }
    if (path === APP_LINK_PATHS.jobsOf) {
      const link = this.jobLinks.get(projectId);
      const job = this.jobs.find((entry) => entry.id === link?.launchSiteJobId);
      this.#json(
        response,
        200,
        link === undefined || job === undefined ? { linked: false } : { linked: true, frozen: job.archived, job },
      );
      return;
    }
    if (path === APP_LINK_PATHS.jobsUnlink) {
      this.#json(response, 200, { projectId, unlinked: this.jobLinks.delete(projectId) });
      return;
    }
    this.#json(response, 404, { error: { code: 'not_found', message: 'no such route' } });
  }

  async #pair(response: ServerResponse, path: string, body: AppLinkPairRequest): Promise<void> {
    const proofOk = await verifyLinkSignature(
      body.publicKey,
      linkPairingPayload(body.code, body.publicKey, body.app.name, body.timestamp),
      body.proof,
    );
    if (!proofOk || !linkWithinWindow(body.timestamp, Date.now())) {
      this.#refuse(response, path, 401, 'unauthorized');
      return;
    }
    if (!this.codes.delete(body.code)) {
      this.#refuse(response, path, 409, 'code-invalid');
      return;
    }
    const installId = `inst-${randomUUID()}`;
    this.installs.set(installId, { publicKey: body.publicKey, name: body.app.name });
    this.#json(response, 200, {
      installId,
      hub: this.info,
      capabilities: agreedCapabilities(this.capabilities, body.capabilities),
      heartbeatMs: this.heartbeatMs,
    });
  }

  /** Every row id the hub keeps (once each), in order. */
  get keptRowIds(): readonly string[] {
    return this.ledger.rows.map((row) => row.id);
  }

  /** A JSON view of a reply's result. */
  static resultOf(item: AppLinkUpItem): AppLinkJson | undefined {
    return item.type === 'reply' && item.ok ? item.result : undefined;
  }
}
