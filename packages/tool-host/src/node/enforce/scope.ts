/**
 * Starting a direct job inside its own limits (DESIGN.md § Resource reservations › Enforcement, "Direct on
 * Linux"; ledger A3.9), so a job that grows past its request dies ALONE and the kernel or systemd-oomd picks it,
 * never the person's login session:
 *
 *   hard   systemd-run [--user] --scope --quiet --collect --unit=<unit> -p MemoryMax=<bytes> -p MemorySwapMax=0
 *          [-p CPUQuota=<n>%] [-p TasksMax=<n>] -- /bin/sh -c 'echo 1000 > /proc/self/oom_score_adj; exec "$0" "$@"' …
 *   weak   prlimit --data=<bytes> -- …                         (per process; the board says "weak")
 *   none   the command as it is                                (watched, never capped: monitor only)
 *
 * `--scope` runs the command in the caller's process (systemd-run execs it once the scope exists), so the host's
 * process-group kill still reaches it. Each resource uses the strongest mechanism the machine has for it
 * (./probe.ts): on the build host memory and pids are hard and cpu is not capped at all.
 *
 * Freezing (the pressure ladder's second step): `systemctl [--user] freeze <unit>` for a hard scope (cgroup freezer),
 * SIGSTOP to the process group otherwise; thawing is the reverse.
 */
import type { EnforcementReport } from '../../protocol/tools.ts';
import type { EnforcementFacts } from './probe.ts';

export interface JobLimits {
  readonly memoryBytes: number;
  /** Cores (1.5 = 150% of one core). */
  readonly cores: number;
  /** Processes and threads at once; omitted = not capped. */
  readonly pids?: number;
}

export interface WrappedJob {
  /** The argv to spawn instead of the job's own (its own argv comes last). */
  readonly argv: readonly string[];
  /** The transient unit, when the job runs in one (freeze and thaw it by name). */
  readonly unit: string | null;
  /** What actually holds it, per resource (what the board shows for this job). */
  readonly applied: EnforcementReport;
}

/** A unit name systemd accepts for a job id (letters, digits, `-`, `_`, `.`; at most 200 characters). */
export function scopeUnit(jobId: string): string {
  const safe = jobId.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 180);
  return `cuck-job-${safe}.scope`;
}

const OOM_PREFIX = ['/bin/sh', '-c', 'echo 1000 > /proc/self/oom_score_adj 2>/dev/null; exec "$0" "$@"'] as const;

export function wrapJob(
  jobId: string,
  argv: readonly string[],
  limits: JobLimits,
  facts: EnforcementFacts,
  report: EnforcementReport,
): WrappedJob {
  const memory = report.memory;
  const cpu = report.cpu;
  const pids = limits.pids === undefined ? 'none' : report.pids;
  const applied: EnforcementReport = { memory, cpu, pids, gpu: report.gpu === 'none' ? 'none' : 'weak' };
  if (memory === 'hard' || cpu === 'hard' || pids === 'hard') {
    const unit = scopeUnit(jobId);
    const properties: string[] = [];
    if (memory === 'hard')
      properties.push('-p', `MemoryMax=${String(Math.floor(limits.memoryBytes))}`, '-p', 'MemorySwapMax=0');
    if (cpu === 'hard') properties.push('-p', `CPUQuota=${String(Math.max(1, Math.round(limits.cores * 100)))}%`);
    if (pids === 'hard' && limits.pids !== undefined) properties.push('-p', `TasksMax=${String(limits.pids)}`);
    const weak = memory === 'weak' ? [`--data=${String(Math.floor(limits.memoryBytes))}`] : [];
    return {
      argv: [
        'systemd-run',
        ...(facts.root ? [] : ['--user']),
        '--scope',
        '--quiet',
        '--collect',
        `--unit=${unit}`,
        ...properties,
        '--',
        ...(weak.length > 0 ? ['prlimit', ...weak, '--'] : []),
        ...OOM_PREFIX,
        ...argv,
      ],
      unit,
      applied,
    };
  }
  if (memory === 'weak') {
    // No `--nproc`: RLIMIT_NPROC counts the user's processes, not the job's (./probe.ts), so pids are never weak.
    const flags = [`--data=${String(Math.floor(limits.memoryBytes))}`];
    return { argv: ['prlimit', ...flags, '--', ...OOM_PREFIX, ...argv], unit: null, applied };
  }
  return { argv, unit: null, applied };
}

/** The command that freezes (or thaws) a job's scope through its systemd manager. */
export function freezeArgv(unit: string, freeze: boolean, facts: EnforcementFacts): readonly string[] {
  return ['systemctl', ...(facts.root ? [] : ['--user']), freeze ? 'freeze' : 'thaw', unit];
}
