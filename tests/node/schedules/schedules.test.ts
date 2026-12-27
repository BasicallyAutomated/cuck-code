import { describe, expect, it } from 'vitest';
import { cronProblem, cronSlotToFire, latestCronSlot, type CronSpec } from '../../../server/features/schedules/cron.ts';
import { HARD_MAX_ITERATIONS, effectiveMax, parseLoop, runLoop } from '../../../server/features/schedules/loop.ts';
import {
  ScheduleProblem,
  createSchedule,
  memoryScheduleStore,
  tickSchedules,
  type QueuedScheduleRun,
} from '../../../server/features/schedules/service.ts';

const at = (iso: string): number => Date.parse(iso);
const weekdays9: CronSpec = { expression: '0 9 * * 1-5', utcOffsetMinutes: 0, businessHours: null };

describe('cron slots', () => {
  it('finds the latest passed slot', () => {
    // 2026-11-16 is a Monday.
    expect(latestCronSlot(weekdays9, at('2026-11-16T12:30:00Z'))).toBe(at('2026-11-16T09:00:00Z'));
    // Saturday: back to Friday.
    expect(latestCronSlot(weekdays9, at('2026-11-14T12:00:00Z'))).toBe(at('2026-11-13T09:00:00Z'));
  });
  it('reads the expression in its UTC offset', () => {
    const spec: CronSpec = { ...weekdays9, utcOffsetMinutes: -360 };
    expect(latestCronSlot(spec, at('2026-11-16T20:00:00Z'))).toBe(at('2026-11-16T15:00:00Z'));
  });
  it('skips slots outside business hours', () => {
    const spec: CronSpec = {
      expression: '*/30 * * * *',
      utcOffsetMinutes: 0,
      businessHours: { days: [1, 2, 3, 4, 5], fromHour: 9, toHour: 17 },
    };
    expect(latestCronSlot(spec, at('2026-11-16T20:10:00Z'))).toBe(at('2026-11-16T16:30:00Z'));
    expect(latestCronSlot(spec, at('2026-11-15T12:00:00Z'))).toBe(at('2026-11-13T16:30:00Z'));
  });
  it('fires only the latest slot after downtime, once, never before creation', () => {
    const created = at('2026-11-16T00:00:00Z');
    const now = at('2026-11-18T10:00:00Z');
    const slot = cronSlotToFire(weekdays9, now, null, created);
    expect(slot).toBe(at('2026-11-18T09:00:00Z'));
    expect(cronSlotToFire(weekdays9, now, slot, created)).toBeNull();
    expect(cronSlotToFire(weekdays9, at('2026-11-16T08:00:00Z'), null, created)).toBeNull();
  });
  it('refuses a bad expression, offset and hours', () => {
    expect(cronProblem({ ...weekdays9, expression: '99 9 * * *' })).not.toBeNull();
    expect(cronProblem({ ...weekdays9, expression: '* * *' })).not.toBeNull();
    expect(cronProblem({ ...weekdays9, utcOffsetMinutes: 2000 })).not.toBeNull();
    expect(cronProblem({ ...weekdays9, businessHours: { days: [1], fromHour: 17, toHour: 9 } })).not.toBeNull();
    expect(cronProblem(weekdays9)).toBeNull();
  });
});

describe('server-side runs', () => {
  const make = (): {
    store: ReturnType<typeof memoryScheduleStore>;
    queued: QueuedScheduleRun[];
    deps: Parameters<typeof tickSchedules>[0];
  } => {
    const store = memoryScheduleStore();
    const queued: QueuedScheduleRun[] = [];
    return {
      store,
      queued,
      deps: {
        store,
        sink: {
          enqueue: (run) => {
            queued.push(run);
            return Promise.resolve();
          },
        },
      },
    };
  };
  const input = {
    id: 's1',
    ownerId: 'u1',
    projectId: 'p1',
    prompt: 'Summarise the overnight CI failures',
    spec: weekdays9,
    createdAt: at('2026-11-16T00:00:00Z'),
    maxRuns: null,
  };

  it('fires once per slot, as its owner, with no client', async () => {
    const { store, queued, deps } = make();
    await createSchedule(store, input);
    await tickSchedules(deps, at('2026-11-16T09:00:20Z'));
    await tickSchedules(deps, at('2026-11-16T09:00:35Z'));
    await tickSchedules(deps, at('2026-11-16T11:00:00Z'));
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ ownerId: 'u1', projectId: 'p1' });
    await tickSchedules(deps, at('2026-11-17T09:00:10Z'));
    expect(queued).toHaveLength(2);
  });
  it('queues one run when two servers tick at once', async () => {
    const { store, queued, deps } = make();
    await createSchedule(store, input);
    await Promise.all([
      tickSchedules(deps, at('2026-11-16T09:01:00Z')),
      tickSchedules(deps, at('2026-11-16T09:01:00Z')),
    ]);
    expect(queued).toHaveLength(1);
  });
  it('stops after maxRuns', async () => {
    const { store, queued, deps } = make();
    await createSchedule(store, { ...input, maxRuns: 1 });
    await tickSchedules(deps, at('2026-11-16T09:01:00Z'));
    await tickSchedules(deps, at('2026-11-17T09:01:00Z'));
    expect(queued).toHaveLength(1);
    expect(store.rows.get('s1')?.enabled).toBe(false);
  });
  it('refuses a bad schedule', async () => {
    const { store } = make();
    await expect(createSchedule(store, { ...input, prompt: ' ' })).rejects.toBeInstanceOf(ScheduleProblem);
    await expect(createSchedule(store, { ...input, spec: { ...weekdays9, expression: 'x' } })).rejects.toBeInstanceOf(
      ScheduleProblem,
    );
  });
  it('only the owner cancels', async () => {
    const { store } = make();
    await createSchedule(store, input);
    expect(await store.remove('s1', 'someone-else')).toBe(false);
    expect(await store.remove('s1', 'u1')).toBe(true);
  });
});

describe('/loop', () => {
  it('parses the forms', () => {
    expect(parseLoop('/loop 3 times fix the lint errors')).toEqual({
      prompt: 'fix the lint errors',
      maxIterations: 3,
      until: null,
    });
    expect(parseLoop('/loop until the tests pass: fix them')).toEqual({
      prompt: 'fix them',
      maxIterations: null,
      until: 'the tests pass',
    });
    expect(parseLoop('/loop')).toBeNull();
    expect(parseLoop('/loop 0 times x')).toBeNull();
  });
  it('clamps the count to the host maximum', () => {
    expect(effectiveMax({ prompt: 'x', maxIterations: 9999, until: null })).toBe(HARD_MAX_ITERATIONS);
    expect(effectiveMax({ prompt: 'x', maxIterations: null, until: null })).toBe(10);
  });
  it('stops at its condition', async () => {
    const result = await runLoop(
      { prompt: 'p', maxIterations: 20, until: 'done' },
      {
        runOnce: () => Promise.resolve(),
        conditionMet: (_u, i) => Promise.resolve(i === 4),
        signal: new AbortController().signal,
      },
    );
    expect(result).toMatchObject({ iterations: 4, stoppedBy: 'condition' });
  });
  it('stops at the maximum when the condition never holds', async () => {
    const result = await runLoop(
      { prompt: 'p', maxIterations: 1000, until: 'never' },
      {
        runOnce: () => Promise.resolve(),
        conditionMet: () => Promise.resolve(false),
        signal: new AbortController().signal,
      },
    );
    expect(result).toMatchObject({ iterations: HARD_MAX_ITERATIONS, stoppedBy: 'max' });
  });
  it('stops when cancelled or when a run fails', async () => {
    const controller = new AbortController();
    const cancelled = await runLoop(
      { prompt: 'p', maxIterations: 9, until: null },
      {
        runOnce: (_p, i) => {
          if (i === 2) controller.abort();
          return Promise.resolve();
        },
        conditionMet: () => Promise.resolve(false),
        signal: controller.signal,
      },
    );
    expect(cancelled).toMatchObject({ iterations: 2, stoppedBy: 'cancelled' });
    const failed = await runLoop(
      { prompt: 'p', maxIterations: 9, until: null },
      {
        runOnce: () => Promise.reject(new Error('boom')),
        conditionMet: () => Promise.resolve(false),
        signal: new AbortController().signal,
      },
    );
    expect(failed).toMatchObject({ iterations: 1, stoppedBy: 'failed', detail: 'boom' });
  });
});
