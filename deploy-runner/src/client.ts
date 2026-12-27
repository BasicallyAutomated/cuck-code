/**
 * A client of the deploy runner's API over the HMAC channel (channel.ts): the hub's deploys feature and the watchdog
 * use it. An answer whose MAC does not match is treated as no answer at all (`RunnerUnreachable`), never trusted.
 */
import { signRequest, verifyResponse } from './channel.ts';
import { pinnedRequest } from './tls-pin.ts';

export class RunnerUnreachable extends Error {
  override readonly name = 'RunnerUnreachable';
}

/** The runner answered, with a refusal or an error status. */
export class RunnerRefused extends Error {
  override readonly name = 'RunnerRefused';
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface RunnerClientOptions {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly secret: string;
  readonly timeoutMs?: number;
  /** The server's certificate, pinned (tls-pin.ts): an https base URL with its own certificate. */
  readonly tlsPin?: string;
}

export class RunnerClient {
  private readonly options: RunnerClientOptions;
  constructor(options: RunnerClientOptions) {
    this.options = options;
  }

  async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const text = body === undefined ? '' : JSON.stringify(body);
    const headers = signRequest(this.options.clientId, this.options.secret, method, path, text);
    let status: number;
    let answer: string;
    let mac: string | undefined;
    try {
      const url = new URL(path, this.options.baseUrl).toString();
      if (this.options.tlsPin !== undefined) {
        const pinned = await pinnedRequest(
          url,
          { method, headers: { ...headers }, ...(text === '' ? {} : { body: text }) },
          this.options.tlsPin,
          this.options.timeoutMs ?? 10_000,
        );
        status = pinned.status;
        answer = pinned.body;
        const header = pinned.headers['x-cc-mac'];
        mac = typeof header === 'string' ? header : undefined;
      } else {
        const response = await fetch(url, {
          method,
          headers: { ...headers, ...(text === '' ? {} : { 'content-type': 'application/json' }) },
          ...(text === '' ? {} : { body: text }),
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
        });
        status = response.status;
        answer = await response.text();
        mac = response.headers.get('x-cc-mac') ?? undefined;
      }
    } catch (error) {
      throw new RunnerUnreachable(error instanceof Error ? error.message : String(error));
    }
    if (!verifyResponse(this.options.clientId, this.options.secret, headers['x-cc-nonce'], status, answer, mac)) {
      throw new RunnerUnreachable(`unsigned or wrongly signed answer (${String(status)})`);
    }
    let parsed: unknown = null;
    if (answer !== '') {
      try {
        parsed = JSON.parse(answer);
      } catch {
        throw new RunnerUnreachable('answer is not JSON');
      }
    }
    if (status >= 400) {
      const record = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
      const code = typeof record['code'] === 'string' ? record['code'] : 'error';
      const message = typeof record['message'] === 'string' ? record['message'] : `status ${String(status)}`;
      throw new RunnerRefused(status, code, message);
    }
    return parsed;
  }
}
