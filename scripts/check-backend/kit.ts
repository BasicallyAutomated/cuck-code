/**
 * The backend conformance kit's machinery: one run against one server, the app's own HttpBackend as the client
 * (src/api/worker/http-backend.ts: the same requests, the same zod validation, the same stream grammar and the same
 * launch-token bearer as the shipped app), a recording fetch underneath it, and the results. The checks are in ./checks.ts, the
 * report in ./report.ts, the command in ./cli.ts.
 */
import { ENDPOINTS, type EndpointId, type RequestParts } from '../../src/api/contract/index.ts';
import { HttpBackend } from '../../src/api/worker/http-backend.ts';
import { apiErrorSchema } from '../../src/api/worker/schemas.ts';
import type { DeltaPortMessage } from '../../src/workers/markdown/protocol.ts';

export const GROUPS = [
  'connect',
  'auth',
  'contract',
  'errors',
  'pagination',
  'streams',
  'uploads',
  'realtime',
] as const;
export type Group = (typeof GROUPS)[number];
export type Status = 'pass' | 'fail' | 'skip';

export interface CheckResult {
  readonly group: Group;
  readonly name: string;
  readonly status: Status;
  /** What was seen (a failure's reason, a skip's reason, or a pass's evidence). */
  readonly detail?: string;
  /** How to fix a failure. */
  readonly hint?: string;
  readonly endpoint?: EndpointId;
  readonly ms: number;
}

export interface KitOptions {
  readonly baseUrl: string;
  /** The engine's launch token (`LOCAL_TOKEN`), the bearer of every request and the realtime hello. */
  readonly token?: string;
  /** Run the checks that create data (streams, uploads, creates): a test or staging server only. */
  readonly writes: boolean;
  /** Path-parameter values to use instead of discovering them (`{ "conversationId": "c-1" }`). */
  readonly fixtures?: Readonly<Record<string, string>>;
  /** Only these groups. */
  readonly only?: readonly Group[];
  /**
   * Only these contract areas' endpoints (./areas.ts: `auth`, `orgs`, …) in the per-endpoint checks and the
   * coverage; the session checks always run.
   */
  readonly areas?: ReadonlySet<EndpointId>;
  /** Per-step timeout (ms). Default 15 s. */
  readonly timeoutMs?: number;
}

/** A failed expectation (the check fails with this message). */
export class Expectation extends Error {
  readonly hint: string | undefined;

  constructor(message: string, hint?: string) {
    super(message);
    this.hint = hint;
  }
}

/** The check does not apply (the check is skipped with this reason). */
export class NotApplicable extends Error {}

export function expect(condition: boolean, message: string, hint?: string): asserts condition {
  if (!condition) throw new Expectation(message, hint);
}

export interface Exchange {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  /** Non-2xx only: whether the body was the contract's error envelope, and its code. */
  readonly envelope?: { readonly ok: boolean; readonly code?: string; readonly requestId?: string };
}

export const MISSING_ID = 'conformance-kit-missing-id';

export class Kit {
  readonly options: KitOptions;
  readonly results: CheckResult[] = [];
  readonly exchanges: Exchange[] = [];
  readonly backend: HttpBackend;
  readonly deltas: DeltaPortMessage[] = [];
  /** The last bearer token the client sent (the realtime hello and raw requests reuse it). */
  bearer: string | null;
  /** Endpoints the run touched (coverage). */
  readonly touched = new Map<EndpointId, Status>();

  constructor(options: KitOptions) {
    this.options = options;
    this.bearer = options.token ?? null;
    this.backend = new HttpBackend({
      baseUrl: options.baseUrl,
      fetch: (input, init) => this.fetch(input, init),
      deltaSink: (message) => this.deltas.push(message),
      allowedOrigins: [new URL(options.baseUrl).origin],
      bearer: options.token ?? null,
    });
  }

  get timeoutMs(): number {
    return this.options.timeoutMs ?? 15_000;
  }

  /**
   * The recording fetch every request goes through (HttpBackend's and the raw ones). The launch token is added when
   * the request names no `authorization`, unless it is `anonymous` (a check that the engine refuses a bare request).
   */
  async fetch(input: URL | string, init: RequestInit = {}, anonymous = false): Promise<Response> {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    if (this.options.token !== undefined && !anonymous && !headers.has('authorization')) {
      headers.set('authorization', `Bearer ${this.options.token}`);
    }
    const auth = headers.get('authorization');
    if (auth?.startsWith('Bearer ') === true) this.bearer = auth.slice('Bearer '.length);
    const signal = init.signal ?? AbortSignal.timeout(this.timeoutMs);
    const response = await fetch(url, { ...init, headers, signal });
    const method = init.method ?? 'GET';
    if (response.ok) {
      this.exchanges.push({ method, path: url.pathname, status: response.status });
      return response;
    }
    let envelope: Exchange['envelope'] = { ok: false };
    try {
      const parsed = apiErrorSchema.safeParse(await response.clone().json());
      if (parsed.success) {
        envelope = { ok: true, code: parsed.data.error.code, requestId: parsed.data.error.requestId };
      }
    } catch {
      // Not JSON: not the envelope.
    }
    this.exchanges.push({ method, path: url.pathname, status: response.status, envelope });
    return response;
  }

  /** A request outside HttpBackend (error cases), with the session's bearer unless `auth` is false. */
  async raw(
    endpoint: EndpointId,
    parts: RequestParts,
    options: { readonly auth?: boolean | string; readonly bytes?: Uint8Array<ArrayBuffer> } = {},
  ): Promise<{ readonly status: number; readonly body: unknown; readonly headers: Headers }> {
    const row = ENDPOINTS[endpoint];
    const path = row.path.replace(/:(\w+)/g, (_match, name: string) => encodeURIComponent(parts.path?.[name] ?? ''));
    const url = new URL(this.options.baseUrl.replace(/\/+$/, '') + path);
    for (const [key, value] of Object.entries(parts.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers = new Headers({ accept: 'application/json' });
    const auth = options.auth ?? true;
    if (typeof auth === 'string') headers.set('authorization', `Bearer ${auth}`);
    else if (auth && this.bearer !== null) headers.set('authorization', `Bearer ${this.bearer}`);
    let body: BodyInit | undefined;
    if (options.bytes !== undefined) {
      headers.set('content-type', 'application/octet-stream');
      body = options.bytes;
    } else if (parts.body !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(parts.body);
    }
    const response = await this.fetch(
      url,
      { method: row.method, headers, ...(body === undefined ? {} : { body }) },
      auth === false,
    );
    let parsed: unknown = null;
    const text = await response.text();
    if (text !== '') {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: response.status, body: parsed, headers: response.headers };
  }

  wants(group: Group): boolean {
    return this.options.only === undefined || this.options.only.includes(group);
  }

  /** Whether `endpoint` is in the selected areas (all are, without `areas`). */
  inAreas(endpoint: EndpointId): boolean {
    return this.options.areas === undefined || this.options.areas.has(endpoint);
  }

  /** Runs one check: `body` returns evidence for a pass, throws Expectation (fail) or NotApplicable (skip). */
  async check(
    group: Group,
    name: string,
    body: () => Promise<unknown>,
    meta: { readonly endpoint?: EndpointId; readonly hint?: string } = {},
  ): Promise<Status> {
    // Outside the selected areas: not run, not reported (the session checks of `auth`/`connect` always run).
    if (meta.endpoint !== undefined && group !== 'auth' && group !== 'connect' && !this.inAreas(meta.endpoint)) {
      return 'skip';
    }
    const started = performance.now();
    let status: Status;
    let detail: string | undefined;
    let hint: string | undefined;
    try {
      const evidence = await body();
      status = 'pass';
      detail = typeof evidence === 'string' ? evidence : undefined;
    } catch (error) {
      if (error instanceof NotApplicable) {
        status = 'skip';
        detail = error.message;
      } else {
        status = 'fail';
        detail = error instanceof Error ? error.message : String(error);
        hint = error instanceof Expectation ? (error.hint ?? meta.hint) : meta.hint;
        if (error instanceof Error && 'body' in error) {
          // An ApiFailure from HttpBackend: its contract error body says the most.
          const failure = (error as { readonly body: { readonly code: string; readonly message: string } }).body;
          detail = `${failure.code}: ${failure.message}`;
        }
      }
    }
    const result: CheckResult = {
      group,
      name,
      status,
      ms: Math.round(performance.now() - started),
      ...(detail === undefined || detail === '' ? {} : { detail }),
      ...(hint === undefined ? {} : { hint }),
      ...(meta.endpoint === undefined ? {} : { endpoint: meta.endpoint }),
    };
    this.results.push(result);
    if (meta.endpoint !== undefined) this.touch(meta.endpoint, status);
    return status;
  }

  /** Coverage: an endpoint counts as exercised once a check reached it (pass or fail). */
  touch(endpoint: EndpointId, status: Status): void {
    const previous = this.touched.get(endpoint);
    if (previous === 'fail' || (previous === 'pass' && status === 'skip')) return;
    this.touched.set(endpoint, status);
  }
}

/** Rejects after `ms` (the step's name in the message). */
export function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Expectation(`${what}: no answer within ${String(ms)} ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
