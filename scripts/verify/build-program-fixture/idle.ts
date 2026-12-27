/**
 * The idle-machine check's own negative control: the template's dispatcher, in this process with jobs that only
 * sleep, places four lanes on two machines; read back, its timeline shows no machine idle while fit work waits. The
 * MUTANT policy pins every lane to the server host (with a reason, so it never spills): the same check must name the
 * worker that sat idle.
 */
import {
  BUILD_PROGRAM_DISPATCH,
  createDispatcher,
  idleWhileFitWaits,
  type DispatchPolicy,
  type TimelineEvent,
} from '../../../server/features/workflows/templates/build-program/dispatch.ts';
import type { Check } from './checks.ts';
import { MACHINES, sleep } from './scenario.ts';

async function place(policy: DispatchPolicy): Promise<readonly TimelineEvent[]> {
  const events: TimelineEvent[] = [];
  const affinity = new Map<string, string>();
  const dispatcher = createDispatcher(MACHINES, policy, {
    exec: async () => {
      await sleep(150);
      return { exitCode: 0, output: '{}' };
    },
    now: () => Date.now(),
    affinity: { get: (lane) => affinity.get(lane), set: (lane, machine) => void affinity.set(lane, machine) },
    record: (event) => events.push(event),
  });
  await Promise.all(
    ['a', 'b', 'c', 'd'].map(async (lane) => {
      await dispatcher.run({ key: `${lane}/open`, stepId: 'open', lane, argv: [] });
      await dispatcher.run({ key: `${lane}/work`, stepId: 'work', lane, argv: [] });
    }),
  );
  return events;
}

export async function runIdleMutant(): Promise<readonly Check[]> {
  const fair = idleWhileFitWaits(await place(BUILD_PROGRAM_DISPATCH), MACHINES, BUILD_PROGRAM_DISPATCH, 50);
  const pinned: DispatchPolicy = {
    ...BUILD_PROGRAM_DISPATCH,
    classes: BUILD_PROGRAM_DISPATCH.classes.map((cls) =>
      cls.name === 'lane' ? { ...cls, prefer: 'host', pinReason: 'mutant: pinned with no real need' } : cls,
    ),
  };
  // The check reads fitness from the CORRECT policy: a pin the work does not need leaves the worker idle.
  const flagged = idleWhileFitWaits(await place(pinned), MACHINES, BUILD_PROGRAM_DISPATCH, 50);
  return [
    {
      name: 'idle check: the template’s dispatcher leaves no machine idle while fit work waits',
      ok: fair.length === 0,
      evidence: `${String(fair.length)} idle stretches over 4 lanes on 2 machines`,
    },
    {
      name: 'idle check, MUTANT (lanes pinned to the server host): the idle worker is named',
      ok: flagged.length > 0 && flagged.every((violation) => violation.machine === 'scratch-vm'),
      evidence: flagged
        .slice(0, 3)
        .map((violation) => `${violation.machine} idle ${String(violation.ms)} ms while ${violation.key} waited`)
        .join('; '),
    },
  ];
}
