/**
 * A3.9, GPU admission (./gpu.ts): parsed from `nvidia-smi`, a VRAM request is refused when the VRAM is taken and
 * admitted when it is free; whole cards need idle cards; a machine with no GPU refuses every GPU request.
 *
 * The real-card case runs only with CC_GPU_TEST=1 (rq `--class linux-gpu`: vega's RTX 3080, in its booked window):
 * it reads the real `nvidia-smi` and checks the same rule against what the card reports right now.
 */
import { describe, expect, it } from 'vitest';
import { admitGpu, deviceRequests, parseNvidiaSmi, readGpus, type Gpu } from './gpu.ts';

const MIB = 1024 ** 2;
const SMI = [
  '0, GPU-aaaa, NVIDIA GeForce RTX 3080, 10240, 9800',
  '1, GPU-bbbb, NVIDIA GeForce RTX 3080, 10240, 200',
].join('\n');

describe('GPU admission', () => {
  it('parses nvidia-smi (MiB) into bytes', () => {
    const gpus = parseNvidiaSmi(`${SMI}\n`);
    expect(gpus).toHaveLength(2);
    expect(gpus[0]).toEqual({
      index: 0,
      uuid: 'GPU-aaaa',
      name: 'NVIDIA GeForce RTX 3080',
      totalBytes: 10240 * MIB,
      usedBytes: 9800 * MIB,
    });
    expect(() => parseNvidiaSmi('0, GPU-x, name, lots, 1')).toThrow(/unreadable/);
  });

  it('refuses VRAM that is taken and admits it where it is free', () => {
    const gpus = parseNvidiaSmi(SMI);
    expect(admitGpu(gpus, { kind: 'vram', bytes: 8000 * MIB })).toEqual({ ok: true, devices: ['GPU-bbbb'] });
    const taken = admitGpu(gpus, { kind: 'vram', bytes: 10100 * MIB });
    expect(taken.ok).toBe(false);
    if (!taken.ok) expect(taken.reason).toMatch(/10040 MiB is free/);
    // What another admitted job declared counts as taken too.
    const declared = new Map([['GPU-bbbb', 9000 * MIB]]);
    expect(admitGpu(gpus, { kind: 'vram', bytes: 2000 * MIB }, declared).ok).toBe(false);
  });

  it('whole cards: only idle ones; more than the machine has is refused', () => {
    const gpus = parseNvidiaSmi(SMI);
    expect(admitGpu(gpus, { kind: 'whole', count: 1 })).toEqual({ ok: true, devices: ['GPU-bbbb'] });
    expect(admitGpu(gpus, { kind: 'whole', count: 2 }).ok).toBe(false);
    expect(admitGpu(gpus, { kind: 'whole', count: 3 }).ok).toBe(false);
  });

  it('a machine with no GPU refuses every GPU request, and a missing nvidia-smi is no GPU', async () => {
    expect(admitGpu([], { kind: 'whole', count: 1 })).toEqual({ ok: false, reason: 'This machine reports no GPU.' });
    expect(await readGpus('/nonexistent/nvidia-smi')).toEqual([]);
  });

  it('passes admitted cards to the engine as device requests', () => {
    expect(deviceRequests([])).toEqual([]);
    expect(deviceRequests(['GPU-bbbb'])).toEqual([
      { Driver: 'nvidia', DeviceIDs: ['GPU-bbbb'], Capabilities: [['gpu']] },
    ]);
  });

  it.runIf(process.env['CC_GPU_TEST'] === '1')('on a real card: refuses more VRAM than is free right now', async () => {
    const gpus: readonly Gpu[] = await readGpus();
    expect(gpus.length).toBeGreaterThan(0);
    const card = gpus[0] as Gpu;
    const free = card.totalBytes - card.usedBytes;
    process.stdout.write(
      `gpu: ${card.name} ${String(card.totalBytes / MIB)} MiB total, ${String(card.usedBytes / MIB)} MiB used\n`,
    );
    expect(admitGpu([card], { kind: 'vram', bytes: free + MIB }).ok).toBe(false);
    // Negative control: a request that fits what is free is admitted on the same reading.
    expect(admitGpu([card], { kind: 'vram', bytes: Math.min(free, 64 * MIB) }).ok).toBe(free >= MIB);
    // Taken: declare the card's free VRAM as held by another job, and the smallest request is refused.
    const held = new Map([[card.uuid, free]]);
    expect(admitGpu([card], { kind: 'vram', bytes: MIB }, held).ok).toBe(false);
  });
});
