/**
 * The Build Program's placement and heartbeat (A4g.13): capability fitness, a lane's jobs following its tree, soft
 * pins that spill and hard pins that never do, load-aware spill, owner-first, merges first, machine notes with every
 * job; the idle check over a timeline; and the heartbeat's decisions.
 */
import { describe, expect, it } from 'vitest';
import {
  BUILD_PROGRAM_DISPATCH,
  createDispatcher,
  idleWhileFitWaits,
  type DispatchMachine,
  type DispatchPolicy,
  type TimelineEvent,
} from '../../../server/features/workflows/templates/build-program/dispatch.ts';
import {
  decide,
  heartbeat,
  type ProgramRun,
} from '../../../server/features/workflows/templates/build-program/heartbeat.ts';

const machine = (
  id: string,
  caps: readonly string[],
  slots = 1,
  extra: Partial<DispatchMachine> = {},
): DispatchMachine => ({
  id,
  slots,
  caps,
  notes: [`${id}'s quirk`],
  owner: null,
  quietLoad: null,
  ...extra,
});
const HOST = machine('host', ['integration', 'git', 'node']);
const WORKER = machine('worker', ['git', 'node']);

function rig(
  machines: readonly DispatchMachine[],
  policy: DispatchPolicy = BUILD_PROGRAM_DISPATCH,
  extra: { present?: (id: string) => boolean; load?: (id: string) => number } = {},
) {
  const affinity = new Map<string, string>();
  const ran: { key: string; machine: string; notes: readonly string[] }[] = [];
  const events: TimelineEvent[] = [];
  const release: (() => void)[] = [];
  const dispatcher = createDispatcher(machines, policy, {
    exec: (m, job) =>
      new Promise((resolve) => {
        ran.push({ key: job.key, machine: m.id, notes: m.notes });
        release.push(() => {
          resolve({ exitCode: 0, output: '{}' });
        });
      }),
    now: () => Date.now(),
    affinity: { get: (lane) => affinity.get(lane), set: (lane, id) => void affinity.set(lane, id) },
    record: (event) => events.push(event),
    ...extra,
  });
  const flush = async (): Promise<void> => {
    while (release.length > 0) {
      release.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  return { dispatcher, ran, events, affinity, flush, release };
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the Build Program dispatcher', () => {
  it('puts integration steps only where the integration branch is, and spreads lanes', async () => {
    const r = rig([WORKER, HOST]);
    const merge = r.dispatcher.run({ key: 'merge', stepId: 'merge', lane: null, argv: [] });
    const a = r.dispatcher.run({ key: 'a/open', stepId: 'open', lane: 'a', argv: [] });
    await tick();
    expect(r.ran).toEqual([
      { key: 'merge', machine: 'host', notes: ["host's quirk"] },
      { key: 'a/open', machine: 'worker', notes: ["worker's quirk"] },
    ]);
    await r.flush();
    await Promise.all([merge, a]);
    // The lane's later jobs follow its tree, even when another machine is free.
    const work = r.dispatcher.run({ key: 'a/work', stepId: 'work', lane: 'a', argv: [] });
    await tick();
    expect(r.ran.at(-1)).toMatchObject({ key: 'a/work', machine: 'worker' });
    await r.flush();
    await work;
  });

  it('runs a merge before a pre-flight check queued earlier (the merge is on the critical path)', async () => {
    const r = rig([HOST]);
    const first = r.dispatcher.run({ key: 'x/open', stepId: 'open', lane: 'x', argv: [] });
    await tick();
    const check = r.dispatcher.run({ key: 'x/check', stepId: 'check', lane: 'x', argv: [] });
    const merge = r.dispatcher.run({ key: 'merge', stepId: 'merge', lane: null, argv: [] });
    await r.flush();
    await Promise.all([first, check, merge]);
    expect(r.ran.map((run) => run.key)).toEqual(['x/open', 'merge', 'x/check']);
  });

  it('a soft pin waits, then spills to a fit machine; a pin with a reason never moves', async () => {
    const soft: DispatchPolicy = {
      ...BUILD_PROGRAM_DISPATCH,
      spillAfterMs: 40,
      classes: BUILD_PROGRAM_DISPATCH.classes.map((cls) => (cls.name === 'gate' ? { ...cls, prefer: 'host' } : cls)),
    };
    const r = rig([HOST, WORKER], soft);
    const hold = r.dispatcher.run({ key: 'merge', stepId: 'merge', lane: null, argv: [] });
    await tick();
    const shard = r.dispatcher.run({ key: 'shard', stepId: 'shard', lane: null, argv: [] });
    await tick(10);
    expect(r.ran.map((run) => run.key)).toEqual(['merge']);
    await tick(80);
    expect(r.ran.at(-1)).toMatchObject({ key: 'shard', machine: 'worker' });
    await r.flush();
    await Promise.all([hold, shard]);

    const hard = rig([HOST, WORKER], {
      ...soft,
      classes: soft.classes.map((cls) => (cls.name === 'gate' ? { ...cls, pinReason: 'needs the GPU' } : cls)),
    });
    const busy = hard.dispatcher.run({ key: 'merge', stepId: 'merge', lane: null, argv: [] });
    await tick();
    const pinned = hard.dispatcher.run({ key: 'shard', stepId: 'shard', lane: null, argv: [] });
    await tick(90);
    expect(hard.ran.map((run) => run.key)).toEqual(['merge']);
    await hard.flush();
    await Promise.all([busy, pinned]);
    expect(hard.ran.at(-1)).toMatchObject({ key: 'shard', machine: 'host' });
  });

  it('keeps a load-sensitive job off a loaded machine, and halves an owner’s machine while they are there', async () => {
    const loaded = rig(
      [machine('a', ['git', 'node'], 2, { quietLoad: 10 }), machine('b', ['git', 'node'], 1)],
      BUILD_PROGRAM_DISPATCH,
      { load: (id) => (id === 'a' ? 40 : 0) },
    );
    const shard = loaded.dispatcher.run({ key: 'shard', stepId: 'shard', lane: null, argv: [] });
    await tick();
    expect(loaded.ran[0]?.machine).toBe('b');
    await loaded.flush();
    await shard;

    const owned = rig([machine('pc', ['git', 'node'], 4, { owner: { presentSlots: 1 } })], BUILD_PROGRAM_DISPATCH, {
      present: () => true,
    });
    const jobs = ['a', 'b'].map((lane) =>
      owned.dispatcher.run({ key: `${lane}/open`, stepId: 'open', lane, argv: [] }),
    );
    await tick();
    expect(owned.ran).toHaveLength(1);
    await owned.flush();
    await Promise.all(jobs);
    expect(owned.ran).toHaveLength(2);
  });
});

describe('the idle-while-fit-work-waits check', () => {
  const events = (startOnWorker: boolean): TimelineEvent[] => [
    { type: 'queued', t: 0, key: 'a/open', stepId: 'open', lane: 'a' },
    { type: 'queued', t: 0, key: 'b/open', stepId: 'open', lane: 'b' },
    { type: 'started', t: 1, key: 'a/open', machine: 'host' },
    { type: 'started', t: startOnWorker ? 2 : 1000, key: 'b/open', machine: startOnWorker ? 'worker' : 'host' },
    { type: 'finished', t: 999, key: 'a/open', machine: 'host' },
    { type: 'finished', t: 2000, key: 'b/open', machine: startOnWorker ? 'worker' : 'host' },
  ];
  it('names the machine that sat idle while a job it could run waited', () => {
    expect(idleWhileFitWaits(events(true), [HOST, WORKER], BUILD_PROGRAM_DISPATCH, 50)).toEqual([]);
    const found = idleWhileFitWaits(events(false), [HOST, WORKER], BUILD_PROGRAM_DISPATCH, 50);
    expect(found.map((v) => `${v.key}@${v.machine}`)).toEqual(['b/open@worker']);
  });
  it('a job only one machine can run waits without blaming the others', () => {
    const merge: TimelineEvent[] = [
      { type: 'started', t: 0, key: 'x', machine: 'host' },
      { type: 'queued', t: 0, key: 'merge', stepId: 'merge', lane: null },
      { type: 'finished', t: 500, key: 'x', machine: 'host' },
      { type: 'started', t: 500, key: 'merge', machine: 'host' },
      { type: 'finished', t: 600, key: 'merge', machine: 'host' },
    ];
    expect(idleWhileFitWaits(merge, [HOST, WORKER], BUILD_PROGRAM_DISPATCH, 50)).toEqual([]);
  });
});

describe('the heartbeat', () => {
  const run = (over: Partial<ProgramRun>): ProgramRun => ({
    status: 'running',
    pid: 1,
    beatAt: 1000,
    error: null,
    runs: 1,
    ...over,
  });
  const alive = () => true;
  it('decides from the run alone', () => {
    expect(decide(run({ status: 'done' }), 0, alive, false)).toEqual({ action: 'none', why: 'done' });
    expect(decide(run({}), 2000, () => false, false)).toEqual({ action: 'resume', why: 'dead' });
    expect(decide(run({}), 1000 + 3 * 60_000, alive, false)).toEqual({ action: 'resume', why: 'stale' });
    expect(decide(run({}), 2000, alive, false)).toEqual({ action: 'none', why: 'alive' });
    const outage = run({
      status: 'failed',
      error: 'step x failed: outage: the model provider answered 529 overloaded',
    });
    expect(decide(outage, 0, alive, false)).toEqual({ action: 'none', why: 'outage-ongoing' });
    expect(decide(outage, 0, alive, true)).toEqual({ action: 'resume', why: 'transient' });
    expect(decide(run({ status: 'failed', error: 'the wave gate is red: unit' }), 0, alive, true)).toMatchObject({
      action: 'flag',
      why: 'failed',
    });
    expect(decide(run({ status: 'none' }), 0, alive, false)).toEqual({ action: 'resume', why: 'not-started' });
    expect(decide(run({ runs: 99 }), 0, alive, false)).toMatchObject({ action: 'flag', why: 'too-many-resumes' });
  });
  it('acts on its decision and reports what moved', async () => {
    const moved: string[] = [];
    let resumed = 0;
    await heartbeat({
      read: () => Promise.resolve(run({ status: 'failed', error: 'usage limit reached' })),
      alive,
      outageOver: () => Promise.resolve(true),
      resume: () => {
        resumed += 1;
        return Promise.resolve();
      },
      flag: () => Promise.resolve(),
      report: (line) => moved.push(line),
      now: () => 0,
    });
    expect(resumed).toBe(1);
    expect(moved[0]).toContain('transient');
  });
});
