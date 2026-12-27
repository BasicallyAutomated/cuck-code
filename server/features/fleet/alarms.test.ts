/**
 * A3.26, the idle-while-waiting alarm: a job pinned to a busy machine for no stated reason, with a free fit machine,
 * raises the alarm naming the pin (and nothing else) and then, after the spill wait, runs on the free machine. A job
 * that needs what only its machine has (a declared feature, `docker`) never moves, and the alarm names the missing
 * feature; a pin with a stated reason never moves either. Each reason an idle machine cannot take a job is named
 * (the idle gate, the interactive reserve, not opted in).
 * Mutant caught: placement without the gate (a scheduler that ignores what the job needs) moves the docker job.
 */
import { describe, expect, it } from 'vitest';
import { Admission, DEFAULT_PRESSURE_POLICY, type PressureReading } from './admission.ts';
import { blockersOn, idleAlarms, type AlarmMachine } from './alarms.ts';
import { FleetPolicy } from './policy-service.ts';
import { FleetScheduler, type PlacementJob } from './scheduler.ts';

const GIB = 1024 ** 3;
const CALM: PressureReading = { someAvg10: 1, fullAvg10: 0, availableBytes: 64 * GIB, totalBytes: 128 * GIB };
const ALARM_AFTER_MS = 60_000;
const SPILL_AFTER_MS = 180_000;

function world(options: { readonly gate: boolean }) {
  let nowMs = 1_000_000;
  const now = () => new Date(nowMs);
  const admission = (id: string, maxJobs: number) =>
    new Admission({
      machineId: id,
      label: id,
      reservation: { memoryBytes: 16 * GIB, cores: 8, maxJobs },
      probe: () => Promise.resolve(CALM),
      now,
    });
  const hub = admission('hub', 1);
  const vega = admission('vega', 2);
  // The hub is busy with a job that started before; vega has nothing running.
  hub.adopt({
    id: 'busy',
    label: 'busy',
    request: { memoryBytes: GIB, cores: 1 },
    priority: 'interactive',
    projectId: null,
  });
  const policy = new FleetPolicy({ now });
  const machines: readonly AlarmMachine[] = [
    { id: 'hub', label: 'hub', online: true, admission: hub, last: CALM },
    { id: 'vega', label: 'vega', online: true, admission: vega, last: CALM },
  ];
  const scheduler = new FleetScheduler({
    now,
    retryMs: 5,
    spillAfterMs: SPILL_AFTER_MS,
    ...(options.gate ? { gate: policy } : {}),
    machines: () =>
      machines.map((machine) => ({
        id: machine.id,
        label: machine.label,
        online: true,
        gpu: false,
        admission: machine.admission,
        readPressure: () => Promise.resolve(CALM),
      })),
  });
  const alarms = () =>
    idleAlarms({
      queue: scheduler.queue(),
      machines,
      gate: options.gate ? policy : null,
      pressure: DEFAULT_PRESSURE_POLICY,
      nowMs,
      alarmAfterMs: ALARM_AFTER_MS,
      spillAt: (job, since, spilled) => scheduler.spillAt(job, since, spilled),
    });
  return {
    hub,
    vega,
    policy,
    machines,
    scheduler,
    alarms,
    async advance(ms: number) {
      nowMs += ms;
      scheduler.pump();
      await scheduler.idle();
      await Promise.resolve();
    },
    close() {
      scheduler.close();
      hub.close();
      vega.close();
    },
  };
}

const job = (id: string, extra: Partial<PlacementJob> = {}): PlacementJob => ({
  id,
  label: id,
  request: { memoryBytes: 2 * GIB, cores: 1 },
  priority: 'background',
  projectId: 'p1',
  sessionId: `session-${id}`,
  machineId: 'hub',
  gpu: false,
  ...extra,
});

describe('the idle-while-waiting alarm', () => {
  it('names the pin of a job pinned for no stated reason, then the job runs on the free machine', async () => {
    const w = world({ gate: true });
    let placedOn: string | null = null;
    void w.scheduler.place(job('lint')).then(
      (placed) => {
        placedOn = placed.machineId;
      },
      () => undefined,
    );
    await w.advance(0);
    expect(w.alarms()).toEqual([]);
    await w.advance(ALARM_AFTER_MS);
    const alarm = w.alarms()[0];
    expect(alarm?.jobId).toBe('lint');
    const onCi01 = alarm?.idle.find((verdict) => verdict.machineId === 'vega');
    expect(onCi01?.blockers).toEqual([{ kind: 'pinned', to: 'hub', stated: null }]);
    expect(alarm?.spillsAt?.getTime()).toBe(1_000_000 + SPILL_AFTER_MS);
    expect(placedOn).toBeNull();
    await w.advance(SPILL_AFTER_MS - ALARM_AFTER_MS);
    expect(placedOn).toBe('vega');
    expect(w.alarms()).toEqual([]);
    w.close();
  });

  it('never moves a job that needs what only its machine has, and names the missing feature', async () => {
    const w = world({ gate: true });
    await w.policy.apply({ machineId: 'hub', features: ['docker'] }, null);
    let placedOn: string | null = null;
    void w.scheduler.place(job('secrets-scan', { needs: { features: ['docker'] } })).then(
      (placed) => {
        placedOn = placed.machineId;
      },
      () => undefined,
    );
    await w.advance(ALARM_AFTER_MS);
    const verdict = w.alarms()[0]?.idle.find((entry) => entry.machineId === 'vega');
    expect(verdict?.blockers).toEqual([
      { kind: 'pinned', to: 'hub', stated: null },
      { kind: 'gate', reason: { kind: 'needs', need: 'feature', wanted: 'docker' } },
    ]);
    await w.advance(SPILL_AFTER_MS * 3);
    expect(placedOn).toBeNull();
    // Its own machine frees: it runs there.
    w.hub.release('busy');
    await w.advance(0);
    expect(placedOn).toBe('hub');
    w.close();
  });

  it('the gate-less mutant (needs ignored) moves the docker job off its machine', async () => {
    const w = world({ gate: false });
    let placedOn: string | null = null;
    void w.scheduler.place(job('secrets-scan', { needs: { features: ['docker'] } })).then(
      (placed) => {
        placedOn = placed.machineId;
      },
      () => undefined,
    );
    await w.advance(SPILL_AFTER_MS);
    expect(placedOn).toBe('vega');
    w.close();
  });

  it('never moves a pin with a stated reason; the alarm says why', async () => {
    const w = world({ gate: true });
    let placedOn: string | null = null;
    void w.scheduler.place(job('db-test', { pinReason: 'needs the dev Postgres on 55432' })).then(
      (placed) => {
        placedOn = placed.machineId;
      },
      () => undefined,
    );
    await w.advance(SPILL_AFTER_MS * 2);
    const alarm = w.alarms()[0];
    expect(alarm?.spillsAt).toBeNull();
    expect(alarm?.idle.find((entry) => entry.machineId === 'vega')?.blockers).toEqual([
      { kind: 'pinned', to: 'hub', stated: 'needs the dev Postgres on 55432' },
    ]);
    expect(placedOn).toBeNull();
    w.close();
  });

  it('names the idle gate, the interactive reserve and a machine not opted in', async () => {
    const w = world({ gate: true });
    await w.policy.apply({ machineId: 'vega', idle: { idleOnly: true, minIdleSeconds: 300 } }, null);
    void w.scheduler.place(job('free', { machineId: null })).catch(() => undefined);
    await w.advance(ALARM_AFTER_MS);
    const entry = w.scheduler.queue()[0];
    if (entry === undefined) throw new Error('expected the job to wait');
    const vega = w.machines[1];
    if (vega === undefined) throw new Error('no vega');
    expect(blockersOn(vega, entry, w.policy)).toEqual([{ kind: 'gate', reason: { kind: 'idle', unknown: true } }]);
    // A machine with four slots holds two back from background work: with two gate runs on it, the third is told so.
    const four = new Admission({
      machineId: 'box',
      label: 'box',
      reservation: { memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 },
      probe: () => Promise.resolve(CALM),
    });
    four.setSlots('default');
    four.adopt({
      id: 'g1',
      label: 'g1',
      request: { memoryBytes: GIB, cores: 1 },
      priority: 'background',
      projectId: null,
    });
    four.adopt({
      id: 'g2',
      label: 'g2',
      request: { memoryBytes: GIB, cores: 1 },
      priority: 'background',
      projectId: null,
    });
    const box: AlarmMachine = { id: 'box', label: 'box', online: true, admission: four, last: CALM };
    expect(blockersOn(box, entry, null)).toEqual([
      { kind: 'gate', reason: { kind: 'reserve', slot: 'interactive', held: 2 } },
    ]);
    const unreserved = new Admission({
      machineId: 'pc',
      label: 'pc',
      reservation: null,
      probe: () => Promise.resolve(CALM),
    });
    const pc: AlarmMachine = { id: 'pc', label: 'pc', online: true, admission: unreserved, last: CALM };
    expect(blockersOn(pc, entry, null)).toEqual([{ kind: 'not-opted-in' }]);
    four.close();
    unreserved.close();
    w.close();
  });
});
