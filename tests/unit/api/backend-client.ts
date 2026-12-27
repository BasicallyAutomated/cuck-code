/**
 * Test helper: a Backend (MockBackend / HttpBackend) seen through the same feature client methods the app
 * uses (`getSettings(options)`, `listMessages(id, query, options)`, …), called directly — no RPC, no error
 * mapping, so a refusal still rejects with the backend's ApiFailure. Core methods pass through.
 */
import {
  FEATURE_APIS,
  type ClientTools,
  type EndpointTable,
  type FeatureClient,
} from '../../../src/api/contract/index.ts';
import type { Backend } from '../../../src/api/worker/backend.ts';

export type BackendClient<B extends Backend> = FeatureClient & B;

export function withClient<B extends Backend>(backend: B): BackendClient<B> {
  const tools: ClientTools<EndpointTable> = {
    request: (endpoint, params, options) =>
      backend.request(endpoint, params as never, {
        signal: options?.signal ?? new AbortController().signal,
      }),
    stream: () => {
      throw new Error('withClient: streams go through backend.startStream');
    },
  };
  const methods = Object.assign(
    {},
    ...FEATURE_APIS.map((api) => ('client' in api ? api.client(tools) : {})),
  ) as FeatureClient;
  return new Proxy(backend, {
    get(target, property) {
      if (typeof property === 'string' && property in methods && !(property in target)) {
        return (methods as unknown as Record<string, unknown>)[property];
      }
      // Without the proxy as receiver: the backends keep their state in private fields.
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  }) as BackendClient<B>;
}
