/**
 * verify-build-program (ledger A4g.13): the shipped Build Program workflow, run for real on a sample repo with 3 lanes
 * and 2 machines (this machine, the server host that holds the integration branch, and the disposable worker VM
 * (RIG_SCRATCH, scripts/private-infra-rigs.ts) over SSH), through the real runner, the template's dispatcher and its
 * heartbeat.
 *
 *   flock -w 900 <lead>/<scratch>.lock node scripts/verify/build-program.ts [--worker <RIG_SCRATCH>]
 *   (through the dispatcher, hard-pinned to the main build host: it needs ssh to the scratch VM; about 4 GB)
 *
 * | Claim | Scenario | Negative control |
 * | --- | --- | --- |
 * | ledger+plan → sweep → lanes (own worktree, database, fragment) → pre-flight → batched merge queue → one gate → close: all 3 lanes merge, each line ticked with its merge commit, the gate green | happy | — |
 * | a lane that breaks a size budget is fixed in its pre-flight, never at merge | happy | pre-flight off: the break reaches the merge (a red merge check traced to that lane) |
 * | a SIGKILLed orchestrator (mid-batch) is resumed by the heartbeat, and nothing merges twice | kill | — |
 * | an injected outage stops the run; the heartbeat resumes it once the outage is over | outage | heartbeat off: the outage stalls the program |
 * | no machine sits idle while fit work waits | every run's timeline | a dispatch policy that pins lanes to one machine is flagged |
 * | (2026-11-17) the soft round barrier: the next sweep starts while s2 is carried in flight | happy | MUTANT hard barrier (`softBarrier: 0`, scenario mutants) |
 * | (2026-11-17) the next wave's base is cut once its dependencies merge, mid-wave | happy | MUTANT late cut (`nextWave.early: false`, scenario mutants) |
 * | (2026-11-17) memory-pressure admission: a job waits while pressure is high, starts when it falls | in process, real PSI read | MUTANT free-memory-only admission |
 * | (2026-11-17) measure before change: the measurement matches the timeline; an unmeasured change is refused | happy | MUTANT `measureBeforeChange: false` |
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { rig } from '../private-infra-rigs.ts';
import { earlyBase, measureBeforeChange, softBarrier, withMutant } from './build-program-fixture/busy.ts';
import { runIdleMutant } from './build-program-fixture/idle.ts';
import { runPressureChecks } from './build-program-fixture/pressure.ts';
import {
  checkHappy,
  checkKill,
  checkOutage,
  checkPreflightOff,
  checkStalled,
  type Check,
} from './build-program-fixture/checks.ts';
import {
  killOrchestrator,
  makeScenario,
  sleep,
  startOrchestrator,
  stopAll,
  supervise,
  waitFor,
  type Scenario,
} from './build-program-fixture/scenario.ts';

const SCRATCH = rig('RIG_SCRATCH');
const { values } = parseArgs({
  options: { worker: { type: 'string', default: SCRATCH }, keep: { type: 'boolean' } },
});
const worker = values.worker;
if (worker !== SCRATCH) {
  process.stderr.write(`verify-build-program: the worker is the disposable VM (RIG_SCRATCH: ${SCRATCH}) only\n`);
  process.exit(2);
}
// The worker may be booting (another lane rolls the VM back to clean after its tests): up to two minutes.
const reachable = (): boolean =>
  spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', worker, 'command -v git && command -v node'], {
    stdio: 'ignore',
  }).status === 0;
let up = reachable();
for (let tries = 0; !up && tries < 12; tries += 1) {
  await new Promise((resolve) => setTimeout(resolve, 10_000));
  up = reachable();
}
if (!up) {
  process.stderr.write(`verify-build-program: ${worker} is not reachable over SSH with git and node\n`);
  process.exit(2);
}

const base = mkdtempSync(path.join(tmpdir(), 'bp-cc92-'));
const stamp = path.basename(base);
const results: Check[] = [];
const started = Date.now();

const outageScenario = async (scenario: Scenario, heartbeatOn: boolean): Promise<void> => {
  startOrchestrator(scenario);
  // The outage lands while the lanes work: the next job to start fails as an API outage would.
  await waitFor(`${scenario.name}: a lane at work`, 120_000, () =>
    scenario.timeline().some((e) => e.type === 'started' && e.key.endsWith('/work')),
  );
  writeFileSync(path.join(scenario.dir, 'outage'), 'injected\n');
  await waitFor(
    `${scenario.name}: the run stopped by the outage`,
    120_000,
    () => scenario.lease()?.status === 'failed',
  );
  scenario.heartbeats.push(`stopped: ${scenario.lease()?.error ?? ''}`);
  await sleep(1500);
  unlinkSync(path.join(scenario.dir, 'outage'));
  await supervise(scenario, heartbeatOn, heartbeatOn ? 240_000 : 8000);
};

try {
  const happy = makeScenario(base, 'happy', true, worker, stamp);
  const kill = makeScenario(base, 'kill', true, worker, stamp);
  const outage = makeScenario(base, 'outage', true, worker, stamp);
  const stalled = makeScenario(base, 'outage-no-heartbeat', true, worker, stamp);
  const noPreflight = makeScenario(base, 'no-preflight', false, worker, stamp);
  // Both owner-rule mutants in one run: a hard round barrier and the next wave's base cut only at the close.
  const mutants = makeScenario(base, 'mutants', true, worker, stamp, { softBarrier: 0, earlyBase: false });
  await Promise.all([
    (async () => {
      startOrchestrator(happy);
      await supervise(happy, true, 240_000);
    })(),
    (async () => {
      const pid = startOrchestrator(kill, { BP_DRILL_PAUSE_AFTER_MERGE: 's1' });
      const marker = path.join(kill.root, '.lane', 'drill-paused');
      await waitFor('kill: the batch paused after merging s1', 180_000, () => existsSync(marker));
      killOrchestrator(pid);
      await sleep(300);
      rmSync(marker, { force: true });
      await supervise(kill, true, 240_000);
    })(),
    outageScenario(outage, true),
    outageScenario(stalled, false),
    (async () => {
      startOrchestrator(noPreflight);
      await supervise(noPreflight, true, 240_000);
    })(),
    (async () => {
      startOrchestrator(mutants);
      await supervise(mutants, true, 240_000);
    })(),
  ]);
  results.push(
    ...checkHappy(happy),
    ...checkKill(kill),
    ...checkOutage(outage),
    ...checkStalled(stalled),
    ...checkPreflightOff(noPreflight),
    {
      name: '[mutants] the mutant program still finished (its claims fail for their own reasons, not a crash)',
      ok: mutants.lease()?.status === 'done',
      evidence: `status ${String(mutants.lease()?.status)}, ${String(mutants.lease()?.runs)} run(s)`,
    },
    ...withMutant('the soft round barrier carried s2 in flight', softBarrier, happy, mutants, 'hard barrier'),
    ...withMutant('the next wave’s base was cut mid-wave', earlyBase, happy, mutants, 'cut only at the close'),
    ...measureBeforeChange(happy),
  );
  results.push(...(await runIdleMutant()));
  results.push(...(await runPressureChecks(worker)));
} catch (error) {
  results.push({
    name: 'the scenarios ran',
    ok: false,
    evidence: error instanceof Error ? error.message : String(error),
  });
} finally {
  stopAll();
  // The SSH connections the runs shared: closed, so nothing of this run stays behind.
  for (const scenario of readdirSync(base))
    for (const socket of readdirSync(path.join(base, scenario)).filter((name) => name.startsWith('ssh-')))
      spawnSync('ssh', ['-O', 'exit', '-o', `ControlPath=${path.join(base, scenario, socket)}`, worker], {
        stdio: 'ignore',
      });
  try {
    execFileSync('ssh', ['-o', 'BatchMode=yes', worker, `rm -rf bp-cc92/${stamp}-*; rmdir bp-cc92 2>/dev/null; true`], {
      stdio: 'ignore',
    });
  } catch {
    // the worker's folder is left; it is named by this run's stamp
  }
}

let failed = 0;
for (const result of results) {
  if (!result.ok) failed += 1;
  process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}\n      ${result.evidence}\n`);
}
process.stdout.write(
  `\nverify-build-program: ${String(results.length - failed)}/${String(results.length)} passed in ${String(Math.round((Date.now() - started) / 1000))} s (runs in ${base})\n`,
);
if (failed === 0 && values.keep !== true) rmSync(base, { recursive: true, force: true });
process.exit(failed === 0 ? 0 : 1);
