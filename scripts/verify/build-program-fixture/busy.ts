/**
 * A4g.13's owner remains (2026-11-17), read back from the scenarios: the soft round barrier, the early next-wave base
 * and measure-before-change. Each claim is a function of a scenario, so its mutant is the SAME function on a scenario
 * run with that rule switched off (it must fail there).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ProgramState } from '../../../server/features/workflows/templates/build-program/bp/git.ts';
import type { Measurement } from '../../../server/features/workflows/templates/build-program/bp/process.ts';
import type { Check } from './checks.ts';
import { INTEGRATION, type Scenario } from './scenario.ts';

const state = (s: Scenario): ProgramState =>
  JSON.parse(readFileSync(path.join(s.root, '.git', 'build-program', 'state.json'), 'utf8')) as ProgramState;

/** The happy run's own claim, true or false with its evidence (the mutant reports it as caught when false). */
export interface Claim {
  readonly holds: boolean;
  readonly evidence: string;
}

/**
 * The soft barrier: a sweep after the first named s2 as carried in flight, that sweep STARTED before s2's last
 * pre-flight job finished, and s2 merged in a later batch than s1.
 */
export function softBarrier(s: Scenario): Claim {
  const st = state(s);
  const events = s.timeline().filter((event) => event.run === 1);
  const index = st.sweeps.findIndex((sweep, i) => i > 0 && sweep.inFlight.includes('s2'));
  const sweepKey = `rounds#${String(index)}/sweep`;
  const sweepStart = events.find((event) => event.type === 'started' && event.key === sweepKey)?.t ?? null;
  const s2Jobs = events.filter((event) => event.type === 'finished' && event.key.startsWith('rounds#0/lanes#1/'));
  const s2End = s2Jobs.length === 0 ? null : Math.max(...s2Jobs.map((event) => event.t));
  const batchOf = (lane: string): number => st.mergeChecks.findIndex((check) => check.lanes.includes(lane));
  const holds =
    index > 0 && sweepStart !== null && s2End !== null && sweepStart < s2End && batchOf('s2') > batchOf('s1');
  return {
    holds,
    evidence:
      index > 0 && sweepStart !== null && s2End !== null
        ? `sweep ${String(index + 1)} named s2 in flight and started ${String(s2End - sweepStart)} ms before s2’s pre-flight ended; s1 in batch ${String(batchOf('s1') + 1)}, s2 in batch ${String(batchOf('s2') + 1)}`
        : `no later sweep named s2 in flight (sweeps: ${st.sweeps.map((sweep) => `[${sweep.lanes.join(',')}|${sweep.inFlight.join(',')}]`).join(' ')}); batches: ${st.mergeChecks.map((check) => `[${check.lanes.join(',')}]`).join(' ')}`,
  };
}

/** The early base: integ-w2 was cut while W1 lines were still unmerged, at a commit inside integ-w1's history. */
export function earlyBase(s: Scenario): Claim {
  const cut = state(s).nextBase;
  if (cut === null) return { holds: false, evidence: 'the next wave’s base was never cut' };
  const branch = s.git('rev-parse', 'integ-w2');
  const final = s.git('rev-parse', INTEGRATION);
  const inside = spawnSync('git', ['merge-base', '--is-ancestor', cut.at, final], { cwd: s.root }).status === 0;
  const holds = !cut.atClose && cut.unmerged.length > 0 && branch === cut.at && inside && cut.at !== final;
  return {
    holds,
    evidence: `integ-w2 cut at ${cut.at.slice(0, 10)} ${cut.atClose ? 'at the close' : 'mid-wave'}, unmerged then: ${cut.unmerged.join(', ') || 'nothing'}; integ-w1 ended at ${final.slice(0, 10)}`,
  };
}

const bp = (s: Scenario, ...words: string[]) => {
  const run = spawnSync(process.execPath, ['.build-program/bp/main.ts', ...words], { cwd: s.root, encoding: 'utf8' });
  return { ok: run.status === 0, out: `${run.stdout}${run.stderr}`.trim().split('\n').pop() ?? '' };
};

/** The independent read of the timeline the measurement claims to split (its own loop, not the step tool's). */
function independent(
  s: Scenario,
  at: number,
): { readonly running: number; readonly queued: number; readonly jobs: number } {
  const file = path.join(s.root, '.git', 'build-program', 'timeline.jsonl');
  const rows = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { type: string; t: number; key: string; run: number })
    .filter((row) => row.t <= at);
  const times = new Map<string, Partial<Record<string, number>>>();
  for (const row of rows) {
    const id = `${String(row.run)}:${row.key}`;
    times.set(id, { ...times.get(id), [row.type]: row.t });
  }
  let running = 0;
  let queued = 0;
  let jobs = 0;
  for (const t of times.values()) {
    if (t['queued'] === undefined || t['started'] === undefined || t['finished'] === undefined) continue;
    jobs += 1;
    running += t['finished'] - t['started'];
    queued += t['started'] - t['queued'];
  }
  return { running, queued, jobs };
}

/**
 * Measure before change: the wave's measurement matches an independent read of the same timeline; a change after it
 * is recorded naming it; a second change with no newer measurement is refused. MUTANT: the gate off
 * (`measureBeforeChange: false` in the config): the second change must go through, and the claim must fail.
 */
export function measureBeforeChange(s: Scenario): readonly Check[] {
  const file = path.join(s.root, '.git', 'build-program', 'measurements', 'm1.json');
  if (!existsSync(file)) return [{ name: `[${s.name}] the wave was measured`, ok: false, evidence: 'no measurement' }];
  const m = JSON.parse(readFileSync(file, 'utf8')) as Measurement;
  const mine = independent(s, m.at);
  const first = bp(s, 'propose', 'one more slot on scratch-vm');
  const second = bp(s, 'propose', 'and another, without measuring');
  const claim = (a: typeof first, b: typeof second): boolean =>
    a.ok && a.out.includes('"measurement":"m1"') && !b.ok && b.out.includes('measure before changing');
  const config = path.join(s.root, '.build-program', 'config.json');
  const saved = readFileSync(config, 'utf8');
  writeFileSync(config, saved.replace('"measureBeforeChange": true', '"measureBeforeChange": false'));
  const mutant = bp(s, 'propose', 'mutant: a change nobody measured');
  writeFileSync(config, saved);
  return [
    {
      name: `[${s.name}] the wave’s measurement matches the timeline read independently`,
      ok: mine.jobs === m.jobs && mine.running === m.runningMs && mine.queued === m.queuedMs && m.jobs > 0,
      evidence: `${String(m.jobs)} jobs, ${String(m.runningMs)} ms running, ${String(m.queuedMs)} ms queued (${String(m.queuedPerRunning)}×), sink ${m.sink}; independent: ${String(mine.jobs)} / ${String(mine.running)} / ${String(mine.queued)}`,
    },
    {
      name: `[${s.name}] a change rests on a measurement; a second, unmeasured one is refused`,
      ok: claim(first, second),
      evidence: `first: ${first.out.slice(0, 160)}; second: ${second.out.slice(0, 160)}`,
    },
    {
      name: `[${s.name}] measure-before-change, MUTANT (the gate off): the unmeasured change goes through`,
      ok: mutant.ok && !claim(first, mutant),
      evidence: `mutant: ${mutant.out.slice(0, 160)}`,
    },
  ];
}

/** A claim on the happy run and the same claim on the mutant scenario (which must fail). */
export function withMutant(
  name: string,
  claim: (s: Scenario) => Claim,
  happy: Scenario,
  mutant: Scenario,
  mutantLabel: string,
): readonly Check[] {
  const good = claim(happy);
  const bad = claim(mutant);
  return [
    { name: `[${happy.name}] ${name}`, ok: good.holds, evidence: good.evidence },
    { name: `[${mutant.name}] ${name}, MUTANT (${mutantLabel}): caught`, ok: !bad.holds, evidence: bad.evidence },
  ];
}
