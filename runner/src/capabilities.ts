/**
 * What this machine's engine can enforce, detected at start and reported to the hub (the machines panel shows it):
 * A0.1 found every one of these differs between machines, and the board must say so rather than pretend.
 *
 *  - engine: Docker or Podman (Podman's compatibility service names itself in /version's Components);
 *  - mode: rootful, or rootless (a runner compromise is then that user, not root: A0.2 item 8);
 *  - runtime: `runsc` (gVisor) when the engine lists it, else the engine's default (runc/crun);
 *  - cpuCap: false when the engine cannot set a CPU quota (rootless Podman where the user's systemd delegates only
 *    `memory pids`: `crun: controller cpu is not available` on the build host). The board then says "no CPU cap".
 */
import type { EngineInfo, EngineVersion } from './engine.ts';

export interface RunnerCapabilities {
  readonly engine: 'docker' | 'podman';
  readonly engineVersion: string;
  readonly mode: 'rootful' | 'rootless';
  /** The runtime sandboxes get: 'runsc' when available, else the engine default (named as the engine reports it). */
  readonly runtime: string;
  readonly gvisor: boolean;
  readonly cpuCap: boolean;
  readonly memoryBytes: number | null;
  readonly cores: number | null;
  /** Plain-language limits the board shows (never hidden). */
  readonly notes: readonly string[];
}

export function detectCapabilities(info: EngineInfo, version: EngineVersion): RunnerCapabilities {
  const podman = (version.Components ?? []).some((component) => /podman/i.test(component.Name ?? ''));
  const security = info.SecurityOptions ?? [];
  const rootless = security.some((option) => /(^|,)name=rootless(,|$)/.test(option));
  const runtimes = Object.keys(info.Runtimes ?? {});
  const gvisor = runtimes.includes('runsc');
  const cpuCap = (info.CPUCfsQuota ?? info.CpuCfsQuota) === true;
  const notes: string[] = [];
  if (!cpuCap) notes.push('No CPU cap: this engine cannot set a CPU quota here (its cgroup has no cpu controller).');
  if (!gvisor) notes.push('Standard runtime (no gVisor): the container boundary is the kernel’s.');
  if (!rootless) notes.push('Rootful engine: the runner holds a root-equivalent socket.');
  return {
    engine: podman ? 'podman' : 'docker',
    engineVersion: info.ServerVersion ?? version.Version ?? 'unknown',
    mode: rootless ? 'rootless' : 'rootful',
    runtime: gvisor ? 'runsc' : (info.DefaultRuntime ?? 'runc'),
    gvisor,
    cpuCap,
    memoryBytes: typeof info.MemTotal === 'number' ? info.MemTotal : null,
    cores: typeof info.NCPU === 'number' ? info.NCPU : null,
    notes,
  };
}
