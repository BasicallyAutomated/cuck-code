/**
 * The shape of a feature's HTTP fragment (`./<feature>.ts`): one route per `request` endpoint, either
 *  - the zod schema of its JSON answer (the common case: HttpBackend builds the request from the endpoint
 *    row and the `{ path, query, body }` params, validates the answer, logs ids and queries only), or
 *  - a function, for answers that are not plain JSON (a Blob) or need their own handling of a failure.
 */
import type * as z from 'zod';
import type {
  ApiErrorBody,
  ApiErrorCode,
  EndpointId,
  FeatureApi,
  IdsOfKind,
  ParamsOfEndpoint,
  RequestParts,
  ResultOfEndpoint,
} from '../../contract/index.ts';
import type { ApiFailure } from '../../errors.ts';
import type { CallContext } from '../backend.ts';

export interface HttpRequestOptions {
  /** `Accept` header (default: JSON, or the event stream for stream endpoints). */
  readonly accept?: string;
  /** Raw request body (`application/octet-stream`), instead of `params.body` as JSON. */
  readonly bytes?: Blob;
}

/** What HttpBackend lends a route function. */
export interface HttpContext {
  /** Sends the request (the launch token as its bearer; a 401 re-asks where the engine is, once); rejects with ApiFailure on non-2xx. */
  request(
    endpoint: EndpointId,
    params: RequestParts,
    signal: AbortSignal,
    options?: HttpRequestOptions,
  ): Promise<Response>;
  /** `request`, then the JSON answer validated by `schema`; logged under `endpoint` with `log`. */
  json<S extends z.ZodType>(
    endpoint: EndpointId,
    params: RequestParts,
    schema: S,
    ctx: CallContext,
    log: unknown,
  ): Promise<z.output<S>>;
  /** Runs `body`, logging the outcome under `endpoint` (with `log` as its params). */
  logged<T>(
    endpoint: EndpointId,
    log: unknown,
    ctx: CallContext,
    body: (signal: AbortSignal) => Promise<T>,
  ): Promise<T>;
  /** A contract error body for a failure detected on `response`. */
  detail(code: ApiErrorCode, message: string, response: Response, retryable?: boolean): ApiErrorBody;
  networkFailure(error: unknown, signal?: AbortSignal): ApiFailure;
}

export type HttpRoute<P, R> = z.ZodType<R> | ((http: HttpContext, params: P, ctx: CallContext) => Promise<R>);

/** The HTTP fragment a feature must provide: one route per `request` endpoint (compile-checked). */
export type HttpRoutesFor<A extends FeatureApi> =
  A extends FeatureApi<infer T>
    ? { readonly [K in IdsOfKind<T, 'request'>]: HttpRoute<ParamsOfEndpoint<T[K]>, ResultOfEndpoint<T[K]>> }
    : never;
