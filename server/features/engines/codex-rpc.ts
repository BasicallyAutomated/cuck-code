/**
 * Codex's app-server wire (`codex app-server`, its default `stdio://` transport): JSON-RPC 2.0 messages, one JSON object
 * per line, WITHOUT the `"jsonrpc"` member (measured on 0.171.0, 2026-11-29). Three shapes travel:
 *
 *  - a request (`id` + `method` + `params`), from either side: this app's `initialize`, `thread/start`, `turn/start` …,
 *    and the app-server's own questions (`item/commandExecution/requestApproval`, `mcpServer/elicitation/request` …),
 *    which wait for this side's `result`;
 *  - a response (`id` + `result`, or `id` + `error: { code, message }`);
 *  - a notification (`method` + `params`, no `id`): `turn/started`, `item/agentMessage/delta`, `turn/completed` ….
 *
 * One peer per run: it numbers its own requests, settles each with its response, and hands the rest to the run.
 */
import type { ChildProcess } from 'node:child_process';
import { readLines } from './process.ts';

type Json = Record<string, unknown>;

/** A request the app-server sent and waits on (its `id` is what the answer names). */
export interface CodexServerRequest {
  readonly id: number | string;
  readonly method: string;
  readonly params: Json;
}

/** An error the app-server answered a request with. */
export class CodexRpcError extends Error {
  readonly code: number | null;

  constructor(method: string, code: number | null, message: string) {
    super(`${method}: ${message}`);
    this.name = 'CodexRpcError';
    this.code = code;
  }
}

const record = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;

/** How long a request of this app's waits for its answer (the app-server answers at once; a turn's work is events). */
export const CALL_TIMEOUT_MS = 60_000;

export class CodexRpc {
  readonly #child: ChildProcess;
  readonly #pending = new Map<
    number,
    { readonly method: string; readonly settle: (error: Error | null, result: Json) => void }
  >();
  #next = 0;
  #closed = false;

  constructor(
    child: ChildProcess,
    handlers: {
      readonly notification: (method: string, params: Json) => void;
      readonly request: (request: CodexServerRequest) => void;
    },
  ) {
    this.#child = child;
    if (child.stdout !== null)
      readLines(child.stdout, (line) => {
        let message: Json | null;
        try {
          message = record(JSON.parse(line));
        } catch {
          return; // a line that is not JSON (a log line) is not part of the protocol
        }
        if (message === null) return;
        const id = message['id'];
        const method = message['method'];
        if (typeof method === 'string') {
          const params = record(message['params']) ?? {};
          if (typeof id === 'number' || typeof id === 'string') handlers.request({ id, method, params });
          else handlers.notification(method, params);
          return;
        }
        if (typeof id !== 'number') return;
        const waiting = this.#pending.get(id);
        if (waiting === undefined) return;
        this.#pending.delete(id);
        const error = record(message['error']);
        if (error !== null) {
          const code = typeof error['code'] === 'number' ? error['code'] : null;
          const said = typeof error['message'] === 'string' ? error['message'] : 'the app-server refused the request';
          waiting.settle(new CodexRpcError(waiting.method, code, said), {});
        } else waiting.settle(null, record(message['result']) ?? {});
      });
    child.once('exit', () => {
      this.close();
    });
    child.stdin?.on('error', () => undefined); // a closed pipe ends the run through `exit`, not a throw
  }

  /** Sends a request and resolves with its `result` (rejects with its `error`, a timeout, or the process ending). */
  call(method: string, params: unknown, timeoutMs = CALL_TIMEOUT_MS): Promise<Json> {
    if (this.#closed) return Promise.reject(new Error('the run has ended'));
    this.#next += 1;
    const id = this.#next;
    return new Promise<Json>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Codex did not answer ${method}`));
      }, timeoutMs);
      timer.unref();
      this.#pending.set(id, {
        method,
        settle: (error, result) => {
          clearTimeout(timer);
          if (error === null) resolve(result);
          else reject(error);
        },
      });
      this.#write({ id, method, params }).catch((error: unknown) => {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error instanceof Error ? error : new Error('the request was not sent'));
      });
    });
  }

  /** A notification of this app's (`initialized`). */
  notify(method: string, params?: unknown): Promise<void> {
    return this.#write(params === undefined ? { method } : { method, params });
  }

  /** Answers one of the app-server's requests. */
  respond(id: number | string, result: unknown): Promise<void> {
    return this.#write({ id, result });
  }

  /** Refuses one of the app-server's requests (a method this app does not take). */
  refuse(id: number | string, message: string): Promise<void> {
    return this.#write({ id, error: { code: -32601, message } });
  }

  /** Every request still waiting is rejected; nothing more is sent. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const waiting of this.#pending.values()) waiting.settle(new Error('the run has ended'), {});
    this.#pending.clear();
  }

  #write(message: Json): Promise<void> {
    const stdin = this.#child.stdin;
    if (this.#closed || stdin === null || stdin.destroyed) return Promise.reject(new Error('the run has ended'));
    return new Promise((resolve, reject) => {
      stdin.write(`${JSON.stringify(message)}\n`, (error) => {
        if (error === null || error === undefined) resolve();
        else reject(error);
      });
    });
  }
}
