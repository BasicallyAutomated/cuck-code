/**
 * Memory-pressure admission (A4g.13's owner remains, 2026-11-17), on the template's own dispatcher in this process:
 * a merge job (it fits only the server host) is queued while the host's memory pressure is over its line; it must
 * WAIT while the pressure is high and START once it falls, and the timeline must show both crossings. The pressure
 * source is a port, so the proof drives it; both machines' REAL pressure (Linux PSI, `/proc/pressure/memory` here and
 * over SSH on the worker) is read too, to show the port reads what the admission gate on these machines reads.
 *
 * MUTANT: admission on free memory only (`admitOnPressure: false`): the job starts under pressure.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  BUILD_PROGRAM_DISPATCH,
  createDispatcher,
  idleWhileFitWaits,
  type DispatchMachine,
  type DispatchPolicy,
  type TimelineEvent,
} from '../../../server/features/workflows/templates/build-program/dispatch.ts';
import type { Check } from './checks.ts';
import { MACHINES, sleep } from './scenario.ts';

const LINE = 10;
const HIGH_FOR_MS = 900;

/** PSI `full avg10` of `/proc/pressure/memory` text, or null. */
export const psiFull = (text: string): number | null => {
  const match = /^full avg10=([\d.]+)/m.exec(text);
  return match === null ? null : Number(match[1]);
};

function realPressure(worker: string): string {
  let here: number | null;
  try {
    here = psiFull(readFileSync('/proc/pressure/memory', 'utf8'));
  } catch {
    here = null;
  }
  const remote = spawnSync(
    'ssh',
    ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', worker, 'cat /proc/pressure/memory'],
    {
      encoding: 'utf8',
    },
  );
  const there = remote.status === 0 ? psiFull(remote.stdout) : null;
  return `real PSI full avg10: host ${here === null ? 'unreadable' : `${String(here)}%`}, scratch-vm ${there === null ? 'unreadable' : `${String(there)}%`}`;
}

async function admit(policy: DispatchPolicy) {
  const machines: readonly DispatchMachine[] = MACHINES.map((machine) => ({ ...machine, pressureMax: LINE }));
  const events: TimelineEvent[] = [];
  const pressure = new Map<string, number>([
    ['host', 35],
    ['scratch-vm', 0],
  ]);
  const affinity = new Map<string, string>();
  const dispatcher = createDispatcher(machines, policy, {
    exec: async () => {
      await sleep(50);
      return { exitCode: 0, output: '{}' };
    },
    now: () => Date.now(),
    affinity: { get: (lane) => affinity.get(lane), set: (lane, machine) => void affinity.set(lane, machine) },
    pressure: (machine) => pressure.get(machine) ?? 0,
    record: (event) => events.push(event),
  });
  const queuedAt = Date.now();
  const job = dispatcher.run({ key: 'rounds#0/merge', stepId: 'merge', lane: null, argv: [] });
  await sleep(HIGH_FOR_MS);
  const fellAt = Date.now();
  pressure.set('host', 1);
  await job;
  const started = events.find((event) => event.type === 'started' && event.key === 'rounds#0/merge')?.t ?? 0;
  return { events, machines, queuedAt, fellAt, started };
}

export async function runPressureChecks(worker: string): Promise<readonly Check[]> {
  const fair = await admit({ ...BUILD_PROGRAM_DISPATCH, pressurePollMs: 100 });
  const crossings = fair.events.filter((event) => event.type === 'pressure');
  const idle = idleWhileFitWaits(fair.events, fair.machines, BUILD_PROGRAM_DISPATCH, 50);
  const mutant = await admit({ ...BUILD_PROGRAM_DISPATCH, pressurePollMs: 100, admitOnPressure: false });
  const held = (run: typeof fair): boolean => run.started >= run.fellAt;
  return [
    {
      name: 'memory pressure: a job waits while its machine is over the line and starts when it falls',
      ok:
        held(fair) &&
        fair.started - fair.fellAt <= 400 &&
        crossings.some((event) => event.over) &&
        crossings.some((event) => !event.over) &&
        idle.length === 0,
      evidence: `queued, held ${String(fair.fellAt - fair.queuedAt)} ms at 35% (line ${String(LINE)}%), started ${String(fair.started - fair.fellAt)} ms after it fell to 1%; ${String(crossings.length)} crossings on the timeline; idle check ${String(idle.length)} stretches; ${realPressure(worker)}`,
    },
    {
      name: 'memory pressure, MUTANT (admission on free memory only): the job starts under pressure, caught',
      ok: !held(mutant),
      evidence: `the mutant started it ${String(mutant.started - mutant.queuedAt)} ms after queueing, ${String(mutant.fellAt - mutant.started)} ms before the pressure fell`,
    },
  ];
}
