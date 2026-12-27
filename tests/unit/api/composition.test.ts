/**
 * The composed API layer: one fragment per feature per layer, aggregated by explicit lists. These checks
 * keep the aggregation honest — ids and client methods unique across features, every `request` endpoint
 * served by both backends and exposed as an RPC method — and pin the derived types call sites rely on.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ApiClient } from '../../../src/api/client.ts';
import {
  ENDPOINTS,
  ENDPOINT_IDS,
  FEATURE_APIS,
  endpoint,
  endpointDef,
  type ClientTools,
  type CursorPage,
  type EndpointParams,
  type EndpointResult,
  type EndpointTable,
  type Conversation,
  type Message,
  type PageQuery,
  type PathParamName,
  type RequestEndpointId,
  type Settings,
  type SettingsPatch,
  type StreamHandle,
} from '../../../src/api/contract/index.ts';
import { createApiHandlers } from '../../../src/api/worker/handlers.ts';
import { loadHttpRoutes } from '../../../src/api/worker/http/routes.ts';
import { MockBackend } from '../../../src/api/worker/mock-backend.ts';
import { DEFAULT_SCENARIO } from '../../../src/mocks/scenario.ts';

const requestIds = ENDPOINT_IDS.filter((id) => endpointDef(id).kind === 'request') as RequestEndpointId[];

function clientMethodNames(): string[][] {
  const tools: ClientTools<EndpointTable> = {
    request: () => Promise.resolve(null as never),
    stream: () => ({ docId: '', done: new Promise(() => undefined), cancel: () => undefined, detach: () => undefined }),
  };
  return FEATURE_APIS.map((api) => ('client' in api ? Object.keys(api.client(tools)) : []));
}

describe('aggregation', () => {
  it('endpoint ids are unique across features (a duplicate would silently replace another)', () => {
    const all = FEATURE_APIS.flatMap((api) => Object.keys(api.endpoints));
    expect(new Set(all).size).toBe(all.length);
    expect(ENDPOINT_IDS).toHaveLength(all.length);
  });

  it('client method names are unique across features and never shadow the core methods', () => {
    const all = clientMethodNames().flat();
    expect(new Set(all).size).toBe(all.length);
    for (const core of ['subscribe', 'sendTyping', 'upload']) expect(all).not.toContain(core);
  });

  it('every request endpoint has an HTTP route, a mock handler and an RPC method; nothing else does', async () => {
    expect(Object.keys(await loadHttpRoutes()).sort()).toEqual([...requestIds].sort());
    const handlers = createApiHandlers(() => {
      throw new Error('not called');
    });
    for (const id of requestIds) expect(handlers, id).toHaveProperty(id);
    // The mock serves every request endpoint (its handlers may refuse these empty params; that is fine).
    const backend = new MockBackend({ scenario: DEFAULT_SCENARIO, seed: 1, latencyScale: 0 });
    try {
      for (const id of requestIds) {
        const outcome = await Promise.resolve()
          .then(() => backend.request(id, {}, { signal: new AbortController().signal }))
          .then(
            () => 'ok',
            (error: unknown) =>
              error instanceof Error && error.message.startsWith('MockBackend: no handler') ? 'missing' : 'answered',
          );
        expect(outcome, id).not.toBe('missing');
      }
    } finally {
      backend.dispose();
    }
  });

  it('paths are unique per method, and path parameters are named segments', () => {
    const routes = ENDPOINT_IDS.map((id) => `${ENDPOINTS[id].method} ${ENDPOINTS[id].path}`);
    expect(new Set(routes).size).toBe(routes.length);
    for (const id of ENDPOINT_IDS) expect(ENDPOINTS[id].path, id).toMatch(/^\/v1(\/(:?[a-zA-Z-]+))+$/);
  });
});

describe('derived types', () => {
  it('path parameters come from the path literal', () => {
    expectTypeOf<PathParamName<'/v1/a/:aId/b/:bId/c'>>().toEqualTypeOf<'aId' | 'bId'>();
    expectTypeOf<PathParamName<'/v1/a'>>().toEqualTypeOf<never>();
    const row = endpoint.patch('/v1/things/:thingId').body<{ readonly on: boolean }>().returns<number>();
    expect(row).toEqual({ method: 'PATCH', path: '/v1/things/:thingId', kind: 'request', anonymous: false });
  });

  it('params and results per endpoint', () => {
    expectTypeOf<EndpointParams<'listMessages'>>().toEqualTypeOf<{
      readonly path: Readonly<Record<'conversationId', string>>;
      readonly query: PageQuery;
    }>();
    expectTypeOf<EndpointParams<'updateSettings'>>().toEqualTypeOf<{ readonly body: SettingsPatch }>();
    expectTypeOf<EndpointResult<'getConversation'>>().toEqualTypeOf<Conversation>();
    expectTypeOf<'sendMessage'>().not.toExtend<RequestEndpointId>();
    expectTypeOf<'cancelMessage'>().not.toExtend<RequestEndpointId>();
    expectTypeOf<'getSettings'>().toExtend<RequestEndpointId>();
  });

  it('the ApiClient keeps readable, typed call sites', () => {
    expectTypeOf<ApiClient['getSettings']>().returns.toEqualTypeOf<Promise<Settings>>();
    expectTypeOf<Parameters<ApiClient['getConversation']>[0]>().toEqualTypeOf<string>();
    expectTypeOf<Parameters<ApiClient['updateSettings']>[0]>().toEqualTypeOf<SettingsPatch>();
    expectTypeOf<ApiClient['updateSettings']>().returns.toEqualTypeOf<Promise<Settings>>();
    expectTypeOf<ApiClient['listMessages']>().returns.toEqualTypeOf<Promise<CursorPage<Message>>>();
    expectTypeOf<ApiClient['sendMessage']>().returns.toEqualTypeOf<StreamHandle>();
    expectTypeOf<ApiClient['fetchImage']>().returns.toEqualTypeOf<Promise<Blob>>();
    expectTypeOf<ApiClient>().toHaveProperty('subscribe');
    expectTypeOf<ApiClient>().toHaveProperty('upload');
  });
});
