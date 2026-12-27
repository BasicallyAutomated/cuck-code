/**
 * The pure parts of verify-self-update (scripts/verify/self-update.ts): the guard that keeps it off the real site,
 * the list of legs and mutants a clearing run must have passed, and the result file the app's clearance judges
 * (server/features/deploys/self-clearance.ts reads `{ verify, run, passedAt, outcomes: [{ id, passed }] }`).
 */

import { readFileSync } from 'node:fs';

export const SELF_UPDATE_VERIFY = 'self-update';

/**
 * The legs (PLAN § 7.3) and the mutants each must catch. A clearing result has every one of them, each passed; a run
 * with --no-mutants, or one that skipped a leg, does not clear.
 */
export const SELF_UPDATE_LEGS: readonly {
  readonly id: string;
  /** Negative controls: the leg run with the protection taken away must FAIL (`control:<name>`). */
  readonly controls: readonly string[];
  /** Mutants of the code: the leg run against each must FAIL (`mutant:<name>`). */
  readonly mutants: readonly string[];
}[] = [
  { id: 'build-capped', controls: ['default-builder'], mutants: [] },
  { id: 'self-happy', controls: ['no-stop-grace'], mutants: ['pause-at-submit', 'no-recover', 'report-before-resume'] },
  { id: 'build-fails', controls: [], mutants: ['build-exit-ignored'] },
  { id: 'gate-fails', controls: [], mutants: ['version-check-removed'] },
  {
    id: 'not-reversible',
    controls: [],
    mutants: ['restore-skipped', 'all-reversible', 'agent-plan-trusted', 'plan-check-removed'],
  },
  { id: 'after-deployed', controls: [], mutants: ['restore-after-deployed'] },
  {
    id: 'card-rules',
    controls: [],
    mutants: ['card-bypassed', 'policy-decides', 'clearance-ignored', 'code-ignored'],
  },
  { id: 'runner-killed', controls: ['no-runner'], mutants: [] },
  { id: 'watchdog-takes-over', controls: [], mutants: ['lock-ignored', 'never-quiet'] },
  { id: 'rollback-onto-capable', controls: [], mutants: [] },
];

/**
 * Every outcome id a clearing run must have passed: `leg:<id>`, then `control:<name>` and `mutant:<name>` for each.
 * The app's clearance requires exactly this list (server/features/deploys/self-clearance.ts REQUIRED_OUTCOMES; the
 * two are compared by tests/node/self-update/verify-result.test.ts).
 */
export const REQUIRED_OUTCOMES: readonly string[] = SELF_UPDATE_LEGS.flatMap((leg) => [
  `leg:${leg.id}`,
  ...leg.controls.map((c) => `control:${c}`),
  ...leg.mutants.map((m) => `mutant:${m}`),
]);

export interface Outcome {
  readonly id: string;
  readonly passed: boolean;
  readonly evidence: string;
}

export interface ResultFile {
  readonly verify: string;
  readonly run: string;
  /** Set only when every required outcome passed: the clearance needs it. */
  readonly passedAt: string;
  readonly outcomes: readonly Outcome[];
}

/** The result file of a run (pure). `passedAt` is empty unless every required outcome is present and passed. */
export function resultFile(run: string, outcomes: readonly Outcome[], now: Date): ResultFile {
  const passed = new Set(outcomes.filter((o) => o.passed).map((o) => o.id));
  const clean = outcomes.every((o) => o.passed) && REQUIRED_OUTCOMES.every((id) => passed.has(id));
  return { verify: SELF_UPDATE_VERIFY, run, passedAt: clean ? now.toISOString() : '', outcomes };
}

/** What the proof runs against: one site file's values (packaging/self-update/site.env.example). */
export interface ProofSite {
  readonly composeProject: string;
  readonly image: string;
  readonly targetId: string;
  readonly dataDir: string;
}

/** The real site's names: the proof refuses to run against any of them, whatever the site file says. */
export const PROTECTED_SITE = { composeProjects: ['cuckcode'], images: ['cuckcode-serve'], targetIds: ['cuckcode'] };

/** Null when the site is a throwaway one; otherwise why the proof refuses to touch it (pure). */
export function guardSite(site: ProofSite, protectedSite = PROTECTED_SITE): string | null {
  if (protectedSite.composeProjects.includes(site.composeProject))
    return `compose project '${site.composeProject}' is a real site's; the proof runs on a throwaway project only`;
  if (protectedSite.images.includes(site.image))
    return `image repository '${site.image}' is a real site's; the proof would move its tags`;
  if (protectedSite.targetIds.includes(site.targetId)) return `target '${site.targetId}' is a real site's`;
  if (!/(^|[-_/])proof([-_/]|$)/.test(site.composeProject) || !/(^|[-_/])proof([-_/]|$)/.test(site.image))
    return 'a proof site names its compose project and image with "proof" (for example ccsu-proof, ccsu-proof-serve)';
  return null;
}

/** The `docker inspect -f` format `capsHold` reads: `|`-separated, so an empty cgroup parent keeps its place. */
export const CAPS_FORMAT =
  '{{.HostConfig.Memory}}|{{.HostConfig.CpuQuota}}|{{.HostConfig.CpuPeriod}}|{{.HostConfig.CgroupParent}}|{{.HostConfig.CpuShares}}';

/** The low CPU weight the builder is made with (install-runner.sh `cpu-shares=128`, a tenth of the default 1024). */
export const BUILDER_CPU_SHARES = 128;

/**
 * The builder container's caps as `docker inspect -f CAPS_FORMAT` prints them, judged against the site's (pure).
 * With Docker's cgroupfs driver the container sits in the build slice (`CgroupParent`). With the systemd driver,
 * buildx ignores `cgroup-parent` (a cgroupfs option): the container runs in its own scope, its parent is empty, and
 * its CPU weight is the low `cpu-shares` it was made with instead of the slice's; the memory and CPU caps are the
 * same either way (and `scopeHolds` checks that the scope really carries them).
 */
export function capsHold(
  inspected: string,
  want: { readonly memoryBytes: number; readonly cpus: number; readonly slice: string },
  driver: 'systemd' | 'cgroupfs' = 'cgroupfs',
): boolean {
  const [memory, quota, period, parent, shares] = inspected.trim().split('|');
  const capped =
    Number(memory) === want.memoryBytes && Number(quota) === want.cpus * 100_000 && Number(period) === 100_000;
  if (!capped) return false;
  if (driver === 'systemd') return (parent ?? '') === '' && Number(shares) === BUILDER_CPU_SHARES;
  return parent === want.slice;
}

/**
 * Under the systemd driver, the builder container's own scope (`systemctl show docker-<id>.scope -p MemoryMax -p
 * CPUQuotaPerSecUSec`) as the kernel enforces it (pure): the memory cap in bytes and the CPU quota in seconds per
 * second. What `docker inspect` says was asked for; this is what took effect.
 */
export function scopeHolds(shown: string, want: { readonly memoryBytes: number; readonly cpus: number }): boolean {
  const value = (key: string): string | undefined => new RegExp(`^${key}=(.*)$`, 'm').exec(shown)?.[1]?.trim();
  return value('MemoryMax') === String(want.memoryBytes) && value('CPUQuotaPerSecUSec') === `${String(want.cpus)}s`;
}

/** The 95th percentile of a list of milliseconds (pure); 0 for none. */
export function p95(samples: readonly number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0;
}

/** The site file's values (KEY=VALUE, read, never sourced: the same rule as lib/common.sh). */
export function readSite(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    const key = line.slice(0, at);
    if (at < 0 || !/^CCSU_[A-Z0-9_]+$/.test(key)) throw new Error(`site file: not a CCSU_<NAME>=value line`);
    out[key] = line.slice(at + 1).replace(/^"(.*)"$/, '$1');
  }
  return out;
}
