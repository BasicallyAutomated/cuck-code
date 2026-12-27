/**
 * How a signed webhook request leaves the server: the SSRF-safe client, https only, 10 s, the answer read up to
 * RESPONSE_RECORD_BYTES. Shared by the developers module's deliveries and the triggers' webhook outputs (A2b.5).
 * Moved here from server/features/developers/delivery.ts (L.3), which re-exports it.
 */
import type { HttpHeader } from '../../../src/api/contract/index.ts';
import { safeFetch, type SafeFetchResult } from '../net/safe-fetch.ts';

/** A delivery's answer is recorded up to this many bytes (the contract cuts at 4 kB). */
export const RESPONSE_RECORD_BYTES = 4_096;

export interface OutgoingRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** What a receiver answered. */
export interface Answer {
  readonly status: number;
  readonly headers: readonly HttpHeader[];
  readonly body: string;
  readonly durationMs: number;
}

/** Sends a signed request: resolves with the answer (any status) or rejects with a SafeFetchError. */
export type WebhookSender = (request: OutgoingRequest, signal?: AbortSignal) => Promise<Answer>;

/** The deployment's sender: the SSRF-safe client, https only, 10 s, the answer read up to RESPONSE_RECORD_BYTES. */
export const safeSender: WebhookSender = async (request, signal) => {
  const result: SafeFetchResult = await safeFetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: request.body,
    timeoutMs: 10_000,
    maxResponseBytes: RESPONSE_RECORD_BYTES,
    ...(signal === undefined ? {} : { signal }),
  });
  return { status: result.status, headers: result.headers, body: result.body, durationMs: result.durationMs };
};
