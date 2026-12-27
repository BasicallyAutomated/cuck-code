/**
 * The ApiSchema RPC surface over a Backend. Shared by api.worker (behind createRpcServer) and the
 * in-process transport (called directly), so both paths run exactly the same code.
 *
 * Every `request` endpoint gets a method of the same name, generated from the endpoint table — adding an
 * endpoint never touches this file. The core methods (streams, uploads, realtime, dev hooks) follow.
 */
import { ENDPOINT_IDS, endpointDef, type RequestEndpointId } from '../contract/index.ts';
import type { ApiSchema, EndpointMethods } from '../protocol.ts';
import type { RpcHandlers } from '../../workers/rpc/server.ts';
import type { Backend } from './backend.ts';

/**
 * Every method a Backend serves. `attachDeltaPort`, `retargetEngine` and `syncClock` are api.worker's own (it swaps
 * the delta port, see delta-relay.ts, re-points the http backend at the local engine, and keeps the mock backend's
 * clock in step with the page's); the in-process transport has none of them and answers them as unknown methods.
 */
export type ApiBackendHandlers = Omit<RpcHandlers<ApiSchema>, 'attachDeltaPort' | 'retargetEngine' | 'syncClock'>;

const REQUEST_IDS = ENDPOINT_IDS.filter((id) => endpointDef(id).kind === 'request') as RequestEndpointId[];

/** `backend()` is read per call: api.worker creates its backend in `onInit`, after the handlers exist. */
export function createApiHandlers(backend: () => Backend): ApiBackendHandlers {
  const endpoints = Object.fromEntries(
    REQUEST_IDS.map((id) => [
      id,
      (params: never, ctx: { readonly signal: AbortSignal }) => backend().request(id, params, ctx),
    ]),
  ) as unknown as Pick<ApiBackendHandlers, keyof EndpointMethods>;
  return {
    ...endpoints,
    streamStart: (params, ctx) =>
      backend().startStream(params, {
        signal: ctx.signal,
        onEvent: (event) => {
          ctx.emit('stream.event', { streamId: params.streamId, event });
        },
      }),
    streamCancel: ({ streamId }, ctx) => backend().cancelStream(streamId, ctx),
    uploadStart: (params, ctx) =>
      backend().startUpload(params, {
        signal: ctx.signal,
        onProgress: (progress) => {
          ctx.emit('upload.progress', progress);
        },
      }),
    uploadCancel: ({ uploadId }) => backend().cancelUpload(uploadId),
    realtimeSet: ({ active }) => {
      backend().setRealtime(active);
      return null;
    },
    realtimeSend: (action) => {
      backend().sendRealtime(action);
      return null;
    },
    requestLog: () => backend().requestLog(),
    preloadMessages: ({ conversationId, count }) => backend().preloadMessages(conversationId, count),
    simulateIncoming: ({ conversationId }) => backend().simulateIncoming(conversationId),
    simulatePresence: ({ personId, presence }) => backend().simulatePresence(personId, presence),
    simulateCall: ({ conversationId, media }) => backend().simulateCall(conversationId, media),
    simulateConnection: ({ online }) => backend().simulateConnection(online),
  };
}
