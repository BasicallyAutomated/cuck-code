/**
 * Request logging without secrets: one line per HTTP request — method, path (query redacted), status, duration —
 * never headers, bodies or tokens. Lines pass through the tool host's redaction as well, so a token that ends up in
 * a path (it should not) is masked too.
 */
import { redact } from '../../tool-host/src/policy/redact.ts';

export type SdkLogger = (line: string) => void;

/** `?token=…&q=…` → `?token=[redacted]&q=[redacted]`: query values can be anything, so none are logged. */
function pathOf(url: URL): string {
  const query = [...url.searchParams.keys()].map((key) => `${key}=[redacted]`).join('&');
  return query === '' ? url.pathname : `${url.pathname}?${query}`;
}

export function requestLine(method: string, url: URL, status: number | 'error', durationMs: number): string {
  return redact(`${method} ${pathOf(url)} → ${String(status)} (${String(Math.round(durationMs))} ms)`);
}

/** A fetch that logs each request through `logger`. */
export function loggingFetch(
  inner: (input: URL, init: RequestInit) => Promise<Response>,
  logger: SdkLogger,
  now: () => number = Date.now,
): (input: URL, init: RequestInit) => Promise<Response> {
  return async (input, init) => {
    const started = now();
    const method = init.method ?? 'GET';
    try {
      const response = await inner(input, init);
      logger(requestLine(method, input, response.status, now() - started));
      return response;
    } catch (error) {
      logger(requestLine(method, input, 'error', now() - started));
      throw error;
    }
  };
}
