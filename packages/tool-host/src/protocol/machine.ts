/**
 * Protocol 1.3: what a machine says about itself beyond its numbers (DESIGN.md § Harness ideas 10 and 11; ledger A3.16,
 * A3.17). Both are optional in `hello` and `sys.stats`: a 1.2 host sends neither, and a reader treats a missing report
 * as unknown (never as "idle" or "has no GPU").
 *
 *  - `IdleReport`: whether the person who owns the machine is away, so an idle-only worker takes work only then. Each
 *    signal is separate and may be unknown (`null`): a host without a session bus cannot see the lock screen.
 *  - `CapabilityReport`: the hardware and system, so placement by capability sends a GPU job, a Windows test or an
 *    ARM build to a machine that has it.
 *
 * The checks are hand-written and dependency-free, like ./validate.ts, so the Rust host mirrors them field for field.
 */

/** Whether the machine's person is away right now (A3.16). */
export interface IdleReport {
  /** Seconds since the last keyboard or pointer input in the console session; null when the host cannot tell. */
  readonly inputIdleSeconds: number | null;
  /** The screen is locked (or no one is signed in at the console); null when unknown. */
  readonly screenLocked: boolean | null;
  /** Outside the hours the machine's settings give its person (the worker's own schedule); null with no schedule. */
  readonly outsideHours: boolean | null;
  /** Milliseconds since the epoch when it was read. */
  readonly sampledAt: number;
}

export const GPU_VENDORS = ['nvidia', 'amd', 'intel', 'apple', 'other'] as const;
export type GpuVendor = (typeof GPU_VENDORS)[number];

export interface GpuCapability {
  readonly vendor: GpuVendor;
  /** The device's own name (`NVIDIA GeForce RTX 3080`). */
  readonly name: string;
  /** Video memory; null when the driver does not say. */
  readonly vramBytes: number | null;
}

/** What the machine is (A3.17): placement reads it, never trusts it for security. */
export interface CapabilityReport {
  /** `linux`, `macos`, `windows` or the system's own name. */
  readonly os: string;
  /** The system's version string (`24.04`, `10.0.26100`); null when unknown. */
  readonly osVersion: string | null;
  /** `x86_64`, `aarch64`, … */
  readonly arch: string;
  readonly cpu: { readonly cores: number; readonly model: string | null };
  readonly memoryBytes: number;
  readonly gpus: readonly GpuCapability[];
}

const MAX_NAME = 200;
const MAX_GPUS = 16;

type Record_ = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Record_ =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const onlyKeys = (value: Record_, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isText = (value: unknown, max = MAX_NAME): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !value.includes('\0');
const isNullableBool = (value: unknown): value is boolean | null => value === null || typeof value === 'boolean';

/** An `IdleReport` as a 1.3 peer sends it, or null for anything else (unknown fields included). */
export function parseIdleReport(value: unknown): IdleReport | null {
  if (!isObject(value) || !onlyKeys(value, ['inputIdleSeconds', 'screenLocked', 'outsideHours', 'sampledAt'])) {
    return null;
  }
  const { inputIdleSeconds, screenLocked, outsideHours, sampledAt } = value;
  if (inputIdleSeconds !== null && !isCount(inputIdleSeconds)) return null;
  if (!isNullableBool(screenLocked) || !isNullableBool(outsideHours) || !isCount(sampledAt)) return null;
  return { inputIdleSeconds, screenLocked, outsideHours, sampledAt };
}

function parseGpu(value: unknown): GpuCapability | null {
  if (!isObject(value) || !onlyKeys(value, ['vendor', 'name', 'vramBytes'])) return null;
  const { vendor, name, vramBytes } = value;
  if (typeof vendor !== 'string' || !(GPU_VENDORS as readonly string[]).includes(vendor)) return null;
  if (!isText(name) || (vramBytes !== null && !isCount(vramBytes))) return null;
  return { vendor: vendor as GpuVendor, name, vramBytes };
}

/** A `CapabilityReport` as a 1.3 peer sends it, or null for anything else. */
export function parseCapabilityReport(value: unknown): CapabilityReport | null {
  if (!isObject(value) || !onlyKeys(value, ['os', 'osVersion', 'arch', 'cpu', 'memoryBytes', 'gpus'])) return null;
  const { os, osVersion, arch, cpu, memoryBytes, gpus } = value;
  if (!isText(os, 40) || (osVersion !== null && !isText(osVersion, 80)) || !isText(arch, 40)) return null;
  if (!isObject(cpu) || !onlyKeys(cpu, ['cores', 'model'])) return null;
  const { cores, model } = cpu;
  if (!isCount(cores) || cores === 0 || (model !== null && !isText(model))) return null;
  if (!isCount(memoryBytes) || !Array.isArray(gpus) || gpus.length > MAX_GPUS) return null;
  const parsed = gpus.map(parseGpu);
  if (parsed.some((gpu) => gpu === null)) return null;
  return {
    os,
    osVersion,
    arch,
    cpu: { cores, model },
    memoryBytes,
    gpus: parsed.filter((gpu): gpu is GpuCapability => gpu !== null),
  };
}

/**
 * Whether a machine counts as away under an idle-only rule (§ Harness ideas 10: "screen locked, no input, or outside set
 * hours"): any one known signal saying so is enough. An unknown signal never counts, so a missing report is never away.
 */
export function isAway(report: IdleReport | null | undefined, minIdleSeconds: number): boolean {
  if (report === null || report === undefined) return false;
  if (report.screenLocked === true || report.outsideHours === true) return true;
  return report.inputIdleSeconds !== null && report.inputIdleSeconds >= minIdleSeconds;
}
