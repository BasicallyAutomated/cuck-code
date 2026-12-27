/**
 * verify-resources (the ledger's resources verify; DESIGN.md § Verification; ledger A1.10, A3.8–A3.12 and A3.25–A3.28): the
 * reservation, scheduling, pressure, enforcement and fleet board claims, each with its negative control or mutant, run
 * as the suites that hold them.
 *
 *   node scripts/verify/resources.ts [--e2e] [--only <words>]
 *        (through rq or `heavy --mem 8`; the server suites run on SQLite; --e2e adds the board in the browser, desktop and phone; --only runs the suites whose
 *        name contains the words, e.g. `--only A3.2`)
 *
 * | Claim | Where | Negative control / mutant |
 * | --- | --- | --- |
 * | one machine's running requests never exceed its reservation under a race | server/features/fleet/admission.test.ts | the unserialized pump exceeds it |
 * | the multi-machine scheduler never exceeds any reservation under a race; a waiting job moves to whichever machine frees | tests/unit/fleet/scheduler.test.ts | the unsafe pump (check before the read, commit after it) exceeds one |
 * | a job waits under synthetic pressure and starts when it clears | admission.test.ts, scheduler.test.ts, fleet.test.ts | — (the wait is observed, then the start) |
 * | the ladder stops admissions, then freezes the newest low-priority job, then stops it; calm, admissions go at once and frozen jobs thaw after the calm period | tests/unit/fleet/ladder.test.ts, server/features/fleet/schedule.test.ts | a stop is never answered for a job not frozen first; interactive jobs are never taken |
 * | a learned request equals the last peak plus the margin | tests/unit/fleet/learned.test.ts, schedule.test.ts | another project's same command stays at the default |
 * | a schedule changes the budget at the hour (business time) and a job admitted before keeps running | tests/unit/fleet/schedule.test.ts, server/features/fleet/schedule.test.ts | the minute before the window is the base |
 * | the hub host always has a reservation (start, restart, API, table, schedule) | server/features/fleet/fleet.test.ts | the table without its check accepts the update |
 * | enforcement is reported per resource in hello and sys.stats, and each level wraps a job in the right limits | packages/tool-host/src/node/enforce/enforce.test.ts, packages/tool-host/conformance | nothing readable answers the weakest level, never an error |
 * | a GPU request is refused when the VRAM is taken, admitted when free | runner/src/gpu.test.ts (+ CC_GPU_TEST=1 on the CI VM's card) | the same reading admits a request that fits |
 * | get_fleet_resources: visible machines only, the rest counted; withheld for a machine out of reach | tests/unit/fleet/resources.test.ts | a source that ignores visibility leaks every machine |
 * | the board: enforcement, frozen jobs, session links, schedule, history, events, the queue, pause and stop | tests/unit/features/fleet/board.test.tsx, card.test.tsx | — |
 * | the board's four states on desktop and phone (axe, data-ui) | tests/e2e/shell/fleet.spec.ts (--e2e) | — |
 * | A3.25 an agent's note (note_fleet_machine) reaches another session's get_fleet_resources marked AI-written; an edit keeps the old text in history; a placement hands the notes to its placer; a stranger can neither read nor write them | server/features/fleet/notes.test.ts | the history-less edit (`keepHistory: false`) loses the old text |
 * | A3.26 a job pinned for no stated reason, with a free fit machine, raises the alarm naming the pin and then runs there; a job needing what only its machine has never moves; a stated pin never moves | server/features/fleet/alarms.test.ts, alerts.test.ts (raised once, on the board and to the attention feed) | placement without the gate moves the docker job |
 * | A3.27 the owning session is killed mid-run: the build's result is readable afterwards from its stored log, the dev server is gone with its slot free, the board lists both orphans; lease heartbeats | server/features/fleet/orphans.real.test.ts, lease-heartbeat.test.ts, packages/tool-host/src/node/stored-log.test.ts | the old behaviour (orphans unwatched, output only in a pipe): the dev server keeps its slot, the result is lost |
 * | A3.28 an urgent job with every slot full starts in its kept slot; a long gate run cannot take the last interactive slots; an inversion names both jobs (scheduler and the machine's own gate) | server/features/fleet/slots.test.ts | an admission blind to priority; an inversion detector blind to rank |
 * | the board's operations view (alarms, inversions, orphans, notes with their AI mark and revision) | src/features/fleet/ops/ops.test.tsx | — |
 *
 * NOT here, on purpose: the memory kill (a job growing past its scope dies alone, its neighbour survives) runs only on
 * the disposable target (scripts/verify/enforce-target.ts: the spare VM's snapshot or D.1), never on the build host or the CI VM; the
 * Windows Job Object's tree kill runs on the windows shard (src-tauri/tool-host/src/enforce).
 */
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from '../lib/paths.ts';

interface Run {
  readonly name: string;
  readonly args: readonly string[];
}

const RUNS: readonly Run[] = [
  {
    name: 'server: admission, the hub reservation, schedules, learned requests, the ladder, the runner link',
    args: [
      'vitest',
      'run',
      '--project',
      'server',
      'server/features/fleet',
      'server/features/sandboxes',
      '--maxWorkers',
      '4',
    ],
  },
  {
    name: 'unit: the scheduler race, the ladder, learned requests, schedules, get_fleet_resources, the board',
    args: ['vitest', 'run', '--project', 'unit', 'tests/unit/fleet', 'tests/unit/features/fleet', '--maxWorkers', '4'],
  },
  {
    name: 'node: enforcement (probe, scope, conformance), GPU admission, the runner vocabulary',
    args: [
      'vitest',
      'run',
      '--project',
      'node',
      'packages/tool-host/src/node/enforce',
      'packages/tool-host/conformance/node.test.ts',
      'packages/tool-host/conformance/memory.test.ts',
      'runner/src/gpu.test.ts',
      'runner/src/vocabulary.test.ts',
      '--maxWorkers',
      '4',
    ],
  },
];

const OPS: readonly Run[] = [
  {
    name: 'A3.25–A3.28 server: notes, the idle-while-waiting alarm, orphans after a crash, unblocking work first',
    args: [
      'vitest',
      'run',
      '--project',
      'server',
      'server/features/fleet/notes.test.ts',
      'server/features/fleet/alarms.test.ts',
      'server/features/fleet/orphans.real.test.ts',
      'server/features/fleet/lease-heartbeat.test.ts',
      'server/features/fleet/slots.test.ts',
      'server/features/fleet/alerts.test.ts',
      '--maxWorkers',
      '4',
    ],
  },
  {
    name: 'A3.27 node: stored logs',
    args: ['vitest', 'run', '--project', 'node', 'packages/tool-host/src/node/stored-log.test.ts'],
  },
  {
    name: 'A3.25–A3.28 unit: the board’s operations view',
    args: ['vitest', 'run', '--project', 'unit', 'src/features/fleet/ops', '--maxWorkers', '4'],
  },
];

const E2E: Run = {
  name: 'e2e: the board in its four states, desktop and phone',
  args: ['playwright', 'test', 'tests/e2e/shell/fleet.spec.ts', '--project', 'chromium', '--project', 'pixel'],
};

const onlyAt = process.argv.indexOf('--only');
const only = onlyAt < 0 ? null : (process.argv[onlyAt + 1] ?? '');
const every = process.argv.includes('--e2e') ? [...RUNS, ...OPS, E2E] : [...RUNS, ...OPS];
const runs = only === null ? every : every.filter((run) => run.name.includes(only));
let failed = 0;
for (const run of runs) {
  process.stdout.write(`\n━━ verify-resources: ${run.name}\n`);
  const result = spawnSync('pnpm', ['exec', ...run.args], { cwd: REPO_ROOT, stdio: 'inherit' });
  if (result.status !== 0) failed += 1;
}
process.stdout.write(`\nverify-resources: ${String(runs.length - failed)}/${String(runs.length)} suites green\n`);
process.exitCode = failed === 0 ? 0 : 1;
