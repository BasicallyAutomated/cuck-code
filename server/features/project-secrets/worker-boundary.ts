/**
 * The worker leg of secrets by reference (A3.14): a command run on a paired worker (`cuck worker`, a lease's session)
 * receives the project's secrets exactly the way a sandbox command does (./exec-boundary.ts), at the ONE moment the
 * hub hands the call to the worker, and nowhere earlier:
 *
 *  - `resolve()` runs per call, immediately before the call goes to the lease (so the caller's rights are those of
 *    the moment the command runs, and a revoked member's next command gets nothing);
 *  - the values ride the call's `env` field (to the worker over its one TLS connection, held in memory only: the
 *    worker journals call ids, never inputs) under carrier names that are not secret-shaped (`CC_SV_<n>`; the host's
 *    environment policy drops a requested name that looks like a secret), never the command line. The lease's tool
 *    audit records the command's program and never its input;
 *  - the command line names the variables only: `env -u CC_SV_0 … NAME="$CC_SV_0" … /bin/sh -c '<command>'`. The
 *    outer shell expands each value inside double quotes (a value is never parsed as shell), `env -u` drops the
 *    carriers, and the command sees only its secrets by their own names;
 *  - every result and every streamed event (a command's output) is scrubbed of the values just delivered (every
 *    common encoding), each replaced by `[secret:NAME]`, before the runtime, a transcript or a log sees it.
 *
 * Only commands receive values (`cmd.run`, `proc.spawn`); a terminal does not. A worker whose host is not POSIX
 * (Windows `cmd.exe`) is refused a command while secrets are in scope rather than run it without them.
 * The session's wiring stacks it under `redactingToolHost` (./tool-host.ts), which scrubs every other tool result:
 * when a session's placement names a worker lease (a lease opened FOR the session, `StartLease.sessionId`), its turn's
 * tool-host port is the lease's (`leaseSessionHost`, used by server/features/sessions/hosting.ts), wrapped by this and
 * by `redactingToolHost`.
 */
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import { toolError } from '../../../packages/tool-host/src/protocol/errors.ts';
import type { CallEvent, ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { SecretRegistry, secretMarker } from '../../core/secrets/index.ts';
import { machinesOf } from '../machines/module.ts';
import type { SecretEnvSource } from './env.ts';
import { secretEnvFor } from './resolver.ts';
import { scrubResult } from './tool-host.ts';

/** A secret's name as the shell sees it (checked: it is written into the command line). */
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const CARRIER = 'CC_SV_';
const RECEIVES = new Set(['cmd.run', 'proc.spawn']);

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** The command line and env that deliver `values` to `command` by name; null when none is deliverable. */
export function deliverByName(
  command: string,
  values: ReadonlyMap<string, string>,
): {
  readonly command: string;
  readonly env: Readonly<Record<string, string>>;
  readonly registry: SecretRegistry;
} | null {
  const registry = new SecretRegistry();
  const env: Record<string, string> = {};
  const unset: string[] = [];
  const assign: string[] = [];
  let index = 0;
  for (const [name, value] of values) {
    if (!NAME.test(name) || name.startsWith('CC_')) continue;
    const carrier = `${CARRIER}${String(index)}`;
    index += 1;
    env[carrier] = value;
    unset.push('-u', carrier);
    assign.push(`${name}="$${carrier}"`);
    registry.add(value, secretMarker(name));
  }
  if (index === 0) return null;
  return { command: ['env', ...unset, ...assign, '/bin/sh', '-c', quoted(command)].join(' '), env, registry };
}

export function workerSecretsToolHost(port: ToolHostPort, source: SecretEnvSource): ToolHostPort {
  let posix: Promise<boolean> | null = null;
  const isPosix = (): Promise<boolean> => {
    posix ??= port.hello().then((hello) => hello.host.platform !== 'windows' && hello.host.platform !== 'win32');
    return posix;
  };
  return {
    hello: () => port.hello(),
    setMode: (mode) => port.setMode(mode),
    onPermissionRequest: (handler) => port.onPermissionRequest(handler),
    async call(call, options) {
      if (!RECEIVES.has(call.tool)) return port.call(call, options);
      const input = call.input as { readonly command?: unknown; readonly env?: Readonly<Record<string, string>> };
      if (typeof input.command !== 'string') return port.call(call, options);
      // The boundary: the values are opened now, for this command only.
      const opened = await source.resolve();
      const values = new Map<string, string>([...opened].map(([name, secret]) => [name, secret.reveal()]));
      const delivery = deliverByName(input.command, values);
      if (delivery === null) return port.call(call, options);
      if (!(await isPosix()))
        return {
          ok: false,
          error: toolError('unsupported', 'project secrets reach POSIX workers only; this worker runs Windows'),
        };
      const result = await port.call(
        {
          ...call,
          input: { ...input, command: delivery.command, env: { ...input.env, ...delivery.env } },
        },
        {
          signal: options.signal,
          ...(options.onEvent === undefined
            ? {}
            : { onEvent: (event) => options.onEvent?.(scrubResult(event, delivery.registry)) }),
        },
      );
      return scrubResult(result, delivery.registry);
    },
  };
}

/**
 * A lease's host as the runtime's tool-host port (the session's commands run on the worker). The lease fixed its
 * permission mode and who answers the worker's questions when it opened (machines/service.ts `startLease`), so
 * `setMode` and `onPermissionRequest` change nothing here.
 */
export function leaseToolHostPort(host: {
  readonly hello: Awaited<ReturnType<ToolHostPort['hello']>>;
  call(
    call: { readonly id: string; readonly tool: string; readonly input: unknown },
    context?: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void },
  ): Promise<ToolResult>;
}): ToolHostPort {
  let calls = 0;
  return {
    hello: () => Promise.resolve(host.hello),
    async call(call, options) {
      calls += 1;
      const result = await host.call(
        { id: `lease-${String(calls)}`, tool: call.tool, input: call.input },
        { signal: options.signal, ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent }) },
      );
      return result;
    },
    setMode: () => Promise.resolve(),
    onPermissionRequest: () => () => undefined,
  };
}

/** A turn's tool host on a worker lease: the port the runtime calls, and the secrets its results are scrubbed of. */
export interface LeaseSessionHost {
  readonly port: ToolHostPort;
  readonly secrets: SecretEnvSource;
  /** The lease outlives the turn (ending it is its holder's, through the machines module): nothing to close here. */
  dispose(): Promise<void>;
}

/**
 * The tool host of `principal`'s session `sessionId` in `projectId` when the session is placed on a worker lease (a
 * lease the person opened for it, on a connected machine), else null (the session runs on the project's sandbox).
 * Its commands receive the project's secrets by name at the moment each goes to the worker (`workerSecretsToolHost`);
 * the caller stacks `redactingToolHost` over the port with the same `secrets`.
 */
export function leaseSessionHost(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId: string,
): LeaseSessionHost | null {
  const host = machinesOf(services)?.hostOfSession(sessionId, principal.userId);
  if (host === undefined) return null;
  const secrets = secretEnvFor(services, principal, projectId);
  return {
    port: workerSecretsToolHost(leaseToolHostPort(host), secrets),
    secrets,
    dispose: () => Promise.resolve(),
  };
}
