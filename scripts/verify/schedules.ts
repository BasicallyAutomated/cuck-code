/**
 * verify-schedules (A5.5): a scheduled run fires once per slot on the SERVER with no client present, `/loop` stops at its
 * condition and at the host's maximum. Each check runs against the real code and then against a mutant (a broken
 * decision swapped in through the `decide` seams); a mutant that is not caught means the check proves nothing.
 *
 *   node scripts/verify/schedules.ts        (no database, no network)
 */
import { cronSlotToFire, type CronSpec } from '../../server/features/schedules/cron.ts';
import { HARD_MAX_ITERATIONS, runLoop, effectiveMax, type LoopResult } from '../../server/features/schedules/loop.ts';
import {
  createSchedule,
  memoryScheduleStore,
  tickSchedules,
  type QueuedScheduleRun,
  type ScheduleDeps,
} from '../../server/features/schedules/service.ts';

const spec: CronSpec = { expression: '0 9 * * 1-5', utcOffsetMinutes: 0, businessHours: null };
const at = (iso: string): number => Date.parse(iso);
let failed = 0;
const report = (name: string, ok: boolean, note = ''): void => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${note === '' ? '' : `  (${note})`}\n`);
};

/** Two servers tick the same schedule three times in one slot with no client anywhere; the runs queued. */
async function slotRuns(decide: ScheduleDeps['decide']): Promise<readonly QueuedScheduleRun[]> {
  const store = memoryScheduleStore();
  const queued: QueuedScheduleRun[] = [];
  const deps: ScheduleDeps = {
    store,
    sink: { enqueue: (run) => (queued.push(run), Promise.resolve()) },
    ...(decide === undefined ? {} : { decide }),
  };
  await createSchedule(store, {
    id: 's1',
    ownerId: 'owner',
    projectId: 'p',
    prompt: 'summarise overnight failures',
    spec,
    createdAt: at('2026-11-16T00:00:00Z'),
    maxRuns: null,
  });
  const now = at('2026-11-16T09:00:30Z');
  await Promise.all([tickSchedules(deps, now), tickSchedules(deps, now)]);
  await tickSchedules(deps, now + 60_000);
  return queued;
}

async function loopWith(
  until: string | null,
  met: (i: number) => boolean,
  maxOf?: typeof effectiveMax,
): Promise<LoopResult> {
  let guard = 0;
  return runLoop(
    { prompt: 'p', maxIterations: 1000, until },
    {
      runOnce: () => {
        if ((guard += 1) > 200) throw new Error('runaway loop (the verifier cut it off)');
        return Promise.resolve();
      },
      conditionMet: (_u, i) => Promise.resolve(met(i)),
      signal: new AbortController().signal,
      ...(maxOf === undefined ? {} : { maxOf }),
    },
  );
}

const real = await slotRuns(undefined);
report(
  'a scheduled run fires once per slot, with no client online',
  real.length === 1 && real[0]?.ownerId === 'owner',
  `${String(real.length)} queued`,
);
const noClaim = await slotRuns({ claimed: () => true });
report('mutant: firing without winning the claim is caught', noClaim.length !== 1, `${String(noClaim.length)} queued`);
const everySlot = await slotRuns({ slot: (s, n, _l, c) => cronSlotToFire(s, n, null, c) });
report(
  'mutant: forgetting the last fired slot is caught',
  everySlot.length !== 1,
  `${String(everySlot.length)} queued`,
);

const slot = cronSlotToFire(spec, at('2026-11-18T10:00:00Z'), null, at('2026-11-16T00:00:00Z'));
report('after downtime only the latest slot fires', slot === at('2026-11-18T09:00:00Z'));

const byCondition = await loopWith('tests pass', (i) => i === 4);
report('/loop stops at its condition', byCondition.stoppedBy === 'condition' && byCondition.iterations === 4);
const byMax = await loopWith('never', () => false);
report(
  '/loop stops at the host maximum',
  byMax.stoppedBy === 'max' && byMax.iterations === HARD_MAX_ITERATIONS,
  `${String(byMax.iterations)} runs`,
);
const noMax = await loopWith(
  'never',
  () => false,
  () => Number.MAX_SAFE_INTEGER,
);
report('mutant: no maximum is caught', noMax.stoppedBy !== 'max', `${noMax.stoppedBy}: ${noMax.detail ?? ''}`);

process.stdout.write(
  failed === 0 ? '\nverify-schedules: all checks passed\n' : `\nverify-schedules: ${String(failed)} failed\n`,
);
process.exit(failed === 0 ? 0 : 1);
