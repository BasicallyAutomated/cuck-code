/**
 * HttpBackend — the real transport, wired but unused while config/app.config.ts has API_MODE = 'mock'.
 * Runs inside api.worker: fetch + the SSE parser in ./sse.ts, with every response body and every stream
 * event validated by the zod schemas in ./http/<feature>.ts before it reaches the app.
 *
 * Composition: each feature's `request` endpoints are served by its HTTP fragment (`./http/<feature>.ts`), listed
 * in the fragment table (./http/routes.ts, one line per feature): the boot path's are bundled with the worker, every
 * other one loads (with its schemas) the first time one of its endpoints is called. A route is usually just the
 * answer's schema: the request is built from the endpoint row (method, path) and the params
 * (`{ path, query, body }`), and the log keeps path parameters and the query, never the body.
 *
 *  - Errors: a non-2xx answer becomes its ApiError body when it has one, a relay's or the LAN gateway's bare code
 *    as its contract code (./access-errors.ts: signed out, certificate changed, engine unreachable), otherwise a code
 *    derived from the status; network failures are `network`; an invalid body is `unknown` (issue paths only — never
 *    values — in the message); aborting is `cancelled`.
 *  - Credential (L.13, the local model): every request carries the engine's per-launch token as
 *    `Authorization: Bearer <LOCAL_TOKEN>` (the attach file's, ./local-engine.ts), or no header at all on a page the
 *    engine's LAN gateway serves (its session cookie lets the phone in, the gateway adds the token). There is no
 *    sign-in, no refresh and no access/refresh pair: a 401 means the engine was replaced (a new holder, a new token),
 *    so the backend asks where it is now (`reacquire`), once, and sends the request again; otherwise the 401 stands.
 *  - Account (accounts phase 2e): the organisation the device chose rides every request as `x-cuck-account` and the
 *    realtime socket's URL as `?account=` (`account`); the engine honours it only for a member.
 *  - Streams: `POST …/messages`, `…/regenerate` and `…/edit` answer `text/event-stream`, one JSON StreamEvent per
 *    event's `data`. Order is enforced ([accepted] → created → delta* → terminal; deltas for the created
 *    message only, `seq` strictly increasing); a violation ends the stream with an error outcome. Deltas
 *    go to the delta sink exactly as the MockBackend posts them.
 *  - Cancel: `POST …/cancel` once the server created the reply (it then ends the stream with
 *    `message.stopped`); before that, the request itself is aborted and the outcome is an `error` coded
 *    `cancelled` (see StreamHandle.cancel). A refused cancel ends the stream with the refusal as an
 *    error outcome.
 *  - Uploads: chunked, see ./http/uploads.ts. Realtime: a WebSocket, see ./realtime-socket.ts.
 *  - Path parameters: ids are opaque, but an empty, '.' or '..' one would be dropped or resolved by the
 *    URL parser (encodeURIComponent keeps dots) and address another endpoint, so it is refused before any
 *    request is made.
 * Web builds reach the API through a same-origin backend/SSE proxy (connect-src comes from
 * config/app.config.ts API_ORIGINS); keys never live in the bundle.
 */
import {
  ENDPOINTS,
  type ApiErrorBody,
  type ApiErrorCode,
  type EndpointId,
  type EndpointParams,
  type EndpointResult,
  type Id,
  type Message,
  type MessagePart,
  type RealtimeAction,
  type RequestEndpointId,
  type RequestParts,
  type StreamEvent,
  type StreamOutcome,
  type UploadOutcome,
} from '../contract/index.ts';
import type { RequestLogEntry, StreamStartParams, UploadStartParams } from '../protocol.ts';
import { ApiFailure, abortedFailure, clientErrorBody, isAbortLike } from '../errors.ts';
import { accessErrorOf } from './access-errors.ts';
import type * as z from 'zod';
import {
  RequestLog,
  logParamsOf,
  type Backend,
  type CallContext,
  type DeltaSink,
  type EventSink,
  type StreamContext,
  type UploadContext,
} from './backend.ts';
import { ACCOUNT_HEADER, accountChoiceOf, PERSON_PRESS_HEADER, type EngineLossReason } from './local-engine.ts';
import { linkSignals } from './delay.ts';
import { apiErrorSchema, describeIssues, isPathSafeId } from './schemas.ts';
import { ReplyTextDocs } from './reply-text-docs.ts';
import { readSseStream } from './sse.ts';
import { streamEventSchema } from './http/chat.ts';
import { mimeEssence } from './mime.ts';
import { httpFragments, type AnyHttpRoutes } from './http/routes.ts';
import type { HttpContext, HttpRequestOptions, HttpRoute } from './http/types.ts';
import type { FragmentTable } from './fragments.ts';
import { runChunkedUpload } from './http/uploads.ts';
import { WebSocketRealtime, realtimeUrl, type SocketLike } from './realtime-socket.ts';

const HTTP = {
  header: {
    accept: 'accept',
    authorization: 'authorization',
    contentType: 'content-type',
    requestId: 'x-request-id',
    retryAfter: 'retry-after',
  },
  mime: { json: 'application/json', eventStream: 'text/event-stream', bytes: 'application/octet-stream' },
  bearer: 'Bearer ',
} as const;

/** Developer-facing detail for failures this client detects itself (never UI copy). */
const DETAIL = {
  invalidJson: 'response body is not valid JSON',
  notEventStream: 'expected a text/event-stream response',
  unsafePathParam: 'path parameter is empty or a dot segment',
  outOfOrder: 'stream event out of order or for another message',
  interrupted: 'stream ended before a terminal event',
  notStreaming: 'stream is not active',
  cancelledEarly: 'cancelled before the response started',
  stopNotEnded: 'the reply was stopped but its stream did not end; following it again',
  unsupported: 'not supported by the http backend',
  notLoaded: 'this part of the http backend could not be loaded',
} as const;

const STATUS_CODES: ReadonlyMap<number, ApiErrorCode> = new Map<number, ApiErrorCode>([
  [400, 'validation'],
  [401, 'unauthorized'],
  [402, 'limit_reached'],
  [403, 'forbidden'],
  [404, 'not_found'],
  [408, 'timeout'],
  [409, 'conflict'],
  [422, 'validation'],
  [429, 'rate_limited'],
  [503, 'unavailable'],
  [504, 'timeout'],
]);

const NO_CONTENT = 204;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
/** How the hub's CSRF check words its refusal (apps/server/src/plugins/csrf.ts in AutoHUB). */
const HUB_REFUSAL = { csrfPrefix: 'CSRF token' } as const;

/**
 * AutoHUB's own CSRF refusal (its double-submit check, before the request reaches this app): the hub page sent a token
 * its cookie no longer holds (the cookie lasts a day and is replaced when it ends, or at a sign-in or sign-out). Read
 * from a copy of the answer, so the failure below still reads the original.
 */
function sameHeaders(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

async function isHubCsrfRefusal(response: Response): Promise<boolean> {
  try {
    const body = (await response.clone().json()) as { readonly message?: unknown };
    return typeof body.message === 'string' && body.message.startsWith(HUB_REFUSAL.csrfPrefix);
  } catch {
    return false;
  }
}

function statusToCode(status: number): ApiErrorCode {
  return STATUS_CODES.get(status) ?? (status >= 500 ? 'server' : 'unknown');
}

export interface HttpBackendOptions {
  /** API origin (+ optional path prefix), e.g. config/app.config.ts API_BASE_URL. */
  readonly baseUrl: string;
  readonly deltaSink?: DeltaSink;
  /** Realtime events and the connection's status (api.worker forwards them to the main thread). */
  readonly events?: EventSink;
  /** Injectable for tests. Default: the global fetch. */
  readonly fetch?: (input: URL, init: RequestInit) => Promise<Response>;
  /**
   * Opens the realtime socket. Default: the global WebSocket, captured at construction — api.worker seals
   * the global afterwards (./hardening.ts), so only this backend can open one.
   */
  readonly openSocket?: (url: string) => SocketLike;
  /** config/app.config.ts API_ORIGINS (the CSP connect-src allowlist). Default: none. */
  readonly allowedOrigins?: readonly string[];
  /** The worker's own origin (CSP 'self'). */
  readonly selfOrigin?: string | null;
  readonly now?: () => number;
  /**
   * The engine's launch token (L.10: the attach file's `token`, or the one the desktop app hands the webview), sent as
   * `Authorization: Bearer` on every request and in the realtime `hello`. Absent or null: no credential is sent (a page
   * the LAN gateway serves: its cookie lets it in and the gateway adds the token, L.17). Never refreshed (L.13).
   */
  readonly bearer?: string | null;
  /**
   * The desktop window's press key (./local-engine.ts `PERSON_PRESS_HEADER`), sent with every request beside the
   * bearer: what makes a press on a hub card the person's. Absent or null: none is sent.
   */
  readonly press?: string | null;
  /**
   * Headers sent with every request besides the credential (the hub page's CSRF header, ./local-engine.ts
   * `localEngineHeaders`). They never override the accept, content type, bearer or press headers. Absent: none.
   */
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /**
   * The organisation this device chose to act in (accounts phase 2e): sent as `x-cuck-account` with every request and
   * as `?account=` on the realtime socket (./local-engine.ts › ACCOUNT_HEADER), whichever engine it is retargeted to.
   * Checked here as well (`accountChoiceOf`): anything but a well-formed id sends nothing. Absent or null: none.
   */
  readonly account?: string | null;
  /**
   * Local mode (L.10): asks where the engine listens NOW, and why. A request that gets a 401 (`unauthorized`), the hub's
   * CSRF refusal (`csrf`) or cannot reach the engine (`unreachable`), and a realtime socket closed 4401, call it once
   * (shared by concurrent callers with the same reason); a different answer replaces the base URL and the token and the
   * request is sent again. Null (or the same target) leaves the failure as it was.
   */
  readonly reacquire?: (reason: EngineLossReason) => Promise<EngineTarget | null>;
}

/** Where an engine listens and the bearer that opens it (already checked by ./local-engine.ts; null: the page's cookie). */
export interface EngineTarget {
  readonly baseUrl: string;
  readonly bearer: string | null;
  /** The window's press key for that engine (null: none; another launcher's engine never gives one). */
  readonly press?: string | null;
  /** Its extra headers (the hub page's CSRF header); absent: none. */
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /**
   * The sign-in behind the same address was renewed (the hub page, after the hub refreshed its session): adopted, and a
   * refused request is sent once more, even though the address and the bearer did not change.
   */
  readonly renewed?: boolean;
}

interface HttpStream {
  /** How to cancel it once the reply exists (chat: `cancelMessage`; coding sessions: `cancelCodeMessage`). */
  readonly cancel: (messageId: Id) => {
    readonly endpoint: EndpointId;
    readonly path: Readonly<Record<string, string>>;
  };
  readonly controller: AbortController;
  /** Set by `message.created`; cancel needs it. */
  messageId: Id | undefined;
  /**
   * The id a cancel names before `message.created` (a coding reply: the page's own id for it, the server's run key),
   * null when only the reply's own id can be cancelled (a chat reply).
   */
  readonly earlyCancel: Id | null;
  /**
   * `unfollowed`: the server said the reply stopped but its stream did not end within STOP_END_GRACE_MS: it is
   * dropped as lost, so the page follows the reply again (its replay ends with `message.stopped` and every part).
   */
  stop:
    | { readonly kind: 'cancel' }
    | { readonly kind: 'refuse'; readonly error: ApiErrorBody }
    | { readonly kind: 'unfollowed' }
    | undefined;
}

/**
 * How long a reply's stream may run on after the server accepted its Stop (longrun Main, 2026-12-21: the cancel was
 * answered in 1.4 s, the turn ended then, and the page went on showing the reply running; the person pressed Stop 30
 * more times over 15 s). Past it the stream is dropped as lost and the reply followed again.
 */
export const STOP_END_GRACE_MS = 2_000;

/** Order/identity rules for one stream's events (see the module comment). */
class StreamOrder {
  #phase: 'start' | 'created' | 'done' = 'start';
  #accepted = false;
  #messageId: Id | undefined;
  #seq = Number.NEGATIVE_INFINITY;
  readonly #allowAccepted: boolean;
  readonly #allowTools: boolean;

  constructor(kind: StreamStartParams['kind']) {
    this.#allowAccepted = kind === 'send' || kind === 'edit' || kind === 'code';
    this.#allowTools = kind === 'code';
  }

  accepts(event: StreamEvent): boolean {
    switch (event.type) {
      case 'message.accepted':
        if (!this.#allowAccepted || this.#accepted || this.#phase !== 'start') return false;
        this.#accepted = true;
        return true;
      case 'message.created':
        if (this.#phase !== 'start' || event.message.role !== 'assistant') return false;
        this.#phase = 'created';
        this.#messageId = event.message.id;
        return true;
      case 'message.delta':
        if (this.#phase !== 'created' || event.messageId !== this.#messageId || event.seq <= this.#seq) return false;
        this.#seq = event.seq;
        return true;
      case 'message.part':
        return this.#phase === 'created' && event.messageId === this.#messageId && event.index >= 0;
      case 'tool.request':
      case 'message.activity':
        return this.#allowTools && this.#phase === 'created' && event.messageId === this.#messageId;
      case 'message.completed':
      case 'message.stopped':
        if (this.#phase !== 'created' || event.message.id !== this.#messageId) return false;
        this.#phase = 'done';
        return true;
      case 'message.error':
        if (this.#phase === 'done' || (event.messageId !== null && event.messageId !== this.#messageId)) return false;
        this.#phase = 'done';
        return true;
    }
  }
}

/** The endpoint each kind of stream starts with. */
const STREAM_ENDPOINTS = {
  send: 'sendMessage',
  regenerate: 'regenerateMessage',
  edit: 'editMessage',
  code: 'sendCodeMessage',
} as const satisfies Readonly<Record<StreamStartParams['kind'], EndpointId>>;

/** The path parameters a stream's request names, and how its reply is cancelled. */
function streamTarget(params: StreamStartParams): {
  readonly path: Readonly<Record<string, string>>;
  readonly cancel: HttpStream['cancel'];
} {
  switch (params.kind) {
    case 'code':
      return {
        path: { sessionId: params.sessionId },
        cancel: (messageId) => ({ endpoint: 'cancelCodeMessage', path: { sessionId: params.sessionId, messageId } }),
      };
    case 'send':
    case 'regenerate':
    case 'edit': {
      const { conversationId } = params;
      return {
        path: params.kind === 'send' ? { conversationId } : { conversationId, messageId: params.messageId },
        cancel: (messageId) => ({ endpoint: 'cancelMessage', path: { conversationId, messageId } }),
      };
    }
  }
}

function defaultSocket(): ((url: string) => SocketLike) | undefined {
  const WebSocketClass = (globalThis as { readonly WebSocket?: new (url: string) => SocketLike }).WebSocket;
  return WebSocketClass ? (url) => new WebSocketClass(url) : undefined;
}

export class HttpBackend implements Backend {
  #baseUrl: string;
  #bearer: string | null;
  #press: string | null;
  #extraHeaders: Readonly<Record<string, string>>;
  /** The organisation this device chose (`x-cuck-account`, `?account=` on the socket); null: none. */
  readonly #account: string | null;
  readonly #reacquiring = new Map<EngineLossReason, Promise<boolean>>();
  readonly #reacquire: ((reason: EngineLossReason) => Promise<EngineTarget | null>) | undefined;
  readonly #allowedOrigins: readonly string[];
  readonly #fetch: (input: URL, init: RequestInit) => Promise<Response>;
  readonly #deltaSink: DeltaSink;
  readonly #events: EventSink;
  readonly #lifetime = new AbortController();
  readonly #streams = new Map<string, HttpStream>();
  readonly #uploads = new Map<string, AbortController>();
  readonly #log: RequestLog;
  readonly #realtime: WebSocketRealtime;
  readonly #context: HttpContext;
  readonly #fragments: FragmentTable<AnyHttpRoutes> = httpFragments();

  constructor(options: HttpBackendOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#bearer = options.bearer ?? null;
    this.#press = options.press ?? null;
    this.#extraHeaders = options.extraHeaders ?? {};
    this.#account = accountChoiceOf(options.account);
    this.#reacquire = options.reacquire;
    this.#allowedOrigins = options.allowedOrigins ?? [];
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#deltaSink =
      options.deltaSink ??
      (() => {
        // No markdown.worker attached: deltas have nowhere to go (completion still carries the content).
      });
    this.#events =
      options.events ??
      (() => {
        // Nobody listens (tests).
      });
    const now = options.now ?? Date.now;
    this.#log = new RequestLog(now);
    const openSocket = options.openSocket ?? defaultSocket();
    this.#realtime = new WebSocketRealtime({
      url: realtimeUrl(this.#baseUrl, ENDPOINTS.realtime.path, this.#account),
      allowedOrigins: options.allowedOrigins ?? [],
      selfOrigin: options.selfOrigin ?? null,
      connect: (url) => {
        if (!openSocket) throw new ApiFailure(clientErrorBody('unavailable', DETAIL.unsupported, false));
        return openSocket(url);
      },
      token: () => this.#bearer,
      // 4401: the engine refused the token, so it was replaced; a found one retargets (which reconnects the socket).
      reacquire: () => this.#engineMoved(true, 'unauthorized'),
      sink: (event) => {
        this.#events(event);
      },
    });
    this.#context = {
      request: (endpoint, params, signal, requestOptions) => this.#request(endpoint, params, signal, requestOptions),
      json: (endpoint, params, schema, ctx, log) => this.#json(endpoint, params, schema, ctx, log),
      logged: (endpoint, log, ctx, body) => this.#logged(endpoint, log, ctx, body),
      detail: (code, message, response, retryable) => this.#detail(code, message, response, retryable),
      networkFailure: (error, signal) => this.#networkFailure(error, signal),
    };
  }

  request<K extends RequestEndpointId>(
    endpoint: K,
    params: EndpointParams<K>,
    ctx: CallContext,
  ): Promise<EndpointResult<K>> {
    const entry = this.#fragments.entryOf(endpoint);
    const serve = (routes: AnyHttpRoutes): Promise<EndpointResult<K>> => {
      const route = routes[endpoint] as unknown as HttpRoute<EndpointParams<K>, EndpointResult<K>>;
      if (typeof route === 'function') return route(this.#context, params, ctx);
      return this.#json(endpoint, params, route, ctx, logParamsOf(params));
    };
    // A core fragment's routes at once; any other's once its module loaded (once; a failed load is retried).
    if (entry.kind === 'core') return serve(entry.fragment);
    return this.#fragments
      .load(entry)
      .then(serve, () =>
        this.#logged(endpoint, logParamsOf(params), ctx, () =>
          Promise.reject(new ApiFailure(clientErrorBody('unavailable', DETAIL.notLoaded, true))),
        ),
      );
  }

  preloadMessages(): Promise<null> {
    return Promise.reject(new ApiFailure(clientErrorBody('validation', DETAIL.unsupported, false)));
  }

  simulateIncoming(): Promise<null> {
    return Promise.reject(new ApiFailure(clientErrorBody('validation', DETAIL.unsupported, false)));
  }

  simulatePresence(): Promise<null> {
    return Promise.reject(new ApiFailure(clientErrorBody('validation', DETAIL.unsupported, false)));
  }

  simulateCall(): Promise<null> {
    return Promise.reject(new ApiFailure(clientErrorBody('validation', DETAIL.unsupported, false)));
  }

  simulateConnection(): Promise<null> {
    return Promise.reject(new ApiFailure(clientErrorBody('validation', DETAIL.unsupported, false)));
  }

  requestLog(): readonly RequestLogEntry[] {
    return this.#log.entries();
  }

  dispose(): void {
    this.#lifetime.abort();
    this.#realtime.stop();
  }

  // ── realtime ────────────────────────────────────────────────────────────────────────────────────

  setRealtime(active: boolean): void {
    if (active) this.#realtime.start();
    else this.#realtime.stop();
  }

  sendRealtime(action: RealtimeAction): void {
    this.#realtime.send(action);
  }

  // ── uploads ─────────────────────────────────────────────────────────────────────────────────────

  async startUpload(params: UploadStartParams, ctx: UploadContext): Promise<UploadOutcome> {
    const controller = new AbortController();
    this.#uploads.set(params.uploadId, controller);
    const { signal, unlink } = linkSignals(ctx.signal, this.#lifetime.signal, controller.signal);
    try {
      return await runChunkedUpload(this.#context, params, { signal, onProgress: ctx.onProgress });
    } finally {
      unlink();
      this.#uploads.delete(params.uploadId);
    }
  }

  cancelUpload(uploadId: string): Promise<null> {
    this.#uploads.get(uploadId)?.abort();
    return Promise.resolve(null);
  }

  // ── streams ─────────────────────────────────────────────────────────────────────────────────────

  async startStream(params: StreamStartParams, ctx: StreamContext): Promise<StreamOutcome> {
    const endpoint: EndpointId = STREAM_ENDPOINTS[params.kind];
    const target = streamTarget(params);
    const stream: HttpStream = {
      cancel: target.cancel,
      controller: new AbortController(),
      messageId: undefined,
      earlyCancel: params.kind === 'code' ? params.request.assistantClientMessageId : null,
      stop: undefined,
    };
    this.#streams.set(params.streamId, stream);
    const { signal, unlink } = linkSignals(ctx.signal, this.#lifetime.signal, stream.controller.signal);
    const docId = params.request.assistantClientMessageId;
    const order = new StreamOrder(params.kind);
    const { path } = target;
    const logParams = { ...path, assistantClientMessageId: docId };
    let emitted = false;
    let assistant: Message | undefined;
    let content = '';
    let outcome: StreamOutcome | undefined;
    // A reply streams each stretch of its words into a document of its own (./reply-text-docs.ts): a coding reply's
    // and, since 2026-12-02 (one chat everywhere), a Chat tab reply's, so both draw each stretch where it was said.
    const texts = new ReplyTextDocs(docId, this.#deltaSink);
    /** A Chat tab reply's own document ends with all its words (the row copies and cites them from it). */
    const wholeInOwnDoc = params.kind !== 'code';

    const endDoc = (status: Message['status'], text: string, parts?: readonly MessagePart[]): void => {
      if (!assistant) return;
      texts.end(status, parts);
      // A coding reply's words went to their stretches' documents: its own holds none of them.
      this.#deltaSink({ type: 'stream.end', docId, status, content: texts.used && !wholeInOwnDoc ? '' : text });
    };
    const fail = (error: ApiErrorBody): StreamOutcome => {
      const partial = assistant ? { ...assistant, content, status: 'error' as const, error } : null;
      endDoc('error', content);
      return { kind: 'error', error, partial };
    };

    try {
      const response = await this.#request(endpoint, { path, body: params.request }, signal);
      const contentType = mimeEssence(response.headers.get(HTTP.header.contentType));
      if (!response.body || contentType !== HTTP.mime.eventStream) {
        throw new ApiFailure(this.#detail('unknown', DETAIL.notEventStream, response));
      }
      const terminal = (): boolean => outcome !== undefined;
      await readSseStream(
        response.body,
        (sse) => {
          if (outcome) return;
          const event = this.#parseEvent(sse.data);
          if (!order.accepts(event)) throw new ApiFailure(clientErrorBody('unknown', DETAIL.outOfOrder, false));
          emitted = true;
          switch (event.type) {
            case 'message.accepted':
              ctx.onEvent(event);
              return;
            case 'message.created':
              assistant = event.message;
              content = event.message.content;
              stream.messageId = event.message.id;
              this.#deltaSink({ type: 'stream.open', docId, initialText: content });
              ctx.onEvent(event);
              return;
            case 'message.delta':
              content += event.delta;
              texts.append(event.seq, event.delta);
              return;
            case 'message.part':
              texts.part(event.index, event.part);
              ctx.onEvent(event);
              return;
            case 'tool.request':
            case 'message.activity':
              ctx.onEvent(event);
              return;
            case 'message.completed':
            case 'message.stopped':
              endDoc(event.message.status, event.message.content, event.message.parts);
              outcome =
                event.type === 'message.completed'
                  ? { kind: 'completed', message: event.message }
                  : { kind: 'stopped', message: event.message };
              ctx.onEvent(event);
              return;
            case 'message.error':
              outcome = fail(event.error);
              ctx.onEvent(event);
              return;
          }
        },
        terminal,
      );
      outcome ??= fail(clientErrorBody('stream_interrupted', DETAIL.interrupted, true));
    } catch (error) {
      const clientGone = ctx.signal.aborted || this.#lifetime.signal.aborted;
      stream.controller.abort();
      if (clientGone) {
        // Nobody awaits the outcome; still close the render document so markdown.worker finalizes it.
        endDoc('stopped', content);
        this.#log.record(endpoint, logParams, 'cancelled');
        throw abortedFailure();
      }
      try {
        outcome = this.#interrupted(error, stream, emitted, fail);
      } catch (failure) {
        this.#log.record(endpoint, logParams, 'error', failure instanceof ApiFailure ? failure.body : undefined);
        throw failure;
      }
    } finally {
      unlink();
      this.#streams.delete(params.streamId);
    }
    if (outcome.kind === 'error') this.#log.record(endpoint, logParams, 'error', outcome.error);
    else this.#log.record(endpoint, logParams, outcome.kind === 'stopped' ? 'cancelled' : 'ok');
    return outcome;
  }

  /** Outcome for a stream that failed; rethrows when nothing was emitted yet (the POST itself failed). */
  #interrupted(
    error: unknown,
    stream: HttpStream,
    emitted: boolean,
    fail: (error: ApiErrorBody) => StreamOutcome,
  ): StreamOutcome {
    if (stream.stop?.kind === 'refuse') return fail(stream.stop.error);
    if (stream.stop?.kind === 'cancel') return fail(clientErrorBody('cancelled', DETAIL.cancelledEarly, false));
    if (stream.stop?.kind === 'unfollowed')
      return fail(clientErrorBody('stream_interrupted', DETAIL.stopNotEnded, true));
    if (!emitted) throw error instanceof ApiFailure ? error : this.#networkFailure(error);
    // Once events flowed, a failure is an outcome (the partial reply is kept), never a rejection.
    if (error instanceof ApiFailure) return fail(error.body);
    const detail = error instanceof Error ? error.message : DETAIL.interrupted;
    return fail(clientErrorBody('stream_interrupted', detail, true));
  }

  async cancelStream(streamId: string, ctx: CallContext): Promise<null> {
    const stream = this.#streams.get(streamId);
    if (!stream) throw new ApiFailure(clientErrorBody('conflict', DETAIL.notStreaming, false));
    const { messageId } = stream;
    if (messageId === undefined) {
      // The reply is not named yet: the request is dropped. A coding reply runs on the server whether or not a page
      // follows it, and may be starting there already (Claude Code warming up, 2026-12-08: Stop did nothing), so the
      // server is also told to stop it, by the id this page gave it: it stops it the moment it opens.
      stream.stop = { kind: 'cancel' };
      stream.controller.abort();
      if (stream.earlyCancel !== null) {
        const cancel = stream.cancel(stream.earlyCancel);
        await this.#logged(cancel.endpoint, cancel.path, ctx, async (signal) => {
          await this.#request(cancel.endpoint, { path: cancel.path }, signal);
          return null;
        }).catch(() => null);
      }
      return null;
    }
    const cancel = stream.cancel(messageId);
    return this.#logged(cancel.endpoint, cancel.path, ctx, async (signal) => {
      try {
        await this.#request(cancel.endpoint, { path: cancel.path }, signal);
        // Stopped on the server: its stream ends with `message.stopped` now, or it is followed again.
        setTimeout(() => {
          if (this.#streams.get(streamId) !== stream || stream.stop !== undefined) return;
          stream.stop = { kind: 'unfollowed' };
          stream.controller.abort();
        }, STOP_END_GRACE_MS);
        return null;
      } catch (error) {
        if (error instanceof ApiFailure && !signal.aborted) {
          stream.stop = { kind: 'refuse', error: error.body };
          stream.controller.abort();
        }
        throw error;
      }
    });
  }

  // ── plumbing ────────────────────────────────────────────────────────────────────────────────────

  #parseEvent(data: string): StreamEvent {
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      throw new ApiFailure(clientErrorBody('unknown', DETAIL.invalidJson, false));
    }
    const result = streamEventSchema.safeParse(json);
    if (!result.success) throw new ApiFailure(clientErrorBody('unknown', describeIssues(result.error), false));
    return result.data;
  }

  /** Throws a `validation` ApiFailure for a path parameter the URL parser would drop or resolve. */
  #url(endpoint: EndpointId, parts: RequestParts): URL {
    const path = ENDPOINTS[endpoint].path.replace(/:(\w+)/g, (_, name: string) => {
      const value = parts.path?.[name] ?? '';
      if (!isPathSafeId(value)) throw new ApiFailure(clientErrorBody('validation', DETAIL.unsafePathParam, false));
      return encodeURIComponent(value);
    });
    const url = new URL(this.#baseUrl + path);
    for (const [key, value] of Object.entries(parts.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url;
  }

  async #request(
    endpoint: EndpointId,
    parts: RequestParts,
    signal: AbortSignal,
    options: HttpRequestOptions = {},
  ): Promise<Response> {
    const { method, kind } = ENDPOINTS[endpoint];
    // Outside the try: an unsafe path parameter is a client error, not a network failure.
    this.#url(endpoint, parts);
    const send = async (): Promise<Response> => {
      const url = this.#url(endpoint, parts);
      const headers = new Headers();
      for (const [name, value] of Object.entries(this.#extraHeaders)) headers.set(name, value);
      headers.set(HTTP.header.accept, options.accept ?? (kind === 'stream' ? HTTP.mime.eventStream : HTTP.mime.json));
      // The engine's door key on every request (anonymous ones too: it is not a session); none on the LAN page.
      const bearer = this.#bearer;
      if (bearer !== null) headers.set(HTTP.header.authorization, HTTP.bearer + bearer);
      if (this.#press !== null) headers.set(PERSON_PRESS_HEADER, this.#press);
      // The organisation this device acts in (honoured by the engine only for a member of it).
      if (this.#account !== null) headers.set(ACCOUNT_HEADER, this.#account);
      let body: BodyInit | undefined;
      if (options.bytes) {
        headers.set(HTTP.header.contentType, HTTP.mime.bytes);
        body = options.bytes;
      } else if (parts.body !== undefined) {
        headers.set(HTTP.header.contentType, HTTP.mime.json);
        body = JSON.stringify(parts.body);
      }
      try {
        return await this.#fetch(url, { method, headers, signal, ...(body === undefined ? {} : { body }) });
      } catch (error) {
        throw this.#networkFailure(error, signal);
      }
    };
    let response: Response;
    try {
      response = await send();
    } catch (error) {
      // The engine may have been replaced by another launcher's (a new port): ask where it is now, once.
      if (!(await this.#engineMoved(error instanceof ApiFailure && error.body.code === 'network', 'unreachable')))
        throw error;
      response = await send();
    }
    // The token changed with the engine's holder: ask where it is now, once. There is nothing to refresh: when the
    // answer is the same engine (or none), the 401 stands.
    if (response.status === UNAUTHORIZED && (await this.#engineMoved(true, 'unauthorized'))) response = await send();
    // The hub page's CSRF token went stale (2026-11-26: a page left open past the hub's cookie change had every write
    // refused, read as "that mode needs a right"): ask the page for its endpoint again, with the cookie read now, once.
    if (
      response.status === FORBIDDEN &&
      Object.keys(this.#extraHeaders).length > 0 &&
      (await isHubCsrfRefusal(response)) &&
      (await this.#engineMoved(true, 'csrf'))
    )
      response = await send();
    if (!response.ok) throw await this.#httpFailure(response);
    return response;
  }

  /** Asks the engine's current target (single-flight); true when it differs from the one in use and was adopted. */
  #engineMoved(ask: boolean, reason: EngineLossReason): Promise<boolean> {
    if (!ask || !this.#reacquire) return Promise.resolve(false);
    const asking = this.#reacquiring.get(reason);
    if (asking !== undefined) return asking;
    const reacquire = this.#reacquire;
    const answer = reacquire(reason)
      .then((target) => {
        if (target === null) return false;
        const base = target.baseUrl.replace(/\/+$/, '');
        if (
          target.renewed !== true &&
          base === this.#baseUrl &&
          target.bearer === this.#bearer &&
          sameHeaders(target.extraHeaders ?? {}, this.#extraHeaders)
        )
          return false;
        this.retarget(target);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        this.#reacquiring.delete(reason);
      });
    this.#reacquiring.set(reason, answer);
    return answer;
  }

  /** Points this backend at another engine: new base URL and token, and the realtime connection follows. */
  retarget(target: EngineTarget): void {
    this.#baseUrl = target.baseUrl.replace(/\/+$/, '');
    this.#bearer = target.bearer;
    this.#press = target.press ?? null;
    this.#extraHeaders = target.extraHeaders ?? {};
    this.#realtime.retarget(
      realtimeUrl(this.#baseUrl, ENDPOINTS.realtime.path, this.#account),
      this.#allowedOrigins.includes(new URL(this.#baseUrl).origin)
        ? this.#allowedOrigins
        : [...this.#allowedOrigins, new URL(this.#baseUrl).origin],
    );
  }

  #networkFailure(error: unknown, signal?: AbortSignal): ApiFailure {
    if (signal?.aborted === true || isAbortLike(error)) return abortedFailure();
    return new ApiFailure(clientErrorBody('network', error instanceof Error ? error.message : String(error), true));
  }

  async #httpFailure(response: Response): Promise<ApiFailure> {
    try {
      const body: unknown = await response.json();
      const parsed = apiErrorSchema.safeParse(body);
      if (parsed.success) return new ApiFailure(parsed.data.error);
      const access = accessErrorOf(body);
      if (access !== null) {
        return new ApiFailure(
          this.#detail(access.code, response.statusText || String(response.status), response, access.retryable),
        );
      }
    } catch {
      // Not JSON: fall back to the status.
    }
    const code = statusToCode(response.status);
    const retryable = response.status >= 500 || code === 'rate_limited' || code === 'timeout';
    return new ApiFailure(this.#detail(code, response.statusText || String(response.status), response, retryable));
  }

  #detail(code: ApiErrorCode, message: string, response: Response, retryable = false): ApiErrorBody {
    const wait = Number(response.headers.get(HTTP.header.retryAfter));
    return {
      code,
      message,
      retryable,
      requestId: response.headers.get(HTTP.header.requestId) ?? '',
      ...(Number.isFinite(wait) && wait > 0 ? { retryAfterMs: Math.round(wait * 1000) } : {}),
    };
  }

  /** A request answering JSON (204 = null), validated by `schema`. */
  #json<S extends z.ZodType>(
    endpoint: EndpointId,
    parts: RequestParts,
    schema: S,
    ctx: CallContext,
    logParams: unknown,
  ): Promise<z.output<S>> {
    return this.#logged(endpoint, logParams, ctx, async (signal) => {
      const response = await this.#request(endpoint, parts, signal);
      let json: unknown = null;
      if (response.status !== NO_CONTENT) {
        try {
          json = await response.json();
        } catch {
          if (signal.aborted) throw abortedFailure();
          throw new ApiFailure(this.#detail('unknown', DETAIL.invalidJson, response));
        }
      }
      const result = schema.safeParse(json);
      if (!result.success) throw new ApiFailure(this.#detail('unknown', describeIssues(result.error), response));
      return result.data;
    });
  }

  async #logged<T>(
    endpoint: EndpointId,
    params: unknown,
    ctx: CallContext,
    body: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const { signal, unlink } = linkSignals(ctx.signal, this.#lifetime.signal);
    try {
      const value = await body(signal);
      this.#log.record(endpoint, params, 'ok');
      return value;
    } catch (error) {
      const failure = error instanceof ApiFailure ? error.body : undefined;
      this.#log.record(endpoint, params, signal.aborted ? 'cancelled' : 'error', failure);
      throw error;
    } finally {
      unlink();
    }
  }
}
