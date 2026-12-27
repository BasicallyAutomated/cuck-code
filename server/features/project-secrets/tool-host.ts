/**
 * Every tool result the model sees, scrubbed of the project's secrets (A3.14). Command output is already scrubbed at
 * the exec boundary (./exec-boundary.ts), but a command can also put a value somewhere else first (a file, a commit
 * message) and a later `read_file` or `grep` would hand it back. So the session's tool-host port is wrapped: each
 * result and each streamed event passes through a registry of the values in scope, every one replaced by
 * `[secret:NAME]`, before the runtime records it in the transcript or sends it to a model.
 *
 * The registry is taken fresh for each call (the secrets may have changed since the last one). A caller whose rights
 * to the project's secrets are gone gets its call refused: a result that cannot be scrubbed is not handed over.
 *
 * The server's session wiring wraps the port it gives `createRuntime`: `redactingToolHost(inProcessToolHost(host),
 * secretEnvFor(services, principal, projectId))`.
 */
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import type { SecretRegistry } from '../../core/secrets/index.ts';
import type { SecretEnvSource } from './env.ts';

/**
 * Every string in a JSON-shaped value through `registry` (values by name, plus the well-known key shapes). Unlike the
 * log scrubber it keeps every field (a result's `token` field is data here) and leaves non-plain objects alone.
 */
export function scrubResult<T>(value: T, registry: SecretRegistry): T {
  const walk = (item: unknown): unknown => {
    if (typeof item === 'string') return registry.scrub(item);
    if (Array.isArray(item)) return item.map(walk);
    if (typeof item === 'object' && item !== null && Object.getPrototypeOf(item) === Object.prototype) {
      return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, walk(inner)]));
    }
    return item;
  };
  return walk(value) as T;
}

export function redactingToolHost(port: ToolHostPort, source: SecretEnvSource): ToolHostPort {
  return {
    hello: () => port.hello(),
    setMode: (mode) => port.setMode(mode),
    onPermissionRequest: (handler) => port.onPermissionRequest(handler),
    async call(call, options) {
      const registry: SecretRegistry = await source.redactor();
      const result = await port.call(call, {
        signal: options.signal,
        ...(options.onEvent === undefined
          ? {}
          : {
              onEvent: (event) => {
                options.onEvent?.(scrubResult(event, registry));
              },
            }),
      });
      return scrubResult(result, registry);
    },
  };
}
