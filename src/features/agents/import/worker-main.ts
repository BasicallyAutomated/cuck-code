/**
 * The import worker's wiring: the RPC server (ImportSchema) and its hardening. Kept out of the entry file so unit
 * tests run the real server over a fake port.
 *
 * The worker parses an untrusted file and needs no I/O: every global that can issue a request
 * (WORKER_REQUEST_GLOBALS, `fetch` included) is sealed at init, before `ready`, whose payload lists them.
 */
import { sealGlobals, WORKER_REQUEST_GLOBALS } from '../../../workers/harden.ts';
import { createRpcServer, type RpcServer } from '../../../workers/rpc/server.ts';
import type { RpcPort } from '../../../workers/rpc/protocol.ts';
import { parseExportText } from './parse.ts';
import type { ImportSchema } from './protocol.ts';

export function startImportWorker(scope: RpcPort): RpcServer<ImportSchema> {
  return createRpcServer<ImportSchema>(scope, {
    name: 'import-worker',
    onInit: () => ({ sealedGlobals: sealGlobals(scope, WORKER_REQUEST_GLOBALS) }),
    handlers: {
      parse: ({ bytes }, ctx) => {
        const content = new TextDecoder('utf-8').decode(bytes);
        ctx.progress();
        if (ctx.signal.aborted) throw new Error('import worker: cancelled');
        return parseExportText(content);
      },
    },
  });
}
