/**
 * How a feature declares its API — the one pattern every endpoint follows (docs/api-contract.md, "Adding an
 * endpoint"). A feature's contract file (`src/api/contract/<feature>.ts`) exports ONE `defineApi({ … })`:
 *
 *   export const labApi = defineApi({
 *     endpoints: {
 *       getLab: endpoint.get('/v1/lab').returns<LabSnapshot>(),
 *       runLabSuite: endpoint.post('/v1/lab/suites/:suiteId/runs').returns<LabRun>(),
 *     },
 *     client: ({ request }) => ({
 *       getLab: (options?: RequestOptions) => request('getLab', {}, options),
 *       runLabSuite: (suiteId: Id, options?: RequestOptions) => request('runLabSuite', { path: { suiteId } }, options),
 *     }),
 *   });
 *
 * and is listed once in `FEATURE_APIS` (./endpoints.ts). Everything else derives from that: the endpoint table
 * and the `?mock=` grammar's ids, the api.worker RPC methods (one per `request` endpoint, same name), the
 * typed `ApiClient` (the union of every feature's `client`), and the handler tables the worker side must fill
 * (`src/api/worker/{http,mock}/<feature>.ts`), which the compiler checks for completeness.
 *
 * Request parameters always have the same shape — `{ path?, query?, body? }` — so HttpBackend can turn any of
 * them into a request without per-endpoint code: `path` fills the `:name` segments (derived from the path
 * literal: a missing or extra one is a compile error), `query` becomes the search string (only set values),
 * `body` is sent as JSON.
 */
import type { Id } from './common.ts';
import type { EditMessageRequest, RegenerateMessageRequest, SendMessageRequest } from './messages.ts';
import type { SendCodeMessageRequest } from './code.ts';
import type { StreamLifecycleEvent, StreamOutcome } from './stream.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * How an endpoint is reached:
 *  - `request`: one answer per call. api.worker gets an RPC method of the same name, the client a method.
 *  - `stream`: answers `text/event-stream`; started through the stream machinery (`ClientTools.stream`).
 *  - `internal`: used by api.worker itself (stream cancel, token refresh, upload chunks, the realtime
 *    socket); no RPC method. Still an endpoint id, so the `?mock=` grammar can address it.
 */
export type EndpointKind = 'request' | 'stream' | 'internal';

declare const PARAMS: unique symbol;
declare const RESULT: unique symbol;

/** One row of the endpoint table. The two symbol keys are type-only (never present at runtime). */
export interface EndpointDef<Params = unknown, Result = unknown, Kind extends EndpointKind = EndpointKind> {
  readonly method: HttpMethod;
  /** `:name` segments are path parameters (`params.path.name`). */
  readonly path: string;
  readonly kind: Kind;
  /** True for endpoints that work without a session (sign-in, sign-up, …): no token, no 401 refresh. */
  readonly anonymous: boolean;
  readonly [PARAMS]?: Params;
  readonly [RESULT]?: Result;
}

/** Path parameter names of a path literal: `'/v1/a/:aId/b/:bId'` → `'aId' | 'bId'`. */
export type PathParamName<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | PathParamName<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;

type Flatten<T> = { [K in keyof T]: T[K] };

/** `[never]` marks an absent part. */
type Part<Key extends string, T> = [T] extends [never] ? object : Readonly<Record<Key, T>>;

/** The parameter object of an endpoint (`{}` when it takes none). */
export type EndpointParamsShape<P extends string, Query, Body> = Flatten<
  Part<'path', [PathParamName<P>] extends [never] ? never : Readonly<Record<PathParamName<P>, Id>>> &
    Part<'query', Query> &
    Part<'body', Body>
>;

/** The runtime shape of every parameter object (HttpBackend builds the request from it). */
export interface RequestParts {
  readonly path?: Readonly<Record<string, string>>;
  readonly query?: object;
  readonly body?: unknown;
}

export interface EndpointBuilder<P extends string, Query = never, Body = never> {
  /** Query parameters (an object; only set values are sent). */
  query<Q extends object>(): EndpointBuilder<P, Q, Body>;
  /** JSON request body. */
  body<B>(): EndpointBuilder<P, Query, B>;
  /** Usable without a session: no bearer token, and a 401 is an answer, not a reason to refresh. */
  anonymous(): EndpointBuilder<P, Query, Body>;
  /** A `request` endpoint answering `R` (JSON validated in api.worker, or a Blob for binary routes). */
  returns<R>(): EndpointDef<EndpointParamsShape<P, Query, Body>, R, 'request'>;
  /** A `text/event-stream` endpoint (lifecycle events, then a terminal outcome). */
  streams(): EndpointDef<EndpointParamsShape<P, Query, Body>, StreamOutcome, 'stream'>;
  /** An endpoint only api.worker calls (see EndpointKind). */
  internal<R>(): EndpointDef<EndpointParamsShape<P, Query, Body>, R, 'internal'>;
}

function build<P extends string, Query, Body>(
  method: HttpMethod,
  path: P,
  anonymous: boolean,
): EndpointBuilder<P, Query, Body> {
  const row = <R, K extends EndpointKind>(kind: K) =>
    ({ method, path, kind, anonymous }) as EndpointDef<EndpointParamsShape<P, Query, Body>, R, K>;
  return {
    query: <Q extends object>() => build<P, Q, Body>(method, path, anonymous),
    body: <B>() => build<P, Query, B>(method, path, anonymous),
    anonymous: () => build<P, Query, Body>(method, path, true),
    returns: <R>() => row<R, 'request'>('request'),
    streams: () => row<StreamOutcome, 'stream'>('stream'),
    internal: <R>() => row<R, 'internal'>('internal'),
  };
}

/** Starts an endpoint row: `endpoint.get('/v1/things/:thingId').query<PageQuery>().returns<Thing>()`. */
export const endpoint = {
  get: <const P extends string>(path: P) => build<P, never, never>('GET', path, false),
  post: <const P extends string>(path: P) => build<P, never, never>('POST', path, false),
  put: <const P extends string>(path: P) => build<P, never, never>('PUT', path, false),
  patch: <const P extends string>(path: P) => build<P, never, never>('PATCH', path, false),
  delete: <const P extends string>(path: P) => build<P, never, never>('DELETE', path, false),
} as const;

export type EndpointTable = Readonly<Record<string, EndpointDef>>;

export type ParamsOfEndpoint<D> = D extends EndpointDef<infer P> ? P : never;
export type ResultOfEndpoint<D> = D extends EndpointDef<unknown, infer R> ? R : never;

/** Ids of a table's endpoints of one kind. */
export type IdsOfKind<T extends EndpointTable, K extends EndpointKind> = {
  [Id in keyof T]: T[Id]['kind'] extends K ? Id : never;
}[keyof T] &
  string;

// ── the client side ─────────────────────────────────────────────────────────────────────────────────

export interface RequestOptions {
  readonly signal?: AbortSignal;
}

export interface StreamOptions {
  /** Lifecycle events (accepted/created/completed/stopped/error), in order. Never deltas. */
  readonly onEvent: (event: StreamLifecycleEvent) => void;
}

export interface StreamHandle {
  /** Render-document id the deltas are routed to (= the assistant message's client id). */
  readonly docId: string;
  /** Settles once with the terminal state; never rejects (errors are an outcome). */
  readonly done: Promise<StreamOutcome>;
  /**
   * Stop generation. Resolves the stream with `stopped` (or `error` if the server refuses).
   *
   * A cancel that lands before the server created the reply (before `message.created`) has nothing to
   * stop: `done` then resolves with `{ kind: 'error', error: { code: 'cancelled' }, partial: null }` and
   * no further lifecycle event arrives. That is the user's own stop, never a failure to report: an
   * outcome coded `cancelled` must not show error or Retry UI. The user message exists on the server
   * only if `message.accepted` arrived before the cancel.
   */
  cancel(): void;
  /**
   * Stop watching, and leave the reply running: the request is dropped without asking the server to stop (a view that
   * goes away, the person leaving the chat). `done` then settles as `{ kind: 'error', error: { code: 'cancelled' } }`;
   * the reply goes on on the server, and a view that comes back re-attaches to it. Only `cancel` stops it.
   */
  detach(): void;
}

/** What a stream start carries (the facade adds the stream id): chat replies, and coding-agent replies (`code`). */
export type StreamRequest =
  | {
      readonly kind: 'send';
      readonly conversationId: Id;
      readonly request: SendMessageRequest;
    }
  | {
      readonly kind: 'regenerate';
      readonly conversationId: Id;
      readonly messageId: Id;
      readonly request: RegenerateMessageRequest;
    }
  | {
      readonly kind: 'edit';
      readonly conversationId: Id;
      /** The user message being edited. */
      readonly messageId: Id;
      readonly request: EditMessageRequest;
    }
  | {
      readonly kind: 'code';
      /** The agent session (its messages carry it as `conversationId`). */
      readonly sessionId: Id;
      readonly request: SendCodeMessageRequest;
    };

/** What a feature's `client` builder gets: typed against ITS OWN endpoints only. */
export interface ClientTools<T extends EndpointTable> {
  /** Calls a `request` endpoint through api.worker. Rejects with ApiRequestError (contract error body). */
  readonly request: <K extends IdsOfKind<T, 'request'>>(
    endpoint: K,
    params: ParamsOfEndpoint<T[K]>,
    options?: RequestOptions,
  ) => Promise<ResultOfEndpoint<T[K]>>;
  /** Starts a stream (see StreamHandle); `docId` is where its deltas render. */
  readonly stream: (request: StreamRequest, docId: string, options: StreamOptions) => StreamHandle;
}

export interface FeatureApi<T extends EndpointTable = EndpointTable, C extends object = object> {
  readonly endpoints: T;
  /** The feature's ApiClient methods. Omit for endpoints only api.worker uses. */
  readonly client?: (tools: ClientTools<T>) => C;
}

/** Declares a feature's API (endpoints + client methods). The type parameters are inferred. */
export function defineApi<const T extends EndpointTable, C extends object = object>(
  api: FeatureApi<T, C>,
): FeatureApi<T, C> {
  return api;
}

/** `A | B` → `A & B`. */
export type UnionToIntersection<U> = (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void
  ? I
  : never;
