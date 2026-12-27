/**
 * A3.15-A3.17 through the real scheduler and the real gate (server/features/fleet/policy*.ts): tags and change rules,
 * idle-only machines, placement by capability. Each claim has a negative control or a mutant it must catch.
 */
import { describe, expect, it } from 'vitest';
import type { CapabilityReport, IdleReport } from '../../../packages/tool-host/src/protocol/index.ts';
import { Admission, type PressureReading, type Reservation } from '../../../server/features/fleet/admission.ts';
import type { ChangeRule } from '../../../server/features/fleet/change-rules.ts';
import { FleetPolicy } from '../../../server/features/fleet/policy-service.ts';
import {
  FleetScheduler,
  type Placed,
  type PlacementJob,
  type SchedulableMachine,
} from '../../../server/features/fleet/scheduler.ts';
import { normalizeTags } from '../../../server/features/fleet/tags.ts';

const GIB = 1024 ** 3;
const CALM: PressureReading = { someAvg10: 0.5, fullAvg10: 0, availableBytes: 64 * GIB, totalBytes: 128 * GIB };
const BIG: Reservation = { memoryBytes: 16 * GIB, cores: 8, maxJobs: 5 };

const caps = (os: string, arch: string, gpus: CapabilityReport['gpus'] = []): CapabilityReport => ({
  os,
  osVersion: null,
  arch,
  cpu: { cores: 8, model: null },
  memoryBytes: 32 * GIB,
  gpus,
});
const RTX = [{ vendor: 'nvidia', name: 'RTX 3080', vramBytes: 10 * GIB }] as const;

let clock = Date.parse('2026-11-16T15:00:00Z');
const now = (): Date => new Date(clock);
const idle = (over: Partial<IdleReport>): IdleReport => ({
  inputIdleSeconds: 5,
  screenLocked: false,
  outsideHours: false,
  sampledAt: clock,
  ...over,
});

interface World {
  readonly policy: FleetPolicy;
  readonly scheduler: FleetScheduler;
  readonly machines: readonly SchedulableMachine[];
  readonly place: (job: PlacementJob) => Promise<Placed | 'waiting'>;
}

function world(ids: readonly string[], Scheduler: typeof FleetScheduler = FleetScheduler): World {
  clock = Date.parse('2026-11-16T15:00:00Z');
  const policy = new FleetPolicy({ now });
  const machines: SchedulableMachine[] = ids.map((id) => ({
    id,
    label: id,
    online: true,
    gpu: false,
    admission: new Admission({ machineId: id, label: id, reservation: BIG, probe: () => Promise.resolve(CALM) }),
    readPressure: () => Promise.resolve(CALM),
  }));
  const scheduler = new Scheduler({ machines: () => machines, gate: policy, retryMs: 5, now });
  return {
    policy,
    scheduler,
    machines,
    place: async (job) => {
      const placed = scheduler.place(job);
      await scheduler.idle();
      return await Promise.race([placed, Promise.resolve('waiting' as const)]);
    },
  };
}

const job = (id: string, extra: Partial<PlacementJob> = {}): PlacementJob => ({
  id,
  label: id,
  request: { memoryBytes: GIB, cores: 1 },
  priority: 'interactive',
  projectId: null,
  machineId: null,
  gpu: false,
  ...extra,
});
const waitingReason = (w: World, id: string) => w.scheduler.queue().find((entry) => entry.job.id === id)?.reason;
const where = (placed: Placed | 'waiting'): string => (placed === 'waiting' ? 'waiting' : placed.machineId);

describe('A3.15 tags and change rules', () => {
  it('reads tags in one normal form and refuses nonsense', () => {
    expect(normalizeTags([' Lab ', 'production', 'lab'])).toEqual(['lab', 'production']);
    expect(normalizeTags(['has space'])).toBeNull();
    expect(normalizeTags(Array.from({ length: 9 }, (_, i) => `t${String(i)}`))).toBeNull();
  });

  it('never targets a kiosk, named or not, until the tag is removed by hand', async () => {
    const w = world(['pi', 'box']);
    await w.policy.apply({ machineId: 'pi', tags: ['kiosk'] }, null);
    expect(where(await w.place(job('a')))).toBe('box');
    await expect(w.scheduler.place(job('b', { machineId: 'pi' }))).rejects.toThrow(/kiosk/);
    await w.policy.apply({ machineId: 'pi', tags: [] }, null);
    expect(where(await w.place(job('c', { machineId: 'pi' })))).toBe('pi');
  });

  it('a kiosk that is the only machine queues the job with the tag as the reason', async () => {
    const w = world(['pi']);
    await w.policy.apply({ machineId: 'pi', tags: ['kiosk'] }, null);
    expect(await w.place(job('a'))).toBe('waiting');
    expect(waitingReason(w, 'a')).toEqual({ kind: 'tag', tag: 'kiosk', why: 'untargetable' });
  });

  it('a production machine forces ask whatever the ceiling; an untagged one does not (negative control)', async () => {
    const w = world(['prod', 'dev']);
    await w.policy.apply({ machineId: 'prod', tags: ['production'] }, null);
    const onProd = await w.place(job('a', { machineId: 'prod' }));
    const onDev = await w.place(job('b', { machineId: 'dev' }));
    expect(onProd === 'waiting' ? null : onProd.modeCeiling).toBe('ask');
    expect(onDev === 'waiting' ? null : onDev.modeCeiling).toBeNull();
  });

  it('a change window holds work until it opens, and it opens by the clock', async () => {
    const w = world(['prod']);
    const rule: ChangeRule = {
      id: 'night',
      tag: 'production',
      requires: 'window',
      window: { timeZone: 'UTC', days: [1, 2, 3, 4, 5, 6, 7], startMinute: 22 * 60, endMinute: 23 * 60 },
    };
    await w.policy.apply({ machineId: 'prod', tags: ['production'], rules: [rule] }, null);
    expect(await w.place(job('a'))).toBe('waiting');
    expect(waitingReason(w, 'a')).toEqual({ kind: 'tag', tag: 'production', why: 'window' });
    clock = Date.parse('2026-11-16T22:30:00Z');
    w.scheduler.pump();
    await w.scheduler.idle();
    expect(w.scheduler.queue()).toHaveLength(0);
    expect(w.machines[0]?.admission.snapshot().running.map((r) => r.id)).toEqual(['a']);
  });

  it('a dry run lists what would move and applies nothing', async () => {
    const w = world(['alpha', 'beta']);
    await w.place(job('running', { machineId: 'alpha' }));
    // A job pinned to alpha that waits (alpha is full of one job slot).
    await w.policy.apply({ machineId: 'beta', tags: ['kiosk'] }, null);
    const before = JSON.stringify([...w.policy.state().machines], null, 0);
    const queueBefore = JSON.stringify(w.scheduler.queue().map((e) => [e.job.id, e.reason]));
    const view = {
      machines: [{ id: 'alpha' }, { id: 'beta' }],
      running: [{ id: 'running', label: 'running', machineId: 'alpha' }],
      queued: [{ id: 'q1', label: 'q1', job: { machineId: null } }],
    };
    // Untagging beta lets the queued job go there; tagging alpha production forces ask on its running job.
    const untag = w.policy.preview({ machineId: 'beta', tags: [] }, view);
    expect(untag.applied).toBe(false);
    expect(untag.queued).toEqual([
      { jobId: 'q1', label: 'q1', before: ['alpha'], after: ['alpha', 'beta'], effect: 'moves', reason: null },
    ]);
    const prod = w.policy.preview({ machineId: 'alpha', tags: ['production'] }, view);
    expect(prod.running).toEqual([{ jobId: 'running', label: 'running', machineId: 'alpha', effects: ['now-asks'] }]);
    const lock = w.policy.preview({ machineId: 'alpha', tags: ['kiosk'] }, view);
    expect(lock.running[0]?.effects).toEqual(['keeps-running']);
    expect(lock.queued[0]?.effect).toBe('waits'); // beta is a kiosk too: nothing could take it
    // Nothing changed.
    expect(JSON.stringify([...w.policy.state().machines], null, 0)).toBe(before);
    expect(JSON.stringify(w.scheduler.queue().map((e) => [e.job.id, e.reason]))).toBe(queueBefore);
    expect(w.policy.machinePolicy('alpha').tags).toEqual([]);
  });

  it('MUTANT: a dry run that applies the change is caught by the same before/after check', async () => {
    class Applying extends FleetPolicy {
      override preview(change: Parameters<FleetPolicy['preview']>[0], view: Parameters<FleetPolicy['preview']>[1]) {
        void this.apply(change, null);
        return super.preview(change, view);
      }
    }
    const policy = new Applying({ now });
    const view = { machines: [{ id: 'm' }], running: [], queued: [] };
    policy.preview({ machineId: 'm', tags: ['kiosk'] }, view);
    await Promise.resolve();
    expect(policy.machinePolicy('m').tags).toEqual(['kiosk']);
    // The honest policy leaves it empty (the assertion the real test makes).
    const honest = new FleetPolicy({ now });
    honest.preview({ machineId: 'm', tags: ['kiosk'] }, view);
    await Promise.resolve();
    expect(honest.machinePolicy('m').tags).toEqual([]);
  });

  it('refuses a bad change, and stores nothing', async () => {
    const policy = new FleetPolicy({ now });
    await expect(policy.apply({ machineId: 'm', tags: ['no spaces'] }, null)).rejects.toThrow();
    expect(policy.machinePolicy('m').tags).toEqual([]);
    expect(
      policy.preview({ machineId: 'm', tags: ['no spaces'] }, { machines: [], running: [], queued: [] }).problem,
    ).not.toBeNull();
  });
});

describe('A3.16 idle-only machines', () => {
  it('takes no job while its person is active, and one when they are away or it is outside hours', async () => {
    const w = world(['desk']);
    await w.policy.apply({ machineId: 'desk', idle: { idleOnly: true, minIdleSeconds: 300 } }, null);
    w.policy.report('desk', { idle: idle({ inputIdleSeconds: 4 }) }); // simulated input just now
    expect(await w.place(job('a'))).toBe('waiting');
    expect(waitingReason(w, 'a')).toEqual({ kind: 'idle', unknown: false });
    w.policy.report('desk', { idle: idle({ inputIdleSeconds: 900 }) }); // quiet for fifteen minutes
    await w.scheduler.idle();
    w.scheduler.pump();
    await w.scheduler.idle();
    expect(w.scheduler.queue()).toHaveLength(0);
    expect(await w.place(job('b'))).not.toBe('waiting');
  });

  it('takes one outside the set hours or behind a locked screen, even with recent input', async () => {
    const w = world(['desk']);
    await w.policy.apply({ machineId: 'desk', idle: { idleOnly: true, minIdleSeconds: 300 } }, null);
    w.policy.report('desk', { idle: idle({ outsideHours: true }) });
    expect(where(await w.place(job('a')))).toBe('desk');
    w.policy.report('desk', { idle: idle({ screenLocked: true, outsideHours: false }) });
    expect(where(await w.place(job('b')))).toBe('desk');
  });

  it('unknown is never away: no report, a stale report, or only unknown signals take nothing', async () => {
    const w = world(['desk']);
    await w.policy.apply({ machineId: 'desk', idle: { idleOnly: true, minIdleSeconds: 300 } }, null);
    expect(await w.place(job('a'))).toBe('waiting');
    expect(waitingReason(w, 'a')).toEqual({ kind: 'idle', unknown: true });
    w.policy.report('desk', { idle: idle({ inputIdleSeconds: null, screenLocked: null, outsideHours: null }) });
    w.scheduler.pump();
    await w.scheduler.idle();
    expect(w.scheduler.queue()).toHaveLength(1);
    w.policy.report('desk', { idle: idle({ inputIdleSeconds: 9999, sampledAt: clock - 5 * 60_000 }) });
    w.scheduler.pump();
    await w.scheduler.idle();
    expect(w.scheduler.queue()).toHaveLength(1);
  });

  it('NEGATIVE CONTROL: with the flag off the machine takes work whatever its person is doing', async () => {
    const w = world(['desk']);
    w.policy.report('desk', { idle: idle({ inputIdleSeconds: 1 }) });
    expect(where(await w.place(job('a')))).toBe('desk');
  });

  it('other machines are unaffected by one machine being busy', async () => {
    const w = world(['desk', 'farm']);
    await w.policy.apply({ machineId: 'desk', idle: { idleOnly: true, minIdleSeconds: 300 } }, null);
    w.policy.report('desk', { idle: idle({ inputIdleSeconds: 1 }) });
    expect(where(await w.place(job('a')))).toBe('farm');
  });
});

describe('A3.17 placement by capability', () => {
  const needs = (extra: NonNullable<PlacementJob['needs']>): Partial<PlacementJob> => ({ needs: extra });

  it('a GPU task goes only to a machine that reports a GPU, an ARM task only to ARM, a Windows task to Windows', async () => {
    const w = world(['cpu', 'gpu', 'pi', 'win']);
    w.policy.report('cpu', { capabilities: caps('linux', 'x86_64') });
    w.policy.report('gpu', { capabilities: caps('linux', 'x86_64', RTX) });
    w.policy.report('pi', { capabilities: caps('linux', 'aarch64') });
    w.policy.report('win', { capabilities: caps('windows', 'x86_64') });
    expect(where(await w.place(job('g', needs({ gpu: {} }))))).toBe('gpu');
    expect(where(await w.place(job('a', needs({ arch: 'arm64' }))))).toBe('pi');
    expect(where(await w.place(job('w', needs({ os: 'windows' }))))).toBe('win');
    expect(where(await w.place(job('v', needs({ gpu: { vendor: 'nvidia', minVramBytes: 8 * GIB } }))))).toBe('gpu');
  });

  it('with no match the job is queued with the reason, then placed when a machine that matches reports in', async () => {
    const w = world(['cpu']);
    w.policy.report('cpu', { capabilities: caps('linux', 'x86_64') });
    expect(await w.place(job('g', needs({ gpu: {} })))).toBe('waiting');
    expect(waitingReason(w, 'g')).toEqual({ kind: 'needs', need: 'gpu', wanted: 'any' });
    expect(await w.place(job('big', needs({ gpu: { minVramBytes: 24 * GIB } })))).toBe('waiting');
    w.policy.report('cpu', { capabilities: caps('linux', 'x86_64', RTX) });
    w.scheduler.pump();
    await w.scheduler.idle();
    expect(w.scheduler.queue().map((entry) => entry.job.id)).toEqual(['big']);
    expect(waitingReason(w, 'big')).toEqual({ kind: 'needs', need: 'vram', wanted: String(24 * GIB) });
  });

  it('a machine that never reported matches no need, but takes a job with none', async () => {
    const w = world(['mute']);
    expect(await w.place(job('a', needs({ arch: 'aarch64' })))).toBe('waiting');
    expect(waitingReason(w, 'a')).toEqual({ kind: 'needs', need: 'unreported', wanted: 'aarch64' });
    expect(where(await w.place(job('plain')))).toBe('mute');
  });

  it('a person-fixable wait beats a hardware one in what the board shows', async () => {
    const w = world(['gpu', 'cpu']);
    w.policy.report('gpu', { capabilities: caps('linux', 'x86_64', RTX) });
    w.policy.report('cpu', { capabilities: caps('linux', 'x86_64') });
    await w.policy.apply({ machineId: 'gpu', idle: { idleOnly: true, minIdleSeconds: 300 } }, null);
    w.policy.report('gpu', { idle: idle({ inputIdleSeconds: 1 }) });
    expect(await w.place(job('g', needs({ gpu: {} })))).toBe('waiting');
    expect(waitingReason(w, 'g')).toEqual({ kind: 'idle', unknown: false });
  });

  it('a task nobody can take yet does not keep the tasks behind it from machines that can', async () => {
    const w = world(['cpu']);
    w.policy.report('cpu', { capabilities: caps('linux', 'x86_64') });
    expect(await w.place(job('g', needs({ gpu: {} })))).toBe('waiting');
    expect(where(await w.place(job('plain')))).toBe('cpu');
    expect(w.scheduler.queue().map((entry) => entry.job.id)).toEqual(['g']);
  });

  it('MUTANT: a scheduler that only ever tries the head leaves the plain task waiting behind the GPU task', async () => {
    class HeadOnly extends FleetScheduler {
      protected override async pumpOnce(): Promise<void> {
        const head = this.waiters()[0];
        if (head === undefined) return;
        if (!(await this.tryEach(head))) this.scheduleRetry();
      }
    }
    const w = world(['cpu'], HeadOnly);
    w.policy.report('cpu', { capabilities: caps('linux', 'x86_64') });
    expect(await w.place(job('g', needs({ gpu: {} })))).toBe('waiting');
    expect(await w.place(job('plain'))).toBe('waiting');
  });

  it('MUTANT: a gate that ignores needs puts a GPU task on a machine without one', async () => {
    class Blind extends FleetPolicy {
      override verdict() {
        return null;
      }
    }
    clock = Date.parse('2026-11-16T15:00:00Z');
    const policy = new Blind({ now });
    policy.report('cpu', { capabilities: caps('linux', 'x86_64') });
    const machines: SchedulableMachine[] = [
      {
        id: 'cpu',
        label: 'cpu',
        online: true,
        gpu: false,
        admission: new Admission({
          machineId: 'cpu',
          label: 'cpu',
          reservation: BIG,
          probe: () => Promise.resolve(CALM),
        }),
        readPressure: () => Promise.resolve(CALM),
      },
    ];
    const scheduler = new FleetScheduler({ machines: () => machines, gate: policy, retryMs: 5, now });
    const placed = scheduler.place(job('g', needs({ gpu: {} })));
    await scheduler.idle();
    expect((await placed).machineId).toBe('cpu');
  });
});
