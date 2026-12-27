/**
 * The Build Program workflow script (A4g.13): the process the build of this product settled on, as a workflow any
 * project runs. Plan and ledger → sweep → lanes in worktrees (own database, own string fragment) → a pre-flight
 * inside each lane → a batched merge queue with a targeted merge check → the next round, released by what merged →
 * one wave gate on split shards → close (ticks naming merge commits, intake). Every step is a `verify()` of the step tool the
 * starter puts in the project (./bp), so every step is a job the placement policy puts on a machine, and every step
 * is safe to run again: the run can die anywhere and the heartbeat (./heartbeat.ts) starts it again.
 *
 * `SOURCE` is the script exactly as the library stores and the runner runs it; `HOW` is its description, checked
 * against it (no flags: tests/node/workflows/build-program.test.ts).
 */
import type { HowItWorks } from '@cuckcode/agent-runtime/workflows';
import type { CodeWorkflowChain } from '../../../../../src/api/contract/index.ts';

export const BUILD_PROGRAM_SOURCE = String.raw`// The Build Program (shipped default, A4g.13). docs/design/BUILD-PROGRAM.md has every rule and its reason.
export default async function (wf, args) {
  const options = args ?? {};
  const bp = (...words) => ['node', '.build-program/bp/main.ts', ...words.map(String)];
  // Every step prints one JSON line last; a step that did not finish stops the run (the heartbeat resumes it).
  const read = (result, what) => {
    const output = String(result.output ?? '');
    const last = output.trim().split('\n').pop() ?? '';
    let value = null;
    try {
      value = JSON.parse(last);
    } catch {
      value = null;
    }
    if (!result.ok || value === null) throw new Error(what + ' did not finish: ' + output.slice(-1500));
    return value;
  };
  const plan = read(await wf.verify('plan', bp('plan')), 'plan');
  const preflight = options.preflight ?? plan.preflight;
  // The soft round barrier: a round's merge (and the next round's sweep) start once at most this many of its lanes are
  // still at work; those are CARRIED in flight and merge in a later batch. 0 is a hard barrier.
  const carryAt = Number(options.softBarrier ?? plan.softBarrier ?? 2);
  // Every lane this run started: its result once its pre-flight is over, and whether a merge closed it.
  const started = new Map();
  // Lets every step the journal already answers run out first, so what counts as finished depends on the journal only.
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const carried = () => [...started.values()].filter((lane) => !lane.closed);
  const finished = () => carried().filter((lane) => lane.result !== undefined);
  const rounds = await wf.repeatUntil('rounds', { max: 20, until: (round) => round.done }, async (n, r) => {
    const flying = carried().map((lane) => lane.id);
    // The next wave's base, cut once its dependencies here are merged: beside the sweep, never a pass of its own.
    const [swept] = await Promise.all([
      r.verify('sweep', bp('sweep', ...flying)),
      plan.nextWave === null || plan.nextWave === undefined ? null : r.verify('next-base', bp('next-base')),
    ]).then(([a, b]) => [a, b === null ? null : read(b, 'next base')]);
    const sweep = read(swept, 'sweep');
    if (sweep.lanes.length === 0 && flying.length === 0) return { done: true, merged: [], sentBack: [], carried: [] };
    const mine = sweep.lanes.map((lane) => {
      const entry = { id: lane.id, result: undefined, closed: false };
      entry.done = new Promise((resolve) => (entry.finish = resolve));
      started.set(lane.id, entry);
      return entry;
    });
    // Not awaited whole: the barrier below decides when the round moves on.
    r.forEach('lanes', sweep.lanes, { concurrency: 16 }, async (lane, i, l) => {
      try {
        const lines = lane.lines.join(',');
        read(await l.verify('open', bp('open', lane.id, lines)), 'open ' + lane.id);
        read(await l.verify('work', bp('work', lane.id, lines)), 'work ' + lane.id);
        let green = null;
        if (preflight) {
          // Pre-flight: the integrator's own merge check, in the lane; the lane fixes its reds before it is ready.
          const checked = await l.repeatUntil('preflight', { max: 3, until: (check) => check.green }, async (k, p) => {
            const check = read(await p.verify('check', bp('check', lane.id, lines)), 'check ' + lane.id);
            if (!check.green) read(await p.verify('fix', bp('fix', lane.id, lines)), 'fix ' + lane.id);
            return check;
          });
          green = checked.result.green;
        }
        mine[i].result = { lane: lane.id, green };
      } catch (error) {
        // A lane step that did not finish stops the run from the round (never an unhandled rejection).
        mine[i].error = error;
      }
      mine[i].finish();
      return mine[i].result;
    });
    const carry = Math.min(Math.max(0, carryAt), Math.max(0, mine.length - 1));
    for (;;) {
      await settle();
      const broken = [...started.values()].find((lane) => lane.error !== undefined);
      if (broken !== undefined) throw broken.error;
      const open = (mine.length > 0 ? mine : carried()).filter((lane) => lane.result === undefined);
      if (open.length <= (mine.length > 0 ? carry : 0)) break;
      // Waits on the lanes themselves (code, never a judgement): whichever finishes first moves the round on.
      await Promise.race(open.map((lane) => lane.done));
    }
    // A lane still red after its pre-flight is held back (named, blocked for the wave), never merged red.
    const ready = finished();
    const merged = read(
      await r.verify('merge', bp('merge', ...ready.map((lane) => (lane.result.green === false ? '!' + lane.id : lane.id)))),
      'merge',
    );
    // What the merge closed, from its own answer (the journal), never from what this pass happened to see.
    for (const id of [...merged.merged.map((m) => m.lane), ...merged.sentBack.map((s) => s.lane), ...(merged.held ?? [])])
      if (started.has(id)) started.get(id).closed = true;
    const left = carried().map((lane) => lane.id);
    return { done: sweep.last && left.length === 0, merged: merged.merged, sentBack: merged.sentBack, carried: left };
  });
  const gate = read(await wf.verify('gate-plan', bp('gate-plan')), 'gate plan');
  const shards = await wf.forEach('shards', gate.shards, { concurrency: 16 }, async (shard, i, s) =>
    read(await s.verify('shard', bp('shard', shard)), 'shard ' + shard),
  );
  const red = shards.filter((shard) => !shard.green).map((shard) => shard.shard);
  if (red.length > 0) throw new Error('the wave gate is red: ' + red.join(', '));
  const closed = read(await wf.verify('close', bp('close', ...shards.map((shard) => shard.shard))), 'close');
  // Measure before changing: the wave's own job history, split, for whoever proposes the next process change.
  const measured = read(await wf.verify('measure', bp('measure')), 'measure');
  await wf.output('wave', { ...closed, rounds: rounds.rounds, measured });
  return { ...closed, measured };
}
`;

export const BUILD_PROGRAM_HOW: HowItWorks = {
  summary:
    'Builds a planned wave of a project in parallel lanes and merges it: it reads the plan and the ledger, sweeps the ' +
    'lines whose dependencies are merged into lanes, opens each lane in its own worktree with its own database and ' +
    'string fragment, has the lane agent do the work, runs the integrator’s own merge check inside each lane and has ' +
    'the lane fix its reds (pre-flight), merges the ready lanes in one batch with one targeted merge check, repeats ' +
    'for the lines that merge released (a round moves on once at most two lanes are still at work, carrying them to ' +
    'a later batch), cuts the next wave’s base as soon as its dependencies are merged, runs one wave gate split into ' +
    'shards, closes the wave by ticking each line with its merge commit and filing intake, and measures the wave’s ' +
    'job history before anyone changes the process. Every step is safe to run again, so a killed or stopped run is ' +
    'resumed by the supervisor’s heartbeat.',
  steps: [
    { id: 'plan', says: 'reads the plan and the ledger and makes the integration branch from the base when missing' },
    {
      id: 'rounds',
      says: 'one round per release of dependencies: sweep, lanes, merge, until nothing is left; a round moves on once at most two of its lanes are still at work (the soft barrier), carrying them',
    },
    {
      id: 'sweep',
      says: 'selects the not-done lines whose dependencies are merged and groups them into lanes, leaving out lanes carried in flight',
    },
    { id: 'open', says: 'opens the lane: a worktree on lane/<id>, a copy of the template database, its fragment' },
    { id: 'work', says: 'runs the lane agent in the lane’s tree' },
    { id: 'preflight', says: 'up to 3 rounds of check then fix, until the lane is green' },
    { id: 'check', says: 'merges the latest integration head into the lane and runs the integrator’s merge check' },
    { id: 'fix', says: 'has the lane agent fix the reds the check found, in the lane' },
    {
      id: 'merge',
      says: 'merges the ready lanes (carried ones too) as one batch with one check the working policy selects; a traced red, or a lane still red after its pre-flight, is sent back',
    },
    { id: 'next-base', says: 'cuts the next wave’s integration branch as soon as its dependencies here are merged' },
    { id: 'gate-plan', says: 'lists the wave gate’s shards for the integration head' },
    { id: 'shard', says: 'runs one gate shard on any machine with room, cached by its inputs' },
    { id: 'close', says: 'ticks every merged line with its merge commit and files the lanes’ intake' },
    { id: 'measure', says: 'splits the wave’s job history into running and queued, coding, testing and building time' },
    { id: 'out.wave', says: 'publishes the closed wave, so a workflow waiting on it (a deploy, the next wave) starts' },
  ],
  fansOut: ['lanes', 'shards'],
  waitsOn: [],
  changes:
    'The integration branch (merge commits, folded string catalogs, the ticked ledger), one lane/<id> branch and ' +
    'worktree per lane, a database copy per lane, the next wave’s integration branch when one is planned, a ' +
    'measurement of the wave, and the base branch only when the config says the owner wants it.',
  machines:
    'The placement policy named build-program: integration steps (plan, sweep, merge, next-base, gate-plan, close, ' +
    'measure) on the ' +
    'machine that holds the integration branch; a lane on whichever fit machine has room, its steps following it; ' +
    'gate shards anywhere with room.',
};

export const BUILD_PROGRAM_CHAIN: CodeWorkflowChain = { calls: [], outputs: ['wave'], waitsOn: [] };
