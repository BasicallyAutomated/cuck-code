/**
 * Request ids and W3C Trace Context (https://www.w3.org/TR/trace-context/).
 *
 *  - Request id: the caller's `x-request-id` when it is a sane token (a proxy's or the client's), else a new UUID.
 *    Every answer carries it in `x-request-id` and every error envelope as `requestId`; every log line has it
 *    (`reqId`).
 *  - Trace: an incoming `traceparent` is continued (same trace id, this request as a new span whose parent is the
 *    caller's); without one a new trace starts. Logs carry `traceId`, jobs enqueued by the request carry the
 *    request's `traceparent`, and the answer echoes it, so a collector (OpenTelemetry, planned) can stitch them.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const REQUEST_ID = /^[\w.:-]{1,128}$/;
const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE = '0'.repeat(32);
const ZERO_SPAN = '0'.repeat(16);

export interface TraceContext {
  readonly traceId: string;
  /** The caller's span, or null when this request started the trace. */
  readonly parentId: string | null;
  /** This request's span. */
  readonly spanId: string;
  readonly flags: string;
  /** This request as a `traceparent` header value (what downstream work continues). */
  readonly traceparent: string;
}

export function requestIdOf(header: string | string[] | undefined): string {
  return typeof header === 'string' && REQUEST_ID.test(header) ? header : randomUUID();
}

/** Continues `header` when it is a valid version-00 traceparent, else starts a new trace (sampled). */
export function traceContextOf(header: string | string[] | undefined): TraceContext {
  const match = typeof header === 'string' ? TRACEPARENT.exec(header.trim()) : null;
  const valid = match !== null && match[1] !== ZERO_TRACE && match[2] !== ZERO_SPAN;
  const traceId = valid ? (match[1] ?? '') : randomBytes(16).toString('hex');
  const parentId = valid ? (match[2] ?? null) : null;
  const flags = valid ? (match[3] ?? '01') : '01';
  const spanId = randomBytes(8).toString('hex');
  return { traceId, parentId, spanId, flags, traceparent: `00-${traceId}-${spanId}-${flags}` };
}

const TRACES = new WeakMap<IncomingMessage, TraceContext>();

/** The trace of a raw request, created on first use (the logger factory asks first). */
export function traceOf(raw: IncomingMessage): TraceContext {
  let trace = TRACES.get(raw);
  if (trace === undefined) {
    trace = traceContextOf(raw.headers['traceparent']);
    TRACES.set(raw, trace);
  }
  return trace;
}
