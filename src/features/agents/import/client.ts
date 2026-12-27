/**
 * Parses an export file off the main thread: spawns the import worker (./import.worker.ts) for one file, as a managed
 * worker (ready handshake, a watchdog reset by the worker's progress pings, the Worker's error event), and
 * terminates it once the answer is in. A worker that cannot start or crashes is not respawned: the call fails with
 * `unreadable`, which the dialog shows as a field error.
 */
import { createManagedWorker, type WorkerLike } from '../../../workers/rpc/managed.ts';
import type { ImportParseFailure, ImportParseResult } from './parse.ts';
import type { ImportSchema } from './protocol.ts';

/** The worker's start: generous, the first spawn loads and compiles its bundle (the dev server transforms it). */
const HANDSHAKE_TIMEOUT_MS = 10_000;
/** Reading and parsing one file; the worker pings progress between its steps. */
const PARSE_BUDGET_MS = 60_000;

/** What reading a file can end with: a parse result, or `unreadable` (the worker failed, not the file). */
export type ImportReadResult = ImportParseResult | { readonly ok: false; readonly reason: 'unreadable' };

export type ImportReadFailure = ImportParseFailure | 'unreadable';

function spawnImportWorker(): WorkerLike {
  // Statically analysable: Vite bundles the worker as its own self-contained file.
  return new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module', name: 'import' });
}

export interface ReadExportOptions {
  readonly signal?: AbortSignal;
  /** Test hook: spawns the worker (default: the real import.worker). */
  readonly spawn?: () => WorkerLike;
}

/** Parses `file` in a fresh import worker. Never rejects except when `signal` aborts (an AbortError). */
export async function readExportFile(file: Blob, options: ReadExportOptions = {}): Promise<ImportReadResult> {
  const worker = createManagedWorker<ImportSchema>({
    name: 'import',
    spawn: options.spawn ?? spawnImportWorker,
    init: () => ({ init: null }),
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    budgets: { parse: PARSE_BUDGET_MS },
    maxRespawns: 0,
  });
  try {
    // Read on the main thread (asynchronous I/O, no parsing) and moved to the worker without a copy.
    const bytes = await file.arrayBuffer();
    return await worker.call(
      'parse',
      { bytes },
      { transfer: [bytes], ...(options.signal === undefined ? {} : { signal: options.signal }) },
    );
  } catch (error) {
    if (options.signal?.aborted === true) throw error;
    return { ok: false, reason: 'unreadable' };
  } finally {
    worker.dispose();
  }
}
