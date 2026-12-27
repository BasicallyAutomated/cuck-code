/**
 * What one SSH command's answer from the worker means (A6.1), and the registry that keeps its credential out of
 * everything that comes back. A host key that did not match, a refused credential and an unreachable device are
 * REFUSALS (audited with their outcome); only a command that really ran on the device answers its output.
 */
import { cleanTerminalOutput, readSshOutcome, type PinnedHostKey } from '../../../packages/cli/src/worker/ssh.ts';
import type { CmdRunOutput, ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import { HELD_SECRETS, SecretRegistry, secretMarker } from '../../core/secrets/index.ts';
import type { CommandClass } from './levels.ts';
import { SshRefusal } from './targets.ts';

export interface SshCommandResult {
  readonly class: CommandClass;
  readonly exitCode: number | null;
  readonly termination: CmdRunOutput['termination'] | 'killed';
  /** The device's terminal output (stdout and stderr together, through its terminal), scrubbed. */
  readonly output: string;
  readonly truncated: boolean;
  readonly durationMs: number;
}

/**
 * The credential's value and each of its lines (a private key is several), for this command's output and for the
 * server's log censoring (`HELD_SECRETS`), each replaced by `[secret:NAME]`.
 */
export function credentialRegistry(name: string, value: string): SecretRegistry {
  const registry = new SecretRegistry();
  const marker = secretMarker(name);
  const forms = [value, ...value.split('\n').map((line) => line.trim())].filter((form) => form.length >= 16);
  for (const form of forms) {
    registry.add(form, marker);
    HELD_SECRETS.add(form, marker);
  }
  return registry;
}

const killed = (kind: CommandClass, output = ''): SshCommandResult => ({
  class: kind,
  exitCode: null,
  termination: 'killed',
  output,
  truncated: false,
  durationMs: 0,
});

/** Reads the worker's answer; records the audit outcome through `finish`; throws the refusals. */
export async function settle(input: {
  readonly result: ToolResult;
  /** The command was stopped (the kill switch, the lease's end, the caller's signal). */
  readonly aborted: boolean;
  readonly kind: CommandClass;
  readonly registry: SecretRegistry;
  readonly pinned: PinnedHostKey;
  readonly finish: (outcome: string) => Promise<unknown>;
  readonly onMismatch: (presented: string | null) => Promise<unknown>;
}): Promise<SshCommandResult> {
  const { result, aborted, kind, registry, pinned, finish } = input;
  if (!result.ok) {
    await finish(aborted ? 'killed' : 'error');
    if (aborted) return killed(kind);
    throw new SshRefusal('unavailable', registry.scrub(`The worker refused the command: ${result.error.message}`));
  }
  const output = result.output as CmdRunOutput;
  if (aborted) {
    await finish('killed');
    return killed(kind, registry.scrub(cleanTerminalOutput(output.stdout)));
  }
  const outcome = readSshOutcome(output);
  if (outcome.kind === 'host_key_mismatch') {
    await finish('host_key_mismatch');
    await input.onMismatch(outcome.presented);
    throw new SshRefusal(
      'host_key',
      `The device did not present its pinned host key (${pinned.fingerprint}); nothing was sent to it.`,
    );
  }
  if (outcome.kind === 'unreachable') {
    await finish('unreachable');
    throw new SshRefusal('offline', 'The worker could not reach the device.');
  }
  if (outcome.kind === 'auth_failed' || outcome.kind === 'credential_refused') {
    await finish('auth_failed');
    throw new SshRefusal('credential', 'The device refused the credential.');
  }
  await finish(outcome.kind === 'exit' && outcome.exitCode === 0 ? 'ok' : 'failed');
  return {
    class: kind,
    exitCode: output.exitCode,
    termination: output.termination,
    output: registry.scrub(cleanTerminalOutput(output.stdout)),
    truncated: output.truncated,
    durationMs: output.durationMs,
  };
}
