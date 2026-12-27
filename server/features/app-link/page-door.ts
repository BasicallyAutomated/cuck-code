/**
 * The page door (hub API 2.8, capability `hostedUi`; packages/sdk/src/hub/app-link/hosted-ui.ts): this app's own web
 * UI shown inside AutoHUB reaches the engine through it. The hub serves the UI's files from its plugin package and
 * carries only the UI's data, as plain HTTP/1.1 inside PAGE tunnels (`workerTunnel.*` frames with `kind: 'page'`,
 * opened by the hub; ../machines/hub-tunnel.ts turns them into Duplexes). The link is the authenticated transport.
 *
 *  - It NEVER listens. Each page tunnel is handed to a non-listening `http.Server` as a connection (like the tunnel
 *    door, ../machines/tunnel-door.ts, without TLS: the link already is the secure road).
 *  - It serves `/v1/*` and the realtime upgrade (`/v1/realtime`), through the LAN page's own forwarders
 *    (../../core/lan/forward.ts) with the launch token the gateway adds (../../core/lan/gateway.ts). It refuses the
 *    engine's control routes (`/v1/lan…`), the link's own routes (`/v1/app-link…`), the page files (everything else
 *    outside `/v1`), and any path a proxy could read two ways (`hostedUiRefusal`), before a byte reaches the engine.
 *  - (2.10, `hostedPreviews`) A GET or HEAD of a preview's CAPABILITY path (`/pf/`, `/pv/`, `/p/` + id + `c` + cap,
 *    `hostedPreviewRefusal`) goes to the engine as the LAN page's preview origin sends it (../../core/lan/preview.ts):
 *    WITHOUT the launch token and WITHOUT the press key, the browser's credentials dropped, so the capability in the
 *    path is the only key and the engine's preview routes answer it under their own sandbox headers. The hub serves
 *    the answer under its sandbox policy, at an opaque origin. A write (the storage shim's save) is refused there.
 *  - It names WHO each request is (accounts phase 4a, 2026-12-04; `PageDoorOptions.identity`, ./page-identity.ts),
 *    on every request and realtime upgrade, as the LAN page names its signed-in person (`forwardedPerson`, with this
 *    process's mark). From link 2.11 the hub vouches for the page's viewer on the tunnel's `open` (`TunnelTag.viewer`):
 *    the app person that hub person is mapped to; a mapped person who is disabled is refused here (401, the LAN page's
 *    `password-required`); a hub person mapped to nobody yet is named as a hub VIEWER (`forwardedHubViewer`) and reaches
 *    only the welcome (`HUB_VIEWER_PATHS`): anything else is refused here (401 `hub-welcome-required`), and the engine
 *    refuses them on its own too. Before 2.11 (or with no viewer) the hub admits only the link's owner, so the page is
 *    the person who paired the link, else the first person.
 *  - The PRESS key (../../core/auth/person-press.ts; decided 2026-11-24) goes with the request only when the
 *    identity says so: before 2.11 the hub admits a page tunnel only for the hub person who owns this link, never while
 *    impersonating, so Approve and Publish inside the hosted app are the owner's (anyone who holds that hub session can
 *    therefore press here too; that is the decision's price, said where the setting is).
 *    From 2.11 other hub people reach the page: only the link's owner keeps the press, nobody else gets it.
 *  - Headers from inside the tunnel are untrusted: `cookie`, `authorization`, `origin`, `x-cuck-*` and
 *    `x-forwarded*` are dropped as on the LAN, but `x-cuck-account` (the organisation the device chose: it grants
 *    nothing, the engine honours it only for a member; accounts phase 2d); the engine's `Set-Cookie` never goes back.
 *    Each hub person counts as an address of its own at the engine (`pageClientAddress`: the viewer's id from 2.11,
 *    else the open's advisory `agentId`), never 127.0.0.1.
 *  - JSON answers go back compressed when the hub asks (`accept-encoding`); an event stream never is, and it is written
 *    on as the engine writes it (SSE turns flush chunk by chunk).
 *  - It keeps the timeout a listener would: a connection waiting for its next request ends after the tunnel's idle
 *    time (the hub's plugin keeps its connections alive between calls). A request in flight is not timed here (an
 *    event stream may be quiet for a while; the hub bounds a silent tunnel itself), and an upgraded realtime socket is
 *    governed by its own heartbeat (every 25 s) from there.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import {
  HOSTED_UI_REFUSALS,
  hostedPreviewRefusal,
  hostedUiRefusal,
  hostedUiUpgradeRefusal,
} from '../../../packages/sdk/src/hub/app-link/hosted-ui.ts';
import { APP_LINK_WORKER_TUNNEL_IDLE_MS } from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import { personPressHeaders } from '../../core/auth/person-press.ts';
import {
  crossesForwarder,
  forwardedFor,
  forwardedHubViewer,
  forwardedPerson,
  type ForwardedHubViewer,
} from '../../core/http/client-ip.ts';
import { forwardHttp, forwardUpgrade, refuseUpgrade } from '../../core/lan/forward.ts';
import type { TunnelTag } from '../machines/tunnel-door.ts';

const SECURITY_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } as const;

/**
 * Who a page request is (accounts phase 4a; the header): what the door names to the engine.
 *  - `person`: an app person (`userId`; null names nobody, so the engine answers as its first person: the door's way
 *    before 2.11, kept for a door given no `identity`), with the press key when `press`;
 *  - `viewer`: a hub person mapped to nobody yet: the welcome only;
 *  - `refused`: answered here (401), never forwarded: a mapped person who is disabled, or no way to say who it is.
 */
export type PageIdentity =
  | { readonly kind: 'person'; readonly userId: string | null; readonly press: boolean }
  | { readonly kind: 'viewer'; readonly viewer: ForwardedHubViewer }
  | { readonly kind: 'refused' };

/** What a hub viewer may reach (exact paths): the welcome, and the engine's anonymous status. */
export const HUB_VIEWER_PATHS: ReadonlySet<string> = new Set(['/v1/auth/hub-welcome', '/v1/status']);

/** The LAN page's answer to a sign-in that no longer counts (a disabled person): the app reads it as signed out. */
const SIGNED_OUT = { status: 401, error: 'password-required' } as const;
/** A hub viewer anywhere but the welcome. */
const WELCOME_ONLY = { status: 401, error: 'hub-welcome-required' } as const;

/** A door given no `identity`: today's page without a viewer; with one, nobody can say who it is, so refused. */
const withoutIdentity = (tag: TunnelTag): Promise<PageIdentity> =>
  Promise.resolve(tag.viewer === undefined ? { kind: 'person', userId: null, press: true } : { kind: 'refused' });

/** The address a hub person's page requests count as at the engine: an IPv6 ULA of its own. */
export function pageClientAddress(person: string): string {
  const hash = createHash('sha256').update(`cuck-hub-page\n${person}`).digest();
  const bytes = Buffer.concat([Buffer.from([0xfd]), hash.subarray(0, 15)]);
  const groups: string[] = [];
  for (let at = 0; at < 16; at += 2) groups.push(bytes.readUInt16BE(at).toString(16));
  return groups.join(':');
}

export interface PageDoorOptions {
  /** The engine's loopback origin (`http://127.0.0.1:port`); null: not serving yet (every request answers 503). */
  readonly engineUrl: () => string | null;
  /** The engine's launch token, added to every forwarded request (the page never sees it). */
  readonly engineToken: string;
  /**
   * Who each request of a tunnel is, asked per request (a person linked at the welcome is that person from their next
   * request on): ./page-identity.ts in the app. Absent (the door on its own, in its tests): a tunnel without a viewer
   * is the page as before 2.11 (nobody named, the press); a tunnel with one is refused.
   */
  readonly identity?: (tag: TunnelTag) => Promise<PageIdentity>;
  readonly log?: { debug(details: object, message: string): void };
  /** Its idle time (the proof shortens it). */
  readonly idleMs?: number;
}

export interface PageDoor {
  /** Serves one page tunnel: plain HTTP/1.1 over `stream`, `/v1` only. */
  accept(stream: Duplex, tag: TunnelTag): void;
  /** Ends every page connection (their streams are destroyed); with a link id, only that link's (accounts phase 4b). */
  closeAll(linkId?: string): void;
  /** Page connections open now. */
  readonly open: number;
}

const TAGS = new WeakMap<object, TunnelTag>();

function answer(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...SECURITY_HEADERS });
  res.end(JSON.stringify({ error }));
}

function refuse(res: ServerResponse, refusal: keyof typeof HOSTED_UI_REFUSALS): void {
  const { status, error } = HOSTED_UI_REFUSALS[refusal];
  answer(res, status, error);
}

/** The first hub link's id (./repo.ts › LINK_ROW_ID): a tag that names none came through it. */
const FIRST_LINK = 'link';

/**
 * The address a tunnel's requests count as: its viewer's (2.11, vouched for), else the open's advisory agent's; on a
 * link other than the first, with its link (two hubs' ids are two people's).
 */
const addressOf = (tag: TunnelTag | undefined): string => {
  const who = tag?.viewer?.subject ?? tag?.agentId ?? 'hub';
  return pageClientAddress((tag?.linkId ?? FIRST_LINK) === FIRST_LINK ? who : `${tag?.linkId ?? ''}\n${who}`);
};

/** A request target's path, without its query (the target already passed `hostedUiRefusal`). */
const pathOfTarget = (target: string): string => {
  const query = target.indexOf('?');
  return query === -1 ? target : target.slice(0, query);
};

export function createPageDoor(options: PageDoorOptions): PageDoor {
  const idleMs = options.idleMs ?? APP_LINK_WORKER_TUNNEL_IDLE_MS;
  const sockets = new Set<Duplex>();

  /** Who the request on `socket` is; refused when that cannot be said (no tag, or the lookup failed). */
  const identityOf = async (socket: unknown): Promise<PageIdentity> => {
    const tag = typeof socket === 'object' && socket !== null ? TAGS.get(socket) : undefined;
    if (tag === undefined) return { kind: 'refused' };
    try {
      return await (options.identity ?? withoutIdentity)(tag);
    } catch (error) {
      options.log?.debug({ tunnelId: tag.tunnelId, err: (error as Error).message }, 'app-link: no page identity');
      return { kind: 'refused' };
    }
  };

  /**
   * What the engine is sent: the gateway's rule (untrusted headers dropped but the organisation the device chose,
   * `x-cuck-account`, which grants nothing; the launch token), then who it is (`identity`: a person, with the press key
   * when it says so, or a hub viewer).
   */
  const engineHeaders = (
    req: IncomingMessage,
    engine: URL,
    identity: Exclude<PageIdentity, { kind: 'refused' }>,
  ): IncomingHttpHeaders => {
    const out: IncomingHttpHeaders = Object.fromEntries(
      Object.entries(req.headers).filter(([name]) => crossesForwarder(name)),
    );
    delete out.cookie;
    delete out.authorization;
    delete out.origin;
    out.host = engine.host;
    out.authorization = `Bearer ${options.engineToken}`;
    if (identity.kind === 'viewer') Object.assign(out, forwardedHubViewer(identity.viewer));
    else {
      if (identity.press) Object.assign(out, personPressHeaders());
      if (identity.userId !== null) Object.assign(out, forwardedPerson(identity.userId));
    }
    Object.assign(out, forwardedFor(addressOf(TAGS.get(req.socket))));
    return out;
  };

  /** What the engine is sent for a preview: the preview origin's rule, so no credential of the app's or the hub's. */
  const previewHeaders = (req: IncomingMessage, engine: URL): IncomingHttpHeaders => {
    const out: IncomingHttpHeaders = Object.fromEntries(
      Object.entries(req.headers).filter(
        ([name]) =>
          name !== 'cookie' &&
          name !== 'authorization' &&
          name !== 'origin' &&
          !name.startsWith('x-cuck-') &&
          !name.startsWith('x-forwarded'),
      ),
    );
    out.host = engine.host;
    Object.assign(out, forwardedFor(addressOf(TAGS.get(req.socket))));
    return out;
  };

  /** Why `identity` may not send a request to `target`, as the answer to give; null when it may. */
  const identityRefusal = (identity: PageIdentity, target: string): typeof SIGNED_OUT | typeof WELCOME_ONLY | null => {
    if (identity.kind === 'refused') return SIGNED_OUT;
    if (identity.kind === 'viewer' && !HUB_VIEWER_PATHS.has(pathOfTarget(target))) return WELCOME_ONLY;
    return null;
  };

  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const target = req.url ?? '';
    const uiRefusal = hostedUiRefusal(target);
    // Outside /v1, a preview's capability path may still cross (read only, with no credential: see the header).
    const refusal = uiRefusal === 'outside-v1' ? hostedPreviewRefusal(req.method ?? '', target) : uiRefusal;
    const preview = uiRefusal !== null && refusal === null;
    if (refusal !== null) {
      options.log?.debug({ tunnelId: TAGS.get(req.socket)?.tunnelId, refusal }, 'app-link: a page request was refused');
      refuse(res, refusal);
      return;
    }
    const url = options.engineUrl();
    if (url === null) {
      answer(res, 503, 'engine-unavailable');
      return;
    }
    const engine = new URL(url);
    if (preview) {
      forwardHttp(engine, req, res, previewHeaders(req, engine), SECURITY_HEADERS);
      return;
    }
    const identity = await identityOf(req.socket);
    const refused = identityRefusal(identity, target);
    if (refused !== null || identity.kind === 'refused') {
      const { status, error } = refused ?? SIGNED_OUT;
      answer(res, status, error);
      return;
    }
    forwardHttp(engine, req, res, engineHeaders(req, engine, identity), SECURITY_HEADERS, { compress: true });
  };

  const upgrade = async (req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    const url = options.engineUrl();
    const refusal = hostedUiUpgradeRefusal(req.url ?? '');
    if (refusal !== null || url === null) {
      refuseUpgrade(socket, refusal === null ? '503 Service Unavailable' : '403 Forbidden');
      return;
    }
    // The realtime socket keeps its own heartbeat from here: the idle watch lets it be.
    lift(socket);
    const identity = await identityOf(req.socket);
    // A hub viewer never has a realtime socket (it is not a welcome path); a refused one neither.
    if (identityRefusal(identity, req.url ?? '') !== null || identity.kind === 'refused') {
      refuseUpgrade(socket, '401 Unauthorized');
      return;
    }
    const engine = new URL(url);
    forwardUpgrade(engine, req, socket as Socket, head, engineHeaders(req, engine, identity));
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void serve(req, res);
  });
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    void upgrade(req, socket, head);
  });
  server.on('clientError', (_error: Error, socket: Duplex) => {
    socket.destroy();
  });

  /** Each connection's wait for its next request: armed at accept and after each answer, lifted while one runs. */
  const idle = new Map<Duplex, NodeJS.Timeout>();
  const lift = (socket: Duplex): void => {
    clearTimeout(idle.get(socket));
    idle.delete(socket);
  };
  const arm = (socket: Duplex): void => {
    lift(socket);
    if (socket.destroyed) return;
    idle.set(
      socket,
      setTimeout(() => {
        options.log?.debug({ tunnelId: TAGS.get(socket)?.tunnelId }, 'app-link: a page connection was idle');
        socket.destroy();
      }, idleMs),
    );
  };
  // Listeners added first run first, before the handler answers.
  server.prependListener('request', (req: IncomingMessage, res: ServerResponse) => {
    const socket = req.socket as Duplex;
    lift(socket);
    res.once('close', () => {
      if (sockets.has(socket)) arm(socket);
    });
  });

  return {
    accept(stream, tag) {
      TAGS.set(stream, tag);
      sockets.add(stream);
      arm(stream);
      stream.on('error', (error: Error) => {
        options.log?.debug({ tunnelId: tag.tunnelId, err: error.message }, 'app-link: a page connection failed');
        stream.destroy();
      });
      stream.on('close', () => {
        lift(stream);
        sockets.delete(stream);
      });
      server.emit('connection', stream);
    },
    closeAll(linkId) {
      for (const socket of [...sockets])
        if (linkId === undefined || (TAGS.get(socket)?.linkId ?? FIRST_LINK) === linkId) socket.destroy();
    },
    get open() {
      return sockets.size;
    },
  };
}
