/**
 * The engine protects itself (A2b.17; docs/architecture/engine.md § Memory). Three parts:
 *
 *   ./group.ts       which memory group the engine runs in and the cap that holds it; reported, and called out
 *                    when there is none (`problem`)
 *   ./admission.ts   new agents start only while the group and the machine have room; otherwise they wait in a
 *                    visible queue, and none is killed
 *   ./launch.ts      starting the engine in a capped group of its own (`systemd-run --scope` with MemoryMax and
 *                    MemorySwapMax=0) when nothing else gave it one
 *
 * The fourth part lives in the tool host (packages/tool-host/src/node/enforce/long-lived.ts): anything long-lived an
 * agent starts (a VM, a dev server, a database) gets a capped scope of its own, never the engine's group.
 */
import { createAdmission, type AdmissionOptions, type AgentAdmission, type MemorySample } from './admission.ts';
import { groupText, type GuardLocale } from './copy.ts';
import { readGroupUsage, readMemoryGroup, type GroupProbeOptions, type MemoryGroup } from './group.ts';
import { readGroupPressure, readMachinePressure, readMemAvailable } from './pressure.ts';

export * from './admission.ts';
export * from './copy.ts';
export * from './group.ts';
export * from './pressure.ts';
export { cappedArgv, parseBytes, ENGINE_SCOPE_ENV, type CappedLaunch } from './scope-argv.ts';

export interface SampleSources {
  readonly pressureFile?: string;
  readonly meminfoFile?: string;
}

/** One reading of the engine's group (its capped ancestor) and the machine. */
export async function sampleEngineMemory(group: MemoryGroup, sources: SampleSources = {}): Promise<MemorySample> {
  const dir = group.cappedDir ?? group.ownDir;
  const usage = dir === null ? null : await readGroupUsage(dir);
  const machine = await readMemAvailable(sources.meminfoFile);
  const machineUsed = machine === null ? 0 : machine.total - machine.available;
  return {
    capBytes: group.maxBytes,
    usedBytes: group.capped ? (usage?.usedBytes ?? 0) : (usage?.usedBytes ?? machineUsed),
    machine: machine === null ? null : { availableBytes: machine.available, totalBytes: machine.total },
    groupPressure: group.cappedDir === null ? null : await readGroupPressure(group.cappedDir),
    machinePressure: await readMachinePressure(sources.pressureFile),
  };
}

export interface MemoryGuard {
  readonly group: MemoryGroup;
  readonly admission: AgentAdmission;
  /** The group and the queue now (what a status route, the CLI and the fleet board show). */
  status(): EngineMemoryStatus;
  close(): void;
}

export interface EngineMemoryStatus {
  readonly group: MemoryGroup;
  /** The group problem in words (null when the engine is held by a cap with no swap). */
  readonly warning: string | null;
  readonly admission: ReturnType<AgentAdmission['status']>;
}

export interface MemoryGuardOptions extends Omit<AdmissionOptions, 'sample'>, GroupProbeOptions, SampleSources {
  /** A test's own reading instead of the real files. */
  readonly sample?: AdmissionOptions['sample'];
  readonly locale?: GuardLocale;
  /** Told once at start when the engine is not held by a capped group without swap. */
  readonly warn?: (message: string, group: MemoryGroup) => void;
}

export async function createMemoryGuard(options: MemoryGuardOptions = {}): Promise<MemoryGuard> {
  const group = await readMemoryGroup(options);
  const warning = group.problem === null ? null : groupText(group.problem, options.locale);
  if (warning !== null) options.warn?.(warning, group);
  const admission = createAdmission({
    ...options,
    sample: options.sample ?? (() => sampleEngineMemory(group, options)),
  });
  return {
    group,
    admission,
    status: () => ({ group, warning, admission: admission.status() }),
    close: () => {
      admission.close();
    },
  };
}
