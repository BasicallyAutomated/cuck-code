/**
 * What both engine adapters share: a push-to-pull event channel, a line reader over a child's output, and the run's
 * redactor. Every string an engine prints that leaves the adapter (an error, a tool target) goes through `scrub`
 * first: the run's own key is registered there, and the well-known token shapes are caught even when unknown.
 */
import type { ChildProcess } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { SecretRegistry } from '../../core/secrets/index.ts';
import type { EngineSignIn } from './sign-in.ts';

/** An async iterable fed by pushes: the adapter pushes as the engine prints, the relay pulls. */
export class EventChannel<T> implements AsyncIterable<T> {
  readonly #queue: T[] = [];
  readonly #waiting: ((result: IteratorResult<T>) => void)[] = [];
  #ended = false;

  push(value: T): void {
    if (this.#ended) return;
    const next = this.#waiting.shift();
    if (next !== undefined) next({ value, done: false });
    else this.#queue.push(value);
  }

  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    for (const next of this.#waiting.splice(0)) next({ value: undefined, done: true });
  }

  get ended(): boolean {
    return this.#ended;
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const value = this.#queue.shift();
        if (value !== undefined) return Promise.resolve({ value, done: false });
        if (this.#ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.#waiting.push(resolve));
      },
    };
  }
}

/** Calls `onLine` for each complete line of `stream` (UTF-8; a line longer than `maxLine` is dropped, not buffered). */
export function readLines(stream: Readable, onLine: (line: string) => void, maxLine = 4 * 1024 * 1024): void {
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    let at = buffer.indexOf('\n');
    while (at !== -1) {
      const line = buffer.slice(0, at).replace(/\r$/, '');
      buffer = buffer.slice(at + 1);
      if (line.trim() !== '') onLine(line);
      at = buffer.indexOf('\n');
    }
    if (buffer.length > maxLine) buffer = '';
  });
  stream.on('end', () => {
    if (buffer.trim() !== '') onLine(buffer);
    buffer = '';
  });
}

/** The run's redactor: its own key (when it has one) plus the shapes. */
export function redactorFor(signIn: EngineSignIn): SecretRegistry {
  const registry = new SecretRegistry();
  if (signIn.kind === 'api-key') registry.add(signIn.secret.reveal());
  return registry;
}

/** The last `limit` characters of what a child printed on stderr, kept for a failure's message (scrubbed). */
export function stderrTail(child: ChildProcess, limit = 2_000): () => string {
  let tail = '';
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    tail = (tail + chunk).slice(-limit);
  });
  return () => tail;
}

/** Ends a run's channel once the process has exited, with how it ended (the error text scrubbed). */
export function endOnExit(
  child: ChildProcess,
  events: EventChannel<EngineEvent>,
  scrub: (text: string) => string,
  stderr: () => string,
  stopping: () => boolean,
): void {
  const finish = (code: number | null, error: string | null): void => {
    if (events.ended) return;
    const reason = stopping() ? 'stopped' : code === 0 && error === null ? 'done' : 'failed';
    const message = reason === 'failed' ? scrub(error ?? (stderr().trim() || `exit ${String(code)}`)) : null;
    events.push({ type: 'ended', reason, error: message });
    events.end();
  };
  child.on('error', (error) => {
    finish(null, error.message);
  });
  child.on('exit', (code) => {
    finish(code, null);
  });
}

/**
 * Sends SIGTERM, then SIGKILL after `graceMs` if it is still running (`force`: SIGKILL at once). `group`: the child
 * leads a process group of its own (spawned `detached` on POSIX), and the signal goes to the whole group, so the tools
 * it started (a shell command and everything under it) end with it instead of running on, orphaned.
 */
export function stopChild(child: ChildProcess, force: boolean, graceMs = 5_000, group = false): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const kill = (signal: NodeJS.Signals): void => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (group && child.pid !== undefined)
      try {
        process.kill(-child.pid, signal);
        return;
      } catch {
        // The group is gone (or was never made): the child itself.
      }
    child.kill(signal);
  };
  return new Promise((resolve) => {
    child.once('exit', () => {
      resolve();
    });
    kill(force ? 'SIGKILL' : 'SIGTERM');
    if (!force)
      setTimeout(() => {
        kill('SIGKILL');
      }, graceMs).unref();
  });
}

/** Resolves true once `child` exits, false when `ms` passed first (the bound a Stop waits on its answer). */
export function exitsWithin(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const exited = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', exited);
    const timer = setTimeout(() => {
      child.off('exit', exited);
      resolve(false);
    }, ms);
    timer.unref();
  });
}

/** One line for a tool call's target: the file, the command line, the pattern or the URL; never a file's contents. */
export function targetOf(input: unknown): string {
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Record<string, unknown>;
  for (const key of TARGET_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') return value.split('\n')[0]?.slice(0, TARGET_CHARS) ?? '';
  }
  // Any other tool (this app's lent tools, MCP servers): its input as one line, so a card says what it approves and a
  // step what it did. 2026-11-26: Claude Code's `remember` card read only "mcp__app__remember", not the note it saves.
  if (Object.keys(record).length === 0) return '';
  const line = JSON.stringify(record).replace(/\s+/g, ' ');
  return line.length <= TARGET_CHARS ? line : `${line.slice(0, TARGET_CHARS - 1)}…`;
}

/** The fields that name what a call acts on, best first: a file, a command, a search, then a request's own words. */
const TARGET_KEYS = [
  'file_path',
  'filePath',
  'path',
  'command',
  'pattern',
  'url',
  'notebook_path',
  'description',
  'query',
  'text',
  'prompt',
] as const;
const TARGET_CHARS = 300;
