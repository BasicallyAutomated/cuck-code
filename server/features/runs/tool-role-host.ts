/**
 * A role host over any tool host (protocol 1.2): the role's command is a background process (`proc.spawn`), its
 * output and state come from `proc.read`, a readiness command is a `cmd.run`, an artifact an `fs.read`, and stopping
 * it is `proc.kill` of the whole tree. The server host's sandbox (./hub-host.ts) and a worker's lease
 * (./worker-host.ts) both build their role hosts here, so the two cannot drift.
 */
import type { ToolName, ToolInput, ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { RunPlacement } from '../../../src/api/contract/runs.ts';
import type { FileRead, ProcessRead, RoleHost } from './types.ts';

export type ToolCaller = <T extends ToolName>(
  tool: T,
  input: ToolInput<T>,
  signal: AbortSignal,
) => Promise<ToolResult<T>>;

const PROBE_TIMEOUT_MS = 10_000;

function fail(result: {
  readonly ok: false;
  readonly error: { readonly code: string; readonly message: string };
}): Error {
  return new Error(`${result.error.code}: ${result.error.message}`);
}

export function toolRoleHost(options: {
  readonly call: ToolCaller;
  readonly placement: RunPlacement;
  readonly machineId: string | null;
  readonly machineName: string;
  readonly unit: string;
  readonly lanHost: string | null;
  /** The role's folder, relative to the tool host's root. */
  readonly cwd: string;
  readonly close: () => Promise<void>;
}): RoleHost {
  const { call, cwd } = options;
  let closed = false;
  return {
    placement: options.placement,
    machineId: options.machineId,
    machineName: options.machineName,
    unit: options.unit,
    lanHost: options.lanHost,
    async spawn(command, env, signal) {
      const result = await call('proc.spawn', { command, cwd, env, label: env['RUN_ROLE'] ?? 'role' }, signal);
      if (!result.ok) throw fail(result);
      return result.output.procId;
    },
    async read(procId, offset, signal): Promise<ProcessRead> {
      const result = await call('proc.read', { procId, offset }, signal);
      if (!result.ok) throw fail(result);
      const { data, nextOffset, state, exitCode } = result.output;
      return { data, nextOffset, state, exitCode };
    },
    async probe(command, env, signal) {
      const result = await call('cmd.run', { command, cwd, env, timeoutMs: PROBE_TIMEOUT_MS }, signal);
      return result.ok && result.output.exitCode === 0;
    },
    async readFile(path, signal): Promise<FileRead> {
      const result = await call('fs.read', { path: cwd === '.' ? path : `${cwd}/${path}` }, signal);
      if (!result.ok) return { ok: false, reason: result.error.message };
      const { content, size } = result.output;
      return { ok: true, content, sizeBytes: size, truncated: Buffer.byteLength(content) < size };
    },
    async kill(procId) {
      await call('proc.kill', { procId, tree: true }, AbortSignal.timeout(15_000));
    },
    async close() {
      if (closed) return;
      closed = true;
      await options.close().catch(() => undefined);
    },
  };
}
