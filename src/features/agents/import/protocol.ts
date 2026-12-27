/**
 * The import worker's RPC surface (src/workers/rpc; environment-neutral: imported by the worker and by the main
 * thread's client, ./client.ts). One method: read an export file and parse it (./parse.ts).
 */
import type { RpcSchema } from '../../../workers/rpc/protocol.ts';
import type { ImportParseResult } from './parse.ts';

export interface ImportWorkerReady {
  /** Globals the worker verifiably sealed at init (src/workers/harden.ts): it needs no I/O at all. */
  readonly sealedGlobals: readonly string[];
}

export interface ImportSchema extends RpcSchema {
  readonly init: null;
  readonly ready: ImportWorkerReady;
  readonly methods: {
    /** Decodes the file's bytes (UTF-8; transferred, not copied) and parses them. */
    readonly parse: { readonly params: { readonly bytes: ArrayBuffer }; readonly result: ImportParseResult };
  };
  /** None: one request, one answer. */
  readonly events: Readonly<Record<string, never>>;
}
