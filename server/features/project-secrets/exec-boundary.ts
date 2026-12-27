/**
 * The runner's exec boundary (A3.14): the ONE place a project secret's value leaves the hub. The code module's
 * sandbox execution (server/features/code/sandbox-execution.ts) calls `atExecBoundary` immediately before it hands a
 * command to the runner, and nowhere earlier:
 *
 *  - `resolve()` runs here, so the caller's rights are those of the moment the command runs;
 *  - the values ride the runner request's `env` field (runner/src/vocabulary.ts), never its argv: an engine reports an
 *    exec's argv in its events (`exec_create: …`), and the argv is what the hub logs;
 *  - the command line names the variables only. The sandbox runs commands under `env -i` (a scrubbed environment),
 *    so a small shell in front of it copies each named variable from the exec's environment into that `env -i`
 *    list, at a slot marked by a one-time token;
 *  - the output that comes back is scrubbed with the values just delivered (every common encoding), each replaced by
 *    `[secret:NAME]`, before anything else (the tool result, the transcript, a log) sees it.
 *
 * A command that cannot take secrets this way (its argv is not `env -i …`) is refused rather than run without them.
 */
import { randomBytes } from 'node:crypto';
import { SecretRegistry, secretMarker, StreamRedactor } from '../../core/secrets/index.ts';
import type { SecretEnvSource } from './env.ts';

/** A secret's name as the shell sees it (checked again here: the KEEP script `eval`s it). */
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

// Rebuilds its arguments in order, replacing the slot (the token in CC_SECRET_SLOT) with NAME=value for each name in
// CC_SECRET_NAMES, read from its own environment; then runs them. Names are checked above, so the eval only ever
// expands `${NAME}` inside double quotes (a value is never parsed by the shell).
const KEEP = [
  'n=$#; i=0',
  'while [ "$i" -lt "$n" ]; do',
  '  a=$1; shift; i=$((i+1))',
  '  if [ "$a" = "$CC_SECRET_SLOT" ]; then',
  '    for s in $CC_SECRET_NAMES; do eval "set -- \\"\\$@\\" \\"\\$s=\\${$s}\\""; done',
  '  else set -- "$@" "$a"; fi',
  'done',
  'exec "$@"',
].join('\n');

export interface PreparedExec {
  /** The argv to send (names only). */
  readonly argv: readonly string[];
  /** The exec's environment: the values, the names list and the slot token (empty: no secrets). */
  readonly env: Readonly<Record<string, string>>;
  /** Scrubs a command's output of every value delivered. */
  readonly redact: (text: string) => string;
  /** How many secrets were delivered. */
  readonly count: number;
}

const passThrough = (argv: readonly string[]): PreparedExec => ({
  argv,
  env: {},
  redact: (text) => text,
  count: 0,
});

/**
 * Resolves `source` (at THIS moment) and prepares `argv` (`/usr/bin/env -i NAME=value … command…`) to receive the
 * values by name. No source, or no secrets in scope: the argv unchanged.
 */
export async function atExecBoundary(
  source: SecretEnvSource | undefined,
  argv: readonly string[],
): Promise<PreparedExec> {
  if (source === undefined) return passThrough(argv);
  const values = await source.resolve();
  if (values.size === 0) return passThrough(argv);
  if (argv[0] !== '/usr/bin/env' || argv[1] !== '-i') {
    throw new Error('a command that receives project secrets must run under env -i');
  }
  const registry = new SecretRegistry();
  const env: Record<string, string> = {};
  const names: string[] = [];
  for (const [name, secret] of values) {
    if (!NAME.test(name) || name.startsWith('CC_')) continue;
    const value = secret.reveal();
    env[name] = value;
    names.push(name);
    registry.add(value, secretMarker(name));
  }
  if (names.length === 0) return passThrough(argv);
  const slot = `cc-secret-slot-${randomBytes(12).toString('hex')}`;
  env['CC_SECRET_NAMES'] = names.join(' ');
  env['CC_SECRET_SLOT'] = slot;
  // The slot goes right after `-i`: the sandbox's own variables that follow (PATH, HOME, …) win over a secret that
  // shares their name, so a secret can never change how the sandbox itself behaves.
  return {
    argv: ['/bin/sh', '-c', KEEP, 'cc-secrets', argv[0], argv[1], slot, ...argv.slice(2)],
    env,
    redact: (text) => registry.scrub(text),
    count: names.length,
  };
}

/** A terminal's output sink with every secret in scope redacted, even when a value is split across chunks. */
export async function redactingStream(
  source: SecretEnvSource | undefined,
  emit: (text: string) => void,
): Promise<{ readonly write: (text: string) => void; readonly flush: () => void }> {
  if (source === undefined) return { write: emit, flush: () => undefined };
  const registry = await source.redactor();
  if (registry.size === 0) return { write: emit, flush: () => undefined };
  const stream = new StreamRedactor(registry, emit);
  return {
    write: (text) => {
      stream.write(text);
    },
    flush: () => {
      stream.flush();
    },
  };
}
