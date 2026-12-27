/**
 * GPU admission (DESIGN.md § Resource reservations › Enforcement › GPU memory; ledger A3.9). Consumer NVIDIA cards
 * cannot cap VRAM per process, so a GPU request is checked against `nvidia-smi` BEFORE admission and never enforced
 * after it — "admission only", and the board says so. A job asks for whole GPUs or a declared amount of VRAM; a
 * machine without `nvidia-smi` reports no GPU and refuses every GPU request.
 *
 *   nvidia-smi --query-gpu=index,uuid,name,memory.total,memory.used --format=csv,noheader,nounits
 *
 * reports MiB. The runner adds the reading to `hostStats` (the board's GPU row) and the server's scheduler places
 * GPU jobs only on machines that report one.
 */
import { execFile } from 'node:child_process';

const MIB = 1024 ** 2;

export interface Gpu {
  readonly index: number;
  readonly uuid: string;
  readonly name: string;
  readonly totalBytes: number;
  readonly usedBytes: number;
}

/** What a job asks of a machine's GPUs: whole cards, or VRAM on one card. */
export type GpuRequest =
  { readonly kind: 'whole'; readonly count: number } | { readonly kind: 'vram'; readonly bytes: number };

export type GpuAdmission =
  { readonly ok: true; readonly devices: readonly string[] } | { readonly ok: false; readonly reason: string };

/** Parses `nvidia-smi --query-gpu=index,uuid,name,memory.total,memory.used --format=csv,noheader,nounits`. */
export function parseNvidiaSmi(text: string): readonly Gpu[] {
  const gpus: Gpu[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const cells = line.split(',').map((cell) => cell.trim());
    if (cells.length < 5) throw new Error(`unreadable nvidia-smi line: ${line}`);
    const [index, uuid, name, total, used] = cells as [string, string, string, string, string];
    const numbers = [Number(index), Number(total), Number(used)];
    if (numbers.some((value) => !Number.isFinite(value))) throw new Error(`unreadable nvidia-smi line: ${line}`);
    gpus.push({ index: Number(index), uuid, name, totalBytes: Number(total) * MIB, usedBytes: Number(used) * MIB });
  }
  return gpus;
}

/**
 * Which devices a request may use now, or why not. Whole cards: that many cards with less than `idleBytes` in use
 * (somebody else's game holds a card even while it is "free" by count). VRAM: the card with the most free memory,
 * if it has the amount free. `reserved` is what already-admitted GPU jobs declared per device (uuid → bytes).
 */
export function admitGpu(
  gpus: readonly Gpu[],
  request: GpuRequest,
  reserved: ReadonlyMap<string, number> = new Map(),
  idleBytes = 512 * MIB,
): GpuAdmission {
  if (gpus.length === 0) return { ok: false, reason: 'This machine reports no GPU.' };
  const free = (gpu: Gpu): number => gpu.totalBytes - gpu.usedBytes - (reserved.get(gpu.uuid) ?? 0);
  if (request.kind === 'whole') {
    if (request.count < 1 || !Number.isInteger(request.count)) return { ok: false, reason: 'Ask for at least 1 GPU.' };
    if (request.count > gpus.length) {
      return {
        ok: false,
        reason: `It asks for ${String(request.count)} GPUs; this machine has ${String(gpus.length)}.`,
      };
    }
    const idle = gpus.filter((gpu) => gpu.usedBytes + (reserved.get(gpu.uuid) ?? 0) < idleBytes);
    if (idle.length < request.count) {
      return {
        ok: false,
        reason: `${String(request.count)} idle GPU(s) needed; ${String(idle.length)} idle now (VRAM in use).`,
      };
    }
    return { ok: true, devices: idle.slice(0, request.count).map((gpu) => gpu.uuid) };
  }
  if (request.bytes <= 0) return { ok: false, reason: 'Ask for some VRAM.' };
  const best = [...gpus].sort((a, b) => free(b) - free(a))[0];
  if (best === undefined || free(best) < request.bytes) {
    const most = best === undefined ? 0 : Math.max(0, free(best));
    return {
      ok: false,
      reason: `It asks for ${String(Math.ceil(request.bytes / MIB))} MiB of VRAM; ${String(Math.floor(most / MIB))} MiB is free.`,
    };
  }
  return { ok: true, devices: [best.uuid] };
}

/** Runs `nvidia-smi`. A machine without it (or a broken driver) answers no GPUs, never an error. */
export function readGpus(binary = 'nvidia-smi', timeoutMs = 5000): Promise<readonly Gpu[]> {
  return new Promise((resolve) => {
    execFile(
      binary,
      ['--query-gpu=index,uuid,name,memory.total,memory.used', '--format=csv,noheader,nounits'],
      { timeout: timeoutMs, windowsHide: true },
      (error, stdout) => {
        if (error !== null) {
          resolve([]);
          return;
        }
        try {
          resolve(parseNvidiaSmi(stdout));
        } catch {
          resolve([]);
        }
      },
    );
  });
}

/** The engine's device request for admitted GPUs (`--gpus device=<uuid>,…`): the Docker API's DeviceRequests. */
export function deviceRequests(devices: readonly string[]): readonly {
  readonly Driver: string;
  readonly DeviceIDs: readonly string[];
  readonly Capabilities: readonly (readonly string[])[];
}[] {
  return devices.length === 0 ? [] : [{ Driver: 'nvidia', DeviceIDs: devices, Capabilities: [['gpu']] }];
}
