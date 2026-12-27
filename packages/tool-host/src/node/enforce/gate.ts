/**
 * An EXTERNAL memory gate for a worker's Direct leases (D.4): on a machine that already admits memory-heavy work
 * through a gate of its own (a build host's memory gate, a CI VM's job runner, a WSL rig's job cgroup), a lease's commands must land in
 * THAT gate's scope, not in a sibling scope of the worker's making that the gate cannot see. So the gate's command
 * line replaces the worker's own `systemd-run --scope` (./scope.ts): every command, terminal and background process of
 * the lease runs as
 *
 *   <prefix, with {mem} {memMiB} {memBytes} {cores} {id} {job} filled in> <the command's own argv>
 *
 * e.g. `heavy --mem {mem} --name cc-lease:{id} --` → `heavy --mem 8 --name cc-lease:s-1a2b -- /bin/sh -c '…'`.
 *
 *   {mem}       the lease's memory in whole GiB, rounded UP (at least 1): what `heavy --mem` and `cc-job --mem <n>G` take
 *   {memMiB}    the same in MiB, rounded up
 *   {memBytes}  the same in bytes
 *   {cores}     the lease's cores, rounded up (at least 1)
 *   {id}        the lease (session) id; {job} the one command's id. Both reduced to `[A-Za-z0-9_.:-]`.
 *
 * The prefix is split on whitespace (no shell quoting: a gate's command line is a program and its flags). A lease
 * that carries no request (Full) is gated at DEFAULT_GATE_LIMITS rather than run past the gate. The machine reports
 * memory `hard` (the gate caps it) and cpu and pids `none`: the worker does not know what else the gate holds, and
 * says "external gate" when it starts.
 */
import type { JobLimits } from './scope.ts';

export interface ExternalGate {
  /** The gate's argv template; the command's own argv is appended. */
  readonly prefix: readonly string[];
  /** The lease (session) id, for `{id}`. */
  readonly leaseId?: string;
}

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
/** What a lease with no request is held to under a gate. */
export const DEFAULT_GATE_LIMITS: JobLimits = { memoryBytes: 4 * GIB, cores: 1 };
const PLACEHOLDERS = ['mem', 'memMiB', 'memBytes', 'cores', 'id', 'job'] as const;

/** The prefix in `text` split into argv; null for an empty one. Refuses an unknown `{placeholder}`. */
export function parseGatePrefix(text: string | undefined): readonly string[] | null {
  const argv = (text ?? '')
    .trim()
    .split(/\s+/)
    .filter((part) => part !== '');
  if (argv.length === 0) return null;
  for (const part of argv)
    for (const match of part.matchAll(/\{(\w+)\}/g))
      if (!(PLACEHOLDERS as readonly string[]).includes(match[1] ?? ''))
        throw new Error(`lease prefix: unknown placeholder {${match[1] ?? ''}} (known: ${PLACEHOLDERS.join(', ')})`);
  return argv;
}

const safeId = (id: string): string => id.replace(/[^A-Za-z0-9_.:-]/g, '-').slice(0, 120) || 'lease';

/** The argv a command runs as under the gate. */
export function gateArgv(
  gate: ExternalGate,
  limits: JobLimits | null,
  jobId: string,
  argv: readonly string[],
): readonly string[] {
  const held = limits ?? DEFAULT_GATE_LIMITS;
  const values: Readonly<Record<(typeof PLACEHOLDERS)[number], string>> = {
    mem: String(Math.max(1, Math.ceil(held.memoryBytes / GIB))),
    memMiB: String(Math.max(1, Math.ceil(held.memoryBytes / MIB))),
    memBytes: String(Math.floor(held.memoryBytes)),
    cores: String(Math.max(1, Math.ceil(held.cores))),
    id: safeId(gate.leaseId ?? jobId),
    job: safeId(jobId),
  };
  const filled = gate.prefix.map((part) =>
    part.replaceAll(/\{(\w+)\}/g, (whole, name: string) =>
      name in values ? values[name as keyof typeof values] : whole,
    ),
  );
  return [...filled, ...argv];
}
