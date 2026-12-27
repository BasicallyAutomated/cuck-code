/**
 * Placement by capability (ledger A3.17; DESIGN.md § Harness ideas 11). Pure: what a task needs of a machine (a GPU, an
 * operating system, an architecture) against what the machine REPORTED about itself (tool-host `CapabilityReport`,
 * protocol 1.3). A machine that has reported nothing matches no need: unknown is never "has a GPU".
 */
import type { CapabilityReport, GpuVendor } from '../../../packages/tool-host/src/protocol/index.ts';

/** What a task needs; every field is optional and an empty set of needs matches every machine. */
export interface PlacementNeeds {
  /** `linux`, `macos` or `windows`. */
  readonly os?: string;
  /** `x86_64` or `aarch64` (the aliases `x64` and `arm64` are read as those). */
  readonly arch?: string;
  readonly gpu?: { readonly vendor?: GpuVendor; readonly minVramBytes?: number };
  /**
   * A3.26: what the machine must DECLARE it has (`docker`, `git-history`): checked against the machine's policy
   * (./policy.ts `missingFeature`), never by guessing from the command's text.
   */
  readonly features?: readonly string[];
}

/** Why a machine does not match (structured: the board words it through its copy). */
export interface NeedMiss {
  readonly need: 'unreported' | 'os' | 'arch' | 'gpu' | 'vram' | 'feature';
  /** What was asked for, as one short word or number (`windows`, `aarch64`, `nvidia`, `8589934592`). */
  readonly wanted: string;
}

const ARCH_ALIASES: Readonly<Record<string, string>> = {
  x64: 'x86_64',
  amd64: 'x86_64',
  x86_64: 'x86_64',
  arm64: 'aarch64',
  aarch64: 'aarch64',
};
const OS_ALIASES: Readonly<Record<string, string>> = { darwin: 'macos', win32: 'windows' };

export const normalizeArch = (arch: string): string => ARCH_ALIASES[arch.toLowerCase()] ?? arch.toLowerCase();
export const normalizeOs = (os: string): string => OS_ALIASES[os.toLowerCase()] ?? os.toLowerCase();

export const hasNeeds = (needs: PlacementNeeds | undefined): needs is PlacementNeeds =>
  needs !== undefined && (needs.os !== undefined || needs.arch !== undefined || needs.gpu !== undefined);

/** Null when `report` satisfies `needs`; otherwise the first need it misses. */
export function matchCapability(report: CapabilityReport | null, needs: PlacementNeeds | undefined): NeedMiss | null {
  if (!hasNeeds(needs)) return null;
  if (report === null) return { need: 'unreported', wanted: needs.os ?? needs.arch ?? 'gpu' };
  if (needs.os !== undefined && normalizeOs(report.os) !== normalizeOs(needs.os)) {
    return { need: 'os', wanted: normalizeOs(needs.os) };
  }
  if (needs.arch !== undefined && normalizeArch(report.arch) !== normalizeArch(needs.arch)) {
    return { need: 'arch', wanted: normalizeArch(needs.arch) };
  }
  if (needs.gpu !== undefined) {
    const { vendor, minVramBytes } = needs.gpu;
    const ofVendor = report.gpus.filter((gpu) => vendor === undefined || gpu.vendor === vendor);
    if (ofVendor.length === 0) return { need: 'gpu', wanted: vendor ?? 'any' };
    // A card whose driver does not say its memory cannot be shown to have enough.
    if (
      minVramBytes !== undefined &&
      !ofVendor.some((gpu) => gpu.vramBytes !== null && gpu.vramBytes >= minVramBytes)
    ) {
      return { need: 'vram', wanted: String(minVramBytes) };
    }
  }
  return null;
}

/** The hub host's own report (the server reads its own `os`; GPUs come from its stats). */
export function hubCapabilities(input: {
  readonly os: string;
  readonly arch: string;
  readonly cores: number;
  readonly memoryBytes: number;
  readonly gpus: readonly { readonly name: string; readonly totalBytes: number }[];
}): CapabilityReport {
  return {
    os: normalizeOs(input.os),
    osVersion: null,
    arch: normalizeArch(input.arch),
    cpu: { cores: Math.max(1, input.cores), model: null },
    memoryBytes: input.memoryBytes,
    gpus: input.gpus.map((gpu) => ({
      vendor: /nvidia/i.test(gpu.name) ? 'nvidia' : /amd|radeon/i.test(gpu.name) ? 'amd' : 'other',
      name: gpu.name,
      vramBytes: gpu.totalBytes,
    })),
  };
}
