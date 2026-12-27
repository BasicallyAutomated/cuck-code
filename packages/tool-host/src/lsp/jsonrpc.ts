/**
 * JSON-RPC 2.0 over a language server's stdio, framed by `Content-Length` headers (the LSP base protocol). The
 * connection is transport-neutral: it writes bytes through `write` and is fed what the server prints through
 * `feed`, so the Node backend (child_process) and a test's in-memory server drive the same code.
 *
 * Requests the SERVER sends the client (`workspace/configuration`, `client/registerCapability`,
 * `window/workDoneProgress/create`) are answered at once with the neutral reply LSP allows (null, or one null per
 * asked item), so a server never waits on a client that does not care.
 */

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export interface RpcError {
  readonly code: number;
  readonly message: string;
}

export class RpcFailure extends Error {
  readonly code: number;
  constructor(error: RpcError) {
    super(error.message);
    this.code = error.code;
  }
}

/** The largest frame a server may send (a big project's diagnostics or symbols fit well below it). */
export const MAX_FRAME_BYTES = 32 * 1024 * 1024;

const HEADER_END = new Uint8Array([13, 10, 13, 10]);

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** Splits a byte stream into the JSON bodies of its frames. */
export class FrameReader {
  #buffer = new Uint8Array(0);
  readonly #decoder = new TextDecoder();

  /** Every complete frame `chunk` finishes; throws on a malformed or oversized header. */
  push(chunk: Uint8Array): string[] {
    const joined = new Uint8Array(this.#buffer.length + chunk.length);
    joined.set(this.#buffer);
    joined.set(chunk, this.#buffer.length);
    this.#buffer = joined;
    const bodies: string[] = [];
    for (;;) {
      const end = indexOf(this.#buffer, HEADER_END, 0);
      if (end < 0) {
        if (this.#buffer.length > 8192) throw new Error('language server header too long');
        return bodies;
      }
      const header = this.#decoder.decode(this.#buffer.subarray(0, end));
      const match = /content-length:\s*(\d+)/i.exec(header);
      if (match?.[1] === undefined) throw new Error('language server frame without Content-Length');
      const length = Number(match[1]);
      if (length > MAX_FRAME_BYTES) throw new Error('language server frame too large');
      const start = end + HEADER_END.length;
      if (this.#buffer.length < start + length) return bodies;
      bodies.push(this.#decoder.decode(this.#buffer.subarray(start, start + length)));
      this.#buffer = this.#buffer.slice(start + length);
    }
  }
}

/** One frame's bytes. */
export function encodeFrame(message: Json): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(message));
  const header = new TextEncoder().encode(`Content-Length: ${String(body.length)}\r\n\r\n`);
  const out = new Uint8Array(header.length + body.length);
  out.set(header);
  out.set(body, header.length);
  return out;
}

interface Pending {
  readonly resolve: (value: Json) => void;
  readonly reject: (error: Error) => void;
}

export type NotificationHandler = (method: string, params: Json) => void;

export class RpcConnection {
  readonly #write: (bytes: Uint8Array) => void;
  readonly #reader = new FrameReader();
  readonly #pending = new Map<number, Pending>();
  readonly #onNotification: NotificationHandler;
  #nextId = 1;
  #closed: Error | null = null;

  constructor(write: (bytes: Uint8Array) => void, onNotification: NotificationHandler) {
    this.#write = write;
    this.#onNotification = onNotification;
  }

  get closed(): boolean {
    return this.#closed !== null;
  }

  /** What the server printed. A malformed stream closes the connection. */
  feed(chunk: Uint8Array): void {
    let bodies: string[];
    try {
      bodies = this.#reader.push(chunk);
    } catch (error) {
      this.close(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    for (const body of bodies) this.#dispatch(body);
  }

  #dispatch(body: string): void {
    let message: Readonly<Record<string, Json>>;
    try {
      const parsed = JSON.parse(body) as Json;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      message = parsed as Readonly<Record<string, Json>>;
    } catch {
      return;
    }
    const id = message['id'];
    const method = message['method'];
    if (typeof method === 'string') {
      if (id === undefined || id === null) this.#onNotification(method, message['params'] ?? null);
      else this.#answerServer(id, method, message['params'] ?? null);
      return;
    }
    if (typeof id !== 'number') return;
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    const failure = message['error'];
    if (typeof failure === 'object' && failure !== null && !Array.isArray(failure)) {
      const record = failure as Readonly<Record<string, Json>>;
      const code = typeof record['code'] === 'number' ? record['code'] : -32603;
      const text = typeof record['message'] === 'string' ? record['message'] : 'language server error';
      pending.reject(new RpcFailure({ code, message: text.slice(0, 300) }));
    } else pending.resolve(message['result'] ?? null);
  }

  #answerServer(id: Json, method: string, params: Json): void {
    let result: Json = null;
    if (method === 'workspace/configuration') {
      const items = (params as { readonly items?: readonly Json[] } | null)?.items ?? [];
      result = items.map(() => null);
    }
    this.#send({ jsonrpc: '2.0', id, result });
  }

  #send(message: Json): void {
    if (this.#closed !== null) return;
    this.#write(encodeFrame(message));
  }

  request(method: string, params: Json, signal?: AbortSignal): Promise<Json> {
    if (this.#closed !== null) return Promise.reject(this.#closed);
    const id = this.#nextId;
    this.#nextId += 1;
    return new Promise<Json>((resolve, reject) => {
      const onAbort = () => {
        if (!this.#pending.delete(id)) return;
        this.notify('$/cancelRequest', { id });
        reject(signal?.reason instanceof Error ? signal.reason : new Error('cancelled'));
      };
      this.#pending.set(id, {
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(value);
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      if (signal?.aborted === true) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
      this.#send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: Json): void {
    this.#send({ jsonrpc: '2.0', method, params });
  }

  /** Fails every pending request; later ones fail at once. */
  close(reason: Error = new Error('the language server stopped')): void {
    if (this.#closed !== null) return;
    this.#closed = reason;
    for (const pending of this.#pending.values()) pending.reject(reason);
    this.#pending.clear();
  }
}
