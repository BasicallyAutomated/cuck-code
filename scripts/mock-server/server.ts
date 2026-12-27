/**
 * The mock backend as a real HTTP server: the same MockBackend the app's api.worker runs (src/api/worker), served
 * over the wire protocol a real backend must speak (docs/api-contract.md) — JSON endpoints, the error envelope with
 * `x-request-id`, cursor pages, `text/event-stream` replies with cancel, chunked uploads, the realtime WebSocket,
 * and the engine's launch token. It is what `pnpm check:backend --mock` proves the conformance kit against, and a
 * stand-in backend for `VITE_API_MODE=http` builds and SDK experiments.
 *
 * Wire-only behaviour the in-worker mock never needed lives here, not in MockBackend:
 *  - the launch token (L.13, the local model): like the engine, one fixed per-start token (`token`, 32 random bytes
 *    as hex unless given), no sign-in and nothing to refresh. A bearer that is not it is answered 401 (a realtime
 *    hello naming another closes 4401), a missing one too when `requireAuth` is on; the upgrade's own
 *    `Authorization` counts for a hello naming none (the LAN gateway's way);
 *  - uploads: the chunks are collected here and handed to MockBackend as one file on `complete`;
 *  - streams: lifecycle events come from MockBackend, token deltas from its delta sink, as `message.delta` events.
 *
 * Usage: node scripts/mock-server/server.ts [--port 4300] [--host 127.0.0.1] [--require-auth] [--token <t>]
 *        [--latency-scale 0.1]
 */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { WebSocketServer, type WebSocket } from 'ws';
import { brand } from '../../brand/brand.config.ts';
import {
  ENDPOINTS,
  type ApiErrorBody,
  type ApiErrorCode,
  type ApiEvent,
  type EndpointId,
  type RealtimeClientFrame,
  type RealtimeEvent,
  type RealtimeServerFrame,
  type RequestEndpointId,
  type StreamEvent,
} from '../../src/api/contract/index.ts';
import { ApiFailure } from '../../src/api/errors.ts';
import type { StreamStartParams } from '../../src/api/protocol.ts';
import { MockBackend } from '../../src/api/worker/mock-backend.ts';
import { DEFAULT_SCENARIO } from '../../src/mocks/scenario.ts';
import type { DeltaPortMessage } from '../../src/workers/markdown/protocol.ts';

export interface MockServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly seed?: number;
  /** Multiplies every simulated latency (MockBackend). Default 0.1: fast, but streams still take a moment. */
  readonly latencyScale?: number;
  /** Token pace before `latencyScale` (default 4/s: with 0.1, a reply streams in a couple of seconds). */
  readonly tokensPerSecond?: number;
  /** Non-anonymous endpoints answer 401 without the launch token (default false: like the template's auth `none`). */
  readonly requireAuth?: boolean;
  /** The launch token every request may carry (default: 32 random bytes as hex, like `LOCAL_TOKEN`). */
  readonly token?: string;
  /** Bytes per upload chunk the server asks for (default 256 KiB, as the in-app mock). */
  readonly chunkSizeBytes?: number;
}

export interface MockServer {
  readonly url: string;
  /** The launch token it accepts (pass it as the bearer, as the app does with the engine's). */
  readonly token: string;
  readonly server: Server;
  close(): Promise<void>;
}

const STATUS_OF: Readonly<Partial<Record<ApiErrorCode, number>>> = {
  validation: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  server: 500,
  unavailable: 503,
  timeout: 504,
};

/** Query keys that are not strings on the wire (HttpBackend sends `String(value)`). Add new numeric/boolean ones. */
const QUERY_TYPES: Readonly<Record<string, 'number' | 'boolean'>> = {
  limit: 'number',
  flat: 'boolean',
  line: 'number',
};

const STREAMS: Readonly<Partial<Record<EndpointId, StreamStartParams['kind']>>> = {
  sendMessage: 'send',
  regenerateMessage: 'regenerate',
  editMessage: 'edit',
  sendCodeMessage: 'code',
};
const LOCAL_EVENTS = new Set<ApiEvent['type']>(['realtime.status', 'realtime.resync', 'session.changed']);
/** Realtime events kept for resume; an older cursor gets `resync`. */
const REPLAY_LIMIT = 500;
const WS_REFUSED = 4401;

interface Route {
  readonly id: EndpointId;
  readonly method: string;
  readonly pattern: RegExp;
  readonly names: readonly string[];
  /** The path's segments, true where one is a `:param`. */
  readonly params: readonly boolean[];
}

function compileRoutes(): readonly Route[] {
  return Object.entries(ENDPOINTS).map(([id, row]) => {
    const names: string[] = [];
    const source = row.path.replace(/:(\w+)/g, (_match, name: string) => {
      names.push(name);
      return '([^/]+)';
    });
    const params = row.path.split('/').map((segment) => segment.startsWith(':'));
    return { id: id as EndpointId, method: row.method, pattern: new RegExp(`^${source}$`), names, params };
  });
}

/** True when `a` has a literal segment where `b` has a `:param`, at the first segment they differ in. */
function moreSpecific(a: Route, b: Route): boolean {
  for (let at = 0; at < Math.min(a.params.length, b.params.length); at += 1) {
    const mine = a.params[at] === true;
    const theirs = b.params[at] === true;
    if (mine !== theirs) return theirs;
  }
  return false;
}

class HttpError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.status = status;
    this.body = body;
  }
}

const failure = (code: ApiErrorCode, message: string, retryable = false): HttpError =>
  new HttpError(STATUS_OF[code] ?? 400, { code, message, retryable, requestId: '' });

function coerceQuery(search: URLSearchParams): Record<string, unknown> {
  const query: Record<string, unknown> = {};
  for (const [key, value] of search) {
    const type = QUERY_TYPES[key];
    if (type === 'number') {
      const number = Number(value);
      if (value.trim() === '' || !Number.isFinite(number)) throw failure('validation', `query ${key} is not a number`);
      query[key] = number;
    } else if (type === 'boolean') {
      if (value !== 'true' && value !== 'false') throw failure('validation', `query ${key} is not a boolean`);
      query[key] = value === 'true';
    } else {
      query[key] = value;
    }
  }
  return query;
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

interface UploadState {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly conversationId?: string;
  readonly chunks: Buffer[];
  received: number;
}

interface SseStream {
  readonly response: ServerResponse;
  messageId: string | null;
}

/** A WebSocket message's text (ws hands over a Buffer, a list of them, or an ArrayBuffer). */
function textOf(data: Buffer | ArrayBuffer | Buffer[]): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return (Buffer.isBuffer(data) ? data : Buffer.from(new Uint8Array(data))).toString('utf8');
}

export async function startMockServer(options: MockServerOptions = {}): Promise<MockServer> {
  const launchToken = options.token ?? randomBytes(32).toString('hex');
  const chunkSizeBytes = options.chunkSizeBytes ?? 256 * 1024;
  const routes = compileRoutes();
  const sse = new Map<string, SseStream>();
  const sockets = new Set<WebSocket>();
  const replay: { readonly cursor: number; readonly event: RealtimeEvent }[] = [];
  let eventSeq = 0;
  let requestSeq = 0;

  const broadcast = (frame: RealtimeServerFrame): void => {
    const text = JSON.stringify(frame);
    for (const socket of sockets) socket.send(text);
  };

  const backend = new MockBackend({
    scenario: DEFAULT_SCENARIO,
    seed: options.seed ?? 1,
    latencyScale: options.latencyScale ?? 0.1,
    tokensPerSecond: options.tokensPerSecond ?? 4,
    placeholders: { appName: brand.app.name },
    deltaSink: (message: DeltaPortMessage) => {
      if (message.type !== 'stream.append') return;
      const stream = sse.get(message.docId);
      const messageId = stream?.messageId ?? null;
      if (stream === undefined || messageId === null) return;
      writeEvent(stream.response, {
        type: 'message.delta',
        messageId,
        seq: message.seq,
        delta: message.delta,
      });
    },
    events: (event) => {
      if (LOCAL_EVENTS.has(event.type)) return;
      eventSeq += 1;
      replay.push({ cursor: eventSeq, event: event as RealtimeEvent });
      if (replay.length > REPLAY_LIMIT) replay.shift();
      broadcast({ kind: 'event', cursor: String(eventSeq), event: event as RealtimeEvent });
    },
  });

  // ── the launch token ────────────────────────────────────────────────────────────────────────────
  const isLaunchToken = (candidate: string): boolean => {
    const given = Buffer.from(candidate);
    const expected = Buffer.from(launchToken);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  /** The bearer's state: none, the launch token, or anything else (refused). */
  const bearerOf = (
    request: IncomingMessage,
  ): { readonly kind: 'none' } | { readonly kind: 'valid'; readonly token: string } | { readonly kind: 'refused' } => {
    const header = request.headers.authorization;
    if (header === undefined) return { kind: 'none' };
    const match = /^Bearer (.+)$/.exec(header);
    if (match?.[1] === undefined || !isLaunchToken(match[1])) return { kind: 'refused' };
    return { kind: 'valid', token: match[1] };
  };

  // ── uploads ─────────────────────────────────────────────────────────────────────────────────────
  const uploads = new Map<string, UploadState>();

  const writeEvent = (response: ServerResponse, event: StreamEvent): void => {
    if (!response.headersSent) {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    }
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  const json = (response: ServerResponse, status: number, body: unknown): void => {
    if (body === null || body === undefined) {
      response.writeHead(204).end();
      return;
    }
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };

  const sendError = (response: ServerResponse, error: unknown, requestId: string): void => {
    let status: number;
    let body: ApiErrorBody;
    if (error instanceof HttpError) {
      status = error.status;
      body = error.body;
    } else if (error instanceof ApiFailure) {
      status = STATUS_OF[error.body.code] ?? 400;
      body = error.body;
    } else {
      status = 500;
      body = {
        code: 'server',
        message: error instanceof Error ? error.message : 'internal error',
        retryable: true,
        requestId,
      };
    }
    if (response.headersSent) {
      response.end();
      return;
    }
    json(response, status, { error: { ...body, requestId } });
  };

  async function handleStream(
    id: EndpointId,
    kind: StreamStartParams['kind'],
    path: Readonly<Record<string, string>>,
    body: unknown,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const streamId = randomUUID();
    const conversationId = path['conversationId'] ?? '';
    const params = (
      kind === 'code'
        ? { kind, sessionId: path['sessionId'] ?? '', request: body, streamId }
        : kind === 'send'
          ? { kind, conversationId, request: body, streamId }
          : { kind, conversationId, messageId: path['messageId'] ?? '', request: body, streamId }
    ) as StreamStartParams;
    const docId = (body as { readonly assistantClientMessageId?: unknown } | null)?.assistantClientMessageId;
    if (typeof docId !== 'string' || docId === '')
      throw failure('validation', `${id}: assistantClientMessageId missing`);
    const controller = new AbortController();
    const stream: SseStream = { response, messageId: null };
    sse.set(docId, stream);
    request.on('close', () => {
      if (!response.writableEnded) controller.abort();
    });
    cancels.set(streamId, null);
    try {
      await backend.startStream(params, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'message.created') {
            stream.messageId = event.message.id;
            cancels.set(event.message.id, streamId);
          }
          writeEvent(response, event);
        },
      });
      if (!response.headersSent) response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end();
    } finally {
      sse.delete(docId);
      if (stream.messageId !== null) cancels.delete(stream.messageId);
      cancels.delete(streamId);
    }
  }
  /** Message id → the stream serving it (cancel). */
  const cancels = new Map<string, string | null>();

  async function dispatch(
    route: Route,
    params: { path: Record<string, string>; query: Record<string, unknown>; body: unknown },
    raw: Buffer,
    request: IncomingMessage,
    response: ServerResponse,
    signal: AbortSignal,
    _bearer: string | null,
  ): Promise<void> {
    const { id } = route;
    const streamKind = STREAMS[id];
    if (streamKind !== undefined) {
      await handleStream(id, streamKind, params.path, params.body, request, response);
      return;
    }
    switch (id) {
      case 'cancelMessage':
      case 'cancelCodeMessage': {
        const streamId = cancels.get(params.path['messageId'] ?? '');
        if (streamId === undefined || streamId === null)
          throw failure('conflict', 'no reply streaming for that message');
        await backend.cancelStream(streamId, { signal });
        json(response, 204, null);
        return;
      }
      case 'createUpload': {
        const body = params.body as {
          name?: unknown;
          mimeType?: unknown;
          sizeBytes?: unknown;
          conversationId?: unknown;
        } | null;
        if (
          typeof body?.name !== 'string' ||
          typeof body.mimeType !== 'string' ||
          typeof body.sizeBytes !== 'number' ||
          !Number.isInteger(body.sizeBytes) ||
          body.sizeBytes < 0
        ) {
          throw failure('validation', 'createUpload: name, mimeType and sizeBytes are required');
        }
        const uploadId = randomUUID();
        uploads.set(uploadId, {
          name: body.name,
          mimeType: body.mimeType,
          sizeBytes: body.sizeBytes,
          ...(typeof body.conversationId === 'string' ? { conversationId: body.conversationId } : {}),
          chunks: [],
          received: 0,
        });
        json(response, 200, { uploadId, chunkSizeBytes });
        return;
      }
      case 'uploadChunk': {
        const upload = uploads.get(params.path['uploadId'] ?? '');
        if (!upload) throw failure('not_found', 'no such upload');
        if (Number(params.path['index']) !== upload.chunks.length)
          throw failure('conflict', 'chunks must arrive in order');
        if (upload.received + raw.length > upload.sizeBytes) throw failure('validation', 'more bytes than declared');
        upload.chunks.push(raw);
        upload.received += raw.length;
        json(response, 204, null);
        return;
      }
      case 'completeUpload': {
        const uploadId = params.path['uploadId'] ?? '';
        const upload = uploads.get(uploadId);
        if (!upload) throw failure('not_found', 'no such upload');
        if (upload.received !== upload.sizeBytes) throw failure('validation', 'upload incomplete');
        uploads.delete(uploadId);
        const outcome = await backend.startUpload(
          {
            uploadId,
            file: new Blob(
              upload.chunks.map((chunk) => new Uint8Array(chunk)),
              { type: upload.mimeType },
            ),
            name: upload.name,
            mimeType: upload.mimeType,
            ...(upload.conversationId === undefined ? {} : { conversationId: upload.conversationId }),
          },
          { signal, onProgress: () => undefined },
        );
        if (outcome.kind === 'completed') json(response, 200, outcome.attachment);
        else if (outcome.kind === 'error') throw new ApiFailure(outcome.error);
        else throw failure('cancelled', 'upload cancelled');
        return;
      }
      case 'cancelUpload': {
        if (!uploads.delete(params.path['uploadId'] ?? '')) throw failure('not_found', 'no such upload');
        json(response, 204, null);
        return;
      }
      case 'realtime':
        throw new HttpError(426, {
          code: 'validation',
          message: 'upgrade to a WebSocket',
          retryable: false,
          requestId: '',
        });
      default:
        break;
    }
    const result: unknown = await backend.request(id as RequestEndpointId, params, { signal });
    if (result instanceof Blob) {
      response.writeHead(200, { 'content-type': result.type || 'application/octet-stream' });
      response.end(Buffer.from(await result.arrayBuffer()));
      return;
    }
    json(response, 200, result);
  }

  const server = createServer((request, response) => {
    requestSeq += 1;
    const requestId = `mock-${String(requestSeq)}`;
    response.setHeader('x-request-id', requestId);
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://mock.invalid');
      const method = request.method ?? 'GET';
      try {
        let matched: { route: Route; values: RegExpExecArray } | undefined;
        for (const route of routes) {
          const values = route.method === method ? route.pattern.exec(url.pathname) : null;
          // A literal segment beats a `:param` in the same place, as a real router's does
          // (`/v1/code/sessions/pinned` is not session "pinned"); the contract's order breaks any other tie.
          if (values && (matched === undefined || moreSpecific(route, matched.route))) matched = { route, values };
        }
        if (!matched) throw failure('not_found', `no route for ${method} ${url.pathname}`);
        const { route, values } = matched;
        const bearer = bearerOf(request);
        if (bearer.kind === 'refused') throw failure('unauthorized', 'access token refused');
        if (bearer.kind === 'none' && options.requireAuth === true && !ENDPOINTS[route.id].anonymous) {
          throw failure('unauthorized', 'sign in first');
        }
        const path: Record<string, string> = {};
        route.names.forEach((name, index) => {
          path[name] = decodeURIComponent(values[index + 1] ?? '');
        });
        const raw = await readBody(request);
        let body: unknown;
        const type = request.headers['content-type'] ?? '';
        if (raw.length > 0 && type.startsWith('application/json')) {
          try {
            body = JSON.parse(raw.toString('utf8'));
          } catch {
            throw failure('validation', 'request body is not valid JSON');
          }
        }
        const controller = new AbortController();
        response.on('close', () => {
          if (!response.writableFinished) controller.abort();
        });
        await dispatch(
          route,
          { path, query: coerceQuery(url.searchParams), body },
          raw,
          request,
          response,
          controller.signal,
          bearer.kind === 'valid' ? bearer.token : null,
        );
      } catch (error) {
        sendError(response, error, requestId);
      }
    })();
  });

  // ── realtime ────────────────────────────────────────────────────────────────────────────────────
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const { pathname } = new URL(request.url ?? '/', 'http://mock.invalid');
    if (pathname !== ENDPOINTS.realtime.path) {
      socket.destroy();
      return;
    }
    // The upgrade's own bearer (the LAN gateway's way): a hello naming no token is let in by it.
    const upgrade = bearerOf(request);
    if (upgrade.kind === 'refused') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      let ready = false;
      ws.on('message', (data) => {
        let frame: RealtimeClientFrame;
        try {
          frame = JSON.parse(textOf(data)) as RealtimeClientFrame;
        } catch {
          return;
        }
        if (!ready) {
          if (frame.kind !== 'hello') return;
          const refused =
            frame.token === null
              ? upgrade.kind === 'none' && options.requireAuth === true
              : !isLaunchToken(frame.token);
          if (refused) {
            ws.close(WS_REFUSED, 'token refused');
            return;
          }
          ready = true;
          sockets.add(ws);
          if (sockets.size === 1) backend.setRealtime(true);
          const now = String(eventSeq);
          if (frame.cursor === null) {
            ws.send(JSON.stringify({ kind: 'ready', cursor: null } satisfies RealtimeServerFrame));
            return;
          }
          const from = Number(frame.cursor);
          const oldest = replay[0]?.cursor ?? eventSeq + 1;
          if (!Number.isInteger(from) || from > eventSeq || from < oldest - 1) {
            ws.send(JSON.stringify({ kind: 'resync', cursor: now } satisfies RealtimeServerFrame));
            return;
          }
          ws.send(JSON.stringify({ kind: 'ready', cursor: frame.cursor } satisfies RealtimeServerFrame));
          for (const entry of replay) {
            if (entry.cursor > from) {
              ws.send(
                JSON.stringify({
                  kind: 'event',
                  cursor: String(entry.cursor),
                  event: entry.event,
                } satisfies RealtimeServerFrame),
              );
            }
          }
          return;
        }
        if (frame.kind === 'ping') ws.send(JSON.stringify({ kind: 'pong' } satisfies RealtimeServerFrame));
        else if (frame.kind === 'action') backend.sendRealtime(frame.action);
      });
      ws.on('close', () => {
        if (sockets.delete(ws) && sockets.size === 0) backend.setRealtime(false);
      });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve);
  });
  const address = server.address() as AddressInfo;
  const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  return {
    url: `http://${host}:${String(address.port)}`,
    token: launchToken,
    server,
    close: async () => {
      for (const socket of sockets) socket.terminate();
      wss.close();
      backend.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '4300' },
      host: { type: 'string', default: '127.0.0.1' },
      'require-auth': { type: 'boolean', default: false },
      token: { type: 'string' },
      'latency-scale': { type: 'string' },
    },
  });
  const server = await startMockServer({
    port: Number(values.port),
    host: values.host,
    requireAuth: values['require-auth'],
    ...(values.token === undefined ? {} : { token: values.token }),
    ...(values['latency-scale'] === undefined ? {} : { latencyScale: Number(values['latency-scale']) }),
  });
  process.stdout.write(
    `mock-server: listening on ${server.url} (realtime: ${server.url.replace(/^http/, 'ws')}${ENDPOINTS.realtime.path})\n`,
  );
  // A generated launch token is only of use when it is required; one passed with --token is never echoed.
  if (values['require-auth'] && values.token === undefined) {
    process.stdout.write(`mock-server: launch token ${server.token} (send it as Authorization: Bearer)\n`);
  }
  const stop = (): void => {
    void server.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (import.meta.main) await main();
