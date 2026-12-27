/**
 * verify-scheduler-replay (ledger A3.30; docs/architecture/build-tooling.md): a change to the scheduler's rules is
 * tested against a replay of a recorded queue before it goes live. The queue is the dispatcher's real 2026-11-15/16
 * linux job mix (tests/fixtures/queue-replay/2026-11-15-16.json, anonymised), run through the real scheduler,
 * admission and placement policy on a virtual clock (server/features/fleet/replay/).
 *
 *   node scripts/verify/scheduler-replay.ts [--json <file>]      (through rq or `heavy --mem 4`; no database)
 *
 * | Claim | Negative control / mutant |
 * | --- | --- |
 * | the OLD rules (version 1, hard pins) reproduce the recorded idle-machine stalls: the jobs, machines and minutes | the recorded timeline itself (what really happened) |
 * | the NEW rules (version 3) leave no machine idle while work it could run waits, place nothing on an unfit machine, and drain the queue | version 2 (cc52's) is measured beside them |
 * | old and new clients together drain the queue with no stall; each job is placed by a client that knows its version | a client that ignores the job's version and places by its own rules |
 * | the replay models what machines can run (no job on a machine lacking a need) | a replay that never models capability pins |
 * | a rollout reaches new jobs only and one command (rules-version-cli.ts rollback) puts the old rules back for every job after it | a rollback that leaves new jobs on the new rules |
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadFixture, type ReplayFixture } from '../../server/features/fleet/replay/fixture.ts';
import { replay, type ReplayResult } from '../../server/features/fleet/replay/sim.ts';
import { recordedStalls, type StallReport } from '../../server/features/fleet/replay/stalls.ts';
import { fixedRules, type RulesClient } from '../../server/features/fleet/rules-version.ts';
import { main as rulesCli } from '../../server/features/fleet/rules-version-cli.ts';
import {
  memoryRolloutStore,
  RulesRollout,
  type RolloutState,
} from '../../server/features/fleet/rules-version-rollout.ts';
import { fileRolloutStore } from '../../server/features/fleet/rules-version-store.ts';
import { REPO_ROOT } from '../lib/paths.ts';

const FIXTURE = path.join(REPO_ROOT, 'tests/fixtures/queue-replay/2026-11-15-16.json');
const HOUR_S = 3600;
const ROLLOUT_AT_S = 6 * HOUR_S;
const ROLLBACK_AT_S = 20 * HOUR_S;

interface Check {
  readonly claim: string;
  readonly ok: boolean;
  readonly detail: string;
}

const minutes = (ms: number): string => `${String(Math.round(ms / 60_000))} min`;

function named(report: StallReport, count: number): string {
  return report.stalled
    .slice(0, count)
    .map(
      (s) =>
        `${s.label} [${s.id}] pinned ${s.pin ?? 'nowhere'}, waited ${minutes(s.waitedMs)} while ${Object.entries(
          s.idleOn,
        )
          .sort((a, b) => b[1] - a[1])
          .map(([rig, ms]) => `${rig} sat ${minutes(ms)}`)
          .join(', ')}`,
    )
    .join('; ');
}

function drained(result: ReplayResult, fixture: ReplayFixture): boolean {
  return result.waiting.length === 0 && result.refused.length === 0 && result.placements.length === fixture.jobs.length;
}

/** A rollback that records itself and leaves new jobs where they were (the mutant). */
class StuckRollback extends RulesRollout {
  override async rollBack(by: string): Promise<RolloutState> {
    const state = this.state();
    await Promise.resolve(by);
    return state;
  }
}

async function rolloutRun(
  fixture: ReplayFixture,
  mutant: boolean,
): Promise<{ readonly result: ReplayResult; readonly state: RolloutState }> {
  const dir = mkdtempSync(path.join(tmpdir(), 'replay-rules-'));
  const file = path.join(dir, 'fleet-rules.json');
  try {
    let clock = 0;
    const now = (): Date => new Date(Date.UTC(2026, 10, 15) + clock * 1000);
    const seed = new RulesRollout({ store: fileRolloutStore(file), now });
    await seed.load();
    await seed.rollOut(1, 'verify');
    const server = new RulesRollout({ store: fileRolloutStore(file), now });
    await server.load();
    const silent = (): void => undefined;
    const result = await replay(fixture, {
      rules: server,
      slotsVersion: 3,
      controls: [
        {
          atS: ROLLOUT_AT_S,
          run: async () => {
            clock = ROLLOUT_AT_S;
            if ((await rulesCli(['rollout', '3', '--state', file, '--by', 'verify'], silent)) !== 0)
              throw new Error('rollout refused');
          },
        },
        {
          atS: ROLLBACK_AT_S,
          run: async () => {
            clock = ROLLBACK_AT_S;
            if (mutant) {
              const stuck = new StuckRollback({ store: fileRolloutStore(file), now });
              await stuck.load();
              await stuck.rollBack('verify');
            } else if ((await rulesCli(['rollback', '--state', file, '--by', 'verify'], silent)) !== 0)
              throw new Error('rollback refused');
          },
        },
      ],
    });
    return { result, state: server.state() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function versionsFollowRollout(
  fixture: ReplayFixture,
  result: ReplayResult,
): { readonly ok: boolean; readonly detail: string } {
  const want = (arrivalS: number): number => (arrivalS < ROLLOUT_AT_S ? 1 : arrivalS < ROLLBACK_AT_S ? 3 : 1);
  const wrong = fixture.jobs.filter((job) => result.versions[job.id] !== want(job.arrivalS));
  const placedAfter = new Map(result.placements.map((p) => [p.jobId, p]));
  const keptThrough = fixture.jobs.filter(
    (job) =>
      job.arrivalS < ROLLBACK_AT_S &&
      job.arrivalS >= ROLLOUT_AT_S &&
      (placedAfter.get(job.id)?.startMs ?? 0) >= ROLLBACK_AT_S * 1000 &&
      result.versions[job.id] === 3,
  );
  const counts = [1, 3].map(
    (v) => `v${String(v)}: ${String(Object.values(result.versions).filter((x) => x === v).length)}`,
  );
  return {
    ok: wrong.length === 0,
    detail:
      wrong.length === 0
        ? `jobs before the rollout on v1, after it on v3, after the rollback on v1 (${counts.join(', ')}); ${String(keptThrough.length)} job(s) admitted under v3 and still waiting at the rollback kept v3`
        : `${String(wrong.length)} job(s) on the wrong version, e.g. ${wrong
            .slice(0, 3)
            .map(
              (job) =>
                `${job.label} at ${String(Math.round(job.arrivalS / 60))} min on v${String(result.versions[job.id])}`,
            )
            .join(', ')}`,
  };
}

const MIXED: readonly RulesClient[] = [
  { id: 'old-client', knows: 2, places: true },
  { id: 'new-client', knows: 3, places: true },
];

/** Hub on v2 with old (v2) and new (v3) clients submitting in turn; rolled out to v3 at ROLLOUT_AT_S. */
async function mixedRun(
  fixture: ReplayFixture,
  ignoreVersion: boolean,
): Promise<{ readonly result: ReplayResult; readonly after: StallReport['stalled']; readonly oldPlaced: number }> {
  const rollout = new RulesRollout({
    store: memoryRolloutStore({ active: 2, previous: null, history: [] }),
    now: () => new Date(),
    clients: () => MIXED,
  });
  await rollout.load();
  const result = await replay(fixture, {
    rules: rollout,
    clients: MIXED,
    slotsVersion: 3,
    ignoreVersion,
    controls: [
      {
        atS: ROLLOUT_AT_S,
        run: async () => {
          await rollout.rollOut(3, 'verify');
        },
      },
    ],
  });
  const afterIds = new Set(fixture.jobs.filter((job) => job.arrivalS >= ROLLOUT_AT_S).map((job) => job.id));
  return {
    result,
    after: result.stalls.stalled.filter((s) => afterIds.has(s.id)),
    oldPlaced: result.placements.filter((p) => p.placedBy === 'old-client').length,
  };
}

function placedByAKnower(result: ReplayResult, clients: readonly RulesClient[]): number {
  return result.placements.filter((p) => {
    const client = clients.find((c) => c.id === p.placedBy);
    return client === undefined || p.rulesVersion === null || client.knows < p.rulesVersion;
  }).length;
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { json: { type: 'string' } } });
  const fixture = loadFixture(FIXTURE);
  const checks: Check[] = [];
  const recorded = recordedStalls(fixture);
  const [v1, v2, v3] = [
    await replay(fixture, { rules: fixedRules(1) }),
    await replay(fixture, { rules: fixedRules(2) }),
    await replay(fixture, { rules: fixedRules(3) }),
  ];

  const recordedIds = new Set(recorded.stalled.map((s) => s.id));
  const reproduced = v1.stalls.stalled.filter((s) => recordedIds.has(s.id));
  checks.push({
    claim: 'recorded: what really happened (2026-11-15/16)',
    ok: recorded.stalled.length > 0,
    detail: `${String(recorded.stalled.length)} jobs waited past 5 min while a fit machine had room; e.g. ${named(recorded, 3)}`,
  });
  checks.push({
    claim: 'old rules (v1, hard pins) reproduce the recorded stalls',
    ok: v1.stalls.stalled.length > 0 && reproduced.length * 2 >= recorded.stalled.length && drained(v1, fixture),
    detail: `${String(v1.stalls.stalled.length)} stalled jobs, ${String(reproduced.length)} of the ${String(recorded.stalled.length)} recorded among them; idle machine time ${Object.entries(
      v1.stalls.idleMachineMs,
    )
      .map(([r, ms]) => `${r} ${minutes(ms)}`)
      .join(', ')}; e.g. ${named(v1.stalls, 3)}`,
  });
  checks.push({
    claim: "cc52's rules (v2) measured: still stall behind a job held for room",
    ok: drained(v2, fixture),
    detail: `${String(v2.stalls.stalled.length)} stalled jobs; e.g. ${named(v2.stalls, 2)}`,
  });
  checks.push({
    claim: 'new rules (v3): no stall, nothing on an unfit machine, the queue drains',
    ok: v3.stalls.stalled.length === 0 && v3.unfit.length === 0 && drained(v3, fixture),
    detail: `${String(v3.stalls.stalled.length)} stalled, ${String(v3.unfit.length)} unfit, ${String(v3.placements.length)} of ${String(fixture.jobs.length)} placed; idle machine time ${Object.entries(
      v3.stalls.idleMachineMs,
    )
      .map(([r, ms]) => `${r} ${minutes(ms)}`)
      .join(', ')}`,
  });

  const mixed = await mixedRun(fixture, false);
  const mixedWrong = placedByAKnower(mixed.result, MIXED);
  checks.push({
    claim: 'mixed old (knows v2) and new (knows v3) clients across a rollout drain the queue; no job after it stalls',
    ok: drained(mixed.result, fixture) && mixed.after.length === 0 && mixedWrong === 0 && mixed.oldPlaced > 0,
    detail: `${String(mixed.after.length)} of the jobs after the rollout stalled, ${String(mixedWrong)} placed by a client that does not know the job's version; the old client placed ${String(mixed.oldPlaced)} (v2 jobs), the new one ${String(mixed.result.placements.length - mixed.oldPlaced)}`,
  });
  const ignored = await mixedRun(fixture, true);
  const ignoredCaught = ignored.after.length > 0 || placedByAKnower(ignored.result, MIXED) > 0;
  checks.push({
    claim: 'mutant: a client that places by its own version, not the job’s, is caught',
    ok: ignoredCaught,
    detail: `${String(ignored.after.length)} jobs after the rollout stalled with the mutant (${ignoredCaught ? 'caught' : 'SURVIVED'}); e.g. ${named({ stalled: ignored.after, idleMachineMs: {} }, 2)}`,
  });

  const blind = await replay(fixture, { rules: fixedRules(3), modelNeeds: false });
  checks.push({
    claim: 'mutant: a replay that never models capability pins is caught',
    ok: blind.unfit.length > 0,
    detail: `${String(blind.unfit.length)} placements on a machine lacking a need (${blind.unfit.length > 0 ? 'caught' : 'SURVIVED'}), e.g. ${blind.unfit
      .slice(0, 2)
      .map((p) => `${fixture.jobs.find((j) => j.id === p.jobId)?.label ?? p.jobId} on ${p.machineId}`)
      .join(', ')}`,
  });

  const rolled = await rolloutRun(fixture, false);
  const follows = versionsFollowRollout(fixture, rolled.result);
  checks.push({
    claim: 'a rollout reaches new jobs only; one command rolls it back',
    ok: follows.ok && drained(rolled.result, fixture) && rolled.state.active === 1 && rolled.state.history.length === 3,
    detail: `${follows.detail}; history: ${rolled.state.history.map((c) => `${c.kind} v${String(c.from)}→v${String(c.to)}`).join(', ')}`,
  });
  const stuck = await rolloutRun(fixture, true);
  const stuckFollows = versionsFollowRollout(fixture, stuck.result);
  checks.push({
    claim: 'mutant: a rollback that leaves new jobs on the new rules is caught',
    ok: !stuckFollows.ok,
    detail: `${stuckFollows.ok ? 'SURVIVED' : 'caught'}: ${stuckFollows.detail}`,
  });

  let failed = 0;
  for (const check of checks) {
    if (!check.ok) failed += 1;
    process.stdout.write(`${check.ok ? 'PASS' : 'FAIL'}  ${check.claim}\n      ${check.detail}\n`);
  }
  if (values.json !== undefined)
    writeFileSync(
      values.json,
      `${JSON.stringify({ checks, recorded: recorded.stalled, v1: v1.stalls, v2: v2.stalls, v3: v3.stalls }, null, 2)}\n`,
    );
  process.stdout.write(
    `\nverify-scheduler-replay: ${String(checks.length - failed)} of ${String(checks.length)} hold (${String(fixture.jobs.length)} jobs)\n`,
  );
  return failed === 0 ? 0 : 1;
}

process.exitCode = await main();
