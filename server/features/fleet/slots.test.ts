/**
 * A3.28, unblocking work goes first — at BOTH gates (the scheduler's commit and the machine's own admission queue):
 *  - an urgent (unblocking) job submitted with every slot full starts at once in its kept slot;
 *  - a long gate run (background) cannot take a machine's last interactive slots, which an interactive check then gets;
 *  - an inversion (an urgent job waiting behind lower-priority holders) is reported with both jobs named, and work
 *    waiting behind work of its own rank is not.
 * Mutants caught: an admission that ignores priority when it checks room (every slot is anyone's), and an inversion
 * detector that does not compare ranks.
 */
import { describe, expect, it } from 'vitest';
import { Admission, type JobSpec, type PressureReading, type ResourceRequest, type WaitReason } from './admission.ts';
import type { Priority } from './admission-types.ts';
import { inversions, type AlarmMachine } from './alarms.ts';
import { FleetScheduler, type PlacementJob } from './scheduler.ts';
import { defaultSlots, slotProblem, usableFor } from './slots.ts';

const GIB = 1024 ** 3;
const CALM: PressureReading = { someAvg10: 1, fullAvg10: 0, availableBytes: 64 * GIB, totalBytes: 128 * GIB };
const RESERVATION = { memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 };
const REQUEST: ResourceRequest = { memoryBytes: 2 * GIB, cores: 1 };

/** The mutant: room is checked as if every job were unblocking, so a held slot is anyone's. */
class PriorityBlindAdmission extends Admission {
  override roomFor(request: ResourceRequest, _priority?: Priority): WaitReason | null {
    return super.roomFor(request, 'unblocking');
  }
}

function admission(mutant = false): Admission {
  const options = { machineId: 'hub', label: 'hub', reservation: RESERVATION, probe: () => Promise.resolve(CALM) };
  const made = mutant ? new PriorityBlindAdmission(options) : new Admission(options);
  made.setSlots('default');
  return made;
}

const job = (id: string, priority: Priority): JobSpec => ({
  id,
  label: id,
  request: REQUEST,
  priority,
  projectId: 'p1',
  sessionId: `session-${id}`,
});

function scheduler(machine: Admission): FleetScheduler {
  return new FleetScheduler({
    retryMs: 5,
    machines: () => [
      {
        id: machine.machineId,
        label: machine.label,
        online: true,
        gpu: false,
        admission: machine,
        readPressure: () => Promise.resolve(CALM),
      },
    ],
  });
}

const placement = (spec: JobSpec): PlacementJob => ({ ...spec, machineId: null, gpu: false });

const running = (machine: Admission): readonly string[] =>
  machine
    .snapshot()
    .running.map((entry) => entry.id)
    .sort();

describe('the slot holds', () => {
  it('keep one slot for unblocking work from 3 jobs and an interactive one from 4; at least one stays open', () => {
    expect(defaultSlots(2)).toEqual({ kept: 0, interactive: 0 });
    expect(defaultSlots(3)).toEqual({ kept: 1, interactive: 0 });
    expect(defaultSlots(4)).toEqual({ kept: 1, interactive: 1 });
    expect(slotProblem({ kept: 2, interactive: 2 }, 4)).not.toBeNull();
    expect(usableFor(RESERVATION, defaultSlots(4), 'background')).toEqual({
      memoryBytes: 8 * GIB,
      cores: 4,
      maxJobs: 2,
    });
    expect(usableFor(RESERVATION, defaultSlots(4), 'unblocking')).toEqual(RESERVATION);
  });
});

describe('unblocking work goes first, at the machine’s own gate', () => {
  async function urgentWithEverySlotFull(mutant: boolean): Promise<{ readonly started: boolean }> {
    const machine = admission(mutant);
    // Every slot ordinary work may use is full: two background, one interactive (the third background waits).
    await machine.admit(job('gate-1', 'background'));
    await machine.admit(job('gate-2', 'background'));
    await machine.admit(job('check', 'interactive'));
    void machine.admit(job('gate-3', 'background')).catch(() => undefined);
    await machine.idle();
    let started = false;
    void machine.admit(job('fix', 'unblocking')).then(
      () => {
        started = true;
      },
      () => undefined,
    );
    await machine.idle();
    await Promise.resolve();
    machine.close();
    return { started };
  }

  it('an urgent job submitted with every slot full starts in its kept slot', async () => {
    expect((await urgentWithEverySlotFull(false)).started).toBe(true);
  });

  it('the priority-blind mutant lets ordinary work take the kept slot, and the urgent job waits', async () => {
    const machine = admission(true);
    for (const id of ['a', 'b', 'c', 'd']) await machine.admit(job(id, 'interactive'));
    let started = false;
    void machine.admit(job('fix', 'unblocking')).then(
      () => {
        started = true;
      },
      () => undefined,
    );
    await machine.idle();
    expect(started).toBe(false);
    machine.close();
    // And the real gate kept it: the fourth interactive job waits, the urgent one starts.
    const real = admission();
    for (const id of ['a', 'b', 'c']) await real.admit(job(id, 'interactive'));
    void real.admit(job('d', 'interactive')).catch(() => undefined);
    await real.idle();
    expect(real.snapshot().queue[0]?.reason).toEqual({ kind: 'reserve', slot: 'kept', held: 1 });
    await real.admit(job('fix', 'unblocking'));
    expect(running(real)).toEqual(['a', 'b', 'c', 'fix']);
    real.close();
  });

  it('an unblocking job in the kept slot never counts against the room interactive checks may use', async () => {
    const machine = admission();
    await machine.admit(job('fix', 'unblocking'));
    for (const id of ['a', 'b', 'c']) await machine.admit(job(id, 'interactive'));
    expect(running(machine)).toEqual(['a', 'b', 'c', 'fix']);
    machine.close();
  });

  it('a long gate run cannot take the last interactive slot; an interactive check then gets it', async () => {
    const machine = admission();
    await machine.admit(job('gate-1', 'background'));
    await machine.admit(job('gate-2', 'background'));
    void machine.admit(job('gate-3', 'background')).catch(() => undefined);
    await machine.idle();
    expect(machine.snapshot().queue[0]?.reason).toEqual({ kind: 'reserve', slot: 'interactive', held: 2 });
    expect(running(machine)).toEqual(['gate-1', 'gate-2']);
    // The interactive check goes ahead of the waiting gate run (its rank), into the slot held for it.
    await machine.admit(job('check', 'interactive'));
    expect(running(machine)).toEqual(['check', 'gate-1', 'gate-2']);
    machine.close();

    const mutant = admission(true);
    for (const id of ['gate-1', 'gate-2', 'gate-3', 'gate-4']) await mutant.admit(job(id, 'background'));
    expect(running(mutant)).toHaveLength(4);
    mutant.close();
  });
});

describe('unblocking work goes first, at the scheduler', () => {
  it('places an urgent job in the kept slot while everything else waits, and a gate run never takes the reserve', async () => {
    const machine = admission();
    const fleet = scheduler(machine);
    const placed: string[] = [];
    for (const [id, priority] of [
      ['gate-1', 'background'],
      ['gate-2', 'background'],
      ['gate-3', 'background'],
      ['check', 'interactive'],
    ] as const) {
      void fleet.place(placement(job(id, priority))).then(
        (result) => placed.push(result.job.id),
        () => undefined,
      );
    }
    await fleet.idle();
    await Promise.resolve();
    // The interactive check went first (its rank); two gate runs fill what background work may use, and the third is
    // told the room left is held for interactive checks.
    expect(running(machine)).toEqual(['check', 'gate-1', 'gate-2']);
    expect(fleet.queue().map((entry) => [entry.job.id, entry.reason])).toEqual([
      ['gate-3', { kind: 'reserve', slot: 'interactive', held: 2 }],
    ]);
    // Every slot ordinary work may use is full (3 of 4); the urgent fix starts in the kept one.
    const fix = await fleet.place(placement(job('fix', 'unblocking')));
    expect(fix.machineId).toBe('hub');
    expect(running(machine)).toEqual(['check', 'fix', 'gate-1', 'gate-2']);
    expect(placed).toEqual(['check', 'gate-1', 'gate-2']);
    fleet.close();
    machine.close();
  });
});

describe('priority inversion', () => {
  function inverted(byPriority: boolean): ReturnType<typeof inversions> {
    // No holds, two slots, both held by background test runs; an interactive check and an unblocking fix wait.
    const machine = new Admission({
      machineId: 'vega',
      label: 'vega',
      reservation: { memoryBytes: 8 * GIB, cores: 4, maxJobs: 2 },
      probe: () => Promise.resolve(CALM),
    });
    machine.adopt(job('tests-old', 'background'));
    machine.adopt({ ...job('tests-new', 'background') });
    const fleet = scheduler(machine);
    void fleet.place(placement(job('fix', 'unblocking'))).catch(() => undefined);
    const view: AlarmMachine = { id: 'vega', label: 'vega', online: true, admission: machine, last: CALM };
    const found = inversions(
      {
        queue: fleet.queue(),
        machines: [view],
        gate: null,
        candidates: () => [view],
      },
      { byPriority },
    );
    fleet.close();
    return found;
  }

  it('is reported with both jobs named', async () => {
    const found = inverted(true);
    expect(found).toHaveLength(1);
    expect(found[0]?.waiting).toMatchObject({ id: 'fix', priority: 'unblocking' });
    expect(['tests-old', 'tests-new']).toContain(found[0]?.holder.id);
    expect(found[0]?.holder.priority).toBe('background');
    await Promise.resolve();
  });

  it('is not reported for work waiting behind work of its own rank (the rank-blind mutant reports it)', () => {
    const machine = new Admission({
      machineId: 'vega',
      label: 'vega',
      reservation: { memoryBytes: 8 * GIB, cores: 4, maxJobs: 1 },
      probe: () => Promise.resolve(CALM),
    });
    machine.adopt(job('check-a', 'interactive'));
    const fleet = scheduler(machine);
    void fleet.place(placement(job('check-b', 'interactive'))).catch(() => undefined);
    const view: AlarmMachine = { id: 'vega', label: 'vega', online: true, admission: machine, last: CALM };
    const input = { queue: fleet.queue(), machines: [view], gate: null, candidates: () => [view] };
    expect(inversions(input, { byPriority: true })).toEqual([]);
    expect(inversions(input, { byPriority: false })).toHaveLength(1);
    fleet.close();
    expect(inverted(false)).toHaveLength(1);
  });
});
