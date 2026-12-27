/**
 * verify-resources, the W1 half's admission claims (ledger A1.10). Pure: no database, no engine. Lives in
 * the `node` vitest project through scripts/verify/resources.ts, which runs it and a mutant pass.
 */
import { describe, expect, it } from 'vitest';
import {
  Admission,
  AdmissionRefused,
  describeWait,
  type JobSpec,
  type PressureReading,
  type Reservation,
  type RunningJob,
} from './admission.ts';

const GIB = 1024 ** 3;
const CALM: PressureReading = { someAvg10: 0.5, fullAvg10: 0, availableBytes: 64 * GIB, totalBytes: 128 * GIB };
const RESERVATION: Reservation = { memoryBytes: 16 * GIB, cores: 8, maxJobs: 6 };

const job = (id: string, memoryGiB: number, cores = 1, priority: JobSpec['priority'] = 'interactive'): JobSpec => ({
  id,
  label: `job ${id}`,
  request: { memoryBytes: memoryGiB * GIB, cores },
  priority,
  projectId: null,
});

const jitter = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.random() * 8));

/** An admission that records the reserved total after every commit. */
function observed(
  options: { reservation?: Reservation | null; probe?: () => Promise<PressureReading>; Type?: typeof Admission } = {},
) {
  const peaks = { memoryBytes: 0, cores: 0, jobs: 0 };
  const Type = options.Type ?? Admission;
  const admission: Admission = new Type({
    machineId: 'hub',
    label: 'hub',
    reservation: options.reservation === undefined ? RESERVATION : options.reservation,
    probe:
      options.probe ??
      (async () => {
        await jitter();
        return CALM;
      }),
    pressureRetryMs: 20,
    onChange: () => {
      const now = admission.reservedNow();
      peaks.memoryBytes = Math.max(peaks.memoryBytes, now.memoryBytes);
      peaks.cores = Math.max(peaks.cores, now.cores);
      peaks.jobs = Math.max(peaks.jobs, now.jobs);
    },
  });
  return { admission, peaks };
}

/** Starts `count` jobs at once, each releasing after a random run; resolves when all have run. */
async function race(admission: Admission, count: number): Promise<void> {
  await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const spec = job(
        `j${String(index)}`,
        1 + (index % 5),
        1 + (index % 3),
        index % 4 === 0 ? 'background' : 'interactive',
      );
      await admission.admit(spec);
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 15));
      admission.release(spec.id);
    }),
  );
}

/**
 * The mutant: the obvious, wrong admission. Each request checks the room, awaits the pressure reading, then takes
 * its place — concurrently, so checks made before any of them commits all pass.
 */
class UnserializedAdmission extends Admission {
  override async admit(spec: JobSpec): Promise<RunningJob> {
    for (;;) {
      if (this.roomFor(spec.request) === null) {
        const reading = await this.readPressure();
        if (this.pressureReason(reading) === null) return this.place(spec);
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
}

describe('admission (A1.10)', () => {
  it('never lets running requests exceed the reservation under a race of concurrent starts', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { admission, peaks } = observed();
      await race(admission, 60);
      expect(peaks.memoryBytes).toBeLessThanOrEqual(RESERVATION.memoryBytes);
      expect(peaks.cores).toBeLessThanOrEqual(RESERVATION.cores);
      expect(peaks.jobs).toBeLessThanOrEqual(RESERVATION.maxJobs);
      // And it was really contended: the reservation was filled, not merely respected by a trickle.
      expect(peaks.memoryBytes).toBeGreaterThan(RESERVATION.memoryBytes / 2);
      expect(admission.snapshot().running).toHaveLength(0);
    }
  });

  it('the mutant (check, await, commit, unserialized) exceeds it — so the test above can fail', async () => {
    const { admission, peaks } = observed({ Type: UnserializedAdmission });
    const specs = Array.from({ length: 20 }, (_, index) => job(`m${String(index)}`, 4));
    // Each admit's own pump races the others' across the probe's await.
    await Promise.race([
      Promise.all(specs.map((spec) => admission.admit(spec))),
      new Promise((resolve) => setTimeout(resolve, 200)),
    ]);
    expect(peaks.memoryBytes).toBeGreaterThan(RESERVATION.memoryBytes);
  });

  it('holds a job under memory pressure and starts it when the pressure clears', async () => {
    let reading: PressureReading = { ...CALM, someAvg10: 34 };
    const { admission } = observed({ probe: () => Promise.resolve(reading) });
    let started = false;
    const pending = admission.admit(job('p', 2)).then(() => {
      started = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(started).toBe(false);
    const [waiting] = admission.snapshot().queue;
    expect(waiting).toMatchObject({ id: 'p', position: 1 });
    expect(waiting && describeWait('hub', waiting.reason, waiting.ahead)).toBe(
      'hub: under memory pressure (34% stalled).',
    );
    reading = { ...CALM, availableBytes: GIB };
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(started).toBe(false);
    expect(admission.snapshot().queue[0]?.reason).toEqual({ kind: 'free', availableBytes: GIB });
    reading = CALM;
    await pending;
    expect(started).toBe(true);
    expect(admission.snapshot().running.map((entry) => entry.id)).toEqual(['p']);
  });

  it('says why a job waits for room, and keeps priority order', async () => {
    const { admission } = observed({ reservation: { memoryBytes: 16 * GIB, cores: 8, maxJobs: 6 } });
    await admission.admit(job('big', 14));
    void admission.admit(job('bg', 4, 1, 'background')).catch(() => undefined);
    void admission.admit(job('ui', 4)).catch(() => undefined);
    await admission.idle();
    const queue = admission.snapshot().queue;
    expect(queue.map((entry) => entry.id)).toEqual(['ui', 'bg']);
    const text = queue.map((entry) => describeWait('hub', entry.reason, entry.ahead));
    expect(text).toEqual(['hub: 14 GiB of 16 GiB reserved.', 'Behind 1 job; hub: 14 GiB of 16 GiB reserved.']);
    admission.release('big');
    await admission.idle();
    expect(
      admission
        .snapshot()
        .running.map((entry) => entry.id)
        .sort(),
    ).toEqual(['bg', 'ui']);
  });

  it('refuses at once a job that can never fit, and one already present', async () => {
    const { admission } = observed();
    await expect(admission.admit(job('huge', 20))).rejects.toThrow(AdmissionRefused);
    await expect(admission.admit(job('huge', 20))).rejects.toThrow('It asks for 20 GiB; hub reserves 16 GiB.');
    await admission.admit(job('a', 1));
    await expect(admission.admit(job('a', 1))).rejects.toThrow('already here');
  });

  it('with the reservation off, only pressure decides (monitored, no cap)', async () => {
    const { admission } = observed({ reservation: null });
    await Promise.all(Array.from({ length: 10 }, (_, index) => admission.admit(job(`o${String(index)}`, 30))));
    expect(admission.snapshot().running).toHaveLength(10);
  });

  it('pauses admissions on request', async () => {
    const { admission } = observed();
    admission.setPaused(true);
    void admission.admit(job('w', 1)).catch(() => undefined);
    await admission.idle();
    expect(admission.snapshot().queue[0]?.reason).toEqual({ kind: 'paused' });
    admission.setPaused(false);
    await admission.idle();
    expect(admission.snapshot().running).toHaveLength(1);
  });
});
