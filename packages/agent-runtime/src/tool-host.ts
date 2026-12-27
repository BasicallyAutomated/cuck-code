/**
 * The in-process `ToolHostPort`: a tool host in the same process (`@cuckcode/tool-host`'s Node or memory host), as
 * local mode and tests run it. Over the wire or a worker's channel, the host's own client implements the port.
 *
 * A host in plan mode is told which `cmd.run` the planning policy proves read-only (./planning/policy.ts ›
 * planSafeCommand), judged on the exact line it will run: its own plan branch runs that one and refuses the rest.
 */
import type { ToolHost } from '@cuckcode/tool-host/host';
import { planSafeCommand } from './planning/policy.ts';
import type { ToolHostPort } from './ports.ts';

let calls = 0;

export function inProcessToolHost(host: ToolHost): ToolHostPort {
  return {
    hello: () => Promise.resolve(host.hello()),
    async call(call, options) {
      calls += 1;
      const command = call.tool === 'cmd.run' ? (call.input as { readonly command?: unknown }).command : undefined;
      const planSafe = host.permissions.mode === 'plan' && typeof command === 'string' && planSafeCommand(command);
      const result = await host.call(
        { id: `rt-${String(calls)}`, tool: call.tool, input: call.input },
        {
          signal: options.signal,
          ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent }),
          ...(planSafe ? { planSafe: true } : {}),
        },
      );
      return result;
    },
    setMode(mode) {
      host.permissions.setMode(mode);
      return Promise.resolve();
    },
    onPermissionRequest(handler) {
      host.permissions.setAsk((request, signal) => handler(request, signal));
      return () => {
        host.permissions.setAsk(undefined);
      };
    },
  };
}
