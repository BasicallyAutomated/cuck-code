/**
 * A3.10, the multi-machine scheduler (server/features/fleet/scheduler.ts): under a race of concurrent placements
 * over three machines with slow, jittery pressure probes, no machine's running requests ever exceed its
 * reservation — and the unsafe pump (checks before the read, commits after it without re-checking) does exceed one.
 * A job waits under synthetic pressure and starts when it clears; a waiting job moves to whichever machine frees.
 */
import { describe, expect, it } from 'vitest';
import {
  Admission,
  type JobSpec,
  type PressureReading,
  type Reservation,
  type RunningJob,
} from '../../../server/features/fleet/admission.ts';
import {
  FleetScheduler,
  type PlacementJob,
  type SchedulableMachine,
  type SchedulerWaiter,
} from '../../../server/features/fleet/scheduler.ts';

const GIB = 1024 ** 3;
const CALM: PressureReading = { someAvg10: 0.5, fullAvg10: 0, availableBytes: 64 * GIB, totalBytes: 128 * GIB };
const PRESSED: PressureReading = { ...CALM, someAvg10: 41 };
const jitter = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.random() * 6));

interface Rig {
  readonly machine: SchedulableMachine;
  readonly peak: { memoryBytes: number; cores: number; jobs: number };
  /** Sets what the machine's pressure probe answers from now on. */
  readonly press: (reading: PressureReading) => void;
}

function rig(id: string, reservation: Reservation, gpu = false): Rig {
  const peak = { memoryBytes: 0, cores: 0, jobs: 0 };
  let reading = CALM;
  const read = async (): Promise<PressureReading> => {
    await jitter();
    return reading;
  };
  const admission: Admission = new Admission({
    machineId: id,
    label: id,
    reservation,
    probe: read,
    pressureRetryMs: 10,
    onChange: () => {
      const now = admission.reservedNow();
      peak.memoryBytes = Math.max(peak.memoryBytes, now.memoryBytes);
      peak.cores = Math.max(peak.cores, now.cores);
      peak.jobs = Math.max(peak.jobs, now.jobs);
    },
  });
  return {
    machine: { id, label: id, online: true, gpu, admission, readPressure: read },
    peak,
    press: (next) => {
      reading = next;
    },
  };
}

const job = (id: string, memoryGiB: number, cores = 1, extra: Partial<PlacementJob> = {}): PlacementJob => ({
  id,
  label: id,
  request: { memoryBytes: memoryGiB * GIB, cores },
  priority: 'interactive' satisfies JobSpec['priority'],
  projectId: null,
  machineId: null,
  gpu: false,
  ...extra,
});

/**
 * The mutant: every queued job at once checks room, reads pressure, then commits WITHOUT re-checking (a check made
 * before an `await` is stale after it).
 */
class UnsafeScheduler extends FleetScheduler {
  protected override async pumpOnce(): Promise<void> {
    await Promise.all(this.waiters().map((waiter) => this.unsafe(waiter)));
    if (this.waiters().length > 0) this.scheduleRetry();
  }
  private async unsafe(waiter: SchedulerWaiter): Promise<void> {
    for (const machine of this.eligible(waiter.job)) {
      if (machine.admission.roomFor(waiter.job.request) !== null) continue;
      await machine.readPressure();
      this.commit(waiter, machine.id, machine.admission.adopt(waiter.job));
      return;
    }
  }
}

const RESERVATIONS: readonly Reservation[] = [
  { memoryBytes: 16 * GIB, cores: 8, maxJobs: 5 },
  { memoryBytes: 8 * GIB, cores: 4, maxJobs: 3 },
  { memoryBytes: 12 * GIB, cores: 6, maxJobs: 4 },
];

async function race(Type: typeof FleetScheduler, count: number): Promise<Rig[]> {
  const rigs = RESERVATIONS.map((reservation, index) => rig(`m${String(index)}`, reservation));
  const scheduler: FleetScheduler = new Type({ machines: () => rigs.map((r) => r.machine), retryMs: 5 });
  for (const r of rigs) {
    const admission = r.machine.admission;
    const original = admission.release.bind(admission);
    admission.release = (jobId: string) => {
      const had = original(jobId);
      scheduler.pump();
      return had;
    };
  }
  await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const placed = await scheduler.place(job(`j${String(index)}`, 1 + (index % 4), 1 + (index % 2)));
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 10));
      rigs.find((r) => r.machine.id === placed.machineId)?.machine.admission.release(placed.job.id);
    }),
  );
  scheduler.close();
  return rigs;
}

const within = (r: Rig, reservation: Reservation): boolean =>
  r.peak.memoryBytes <= reservation.memoryBytes &&
  r.peak.cores <= reservation.cores &&
  r.peak.jobs <= reservation.maxJobs;

describe('the multi-machine scheduler', () => {
  it('never exceeds any machine’s reservation under a race of concurrent placements', async () => {
    for (let round = 0; round < 4; round += 1) {
      const rigs = await race(FleetScheduler, 50);
      rigs.forEach((r, index) => {
        const reservation = RESERVATIONS[index] as Reservation;
        expect(within(r, reservation), `${r.machine.id} peaked at ${JSON.stringify(r.peak)}`).toBe(true);
      });
      // Work spread: more than one machine took jobs.
      expect(rigs.filter((r) => r.peak.jobs > 0).length).toBeGreaterThan(1);
    }
  });

  it('negative control: the unsafe pump exceeds a reservation', async () => {
    let exceeded = false;
    for (let round = 0; round < 6 && !exceeded; round += 1) {
      const rigs = await race(UnsafeScheduler, 50);
      exceeded = rigs.some((r, index) => !within(r, RESERVATIONS[index] as Reservation));
    }
    expect(exceeded).toBe(true);
  });

  it('waits under synthetic pressure with the machine’s reason, and starts when it clears', async () => {
    const only = rig('vega', { memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 });
    only.press(PRESSED);
    const scheduler = new FleetScheduler({ machines: () => [only.machine], retryMs: 5 });
    let placed: string | null = null;
    void scheduler.place(job('a', 2)).then((p) => (placed = p.machineId));
    await scheduler.idle();
    expect(placed).toBeNull();
    expect(scheduler.queue()[0]?.reason).toEqual({ kind: 'pressure', someAvg10: 41 });
    expect(scheduler.queue()[0]?.machineId).toBe('vega');
    only.press(CALM);
    await expect.poll(() => placed).toBe('vega');
    scheduler.close();
  });

  it('moves a waiting job to whichever machine frees first', async () => {
    const a = rig('a', { memoryBytes: 4 * GIB, cores: 4, maxJobs: 2 });
    const b = rig('b', { memoryBytes: 4 * GIB, cores: 4, maxJobs: 2 });
    const scheduler = new FleetScheduler({ machines: () => [a.machine, b.machine], retryMs: 5 });
    const first = await scheduler.place(job('fill-a', 4, 1, { machineId: 'a' }));
    await scheduler.place(job('fill-b', 4, 1, { machineId: 'b' }));
    let where: string | null = null;
    void scheduler.place(job('next', 3)).then((p) => (where = p.machineId));
    await scheduler.idle();
    expect(where).toBeNull();
    expect(scheduler.queue()[0]?.reason.kind).toBe('memory');
    a.machine.admission.release(first.job.id);
    scheduler.pump();
    await expect.poll(() => where).toBe('a');
    scheduler.close();
  });

  it('refuses at once what no machine could ever take, and keeps GPU jobs on GPU machines', async () => {
    const cpu = rig('cpu', { memoryBytes: 8 * GIB, cores: 4, maxJobs: 2 });
    const gpu = rig('gpu', { memoryBytes: 8 * GIB, cores: 4, maxJobs: 2 }, true);
    const scheduler = new FleetScheduler({ machines: () => [cpu.machine, gpu.machine], retryMs: 5 });
    await expect(scheduler.place(job('huge', 9))).rejects.toThrow(/could ever fit/);
    const placed = await scheduler.place(job('cuda', 2, 1, { gpu: true }));
    expect(placed.machineId).toBe('gpu');
    const noGpu = new FleetScheduler({ machines: () => [cpu.machine] });
    await expect(noGpu.place(job('cuda2', 1, 1, { gpu: true }))).rejects.toThrow(/GPU/);
    scheduler.close();
  });

  it('places only on opted-in machines unless the job names one', async () => {
    const off = rig('off', { memoryBytes: 8 * GIB, cores: 4, maxJobs: 2 });
    off.machine.admission.setReservation(null);
    const scheduler = new FleetScheduler({ machines: () => [off.machine] });
    await expect(scheduler.place(job('x', 1))).rejects.toThrow(/could ever fit/);
    const named: { machineId: string; job: RunningJob } = await scheduler.place(job('y', 1, 1, { machineId: 'off' }));
    expect(named.machineId).toBe('off');
    scheduler.close();
  });
});
