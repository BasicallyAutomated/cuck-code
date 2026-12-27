/**
 * A2b.17 admission, against a simulated engine whose group grows with the agents it runs:
 *
 *  - agents piling up: new ones QUEUE with a visible reason, every one finishes, none is refused, and the simulated
 *    group never passes its cap (the kernel would have killed the engine there);
 *  - mutant, admission ignoring pressure (a sample that reports no use and no pressure): the same pile-up passes the
 *    cap — the check above is what catches it;
 *  - machine pressure and engine pressure each hold new agents (the ladder's first step), the agent cap holds,
 *    priority orders the queue, an aborted wait leaves it, a subagent is admitted under the high-water mark while
 *    its parent holds the room, an uncapped engine keeps a margin of the machine free, and an unreadable sample
 *    admits by the agent cap alone.
 */
import { describe, expect, it } from 'vitest';
import { createAdmission, type AdmissionOptions, type MemorySample } from './admission.ts';
import { holdText } from './copy.ts';
import type { Pressure } from './pressure.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

/** An engine of `base` bytes whose every running agent holds `perAgent`; `running` is read through `count`. */
function engine(options: { cap: number | null; base: number; perAgent: number }) {
  let running = 0;
  let peak = 0;
  let pressure: Pressure | null = null;
  let machinePressure: Pressure | null = null;
  const used = () => options.base + running * options.perAgent;
  const sample = (): Promise<MemorySample> =>
    Promise.resolve({
      capBytes: options.cap,
      usedBytes: used(),
      machine: { availableBytes: 8 * GIB - used(), totalBytes: 8 * GIB },
      groupPressure: pressure,
      machinePressure,
    });
  return {
    sample,
    start() {
      running += 1;
      peak = Math.max(peak, used());
    },
    stop() {
      running -= 1;
    },
    peak: () => peak,
    setPressure(next: Pressure | null) {
      pressure = next;
    },
    setMachinePressure(next: Pressure | null) {
      machinePressure = next;
    },
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function pileUp(admissionSample: AdmissionOptions['sample'] | null, agents = 16) {
  const sim = engine({ cap: GIB, base: 200 * MIB, perAgent: 110 * MIB });
  const admission = createAdmission({ sample: admissionSample ?? sim.sample, recheckMs: 10 });
  const reasons: string[] = [];
  const results = await Promise.all(
    Array.from({ length: agents }, async (_, index) => {
      const slot = await admission.acquire({
        label: `agent ${String(index)}`,
        onQueue: (queued) => {
          if (queued.reason !== null) reasons.push(holdText(queued.reason));
        },
      });
      sim.start();
      await sleep(150);
      sim.stop();
      slot.release();
      return slot.heldFor === null ? 'started at once' : 'waited';
    }),
  );
  admission.close();
  return { results, reasons, peak: sim.peak(), status: admission.status() };
}

describe('admission of in-process agents', () => {
  it('agents piling up: new ones wait with a reason, all finish, the group stays under its cap', async () => {
    const run = await pileUp(null);
    expect(run.results).toHaveLength(16);
    expect(run.results.filter((result) => result === 'waited').length).toBeGreaterThan(0);
    expect(run.peak).toBeLessThanOrEqual(GIB);
    expect(run.reasons.some((text) => text.includes('the engine is using'))).toBe(true);
    expect(run.status).toMatchObject({ running: 0, queued: [], admitted: 16 });
  });

  it('mutant — admission ignoring pressure: the same pile-up passes the cap (caught by the check above)', async () => {
    const blind = (): Promise<MemorySample> =>
      Promise.resolve({ capBytes: GIB, usedBytes: 0, machine: null, groupPressure: null, machinePressure: null });
    const run = await pileUp(blind);
    expect(run.peak).toBeGreaterThan(GIB);
  });

  it('pressure holds new agents: the machine’s first, then the engine’s own; they start once it clears', async () => {
    const sim = engine({ cap: 4 * GIB, base: 100 * MIB, perAgent: 10 * MIB });
    const admission = createAdmission({ sample: sim.sample, recheckMs: 10 });
    sim.setMachinePressure({ some10: 35, full10: 1 });
    const seen: string[] = [];
    const waiting = admission.acquire({ label: 'a', onQueue: (queued) => seen.push(queued.reason?.kind ?? '') });
    await sleep(40);
    expect(seen).toContain('machine_pressure');
    sim.setMachinePressure(null);
    sim.setPressure({ some10: 2, full10: 3 });
    await sleep(40);
    expect(seen).toContain('engine_pressure');
    sim.setPressure(null);
    const slot = await waiting;
    expect(slot.heldFor?.kind).toBe('engine_pressure');
    slot.release();
    admission.close();
  });

  it('the agent cap, priority order, and an aborted wait', async () => {
    const sim = engine({ cap: null, base: 0, perAgent: 0 });
    const admission = createAdmission({ sample: sim.sample, maxAgents: 1, recheckMs: 10 });
    const first = await admission.acquire({ label: 'first' });
    const order: string[] = [];
    const low = admission.acquire({ label: 'low', priority: 0 }).then((slot) => {
      order.push('low');
      return slot;
    });
    const gone = new AbortController();
    const aborted = admission.acquire({ label: 'aborted', priority: 5, signal: gone.signal });
    const high = admission.acquire({ label: 'high', priority: 10 }).then((slot) => {
      order.push('high');
      return slot;
    });
    await sleep(20);
    expect(admission.status().queued.map((entry) => entry.label)).toEqual(['high', 'aborted', 'low']);
    expect(admission.status().queued[0]?.reason).toEqual({ kind: 'agent_limit', running: 1, limit: 1 });
    gone.abort();
    await expect(aborted).rejects.toBeDefined();
    first.release();
    (await high).release();
    (await low).release();
    expect(order).toEqual(['high', 'low']);
    admission.close();
  });

  it('a subagent is admitted under the high-water mark while its parent holds the planned room', async () => {
    const sim = engine({ cap: GIB, base: 200 * MIB, perAgent: 500 * MIB });
    const admission = createAdmission({ sample: sim.sample, recheckMs: 10, minAgentBytes: 500 * MIB });
    const parent = await admission.acquire({ label: 'parent' });
    sim.start();
    // 700 MiB used, high water 819 MiB: no planned room for another 500 MiB agent, but a child is not kept out.
    const sibling = admission.acquire({ label: 'sibling' });
    const child = await admission.acquire({ label: 'child', child: true, priority: 20 });
    await sleep(30);
    expect(admission.status().running).toBe(2);
    expect(admission.status().queued.map((entry) => `${entry.label}:${entry.reason?.kind ?? ''}`)).toEqual([
      'sibling:engine_memory',
    ]);
    child.release();
    sim.stop();
    parent.release();
    (await sibling).release();
    admission.close();
  });

  it('uncapped: the machine keeps a margin free; an unreadable sample admits by the agent cap alone', async () => {
    const low: MemorySample = {
      capBytes: null,
      usedBytes: 0,
      machine: { availableBytes: 500 * MIB, totalBytes: 8 * GIB },
      groupPressure: null,
      machinePressure: null,
    };
    const tight = createAdmission({ sample: () => Promise.resolve(low), recheckMs: 10 });
    const one = await tight.acquire({ label: 'one' }); // nothing running: nothing to wait for
    const seen: string[] = [];
    void tight.acquire({ label: 'two', onQueue: (queued) => seen.push(queued.reason?.kind ?? '') });
    await sleep(30);
    expect(seen).toEqual(['machine_memory']);
    one.release();
    tight.close();

    const errors: unknown[] = [];
    const blind = createAdmission({
      sample: () => Promise.reject(new Error('no /proc')),
      maxAgents: 2,
      recheckMs: 10,
      onError: (error) => errors.push(error),
    });
    const a = await blind.acquire({ label: 'a' });
    const b = await blind.acquire({ label: 'b' });
    expect(errors.length).toBeGreaterThan(0);
    a.release();
    b.release();
    blind.close();
  });
});
