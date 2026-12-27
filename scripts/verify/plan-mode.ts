/**
 * verify-plan-mode (ledger A2.24, with A2.25–A2.29 beside it): the planning-mode claims and the knowledge-base
 * claims, each with its negative control or mutants, run as the suites that hold them.
 *
 *   node scripts/verify/plan-mode.ts       (through `heavy --mem 6`)
 *
 * | Claim | Where | Negative control |
 * | --- | --- | --- |
 * | plan mode offers no write tool but the plan (a same-named write from another folder is not the plan) | planning/plan-mode.test.ts, plan-tools.test.ts | 18 policy mutants (a mode that offers everything, a name-only match, ...) each fail a claim |
 * | nothing runs before approval, even in bypass; an edit runs only inside an approved step | plan-mode.test.ts (claims.ts) | the mutants for a draft counted approved, bypass ignoring the plan, no scope check, an unprovable path |
 * | a change beyond the approved scope stops for re-approval (new step, dropped check, new approach, a file outside) | plan-mode.test.ts | one mutant per change kind |
 * | the critic refuses a plan naming a file that does not exist, a step with no check, a created file that exists | plan-mode.test.ts | 6 critic mutants |
 * | the repo map answers which modules a change touches (with the import chain) and finds a symbol by name | repo-map/repo-map.test.ts | the map built without its import lines finds no dependents |
 * | `/init` writes the brief, module map, glossary and proven commands, keeps CLAUDE.md byte-identical, reads no secret; refresh proposes only differences | init/init.test.ts | an edited file is a conflict, never overwritten |
 * | a tripwire fires at the step boundary when its glob is touched and never otherwise | planning/tripwires.test.ts | lookalike folders, escapes and wrong tools do not fire |
 * | an invariant registered by `/init` is offered to the gate as a check, only once accepted | planning/invariants.test.ts | a proposed invariant enforces nothing |
 * | a finished task carries a known_unknowns part, empty stated | planning/known-unknowns.test.ts | no verifier is itself a stated unknown |
 * | the plan and knowledge ENDPOINTS: approve (who approved, kept in the project data folder's plans/), comment, edit, /init's review applied, rules accepted or removed, stale modules; a SERVER turn under the project's plan and accepted tripwires | server/features/knowledge (`--server`) | a version naming a missing file cannot be approved; nothing stale right after /init; 6 server mutants |
 * | the LOOP offers plan mode only the plan, holds every change to the open plan (a command too), fires tripwires at the step boundary, holds edits to accepted invariants, and emits known_unknowns at a finished task's end | planning/plan-loop.test.ts | each without the harness; `--mutants`: 15 source mutants (scripts/verify/plan-mode-mutants.ts) |
 *
 *   node scripts/verify/plan-mode.ts --mutants   also runs the loop mutants (edits source; one run per tree)
 *   node scripts/verify/plan-mode.ts --server    also the server half (on SQLite; `heavy --mem 8`): the plan
 *     and knowledge endpoints and a server turn under the project's plan and tripwires (server/features/knowledge);
 *     with --mutants, its 6 server mutants too (scripts/verify/plan-mode-server-mutants.ts)
 */
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from '../lib/paths.ts';

const RUNS: readonly { readonly name: string; readonly args: readonly string[] }[] = [
  {
    name: 'unit: plan mode, the repo map, /init, tripwires, invariants, known unknowns',
    args: [
      'vitest',
      'run',
      '--project',
      'unit',
      'tests/unit/agent-runtime/planning',
      'tests/unit/agent-runtime/repo-map',
      'tests/unit/agent-runtime/init',
      '--maxWorkers',
      '3',
    ],
  },
];

const mutants = process.argv.includes('--mutants');
const server = process.argv.includes('--server');
const runs = [
  ...RUNS,
  ...(mutants ? [{ name: 'the loop mutants', args: ['node', 'scripts/verify/plan-mode-mutants.ts'] }] : []),
  ...(server
    ? [
        {
          name: 'server: the plan and knowledge endpoints, a turn under the plan and the tripwires',
          args: ['vitest', 'run', '--project', 'server', 'server/features/knowledge', '--maxWorkers', '2'],
        },
      ]
    : []),
  ...(server && mutants
    ? [{ name: 'the server mutants', args: ['node', 'scripts/verify/plan-mode-server-mutants.ts'] }]
    : []),
];
let failed = 0;
for (const run of runs) {
  process.stdout.write(`\n━━ verify-plan-mode: ${run.name}\n`);
  const [command, ...rest] = run.args[0] === 'node' ? run.args : ['pnpm', 'exec', ...run.args];
  const result = spawnSync(command ?? 'pnpm', rest, { cwd: REPO_ROOT, stdio: 'inherit' });
  if (result.status !== 0) failed += 1;
}
process.stdout.write(`\nverify-plan-mode: ${String(runs.length - failed)}/${String(runs.length)} suites green\n`);
process.exitCode = failed === 0 ? 0 : 1;
