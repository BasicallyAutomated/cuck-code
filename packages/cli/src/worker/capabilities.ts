/**
 * What this machine is, as the protocol's `CapabilityReport` (ledger A3.17): operating system, architecture, cores,
 * memory and GPUs. The hub places a GPU task, a Windows test or an ARM build by it, and never trusts it for security.
 * GPUs come from `nvidia-smi` where it exists (the same tool the runner admits GPU work with); a machine whose GPU
 * this cannot read reports none, which is honest: placement then sends GPU work elsewhere.
 */
import os from 'node:os';
import type { CapabilityReport, GpuCapability } from '../../../tool-host/src/protocol/index.ts';
import { runProgram, type Exec } from './idle.ts';

const PLATFORMS: Readonly<Record<string, string>> = { linux: 'linux', darwin: 'macos', win32: 'windows' };
const ARCHES: Readonly<Record<string, string>> = { x64: 'x86_64', arm64: 'aarch64' };

/** `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits`: one card per line, memory in MiB. */
export function parseNvidiaSmi(output: string | null): readonly GpuCapability[] {
  if (output === null) return [];
  const gpus: GpuCapability[] = [];
  for (const line of output.split('\n')) {
    const at = line.lastIndexOf(',');
    const name = (at < 0 ? line : line.slice(0, at)).trim();
    if (name === '' || name.length > 200) continue;
    const mib = at < 0 ? Number.NaN : Number(line.slice(at + 1).trim());
    gpus.push({
      vendor: 'nvidia',
      name,
      vramBytes: Number.isFinite(mib) && mib > 0 ? Math.floor(mib) * 1024 ** 2 : null,
    });
  }
  return gpus.slice(0, 16);
}

const modelOf = (model: string | undefined): string | null =>
  model === undefined || model.trim() === '' ? null : model.trim().slice(0, 200);

export async function readCapabilityReport(exec: Exec = runProgram): Promise<CapabilityReport> {
  const cpus = os.cpus();
  const gpus = parseNvidiaSmi(
    await exec('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']),
  );
  return {
    os: PLATFORMS[process.platform] ?? process.platform,
    osVersion: os.release() === '' ? null : os.release().slice(0, 80),
    arch: ARCHES[process.arch] ?? process.arch,
    cpu: { cores: Math.max(1, cpus.length), model: modelOf(cpus[0]?.model) },
    memoryBytes: os.totalmem(),
    gpus,
  };
}
